// Google の API を呼ぶ。
// Databricks の Unity Catalog の connection の proxy（route・uc・databricks_token・cli_token・rejected）は持たない（ユーザーが範囲の外と決めた）。
import { closeSync, constants, ftruncateSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { pyRound } from "kumu-core/py";
import { ApiError, quotaProject, token } from "./auth.ts";
import { net, SLOW, TIMEOUT } from "./net.ts";

export const SLIDES = "https://slides.googleapis.com/v1/presentations";
export const DOCS = "https://docs.googleapis.com/v1/documents";
export const DRIVE = "https://www.googleapis.com/drive/v3";
export const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
export const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export const GSLIDES = "application/vnd.google-apps.presentation";
export const GDOCS = "application/vnd.google-apps.document";
export const FOLDER = "application/vnd.google-apps.folder";

export const RETRY = new Set([500, 502, 503, 504]); // 一時的なサーバーのエラー。待って取り直す
// 返事を待つあいだに切れた・5xx が返ったものを取り直してよい方法（同じものを 2 回送っても結果が変わらない）。
// POST（batchUpdate・コピー・作る・コメント）は、サーバーが受けて入れたあとに切れることがあり、取り直すと二重に入るので、送る前に止まったもの（unsent）と 429 だけを取り直す
export const SAFE = new Set(["GET", "PUT", "PATCH", "DELETE"]);
// 確かに送る前に止まった回線のエラー（名前を引けない・つなぐのを断られた。Python の socket.gaierror・ConnectionRefusedError）。Node は ENOTFOUND・ECONNREFUSED、Bun は ConnectionRefused
const UNSENT = /^(ENOTFOUND|EAI_AGAIN|EAI_NONAME|EAI_FAIL|EAI_NODATA|ECONNREFUSED|ConnectionRefused)$/;

/** fetch が上げた回線のエラーが、送る前に止まったものか（cause と AggregateError の中も見る）。 */
export function unsent(e: unknown, depth = 0): boolean {
  if (!e || typeof e !== "object" || depth > 4) return false;
  const x = e as { code?: unknown; cause?: unknown; errors?: unknown[]; message?: unknown };
  if (typeof x.code === "string" && UNSENT.test(x.code)) return true;
  if (typeof x.message === "string" && /\b(ENOTFOUND|ECONNREFUSED|EAI_AGAIN)\b/.test(x.message)) return true;
  return unsent(x.cause, depth + 1) || (Array.isArray(x.errors) && x.errors.some((c) => unsent(c, depth + 1)));
}

// shortcut: 回線の待ちと記録をモジュールの値に持つ（1 つずつ組む前提）。並べて組むなら、文脈のオブジェクトに移す
export const WAITED: number[] = []; // 429・5xx・回線のエラーで取り直す前に待った秒（request が足す。Clock が回数と秒を出す）
export const HOLD = [0]; // 429 の分の枠が明ける時刻。並べて取るほかの取り手も、それまで送らない
export const PACED: number[] = []; // 上限を見越して待った秒（pace が足す）
/** Google の quota project（呼ぶ側が入れる）。gcloud の既定の OAuth クライアントで取ったトークンは、これがないと 403。 */
export const config: { quotaProject?: string } = {};

/** 429 の本文の ErrorInfo の window_start_time（epoch の秒の文字列。ISO 8601・ミリ秒も読む）から、枠が明ける時刻（epoch 秒）。なければ null。
 * 上限は 1 人 1 分の枠で数えるので、枠が明ければ通る（2026-10-15 に 429 の本文で確かめた。枠の始まりは分の先頭にそろっていない）。 */
export function windowEnd(body: string, now?: number): number | null {
  const m = /"window_start_time"\s*:\s*"?([^",}]+)/.exec(body);
  if (!m) return null;
  const v = m[1]!.trim();
  let t: number;
  if (/^[\d.]+$/.test(v)) {
    const f = Number(v);
    if (Number.isNaN(f)) return null;
    t = f > 1e11 ? f / 1000 : f; // epoch。ミリ秒なら秒にする
  } else {
    t = Date.parse(v) / 1000;
    if (Number.isNaN(t)) return null;
  }
  const end = t + 60 + 1; // 1 秒の余裕（時計のずれ）
  const n = now || net.now();
  return n - 60 < end && end <= n + 65 ? end : null; // 古すぎる値と、1 分より先の値は読み違えとみなす
}

const fmt = (x: number, n: number) => pyRound(x, n).toFixed(n); // 偶数への丸め

/** 工程ごとの秒を数え、標準エラーに 1 行で出す（記録から長い回の原因を分けるため）。429 と上限を見越した待ちも出す。 */
export class Clock {
  t = Date.now() / 1000;
  parts: [string, number][] = [];
  lap(name: string): void {
    const now = Date.now() / 1000;
    this.parts.push([name, now - this.t]);
    this.t = now;
  }
  line(what: string): string {
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    const waits = (WAITED.length ? `・取り直しの待ち ${WAITED.length} 回・計 ${fmt(sum(WAITED), 0)} 秒` : "") + (PACED.length ? `・上限を見越した待ち ${PACED.length} 回・計 ${fmt(sum(PACED), 0)} 秒` : "");
    return `${what}の時間（秒）: ` + this.parts.map(([n, s]) => `${n} ${fmt(s, 1)}`).join("・") + `・計 ${fmt(sum(this.parts.map(([, s]) => s)), 1)}${waits}`
      + (waits ? "（待ちは並べた取り手ごとの合計）" : "");
  }
  show(what: string): void {
    net.err(this.line(what));
  }
}

export const CLOCK = new Clock(); // 読み込んだときから数える

export interface RequestOpts {
  raw?: Uint8Array | string; // 本文をそのまま送る（upload）
  ctype?: string;
  binary?: boolean; // バイト列で返す
  paced?: boolean; // ページの画像。送るたびに（429 の取り直しも）上限を見越して待つ（pace）
}

/** JSON を返す（binary なら Uint8Array）。429 は待って取り直す（サムネイルは 1 分あたりの上限がある）。5xx と回線のエラーも待って取り直す
 * （POST は送る前に止まったものだけ。SAFE・unsent）。4 回待っても通らなければ、HTTP のエラーは ApiError、回線のエラーはそのまま上げる。
 * 待った秒は WAITED・PACED に足す。 */
export async function request(method: string, url: string, body?: unknown, opts: RequestOpts = {}): Promise<any> {
  const { raw, ctype = "application/json", binary = false, paced = false } = opts;
  const data = raw !== undefined ? raw : body !== undefined && body !== null ? JSON.stringify(body) : undefined;
  const headers: Record<string, string> = { Authorization: `Bearer ${await token()}`, "Content-Type": ctype };
  const project = config.quotaProject ?? quotaProject();
  if (project) headers["x-goog-user-project"] = project;
  const timeout = SAFE.has(method) ? TIMEOUT : SLOW;
  for (const wait of [5, 15, 30, 60, null]) {
    const hold = HOLD[0]! - net.now();
    if (hold > 0) { // ほかの取り手が 429 を受け、分の枠が明けるのを待っている
      WAITED.push(hold);
      await net.sleep(hold);
    }
    if (paced) await pace();
    let r: Response, b: Uint8Array;
    try {
      r = await net.fetch(url, { method, headers, body: data as BodyInit | undefined, timeout, signal: AbortSignal.timeout(timeout * 1000) });
      b = new Uint8Array(await r.arrayBuffer());
    } catch (e) {
      // 送る途中・返事を待つあいだ・読むあいだのエラー。送ったかもしれない POST は取り直さない
      if (wait && (SAFE.has(method) || unsent(e))) {
        WAITED.push(wait);
        await net.sleep(wait);
        continue;
      }
      throw e;
    }
    if (r.status >= 200 && r.status < 300) {
      if (binary || !b.length) return binary ? b : {};
      return JSON.parse(new TextDecoder().decode(b));
    }
    const text = new TextDecoder().decode(b); // 読めないバイトは U+FFFD
    // 401 の Databricks のトークンの取り直し（proxy の場合だけ）は、proxy とともに範囲の外
    if (r.status === 429 && wait) {
      // 枠が分かれば、明けるまで待つ（取り手がそろって 5・15・30 秒待つより短い）。分からないか、もう明けている（時計のずれ）なら、5・15・30・60 秒
      const end = windowEnd(text);
      let w: number;
      if (end && end > net.now()) {
        HOLD[0] = Math.max(HOLD[0]!, end);
        w = HOLD[0]! - net.now();
      } else {
        w = wait;
      }
      WAITED.push(w);
      await net.sleep(w);
      continue;
    }
    if (RETRY.has(r.status) && wait && SAFE.has(method)) {
      WAITED.push(wait);
      await net.sleep(wait);
      continue;
    }
    throw new ApiError(`${r.status} ${method} ${url}\n${Array.from(text).slice(0, 2000).join("")}`);
  }
  throw new Error("unreachable"); // 最後の回（wait が null）は、返すか上げる
}

/** presentations.batchUpdate。まとめて送った要求は、どれか 1 つが失敗すると全部が入らない。 */
export const batch = async (pid: string, reqs: unknown[], requiredRevisionId?: string): Promise<any> => (reqs.length ? request("POST", `${SLIDES}/${pid}:batchUpdate`, { requests: reqs, ...(requiredRevisionId ? { writeControl: { requiredRevisionId } } : {}) }) : {});

/** この機械の使っている人の名前（Python の getpass.getuser: LOGNAME・USER・LNAME・USERNAME、なければ passwd）。取れなければ "user"。 */
export function user(): string {
  for (const k of ["LOGNAME", "USER", "LNAME", "USERNAME"]) if (process.env[k]) return process.env[k]!;
  try {
    return userInfo().username;
  } catch {
    return "user";
  }
}

/** Python の tempfile.gettempdir()（TMPDIR・TEMP・TMP、なければ /tmp）。Python と同じファイルを分け合うため、Node の os.tmpdir() の順（TMP が TEMP より先）を使わない。 */
export function tempDir(): string {
  for (const k of ["TMPDIR", "TEMP", "TMP"]) if (process.env[k]) return resolve(process.env[k]!);
  return "/tmp";
}

export const THUMB_PER_MIN = 60; // ページの画像は 1 人 1 分 60 回まで（Slides API の expensive read）
export const THUMB_LOG = join(tempDir(), `gapi_thumbnails_${user()}`); // この機械で画像を取った時刻。Python の build も同じファイルに書き、上限を分け合う
// macOS の open(2) の O_EXLOCK は 0x20。flock と同じ錠になる（Node の fs.constants にない）
export const thumbs = { log: THUMB_LOG, lock: process.platform === "darwin" ? 0x20 : 0 }; // pace の既定のファイル（テストが差し替える）

/** ページの画像を取る前に呼ぶ。この機械で直前の window 秒に limit 回取っていたら、空くまで待つ（超えると 429 で、分の枠が明けるまで止まる）。
 * ファイルの形は Python と同じ（epoch 秒を空白で区切る）。macOS では Python の flock と同じ錠を取り、Python と同じに書き直す。
 * 錠を取れない OS では書き直さず、1 回の追記（O_APPEND）で足す。錠なしで書き直すと、ほかの取り手の分を消し、Python の追記と重なると同じ時刻が増えていく
 * （Python 4 本と TS 4 本で 1,600 回取ると、337 回しか残らない回と 77,909 回に増えた回があった。錠を取ると 1,600 回）。古い時刻は PRUNE を超えたら置き換えて消す。
 * shortcut: 錠のない OS では、Python が読んでから書き直す間と、置き換える間に足した 1 回は落ちうる（429 の取り直しが拾う）。数がずれるなら、その OS の錠を足す。 */
export async function pace(path = thumbs.log, limit = THUMB_PER_MIN, window = 61): Promise<void> {
  if (process.platform === "win32") return; // Python も Windows では見越さない（fcntl がない）
  for (;;) {
    let w: number;
    try {
      const fd = openSync(path, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | thumbs.lock, 0o666); // a+ と同じに、なければ作る
      try {
        const now = net.now();
        const all = (readFileSync(fd, "utf8").match(/\d+(?:\.\d+)?/g) ?? []).map(Number); // 数でないものは読み飛ばす
        const ts = all.filter((t) => now - t < window).sort((a, b) => a - b);
        if (ts.length < limit) {
          const line = [...ts, now].join(" ");
          if (thumbs.lock) {
            ftruncateSync(fd, 0);
            writeSync(fd, line);
          } else {
            writeSync(fd, " " + now);
            if (all.length - ts.length > PRUNE) {
              writeFileSync(`${path}.${process.pid}`, line);
              renameSync(`${path}.${process.pid}`, path);
            }
          }
          return;
        }
        w = ts[ts.length - limit]! + window - now;
      } finally {
        closeSync(fd); // 待つ間は錠を持たない
      }
    } catch (e) {
      if ((e as { code?: unknown }).code !== undefined) return; // 読み書きできなければ見越さない（429 の取り直しが拾う）
      throw e;
    }
    PACED.push(w);
    await net.sleep(w);
  }
}
const PRUNE = 1000; // 錠のない OS で、窓を出た時刻がこれより多ければファイルを置き換える（読むたびの大きさを抑える）

/** Google が描いたページの画像（1600 × 900）の情報。contentUrl は 30 分で切れ、知っていれば誰でも開ける（人に見せない）。上限を見越して待つ（pace）。 */
export const thumbnail = (pid: string, obj: string): Promise<any> =>
  request("GET", `${SLIDES}/${pid}/pages/${obj}/thumbnail?thumbnailProperties.thumbnailSize=LARGE&thumbnailProperties.mimeType=PNG`, undefined, { paced: true });
