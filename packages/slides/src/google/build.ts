// 変わったページだけを組む build。
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { canonJson } from "@kumu/core/json";
import { ApiError, carry, COMPOSER_KEY, composerChange, defaultGoogleClient, del, DRIVE, guard, lastComposer, SLIDES, stamp, tempDir, user, type GoogleClient } from "@kumu/google";
import { DECK_FIELDS, PAGE_KEY, STAMP, noteReqs, noteText, notesOf, pageKey, revision } from "./notes.ts";
import { svgToPng } from "../raster.ts";
import { colorToRole } from "../spec/colors.ts";

export type Req = Record<string, any>;

/** build が読むデッキ（Deck が持つもの）。 */
export interface BuildDeck {
  slides: string[]; // ページの ID（並びの順）
  notes: Record<string, string | null | undefined>; // ページの ID → スピーカーノート
  images: string[]; // 手元の画像のパス。要求の中では "@IMG<番号>"
  run: string; // この組みの ID の先頭（"r0" なら r0_0001…）
  pageNames: Record<string, string>; // JSON のページのファイル名（拡張子なし）→ ページの ID
  pageFiles?: Record<string, string>; // ページの ID → そのページを書いたファイル
  pageBases?: Record<string, string>; // spotlight のページの ID → 元のページ・要素のファイル
  warnings: unknown[];
  icons?: Record<string, Set<string>>; // 元のページの ID → 使う Iconify の名前
  composer?: string; // 組んだ composer の名前（appProperties の kumu_composer に残す。書かなければ default）
  copyright?: string; // フッターの著作権表示（needBrand が確認する）
}

/** build が使う、テーマとデッキの部品（theme.ts が持つもの）。 */
export interface DeckTheme {
  resolved(deck: BuildDeck, p: any): string | Req[]; // 組む要求（書体とレイアウトの ID を入れたもの）。JSON の文字列か、その中身
  deckFont(p: any): string;
  needBrand(copyright?: string): void;
  themeDiff?(name: string, t: any, p: any): string[];
  themePages?(name: string, t: any): { masters: any[]; layouts: any[] };
  themeReqs?(name: string, t: any, master: any, blank: any): Req[];
  deckParts?(p: any): [any, any];
  /** テーマが footer.pageNumber を書いていれば、位置の違うページ番号の枠を置き直す要求（テーマの目印の違いと別に確かめる） */
  numberReqs?(t: any, p: any): Req[];
}

export type Theme = [string, any]; // (名前, テーマの表)

export const PAGE_HASH = /h([0-9a-f]{16})$/; // build がページの ID の末尾に付ける、中身のハッシュ
const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");

/** [要求ごとの持ち主のページ, ページごとの中身のハッシュ, ページごとのリンク先のページ]。build が、変わったページだけを作り直すのに使う。
 * ハッシュは、そのページの要求を、組むたびに変わる ID を出てくる順の番号に、手元の画像を中身のハッシュにして、キーを並べた JSON（canonJson）で取る。
 * ページへのリンクは、リンク先のハッシュとファイル名の印にする（リンク先が変われば、リンク元も変わる。同じ中身のページのどれへのリンクかも分ける）。
 * ノートは入れない（ノートだけ変わったページは、build が残してノートを書き換える）。 */
export function pagesOf(deck: BuildDeck, reqs: Req[]): [string[], Record<string, string>, Record<string, Set<string>>] {
  const own: Record<string, string> = {}, owner: string[] = [], per: Record<string, Req[]> = {}, links: Record<string, Set<string>> = {};
  for (const r of reqs) {
    const ks = Object.keys(r);
    if (ks.length !== 1) throw new Error(`要求のキーが 1 つでない: ${ks.join(",")}`);
    const k = ks[0]!, v = r[k];
    const o: string = v.objectId ?? v.groupObjectId ?? v.imageObjectId ?? v.pageElementObjectIds?.[0];
    let pg: string;
    if (k === "createSlide") pg = own[o] = own[o + "_n"] = o;
    else if ("elementProperties" in v) pg = own[o] = v.elementProperties.pageObjectId;
    else if (k === "groupObjects") pg = own[o] = own[v.childrenObjectIds[0]]!;
    else pg = own[o]!;
    if (k === "updatePageElementsZOrder" && v.pageElementObjectIds.some((x: string) => own[x] !== pg)) // Deck は 1 ページの中でしか送らない
      throw new Error(`重なりの順を変える要素が 2 つのページにまたがる: ${v.pageElementObjectIds.join(",")}`);
    if (pg === undefined) throw new Error(`要求の持ち主のページがない: ${o}`);
    owner.push(pg);
    (per[pg] ??= []).push(r);
    const t = v.style?.link?.pageObjectId;
    if (t) {
      if (!deck.slides.includes(t)) throw new Error(`デッキにないページへのリンク: ${t}`);
      (links[pg] ??= new Set()).add(t);
    }
  }
  const files: Record<string, string> = {};
  const image = (n: string) => { // 同じパスのまま中身を替えても作り直す
    const f = deck.images[Number(n)]!;
    return (files[f] ??= sha256(readFileSync(f)));
  };
  const run = new RegExp(`^${deck.run}_\\d+`);
  const text = (s: string, link: (t: string) => string): string => {
    const ids = new Map<string, number>();
    const walk = (v: unknown): unknown => {
      if (typeof v === "string") {
        const img = /^@IMG(\d+)$/.exec(v);
        return img ? `@IMG:${image(img[1]!)}` : v.replace(run, (m) => `#${ids.get(m) ?? (ids.set(m, ids.size), ids.size - 1)}`);
      }
      if (Array.isArray(v)) return v.map(walk);
      if (v === null || typeof v !== "object") return v;
      const o = v as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().map((k) => [k, k === "link" && typeof (o.link as Req)?.pageObjectId === "string"
        ? { ...(o.link as Req), pageObjectId: `@LINK:${link((o.link as Req).pageObjectId)}` } : walk(o[k])]));
    };
    return canonJson(walk(per[s] ?? []));
  };
  const keys: Record<string, string> = {};
  for (const [n, sid] of Object.entries(deck.pageNames)) keys[sid] = pageKey(n);
  const base: Record<string, string> = {}, digest: Record<string, string> = {};
  for (const s of deck.slides) base[s] = sha256(text(s, () => ""));
  for (const s of deck.slides) digest[s] = sha256(text(s, (t) => base[t]! + (keys[t] ?? ""))).slice(0, 16);
  return [owner, digest, links];
}

export const PLAN_FIELDS = "revisionId,slides(objectId,slideProperties(notesPage(notesProperties,pageElements(objectId,shape(text)))),"
  + `pageElements(objectId,image(contentUrl,sourceUrl),elementGroup(children(objectId,image(contentUrl,sourceUrl))))),${DECK_FIELDS}`; // テーマ・差分・前のノート・前に組んだ画像を 1 回の GET で読む
export const IMG_SHA = /i([0-9a-f]{12})$/; // build が手元の画像の ID の末尾に付ける、画像の中身のハッシュ

/** この機械の build が入れた手元の画像（ID → createImage に渡した URL）。組んだあとに点検する道具（ai-desktools の check_slides.py）も読む。 */
export const placedPath = (pid: string): string => `/tmp/slides_${pid.slice(0, 8)}/images.json`;

export function readPlaced(pid: string): Record<string, string> {
  let d: any;
  try {
    d = JSON.parse(readFileSync(placedPath(pid), "utf8"));
  } catch {
    return {};
  }
  return d && typeof d === "object" && !Array.isArray(d) && d.pid === pid && d.images && typeof d.images === "object" && !Array.isArray(d.images) ? d.images : {};
}

export function writePlaced(pid: string, images: Record<string, string>): void {
  const f = placedPath(pid);
  mkdirSync(dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}`;
  writeFileSync(tmp, JSON.stringify({ pid, images }));
  renameSync(tmp, f);
}

/** ページの要素（群の中は 1 段）。 */
export function* deckElements(p: any): Generator<any> {
  for (const s of p.slides ?? []) {
    const els = s.pageElements ?? [];
    yield* els;
    for (const g of els) yield* g.elementGroup?.children ?? [];
  }
}

/** 前に組んだ手元の画像の中身のハッシュ → その画像の URL（contentUrl。30 分は Slides API が読める）。使うのは、この機械の build が入れたときの URL（placed）と、
 * 今の sourceUrl が同じ要素だけ。画面や API で画像を置き換えると、ID はそのままで sourceUrl が変わる（2026-11-17 に確かめた）ので、置き換えた画像・記録のないデッキは使わない。 */
export function deckImages(p: any, placed: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of deckElements(p)) {
    const m = IMG_SHA.exec(e.objectId ?? ""), img = e.image ?? {}, u = placed[e.objectId];
    if (m && img.contentUrl && u && u === img.sourceUrl) out[m[1]!] = img.contentUrl;
  }
  return out;
}

export interface Plan {
  p: any;
  themed: string[];
  /** ページ番号の枠を置き直す要求（テーマの footer.pageNumber と、デッキの枠の位置が違うもの） */
  numbered: Req[];
  font: string;
  ids: Record<string, string>;
  keep: Record<string, string>;
  frozen: Set<string>;
  body: string;
  old: Req[];
  moves: Req[];
  rebuilt: number[];
}

export interface PlanOptions {
  force?: boolean;
  theme?: Theme | null;
  only?: Set<string> | null;
  p?: any;
  checkedIcons?: ReadonlySet<string>; // 同じ実行の複製前に確かめた名前（回線の失敗も含む）
  client?: GoogleClient;
}

/** build と保存後の lint が、同じレイアウト・テーマ適用後の書体で要求を解く（送信しない）。 */
export function resolveBuild(deck: BuildDeck, tools: DeckTheme, p: any, theme: Theme | null = null): { themed: string[]; q: any; reqs: Req[] } {
  if (theme && !(tools.themeDiff && tools.themePages && tools.themeReqs && tools.deckParts)) throw new Error("テーマを当てる build には themeDiff・themePages・themeReqs・deckParts が要る（theme.ts）");
  const themed = theme ? tools.themeDiff!(theme[0], theme[1], p).map((k) => colorToRole(k, "fill")) : []; // 色は書くときの名前で出す
  const q = themed.length ? { ...p, masters: tools.themePages!(theme![0], theme![1]).masters } : p; // マスターをテーマの値にしたあとの書体
  const res = tools.resolved(deck, q);
  const reqs: Req[] = typeof res === "string" ? JSON.parse(res) : res;
  return { themed, q, reqs };
}

/** [slides-component-016] build が送るもの（まだ送らない。plan はこれを出すだけ）。変わったページだけを作り直す。ページの ID の末尾に中身のハッシュ（pagesOf）を付け、
 * デッキに同じハッシュのページがあれば残して並べ替えるだけにする。ハッシュのないページ（前のバージョンの build で組んだもの、画面で足したもの）は消して作り直す。
 * force なら、全ページを作り直す。theme があれば、マスターとの違い（themeDiff）を出し、書いたあとの書体で組む。
 * only（ページの名前の集合）を渡すと、ほかのページは前に組んだスライドを残す（中身が変わっていても。そのページへのリンクを作り直すときと、前に組んでいないときは作る）。
 * p は pid を PLAN_FIELDS で読んだもの（読んでいれば、読み直さない）。 */
export async function buildPlan(pid: string, deck: BuildDeck, tools: DeckTheme, o: PlanOptions = {}): Promise<Plan> {
  const { force = false, theme = null, only = null } = o;
  const client = o.client ?? defaultGoogleClient;
  let p = o.p;
  if (p == null) {
    p = await client.request("GET", `${SLIDES}/${pid}?fields=${PLAN_FIELDS}`);
    client.clock.lap("GET");
  }
  const { themed, q, reqs } = resolveBuild(deck, tools, p, theme);
  const numbered = theme && tools.numberReqs ? tools.numberReqs(theme[1], p) : [];
  const [owner, digest, links] = pagesOf(deck, reqs);
  const olds: string[] = (p.slides ?? []).map((s: any) => s.objectId);
  const have: Record<string, string[]> = {}, keep: Record<string, string> = {};
  const haveOf = (h: string) => have[h] ?? [];
  if (!force) for (const x of olds) { const m = PAGE_HASH.exec(x); if (m) (have[m[1]!] ??= []).push(x); }
  const newN: Record<string, number> = {};
  for (const h of Object.values(digest)) newN[h] = (newN[h] ?? 0) + 1;
  const twins = new Set(Object.keys(newN).filter((h) => newN[h]! > 1 || haveOf(h).length > 1)); // 中身の同じページ（今のデッキか、前に組んだデッキに 2 枚以上）
  const names: Record<string, string> = {};
  for (const [n, sid] of Object.entries(deck.pageNames)) names[sid] = n;
  const key = (x: string) => PAGE_KEY.exec(x)?.[1] ?? null;
  const byKey: Record<string, string> = {}, claimed = new Set<string>(), frozen = new Set<string>();
  for (const x of olds) { const k = key(x); if (k) byKey[k] = x; }
  if (only !== null) { // 選んでいないページは、先に前に組んだ同じページ（ファイル名の印）を取る（同じ中身のほかのページに、ハッシュで取られないように）
    for (const s of deck.slides) {
      const x = s in names && !only.has(names[s]!) ? byKey[pageKey(names[s]!)] : undefined;
      if (x) {
        keep[s] = x;
        claimed.add(x);
        const h = PAGE_HASH.exec(x)![1]!;
        if (h !== digest[s]) frozen.add(s);
      }
    }
  }
  // 中身のハッシュが同じ前のページを残す。同じファイル名の印のものを、先に全ページで選ぶ（同じ中身のページが 2 枚以上あっても、どれも元のページに戻す）
  for (const byName of [true, false]) {
    for (const s of deck.slides) {
      if (s in keep) continue;
      const cands = haveOf(digest[s]!).filter((x) => !claimed.has(x));
      if (!cands.length) continue;
      const x = cands.find((c) => s in names && key(c) === pageKey(names[s]!)) ?? (byName ? null : cands[0]!);
      if (x) {
        keep[s] = x;
        claimed.add(x);
      }
    }
  }
  const chose = (s: string) => only === null || (s in names && only.has(names[s]!));
  // 中身の同じページのどれへのリンクかはハッシュで分からないので、リンク元を作り直す。JSON のページは、印で元のページに戻り、リンクのハッシュにも印が入るので要らない
  const told = (s: string, t: string) => t in names && PAGE_HASH.exec(keep[s]!)![1] === digest[s];
  for (const s of Object.keys(keep).filter((s) => chose(s) && [...(links[s] ?? [])].some((t) => twins.has(digest[t]!) && !told(s, t)))) delete keep[s];
  // 前のまま残すページは、前の中身のリンク（デッキから読む）で見る。今の中身のリンク（links）とは違うことがある
  const oldLinks: Record<string, Set<string>> = {};
  if (frozen.size) {
    for (const sl of (await client.request("GET", `${SLIDES}/${pid}?fields=slides(objectId,pageElements)`)).slides ?? []) {
      oldLinks[sl.objectId] = new Set([...JSON.stringify(sl).matchAll(/"pageObjectId":"([^"]+)"/g)].map((m) => m[1]!));
    }
  }
  const gone = (s: string) => {
    if (frozen.has(s)) {
      const kept = new Set(Object.values(keep));
      return [...(oldLinks[keep[s]!] ?? [])].some((t) => !kept.has(t));
    }
    return [...(links[s] ?? [])].some((t) => !(t in keep));
  };
  for (let lost; (lost = Object.keys(keep).filter(gone)).length;) for (const s of lost) delete keep[s]; // 作り直すページ・消すページへのリンクは、リンク元も作り直す
  const ids: Record<string, string> = {};
  for (const s of deck.slides) ids[s] = keep[s] ?? `${s}${s in names ? "k" + pageKey(names[s]!) : ""}h${digest[s]}`;
  let body = JSON.stringify(reqs.filter((_, i) => !(owner[i]! in keep)));
  body = body.replace(new RegExp(`"(${deck.run}_\\d+)(_n)?"`, "g"), (_, a: string, n?: string) => `"${ids[a] ?? a}${n ?? ""}"`);
  // 新しいページを先に作ってから、前のページを消す。ページが 0 枚になると、使われていないマスターごと消える
  const keptIds = new Set(Object.values(keep));
  const old = olds.filter((x) => !keptIds.has(x)).map((x) => ({ deleteObject: { objectId: x } }));
  const made = reqs.filter((r) => "createSlide" in r && !(r.createSlide.objectId in keep)).map((r) => ids[r.createSlide.objectId]!); // 作った順に末尾へ足される
  const cur = [...olds.filter((x) => keptIds.has(x)), ...made], moves: Req[] = [];
  deck.slides.forEach((s, k) => { // 前から 1 枚ずつ置く（まとめて動かすと、元の順のまま動く）
    const x = ids[s]!;
    if (cur[k] !== x) {
      moves.push({ updateSlidesPosition: { slideObjectIds: [x], insertionIndex: k } });
      cur.splice(cur.indexOf(x), 1);
      cur.splice(k, 0, x);
    }
  });
  await checkIcons(deck.slides.filter((s) => !(s in keep)).flatMap((s) => [...(deck.icons?.[s] ?? [])]), o.checkedIcons, client);
  client.clock.lap("差分を出す");
  return { p, themed, numbered, font: tools.deckFont(q), ids, keep, frozen: new Set([...frozen].filter((s) => s in keep)), body, old, moves,
    rebuilt: deck.slides.flatMap((s, i) => (s in keep ? [] : [i + 1])) };
}

export const GUARD_SRC = "ページのファイル（deck.json）";

/** slides-image-026。送る要求の中の wsrv.nl の URL（Iconify のアイコン、SVG の PNG）を、Google に渡す前に 1 回ずつ読んでおく。
 * 初めて描く SVG は wsrv.nl が数秒かかり、Slides API が待ちきれずに createImage を断る（2026-11-19）。読めなくても組む。get はテストが差し替える。 */
export async function warm(body: string, get?: (u: string) => Promise<unknown>, client: GoogleClient = defaultGoogleClient): Promise<string[]> {
  const fetchOne = async (u: string) => {
    try {
      const r = await client.fetch(u, { headers: { "User-Agent": "kumu" }, timeout: 30, signal: AbortSignal.timeout(30_000) });
      await r.arrayBuffer();
    } catch { /* 読めなくても組む（Google が読めれば通る） */ }
  };
  const urls = [...new Set([...body.matchAll(/"(https:\/\/wsrv\.nl\/\?(?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string))].sort();
  const f = get ?? fetchOne;
  for (let i = 0; i < urls.length; i += 8) await Promise.all(urls.slice(i, i + 8).map((u) => f(u).catch(() => undefined))); // 8 本ずつ
  return urls;
}

/** あると確かめた Iconify の名前（1 行に 1 つ）。組み直すたびに問い合わせない（ai-desktools の build_slides.py と同じファイルを分け合う） */
export const iconsOk = { file: join(tempDir(), `slides_iconify_ok_${user()}`) };

/** [slides-component-004] Iconify のアイコンの名前があるかを、名前ごとに 1 回だけ HEAD で確かめる（間違いは、組むときに Slides API の「画像を取れない」としか出ない）。
 * 404 なら止める。ほかの失敗（回線・5xx）は警告だけにして組む（Slides API が取れなければ、そこで止まる）。 */
export async function checkIcons(names: Iterable<string>, checked?: ReadonlySet<string>, client: GoogleClient = defaultGoogleClient): Promise<Set<string>> {
  const unique = new Set(names);
  let ok: Set<string>;
  try {
    ok = new Set(readFileSync(iconsOk.file, "utf8").split(/\s+/));
  } catch {
    ok = new Set();
  }
  const todo = [...unique].filter((n) => !ok.has(n) && !checked?.has(n)).sort();
  const one = async (name: string) => {
    let status: number | string;
    try {
      status = (await client.fetch("https://api.iconify.design/" + name.replace(":", "/") + ".svg", { method: "HEAD", headers: { "User-Agent": "kumu" }, timeout: 15, signal: AbortSignal.timeout(15_000) })).status; // 既定の User-Agent は 403
    } catch (e) {
      status = (e as Error).message;
    }
    if (status === 404) throw new KumuError(`アイコンがない: ${name}。名前は https://icon-sets.iconify.design/ で探す`);
    if (typeof status === "number" && status < 400) {
      try {
        appendFileSync(iconsOk.file, name + "\n");
      } catch { /* 書けなければ、次の回も問い合わせるだけ */ }
    } else client.err(`警告: アイコンの名前を確かめられなかった: ${name}（${status}）。組むときに Slides API が取れなければ止まる`);
  };
  for (let i = 0; i < todo.length; i += 8) await Promise.all(todo.slice(i, i + 8).map(one)); // 8 本ずつ
  return unique;
}

export interface BuildOptions extends PlanOptions {
  guarded?: Promise<unknown> | null; // 呼ぶ側が先に始めた guard
  make?: (paths: string[]) => Uint8Array | Promise<Uint8Array>; // 手元の画像の pptx を作る（carry。テストが差し替える）
  warmGet?: (u: string) => Promise<unknown>;
  ignoredCommentIds?: ReadonlySet<string>; // guard で無視するコメント ID
}

export interface BuildResult {
  presentationId: string;
  url: string;
  slides: number;
  rebuilt: number[];
  frozen: number[];
  removed: number;
  requests: number;
  notes_rewritten: number[];
  warnings: number;
}

const quiet = <T>(x: Promise<T>) => { x.catch(() => undefined); return x; }; // あとで await する Promise が、先に失敗しても未処理にならないように

/** pid のプレゼンのページを、deck のページに置き換える（buildPlan のとおりに送る）。force=false なら、先に guard で画面での修正とコメントを確かめる。
 * theme を渡すと、確かめたあとでマスターをその値にそろえる（先に書くと、自分の書いたリビジョンを画面での修正と取り違える）。
 * guard と最新の snapshot を確かめてから計画する。画像を運ぶのと URL の先読みは並べ、各書き込みの直前には API のリビジョン条件で共同編集を守る。
 * 戻りは CLI が標準出力に書く 1 行の JSON の中身。 */
export async function build(pid: string, deck: BuildDeck, tools: DeckTheme, o: BuildOptions = {}): Promise<BuildResult> {
  const { force = false, theme = null, only = null } = o;
  const client = o.client ?? defaultGoogleClient;
  tools.needBrand(deck.copyright);
  let carried: Promise<[string[], string]> | null = null;
  const carriers: string[] = [], fresh: number[] = [];
  let reused: number[] = [];
  const guarded = o.guarded ?? (force ? null : quiet(guard(pid, () => revision(pid, client), STAMP, GUARD_SRC, { ignoredCommentIds: o.ignoredCommentIds, client })));
  const composer = deck.composer ?? "default", last = quiet(lastComposer(pid, client));
  let changing = false; // composer を変える組み直し。最初に書く前に、組み替え中の印を残す（途中で止まっても、混ざったデッキを一方の名前で記録しない）
  let expected: string | undefined;
  // Slides のリビジョンは batch の応答だけで進める。読み直した値で共同編集を追認しない。
  const write = async (reqs: Req[]): Promise<void> => {
    if (!reqs.length) return;
    if (changing) {
      await client.request("PATCH", `${DRIVE}/files/${pid}?supportsAllDrives=true&fields=id`, { appProperties: { [COMPOSER_KEY]: `!${composer}` } });
      changing = false;
    }
    const r = await client.batch(pid, reqs, force ? undefined : expected);
    if (!force) {
      const next = r.writeControl?.requiredRevisionId;
      if (!next) throw new KumuError("書き込んだリビジョンを取得できないため、ここで止める");
      expected = next;
    }
  };
  const record = async (done = false): Promise<void> => {
    const driveRevision = await revision(pid, client);
    if (!force) {
      const current = await client.request("GET", `${SLIDES}/${pid}?fields=revisionId`);
      if (current.revisionId !== expected) throw new KumuError("組んでいる間に共同編集されたため、リビジョンを記録せずに止める");
    }
    // Drive を先に読む。照合後に編集されても古い値だけを残し、次の guard が検出する。
    await stamp(pid, driveRevision, STAMP, done ? { [COMPOSER_KEY]: composer } : {}, client);
  };
  let x: Plan, ids: Record<string, string>, keep: Record<string, string>, old: Req[], send: Req[], used: number[];
  try {
    changing = composerChange(await last, composer, { force, only: only !== null });
    if (guarded) await guarded;
    // 呼ぶ側の snapshot は guard より古い場合がある。通常の書き込みは必ずここで読み直す。
    const p = force ? o.p : await client.request("GET", `${SLIDES}/${pid}?fields=${PLAN_FIELDS}`);
    if (!force) {
      expected = p.revisionId;
      if (!expected) throw new KumuError("Slides のリビジョンを取得できないため、書き込まずに止める");
      await guard(pid, () => revision(pid, client), STAMP, GUARD_SRC, { ignoredCommentIds: o.ignoredCommentIds, client });
    }
    x = await buildPlan(pid, deck, tools, { force, theme, only, p, checkedIcons: o.checkedIcons, client });
    ({ ids, keep, old } = x);
    let body = x.body;
    const { moves } = x;
    if (guarded) client.clock.lap("画面での修正の確認");
    const urls: Record<number, string> = {}; // 手元の画像の番号 → Slides API が読める URL
    used = [...new Set([...body.matchAll(/"@IMG(\d+)"/g)].map((m) => Number(m[1])))].sort((a, b) => a - b); // 作り直すページの手元の画像だけを運ぶ
    if (used.length) {
      const sha: Record<number, string> = {}, full: Record<number, string> = {};
      for (const i of used) sha[i] = (full[i] = createHash("sha256").update(readFileSync(deck.images[i]!)).digest("hex")).slice(0, 12);
      // fit: cover の画像（枠と同じ比の仮の画像で作り、本物の画像に置き換える）は、本物の画像の中身と仮の画像（枠の比）で ID のハッシュを取る。
      // 使い回す contentUrl は切り抜いたあとの画素かもしれないので、比の違う枠には使わない。本物が URL の画像なら使い回さない（ハッシュを付けない）
      const sent: Req[] = JSON.parse(body);
      const imgNo = (u: unknown): number | undefined => { const m = typeof u === "string" ? /^@IMG(\d+)$/.exec(u) : null; return m ? Number(m[1]) : undefined; };
      const replaced = new Map<string, unknown>(sent.filter((r) => r.replaceImage).map((r) => [r.replaceImage.imageObjectId, r.replaceImage.url]));
      for (const { createImage: c } of sent) {
        const n = imgNo(c?.url);
        if (n === undefined) continue;
        const real = imgNo(replaced.get(c.objectId));
        if (replaced.has(c.objectId) && real === undefined) continue;
        if (real !== undefined) sha[real] = createHash("sha256").update(full[real]! + full[n]!).digest("hex").slice(0, 12);
        body = body.replaceAll(JSON.stringify(c.objectId), JSON.stringify(`${c.objectId}i${sha[real ?? n]}`)); // 画像の ID の末尾に中身のハッシュを付ける（次の build が見つける）
      }
      // shortcut: 仮の画像は置き換えたあとデッキに残らないので、使い回せずに毎回運ぶ。仮の画像を使い回せる URL を持てたら外す
      const have = deckImages(x.p, readPlaced(pid)); // 前に組んだ同じ画像の URL（運ぶのと同じ画素）。運ぶと 1 回 4〜5 秒（Drive が pptx を変換する）
      for (const i of used) if (sha[i]! in have) urls[i] = have[sha[i]!]!;
      reused = Object.keys(urls).map(Number);
      fresh.push(...used.filter((i) => !(i in urls)));
      if (fresh.length) carried = quiet(carry(fresh.map((i) => deck.images[i]!), { make: o.make, rasterizeSvg: svgToPng, client }));
    }
    const tmpl = body;
    const warmed = quiet(warm(body, o.warmGet, client)); // 運ぶのと並べる（guard はもう済んでいる）
    if (x.themed.length || x.numbered.length) {
      await write([...(x.themed.length ? tools.themeReqs!(theme![0], theme![1], ...tools.deckParts!(x.p)) : []), ...x.numbered]);
      if (!force) await record(); // 自分の書き込みのリビジョンを残す（このあとページを組めずに止まっても、次の build が取り違えない）
      const shots = `/tmp/slides_${pid.slice(0, 8)}/shots.json`; // ID の変わらないページも色が替わるので、check が前の画像を使わずに全ページを取る
      if (existsSync(shots)) rmSync(shots);
      client.err(`テーマ ${theme![0]} のファイルの値（${[...x.themed, ...(x.numbered.length ? ["ページ番号の位置"] : [])].join("・")}）を、デッキのマスターに書いた`);
    }
    if (carried) {
      const [got, carrier] = await carried;
      carriers.push(carrier);
      fresh.forEach((i, k) => { urls[i] = got[k]!; });
      client.clock.lap("手元の画像を運ぶ");
    }
    const fill = () => tmpl.replace(/"@IMG(\d+)"/g, (_, i) => JSON.stringify(urls[Number(i)]!));
    send = [...JSON.parse(fill()), ...old, ...moves];
    await warmed;
    try {
      await write(send);
    } catch (e) { // 前に組んだ画像の URL を Google が読めなかった。運び直して 1 回だけ送り直す（まとめて送った要求は、失敗すれば 1 つも入らない）
      const bad = e instanceof ApiError ? /requests\[(\d+)\]\.(createImage|replaceImage)/.exec(e.message) : null;
      const reusedUrls = new Set(reused.map((i) => urls[i]));
      if (!(bad && Number(bad[1]) < send.length && reusedUrls.has(send[Number(bad[1])]![bad[2]!]?.url))) throw e;
      client.err("前に組んだ画像の URL で組めなかったので、画像を運び直して送り直す");
      const [got, carrier] = await carry(reused.map((i) => deck.images[i]!), { make: o.make, rasterizeSvg: svgToPng, client });
      carriers.push(carrier);
      reused.forEach((i, k) => { urls[i] = got[k]!; });
      send = [...JSON.parse(fill()), ...old, ...moves];
      reused = [];
      await write(send);
    }
    client.clock.lap(`batchUpdate（${send.length} 件${reused.length ? `。前に組んだ画像 ${reused.length} 枚は運ばない` : ""}）`);
  } catch (e) {
    if (carried) { // 運んだ画像の仮のファイルを残さない（guard で止まったときも）
      try {
        const [, c] = await carried;
        if (!carriers.includes(c)) carriers.push(c);
      } catch { /* 運べなかった */ }
    }
    for (const c of carriers) await del(c, client);
    throw e;
  }
  // 貼った画像はデッキの中に写し取られているので、仮のファイルは消してよい（ノートとリビジョンの記録と並べる）
  const cleanup = carriers.length ? Promise.all(carriers.map((c) => del(c, client))).then(() => null, (e: unknown) => e) : null;
  // ノートは 2 回目に書く（作ったページのノートの枠は、作ったあとでないと ID が分からない）。残したページも、ノートが変わっていれば書き換える（ノートはハッシュに入れない）
  const names: Record<string, string> = {};
  for (const [n, sid] of Object.entries(deck.pageNames)) names[sid] = n;
  const skip = (s: string) => s in keep && only !== null && !(s in names && only.has(names[s]!)); // 選んでいないページは、ノートも前のまま
  const want: Record<string, string | null> = {}, before: Record<string, string> = {};
  const prev: Record<string, string> = {};
  for (const sl of x.p.slides ?? []) prev[sl.objectId] = noteText(sl).replace(/\n+$/, ""); // 組む前のノート（残したページはそのまま、作ったページは空）
  deck.slides.forEach((s, k) => {
    want[String(k + 1)] = skip(s) ? null : (deck.notes[s] || "").replace(/\n+$/, "");
    before[String(k + 1)] = s in keep ? prev[keep[s]!] ?? "" : "";
  });
  const renoted = deck.slides.flatMap((s, k) => (s in keep && want[k + 1] !== null && want[k + 1] !== before[k + 1] ? [k + 1] : [])); // 残したページで、ノートを書き換えたもの
  let nreqs: Req[] = [];
  if (Object.entries(want).some(([i, t]) => t !== null && t !== before[i])) { // 書くノートがなければ、ノートの枠を読み直さない
    const q = await client.request("GET", `${SLIDES}/${pid}?fields=slides(objectId,slideProperties(notesPage(notesProperties,pageElements(objectId,shape(text)))))`);
    nreqs = noteReqs(q.slides, want, x.font);
    if (nreqs.length) await write(nreqs);
    client.clock.lap("ノート（GET と batchUpdate）");
  }
  await record(true);
  client.clock.lap("リビジョンの記録");
  const cleaned = cleanup ? await cleanup : null;
  if (used.length || Object.keys(readPlaced(pid)).length) { // 入れた画像の URL を残す（次の build が sourceUrl と比べる）。消したページの ID は落とす。残せなくても組んだことは変わらない
    const goneIds = new Set(old.map((r) => r.deleteObject.objectId));
    const now = new Set([...deckElements({ slides: (x.p.slides ?? []).filter((sl: any) => !goneIds.has(sl.objectId)) })].map((e) => e.objectId));
    try {
      const keepRec = Object.fromEntries(Object.entries(readPlaced(pid)).filter(([k]) => now.has(k)));
      for (const r of send) { const v = r.createImage; if (v && IMG_SHA.test(v.objectId)) keepRec[v.objectId] = v.url; }
      for (const r of send) { const v = r.replaceImage; if (v && IMG_SHA.test(v.imageObjectId)) keepRec[v.imageObjectId] = v.url; } // 置き換えたあとの sourceUrl と比べる
      writePlaced(pid, keepRec);
    } catch (e) {
      if ((e as { code?: unknown }).code === undefined) throw e; // ファイルのエラーだけを飲む
    }
  }
  const d = `/tmp/slides_${pid.slice(0, 8)}`; // 組み直したページを、組んだあとに点検する道具（ai-desktools の check_slides.py）に渡す
  mkdirSync(d, { recursive: true });
  const url = `https://docs.google.com/presentation/d/${pid}/edit`;
  writeFileSync(`${d}/changed.json`, JSON.stringify({ url, by: "build", slides: deck.slides.length,
    pages: deck.slides.flatMap((s, k) => (s in keep ? [] : [{ page: k + 1, objectId: ids[s] }])) }, null, 1));
  const out: BuildResult = { presentationId: pid, url, slides: deck.slides.length, rebuilt: x.rebuilt,
    frozen: deck.slides.flatMap((s, k) => (x.frozen.has(s) ? [k + 1] : [])), removed: old.length, requests: send.length + nreqs.length,
    notes_rewritten: renoted, warnings: deck.warnings.length };
  client.clock.show("build ");
  if (cleaned) client.err(`警告: 画像を運んだ仮のファイル（My Drive の直下の tmp_images）を消せなかった。手で消す: ${cleaned}`); // 消せなくても組めている
  return out;
}

export type FileKind = "theme" | "page" | "deck" | string | null;

/** chosen が読むファイルの部品。 */
export interface ChosenDeps {
  fileKind(f: string): FileKind;
  specNames(f: string): (string | null | undefined)[]; // ファイルのページの名前（spec_files の 4 つ目）
  themePath(mark: string | null): string | null;
}

/** build・plan に渡したディスク上のファイルの、ページの名前の集合（buildPlan の only）。spotlight の base は要素のファイルも選べる。テーマはページを選ばない。 */
export function chosen(files: string[], deck: BuildDeck, mark: string | null, deps: ChosenDeps): Set<string> {
  if (!Object.keys(deck.pageNames).length) throw new KumuError("ファイルを選んで組めるのは、ページに名前のあるデッキだけ（ファイルを渡さずに組む）");
  const names = new Set<string>();
  const paths = new Map<string, string>();
  const actual = (file: string): string => {
    if (!paths.has(file)) {
      try { paths.set(file, realpathSync.native(file)); } catch {
        throw new KumuError(`${file}: ファイルの実体を確認できない（ファイルが存在し、読めることを確かめて、組み直す）`);
      }
    }
    return paths.get(file)!;
  };
  for (const f of files) {
    const kind = deps.fileKind(f);
    // resolve/relative は symlink/.. を OS と違う順で解くので、読んだパスを native に渡す。
    const related = Object.entries(deck.pageNames).filter(([, sid]) => [deck.pageFiles?.[sid], deck.pageBases?.[sid]].some((path) => path && actual(path) === actual(f))).map(([n]) => n);
    if (kind === "theme") {
      const want = deps.themePath(mark); // そろえるのはデッキのテーマのファイル。別のファイルを渡して違う値を当てたと思わせない
      if (!want || resolve(f) !== resolve(want)) throw new KumuError(`${f}: デッキのテーマのファイルは ${want || `（${mark} のファイルがない）`}（テーマを替えるなら kumu new で作り直す）`);
    } else if (kind === "deck" || kind === "page" && !deck.pageFiles) {
      for (const n of deps.specNames(f)) if (n) names.add(n);
    } else if (kind === "page" || kind === "element" && related.length) {
      if (!related.length) throw new KumuError(`${f} は deck.json に並んでおらず、spotlight の base でもない`);
      for (const n of related) names.add(n);
    } else if (kind === "element") {
      throw new KumuError(`${f}: 要素のファイルを選べるのは、deck.json の spotlight の base のときだけ`);
    } else {
      throw new KumuError(`${f}: 読めないか、JSON のページ・デッキ・テーマのファイルでない（選べるのはその 3 つ）`);
    }
  }
  const miss = [...names].filter((n) => !(n in deck.pageNames)).sort();
  if (miss.length) throw new KumuError(`${miss.join("・")} は deck.json に並んでいない`);
  return names;
}

/** ページの数が同じなら、全部を組んだときに build がノートを書き換えるページの番号（ノートのないページは空のノート）。ページの数が違えば null。 */
export async function notesChanged(pid: string, deck: BuildDeck, client: GoogleClient = defaultGoogleClient): Promise<number[] | null> {
  const p = await client.request("GET", `${SLIDES}/${pid}?fields=slides(objectId,slideProperties(notesPage(notesProperties,pageElements(objectId,shape(text)))))`);
  if ((p.slides ?? []).length !== deck.slides.length) return null;
  const before = notesOf(p.slides);
  return deck.slides.flatMap((s, k) => ((deck.notes[s] || "").replace(/\n+$/, "") !== before[String(k + 1)] ? [k + 1] : []));
}

/** [slides-component-023] plan: build が送るもの（buildPlan）と、画面での修正・コメント（あれば build は止まる）。Google には書かない。
 * rebuild は作り直す・作るページ、frozen は中身が変わったが選んでいないので前のまま残すページ（番号はデッキの何枚目）。戻りは CLI が標準出力に書く JSON の中身。 */
export async function cmdPlan(
  pid: string,
  deck: BuildDeck,
  tools: DeckTheme,
  theme: Theme | null,
  only: Set<string> | null,
  p?: any,
  o: { ignoredCommentIds?: ReadonlySet<string>; client?: GoogleClient } = {},
) {
  const client = o.client ?? defaultGoogleClient;
  const [screen, last] = await Promise.all([guard(pid, () => revision(pid, client), STAMP, GUARD_SRC, { stop: false, ignoredCommentIds: o.ignoredCommentIds, client }).then((s) => s ?? []), lastComposer(pid, client)]);
  const want = deck.composer ?? "default";
  const force = composerChange(last, want, { force: true, only: false });
  if (force && only !== null) {
    try { composerChange(last, want, { force: true, only: true }); }
    catch (e) { if (e instanceof KumuError) screen.push(e.message); else throw e; }
  }
  const x = await buildPlan(pid, deck, tools, { force, theme, only: force ? null : only, p, client });
  return { presentationId: pid, ...(last === want ? {} : { composer: { from: last, to: want } }), theme: [...x.themed, ...(x.numbered.length ? ["ページ番号の位置"] : [])], rebuild: x.rebuilt, frozen: deck.slides.flatMap((s, k) => (x.frozen.has(s) ? [k + 1] : [])),
    kept: Object.keys(x.keep).length - x.frozen.size, remove: x.old.length, moves: x.moves.length, notes: await notesChanged(pid, deck, client), screen };
}
