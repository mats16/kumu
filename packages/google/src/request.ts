// Google の API を呼ぶクライアント（GoogleClient）。認証トークン・待機計測・429 の枠待ちをインスタンスごとに保持する。
// Databricks の Unity Catalog の connection の proxy（route・uc・databricks_token・cli_token・rejected）は持たない（ユーザーが範囲の外と決めた）。
import { closeSync, constants, ftruncateSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { roundHalfEven } from "@kumu/core/py";
import { ApiError, fileToken, quotaProject, refresh } from "./auth.ts";
import { defaultErr, defaultFetch, defaultNow, defaultSleep, SLOW, TIMEOUT, type Fetch } from "./net.ts";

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

/** 429 の本文の ErrorInfo の window_start_time（epoch の秒の文字列。ISO 8601・ミリ秒も読む）から、枠が明ける時刻（epoch 秒）。なければ null。
 * 上限は 1 人 1 分の枠で数えるので、枠が明ければ通る（2026-10-15 に 429 の本文で確かめた。枠の始まりは分の先頭にそろっていない）。 */
export function windowEnd(body: string, now: number = defaultNow()): number | null {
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
  return now - 60 < end && end <= now + 65 ? end : null; // 古すぎる値と、1 分より先の値は読み違えとみなす
}

const fmt = (x: number, n: number) => roundHalfEven(x, n).toFixed(n); // 偶数への丸め

/** 工程ごとの秒を数え、標準エラーに 1 行で出す（記録から長い回の原因を分けるため）。429 と上限を見越した待ちも出す。 */
export class Clock {
  t: number;
  parts: [string, number][] = [];
  private waited: readonly number[];
  private paced: readonly number[];
  private err: (line: string) => void;
  constructor(waited: readonly number[] = [], paced: readonly number[] = [], err: (line: string) => void = defaultErr) {
    this.t = Date.now() / 1000;
    this.waited = waited;
    this.paced = paced;
    this.err = err;
  }
  lap(name: string): void {
    const now = Date.now() / 1000;
    this.parts.push([name, now - this.t]);
    this.t = now;
  }
  line(what: string): string {
    const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
    const waits = (this.waited.length ? `・取り直しの待ち ${this.waited.length} 回・計 ${fmt(sum(this.waited), 0)} 秒` : "")
      + (this.paced.length ? `・上限を見越した待ち ${this.paced.length} 回・計 ${fmt(sum(this.paced), 0)} 秒` : "");
    return `${what}の時間（秒）: ` + this.parts.map(([n, s]) => `${n} ${fmt(s, 1)}`).join("・") + `・計 ${fmt(sum(this.parts.map(([, s]) => s)), 1)}${waits}`
      + (waits ? "（待ちは並べた取り手ごとの合計）" : "");
  }
  show(what: string): void {
    this.err(this.line(what));
  }
}

export interface RequestOptions {
  raw?: Uint8Array | string; // 本文をそのまま送る（upload）
  ctype?: string;
  binary?: boolean; // バイト列で返す
  paced?: boolean; // ページの画像。送るたびに（429 の取り直しも）上限を見越して待つ（pace）
}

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
export const THUMB_LOG = join(tempDir(), `gapi_thumbnails_${user()}`); // この機械で画像を取った時刻
// macOS の open(2) の O_EXLOCK は 0x20。flock と同じ錠になる（Node の fs.constants にない）
const DEFAULT_LOCK = process.platform === "darwin" ? 0x20 : 0;
const PRUNE = 1000; // 錠のない OS で、窓を出た時刻がこれより多ければファイルを置き換える（読むたびの大きさを抑える）

export type GoogleClientOptions = {
  fetch?: Fetch;
  sleep?: (s: number) => Promise<void>;
  now?: () => number;
  err?: (line: string) => void;
  quotaProject?: string;
  token?: string | null;
  thumbsLog?: string;
  thumbsLock?: number;
};

/** Google Workspace API クライアント。認証・リトライ待ち・レート上限・時計をインスタンス内に閉じる。 */
export class GoogleClient {
  fetch: Fetch;
  sleep: (s: number) => Promise<void>;
  now: () => number;
  err: (line: string) => void;
  quotaProject?: string;
  thumbsLog: string;
  thumbsLock: number;
  readonly waited: number[] = [];
  readonly paced: number[] = [];
  holdUntil = 0;
  readonly clock: Clock;
  private tokenCache: Promise<string> | null = null;

  constructor(o: GoogleClientOptions = {}) {
    this.fetch = o.fetch ?? defaultFetch;
    this.sleep = o.sleep ?? defaultSleep;
    this.now = o.now ?? defaultNow;
    this.err = o.err ?? defaultErr;
    this.quotaProject = o.quotaProject;
    this.thumbsLog = o.thumbsLog ?? THUMB_LOG;
    this.thumbsLock = o.thumbsLock ?? DEFAULT_LOCK;
    if (o.token !== undefined && o.token !== null) this.tokenCache = Promise.resolve(o.token);
    this.clock = new Clock(this.waited, this.paced, (line) => this.err(line));
  }

  /** アクセストークン。環境変数 GOOGLE_OAUTH_ACCESS_TOKEN があればそれ、なければ認証情報の JSON から取る（取れたものを覚える）。 */
  token(): Promise<string> {
    if (!this.tokenCache) {
      this.tokenCache = (async () => process.env.GOOGLE_OAUTH_ACCESS_TOKEN || this.fileToken())();
      this.tokenCache.catch(() => { this.tokenCache = null; });
    }
    return this.tokenCache;
  }

  /** 覚えたトークンを置き換える（null なら次に取り直す）。 */
  setToken(t: string | null): void {
    this.tokenCache = t === null ? null : Promise.resolve(t);
  }

  refresh(creds: Record<string, unknown>): Promise<string> {
    return refresh(creds, this.fetch);
  }

  fileToken(): Promise<string> {
    return fileToken(this.fetch);
  }

  /** JSON を返す（binary なら Uint8Array）。429・5xx・回線のエラーは待って取り直す（POST は送る前に止まったものだけ）。 */
  async request(method: string, url: string, body?: unknown, opts: RequestOptions = {}): Promise<any> {
    const { raw, ctype = "application/json", binary = false, paced = false } = opts;
    const data = raw !== undefined ? raw : body !== undefined && body !== null ? JSON.stringify(body) : undefined;
    const headers: Record<string, string> = { Authorization: `Bearer ${await this.token()}`, "Content-Type": ctype };
    const project = this.quotaProject ?? quotaProject();
    if (project) headers["x-goog-user-project"] = project;
    const timeout = SAFE.has(method) ? TIMEOUT : SLOW;
    for (const wait of [5, 15, 30, 60, null]) {
      const hold = this.holdUntil - this.now();
      if (hold > 0) { // ほかの取り手が 429 を受け、分の枠が明けるのを待っている
        this.waited.push(hold);
        await this.sleep(hold);
      }
      if (paced) await this.pace();
      let r: Response, b: Uint8Array;
      try {
        r = await this.fetch(url, { method, headers, body: data as BodyInit | undefined, timeout, signal: AbortSignal.timeout(timeout * 1000) });
        b = new Uint8Array(await r.arrayBuffer());
      } catch (e) {
        // 送る途中・返事を待つあいだ・読むあいだのエラー。送ったかもしれない POST は取り直さない
        if (wait && (SAFE.has(method) || unsent(e))) {
          this.waited.push(wait);
          await this.sleep(wait);
          continue;
        }
        throw e;
      }
      if (r.status >= 200 && r.status < 300) {
        if (binary || !b.length) return binary ? b : {};
        return JSON.parse(new TextDecoder().decode(b));
      }
      const text = new TextDecoder().decode(b); // 読めないバイトは U+FFFD
      if (r.status === 429 && wait) {
        const end = windowEnd(text, this.now());
        let w: number;
        if (end && end > this.now()) {
          this.holdUntil = Math.max(this.holdUntil, end);
          w = this.holdUntil - this.now();
        } else {
          w = wait;
        }
        this.waited.push(w);
        await this.sleep(w);
        continue;
      }
      if (RETRY.has(r.status) && wait && SAFE.has(method)) {
        this.waited.push(wait);
        await this.sleep(wait);
        continue;
      }
      throw new ApiError(`${r.status} ${method} ${url}\n${Array.from(text).slice(0, 2000).join("")}`);
    }
    throw new Error("unreachable");
  }

  /** presentations.batchUpdate。まとめて送った要求は、どれか 1 つが失敗すると全部が入らない。 */
  batch(pid: string, reqs: unknown[], requiredRevisionId?: string): Promise<any> {
    return reqs.length
      ? this.request("POST", `${SLIDES}/${pid}:batchUpdate`, { requests: reqs, ...(requiredRevisionId ? { writeControl: { requiredRevisionId } } : {}) })
      : Promise.resolve({});
  }

  /** ページの画像を取る前に呼ぶ。この機械で直前の window 秒に limit 回取っていたら、空くまで待つ。 */
  async pace(path = this.thumbsLog, limit = THUMB_PER_MIN, window = 61): Promise<void> {
    if (process.platform === "win32") return;
    for (;;) {
      let w: number;
      try {
        const fd = openSync(path, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | this.thumbsLock, 0o666);
        try {
          const now = this.now();
          const all = (readFileSync(fd, "utf8").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
          const ts = all.filter((t) => now - t < window).sort((a, b) => a - b);
          if (ts.length < limit) {
            const line = [...ts, now].join(" ");
            if (this.thumbsLock) {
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
          closeSync(fd);
        }
      } catch (e) {
        if ((e as { code?: unknown }).code !== undefined) return;
        throw e;
      }
      this.paced.push(w);
      await this.sleep(w);
    }
  }

  /** Google が描いたページの画像（1600 × 900）の情報。上限を見越して待つ（pace）。 */
  thumbnail(pid: string, obj: string): Promise<any> {
    return this.request("GET", `${SLIDES}/${pid}/pages/${obj}/thumbnail?thumbnailProperties.thumbnailSize=LARGE&thumbnailProperties.mimeType=PNG`, undefined, { paced: true });
  }
}

export const defaultGoogleClient = new GoogleClient();

export const request = (method: string, url: string, body?: unknown, opts: RequestOptions = {}, client: GoogleClient = defaultGoogleClient): Promise<any> =>
  client.request(method, url, body, opts);
export const batch = (pid: string, reqs: unknown[], requiredRevisionId?: string, client: GoogleClient = defaultGoogleClient): Promise<any> =>
  client.batch(pid, reqs, requiredRevisionId);
export const pace = (path?: string, limit = THUMB_PER_MIN, window = 61, client: GoogleClient = defaultGoogleClient): Promise<void> =>
  client.pace(path, limit, window);
export const thumbnail = (pid: string, obj: string, client: GoogleClient = defaultGoogleClient): Promise<any> =>
  client.thumbnail(pid, obj);
