// JSON のページのファイルを読んで、ページごとに Deck を呼ぶ。
import type { DeckReferenceMeta } from "@kumu/core/references";
import { validateSuppressions, type Suppression } from "@kumu/core/suppress";
import { SLIDES_RULES } from "../lint-rules.ts";
import { loadReferences, resolveReferences, unusedReferences, type ReferenceContext } from "./references.ts";
import { pathBasename as basename } from "@kumu/core/fs";
import { KumuError } from "@kumu/core/errors";
import { attachOrigins, childOrigin, cloneWithOrigins, getOrigin, setOrigin, type SourceOrigin } from "@kumu/core/origin";
import { codePoints, roundHalfEven } from "@kumu/core/py";
import { showValue } from "@kumu/core/schema";
import type { Part, Parts } from "@kumu/core/text";
import { API_VERSION, GAP_BODY, KINDS, onGround, ROLE, MUTED } from "../consts.ts";
import { badgeBoxes, BUILTIN, kickerCornerBoxes, LEAD_GAP, PAGE_H, footerFrames, pageLayoutOf, snap, type Area, type BadgePlacement, type Body, type KickerSpec, type LayoutDefs, type PageLayout } from "../layouts.ts";
import { bandH } from "../measure.ts";
import { checkNoEmphasis, specColor, specMd, specPlain } from "./md.ts";
import { SpecPage, type SpecEnv } from "./page.ts";
import { draw, type DrawCall, type DrawTarget } from "./draw.ts";
import { resolveElementBadges } from "./elements/badge.ts";
import { connectArrows } from "./elements/arrow.ts";
import { placeItems } from "./elements/container.ts";
import { imageSrc } from "./elements/image.ts";
import { rectCross, type Rect } from "./geometry.ts";
import { JsonError, parseJson } from "./json.ts";
import { defaultFs, FileInputError, type FileIdentity, type VirtualFS } from "@kumu/core/fs";
import { BADGE, checkThemeSelection, DECK_THEME_KEYS, has, isDict, SPEC_DECK, SPEC_EL, SPEC_PAGE, specCheck, type Obj } from "./schema.ts";
import { expandBody, expandPage, Origins, resolveComposer, type Chapter, type ResolvedComposer } from "../composer.ts";

type CheckDeck = (deck: Obj, base: string, origin: SourceOrigin | undefined) => void;

const fixed = (x: number, n = 2): string => (Number.isFinite(x) ? roundHalfEven(x, n).toFixed(n) : String(x));
const showText = (v: unknown): string => (typeof v === "string" ? v : showValue(v));

export type SpecSources = Record<string, { json: Obj; element: boolean; file?: string }>;
export class SpecSourceError extends KumuError {
  readonly sources: SpecSources;
  constructor(error: KumuError, sources: SpecSources) {
    super(error.message, error.origin);
    this.sources = sources;
  }
}

/** 解いた形のページ。els のほかはページのメソッドに渡したキー（Deck の名前） */
export type ResolvedPage = { type: string; loc: string; els: DrawCall[]; [key: string]: unknown };

/** spec_page が Deck に求めるもの。部品のメソッドは引数を 1 つの dict で受ける（解いた形の els の call と同じ）。 */
export interface SpecDeck extends DrawTarget {
  slides: string[];
  /** パターンと背景画像を適用した、ページの文字色を選ぶ地 */
  pageBackgrounds: Record<string, string | null>;
  /** JSON のページのファイル名（拡張子なし）→ ページの ID */
  pageNames: Record<string, string>;
  /** 最後に戻った部品の、矢印をつなぐ図形の ID */
  anchor: string | null;
  /** 今の位置（groupSince に渡す） */
  mark(sid: string): number;
  /** mark のあとに作った要素を 1 つのグループにする */
  groupSince(sid: string, m: number): unknown;
  /** mark のあとに作った要素を、ページのいちばん下に送る */
  toBack(sid: string, m: number): void;
  /** 解いた形 */
  resolved: ResolvedPage[];
  /** ページの ID → (部品の場所, 文字) */
  /** spec が読んだファイル（ページの JSON と、code の src） */
  readFiles: string[];
  /** ページの ID → そのページを書いた JSON のファイル */
  pageFiles: Record<string, string>;
  /** spotlight のページの ID → 元のページ・要素のファイル */
  pageBases: Record<string, string>;
  /** ページに描いた文字の四角（部品の中の文字も含む） */
  textBounds: Record<string, Rect[]>;
  /** ページごとの展開前の JSON。同じ表示名の参照も別の入力として保つ */
  specSources?: Record<string, SpecSources>;
  /** 組んでいる部品の場所（Deck が作った図形の ID に結びつける） */
  at?: string | null;
  /** 組んでいるページ・部品の構造化 AST 由来（SceneBuilder が SceneNode.origin に付与する） */
  currentOrigin?: SourceOrigin;
  /** 組み込みとテーマを合わせた版面とフッター */
  layoutDefs: LayoutDefs;
  /** ページの ID → 版面の名前 */
  pageLayouts: Record<string, string>;
  warn(msg: string, where?: string | null, page?: number, origin?: SourceOrigin): void;
  page(kw: { title: string; lead?: string; kicker?: string | KickerSpec; pageLayout?: string; badgePlacement?: BadgePlacement }): string;
  cover(kw: { title: string; kicker: string; sub?: string; speaker?: string; variant?: number; badgePlacement?: BadgePlacement }): string;
  divider(kw: { num: string; title: string; sub?: string; variant?: number; badgePlacement?: BadgePlacement }): string;
  slide(kw: { bg?: string; foot?: boolean; pageLayout?: string; badgePlacement?: BadgePlacement }): string;
  band(sid: string, head: string, sub?: string | null, h?: number | null, shape?: "rectangle" | "round-rectangle"): unknown;
  /** 出典の行。足した先頭も含めた parts を返す */
  source(sid: string, parts: Parts): Part[];
  note(sid: string, text: string): void;
  /** holes（[x, y, w, h] in）のほかを半透明の黒で覆う */
  spotlight(sid: string, holes: [number, number, number, number][], els: DrawCall[]): void;
}

/** デッキ・ページから集めた理由付き suppress 項目（論理 ID。builtDeck が物理 ID へ写像する）。 */
export type DeckSuppressionItem = {
  readonly rule: string;
  readonly reason: string;
  readonly match?: string;
  readonly scope: "deck" | "page";
  /** 対象スライド ID（外側 deck は undefined = デッキ全体と全ページ） */
  readonly slideIds?: string[];
  /** page スコープで unused-suppress を結び付ける元ページのスライド ID */
  readonly ownerSlideId?: string;
  readonly ownerOrigin?: SourceOrigin;
  readonly where: string;
  readonly origin?: SourceOrigin;
};
type DeckSuppressScope = { readonly outer: boolean; readonly loc: string; readonly origin?: SourceOrigin; readonly items: Suppression[] };

/** spotlight のページで強調する部品の id と、それを書いた場所 */
export type Spot = { focus: string[]; separate: boolean; margin: number; text?: string; fontSize: number; loc: string; sources: SpecSources; origin?: SourceOrigin; suppress?: Suppression[]; baseSuppress?: { items: Suppression[]; loc: string; origin?: SourceOrigin } };
/** spotlight の穴の、部品からの余白の既定（in）。separate の穴どうしの間がこれより狭くなれば、両方を囲む 1 つの穴にする（細い覆いの帯は見づらい） */
const SPOT_PAD = 0.3, SPOT_MERGE = 0.3;
/** 穴（[左, 上, 右, 下] in）のうち、間が SPOT_MERGE より狭いものを、囲む 1 つの穴にまとめる */
export function mergeHoles(holes: number[][]): number[][] {
  const hs = holes.map((h) => [...h]);
  const near = (a: number[], b: number[]) => a[0]! < b[2]! + SPOT_MERGE && b[0]! < a[2]! + SPOT_MERGE && a[1]! < b[3]! + SPOT_MERGE && b[1]! < a[3]! + SPOT_MERGE;
  for (let i = 0; i < hs.length; i++)
    for (let j = i + 1; j < hs.length; j++)
      if (near(hs[i]!, hs[j]!)) {
        hs[i] = [0, 1, 2, 3].map((k) => (k < 2 ? Math.min : Math.max)(hs[i]![k]!, hs[j]![k]!));
        hs.splice(j, 1);
        i = -1; // 広げた穴は、前の i で見た穴にも近づきうる
        break;
      }
  return hs;
}
/** spotlight の文字の大きさの既定（pt）、最小の幅（in）、穴との間（in）、置ける上端（in）、
 * 覆いの下の文字にかぶってよい、行の左右の端の幅（in。字の幅の 1/4 まで。避けすぎると置く所がなくなる） */
const SPOT_TEXT_PT = 24, SPOT_TEXT_W = 4, SPOT_TEXT_GAP = 0.5, SPOT_TEXT_TOP = 0.3, SPOT_TEXT_END = 0.75;
/** spotlight の文字を、かぶった部品の先へずらすときの、部品との間（in）と、穴からの間の上限（in。これより離すと、どこを指す文字か分からなくなる） */
const SPOT_TEXT_CLEAR = 0.15, SPOT_TEXT_FAR = 2;
/** 覆いの下の文字に、縦にかぶってよい割合（spotlight の字の高さに対して）。真上に重ならなければ読めるので、端が少しかぶるのは許す */
const SPOT_TEXT_GRAZE = 1 / 3;
/** spec_files が出す (ページ, 画像のパスの起点, 場所, 名前, spotlight なら強調する部品, kind: "element" 単体か, 参照スコープ, 所属デッキの suppress スコープ)。読み込みだけで、composer の展開や色名変換は行わない */
export type SpecFile = [Obj, string, string, string | null, Spot?, boolean?, ReferenceContext?, DeckSuppressScope[]?];

const stem = (p: string): string => {
  const n = basename(p), i = n.lastIndexOf(".");
  return i > 0 && i < n.length - 1 ? n.slice(0, i) : n;
};

/** 読めないファイルの理由。 */
function osError(e: NodeJS.ErrnoException, path: string): string {
  const why: Record<string, string> = { ENOENT: "ファイルがない", EACCES: "読む権限がない", EISDIR: "フォルダでファイルではない" };
  return e.code && why[e.code] ? `${why[e.code]}: ${path}` : e.message;
}

/** Pass 1（Load）: src（ファイルのパス、dict、そのどちらかの並び）から (展開前のページ, 画像のパスの起点, 場所, 名前, spotlight, element か) を順に出す。composer は呼ばない。 */
export function* specFiles(src: unknown, base: string | null = null, where: string | null = null, file = false, read: string[] | null = null, source?: (loc: string, value: SpecSources[string]) => void, sourceFile?: string, fs: VirtualFS = defaultFs, opening: Set<string> = new Set(), checkDeck?: CheckDeck, references?: ReferenceContext, referenceScopes?: ReferenceContext[], suppressScopes: DeckSuppressScope[] = [], allSuppressScopes?: DeckSuppressScope[], wholeDeck = true): Generator<SpecFile> {
  base = base || fs.cwd();
  if (typeof src === "string") {
    const path = fs.isAbsolute(src) ? src : fs.join(base, src);
    const input = fs.textSource(path);
    where = where || src;
    let text: string;
    try {
      text = input.read();
    } catch (e) {
      throw new FileInputError(`${where}: 読めない（${osError(e as NodeJS.ErrnoException, path)}）`, sourceFile ?? input.file, where);
    }
    let o: unknown;
    try {
      o = parseJson(text);
    } catch (e) {
      if (e instanceof JsonError) throw new FileInputError(`${where}: 読めない（${e.message}）`, sourceFile ?? input.file, where);
      throw e;
    }
    attachOrigins(o, input.file);
    if (read !== null) read.push(path);
    yield* specFiles(o, fs.dirname(path), where, true, read, source, input.file, fs, opening, checkDeck, references, referenceScopes, suppressScopes, allSuppressScopes, wholeDeck);
    return;
  }
  where = where || "spec";
  if (Array.isArray(src) && !file) {
    if (!getOrigin(src)) attachOrigins(src);
    for (const [i, p] of src.entries()) yield* specFiles(p, base, typeof p === "string" ? null : `${where}[${i}]`, false, read, source, undefined, fs, opening, checkDeck, references, referenceScopes, suppressScopes, allSuppressScopes, false);
    return;
  }
  if (!isDict(src)) {
    const message = `${where}: ファイルの先頭は {"apiVersion": "${API_VERSION}", "kind": "deck"・"page"・"element", …}`;
    throw file ? new FileInputError(message, sourceFile ?? where, where) : new KumuError(message);
  }
  if (!getOrigin(src)) attachOrigins(src, sourceFile);
  const srcOrigin = getOrigin(src);
  source?.(where, { json: src, element: src.kind === "element" || (!has(src, "kind") && has(SPEC_EL, src.type)), file: sourceFile });
  let kind: unknown;
  if (file || has(src, "apiVersion") || has(src, "kind")) {
    const v = src.apiVersion ?? null;
    if (v !== API_VERSION)
      throw new KumuError(`${where}: ` + (v === null ? `apiVersion がない（頭に "apiVersion": "${API_VERSION}" を書く）`
        : `apiVersion ${showValue(v)} は読めない（kumu が読むのは ${API_VERSION}）`), srcOrigin);
    kind = src.kind ?? null;
    if (!(KINDS as readonly unknown[]).includes(kind)) throw new KumuError(`${where}: kind ${showValue(kind)} はない（${KINDS.join("・")}）`, srcOrigin);
  } else kind = has(src, "pages") ? "deck" : has(SPEC_EL, src.type) ? "element" : "page";
  const body: Obj = Object.fromEntries(Object.entries(src).filter(([k]) => k !== "apiVersion" && k !== "kind" && k !== "$schema"));
  if (srcOrigin) setOrigin(body, srcOrigin);
  if (kind === "page" && body.type === "spotlight") { // 元のページを展開前のまま保持し、Pass 2 で適切な章で展開する
    const at = `${where}（spotlight）`;
    specCheck(body, SPEC_PAGE.spotlight!, at, null, srcOrigin);
    const self = sourceFile ?? where; // 読んだファイルの絶対パス（dict で渡したページは場所）
    if (opening.has(self)) throw new KumuError(`${at}.base: ${body.base} をたどると、このページに戻る（覆う前の元のページを書く）`, srcOrigin ? childOrigin(srcOrigin, "base") : undefined);
    opening.add(self);
    let got: SpecFile[];
    try { got = [...specFiles(body.base, base, null, false, read, source, undefined, fs, opening, checkDeck, references, referenceScopes, suppressScopes)]; } finally { opening.delete(self); }
    const [p, b, w, , spot, element] = got[0]!;
    if (got.length === 1 && spot) throw new KumuError(`${at}.base: ${body.base} も spotlight のページ（覆う前の元のページを書く）`, srcOrigin ? childOrigin(srcOrigin, "base") : undefined);
    if (got.length !== 1 || w !== body.base) throw new KumuError(`${at}.base: ${body.base} はデッキのファイル（1 ページのファイルを書く）`, srcOrigin ? childOrigin(srcOrigin, "base") : undefined);
    const { speakerNotes: _, authorNotes: __, suppress: baseRawSuppress, ...page } = p; // ノートは元のページのものを引き継がない。suppress は元ページの参照として引き継ぐ
    const pOrigin = getOrigin(p);
    const baseSuppress = baseRawSuppress !== undefined ? { items: validateSuppressions(baseRawSuppress, SLIDES_RULES, `${w}.suppress`, pOrigin ? childOrigin(pOrigin, "suppress") : undefined), loc: w, origin: pOrigin } : undefined;
    const ownSuppress = has(body, "suppress") ? validateSuppressions(body.suppress, SLIDES_RULES, `${where}.suppress`, srcOrigin ? childOrigin(srcOrigin, "suppress") : undefined) : undefined;
    const merged = { ...page, ...(has(body, "speakerNotes") ? { speakerNotes: body.speakerNotes } : {}) };
    if (pOrigin) setOrigin(merged, pOrigin);
    yield [merged, b, w, file ? stem(where) : null, { focus: body.focus as string[], separate: body.separate === true, margin: body.margin ?? SPOT_PAD, text: body.text, fontSize: body.fontSize ?? SPOT_TEXT_PT, loc: at, sources: { [where]: { json: src, element: false, file: sourceFile } }, origin: srcOrigin, ...(ownSuppress ? { suppress: ownSuppress } : {}), ...(baseSuppress ? { baseSuppress } : {}) }, element, references, suppressScopes];
    return;
  }
  if (kind === "deck") {
    checkThemeSelection(body, `${where}（deck）`, srcOrigin);
    // コンパイル時のテーマは呼び出し元が解く。内側の読めないテーマは警告だけにする。
    const checked = checkDeck ? Object.fromEntries(Object.entries(body).filter(([k]) => !(DECK_THEME_KEYS as readonly string[]).includes(k))) : body;
    specCheck(checked, SPEC_DECK, `${where}（deck）`, null, srcOrigin);
    checkDeck?.(body, base, srcOrigin);
    const scope = loadReferences(body, base, fs, read, references);
    referenceScopes?.push(scope);
    const deckSupScope: DeckSuppressScope | null = has(body, "suppress")
      ? { outer: wholeDeck, loc: where, origin: srcOrigin, items: validateSuppressions(body.suppress, SLIDES_RULES, `${where}（deck）.suppress`, srcOrigin ? childOrigin(srcOrigin, "suppress") : undefined) }
      : null;
    if (deckSupScope) allSuppressScopes?.push(deckSupScope);
    const nextSupScopes = deckSupScope ? [...suppressScopes, deckSupScope] : suppressScopes;
    for (const p of body.pages as string[]) yield* specFiles(p, base, p, false, read, source, undefined, fs, opening, checkDeck, scope, referenceScopes, nextSupScopes, allSuppressScopes, false);
  } else if (kind === "theme")
    throw new KumuError(`${where}: テーマのファイルはページに並べない（deck.json の theme_file にパスを書くか、--theme-dir のフォルダから名前で選ぶ）`, srcOrigin);
  else if (kind === "element") {
    const wrapped = { type: "blank", body: [body] };
    if (srcOrigin) setOrigin(wrapped, srcOrigin);
    yield [wrapped, base, where, null, undefined, true, references, suppressScopes]; // 要素 1 つだけのファイルは、型のないページに置く
  } else yield [body, base, where, file ? stem(where) : null, undefined, false, references, suppressScopes];
}

/** 解いた形の部品の並び（els）を d に組む。矢印の link を、部品の場所からつなぎ先の ID に直す。
 * 印のあるカードは、card と、同じ場所に . を付けた続きの部品（.icon・.num・.image・.head・.text）を 1 つのグループにする。 */
export function drawEls(d: SpecDeck, sid: string, els: DrawCall[]): void {
  const made = new Map<string, string | null>(); // 部品の場所 → つなぎ先の ID
  let card: [string, number] | null = null; // 描いている印のあるカードの場所と、描き始めの位置
  for (const c of els) {
    if (card && !c.loc.startsWith(card[0] + ".")) {
      d.groupSince(sid, card[1]);
      card = null;
    }
    let call = c;
    if (c.call === "arrow" && c.link) {
      const [a, sa, z, sz] = c.link;
      // shortcut: つなぎ先を作らなかった部品の場所は undefined のまま渡る（今は SceneBuilder がそのまま使う）。両端の部品が必ず図形を作ると決めたら外す
      call = { ...c, link: [made.get(a) as string, sa, made.get(z) as string, sz] };
    }
    if (c.call === "card") card = [c.loc, d.mark(sid)];
    d.at = c.loc; // 図形の ID には元の JSON の場所を結ぶ（composer が書き換えた部品も、SpecPage が元の場所で書く）
    d.currentOrigin = getOrigin(c);
    d.anchor = null; // 矢印・表・画像はつなぎ先を入れないので、前の部品の値を残さない
    draw(d, sid, call);
    if (!made.has(c.loc)) made.set(c.loc, d.anchor);
  }
  d.currentOrigin = undefined;
  if (card) d.groupSince(sid, card[1]);
}

/** ページのキーと、Deck のページのメソッドの引数が違うもの */
const PAGE_ARGS: Record<string, string> = { subtitle: "sub", backgroundColor: "bg", footer: "foot" };

type PreparedContent = { items: Obj[]; origins: Origins };
type PrepareContent = (items: unknown[], where: string, chapter: Chapter | null) => PreparedContent;

/** 1 ページを解いて d に組み、ページの ID を返す。 */
export function specPage(d: SpecDeck, p: unknown, base: string, loc: string, name: string | null = null, composer: { origins: Origins; quiet: ReadonlySet<string> } | null = null, prepareContent: PrepareContent | undefined, spot: Spot | undefined, chapter: Chapter | null, env: SpecEnv, sourceParts?: Part[]): string {
  const pageOrigin = getOrigin(p);
  const pageAt = (...keys: (string | number)[]) => keys.reduce<SourceOrigin | undefined>((o, k) => o && childOrigin(o, k), pageOrigin);
  const kind = isDict(p) ? (has(p, "type") ? p.type : "page") : null;
  if (!has(SPEC_PAGE, kind)) throw new KumuError(`${loc}: type「${showText(kind)}」はない（ページは ${Object.keys(SPEC_PAGE).join("・")}、部品は ${Object.keys(SPEC_EL).join("・")}）`, pageOrigin ? childOrigin(pageOrigin, "type") : undefined);
  specCheck(p, SPEC_PAGE[kind]!, `${loc}（${kind}）`, null, pageOrigin);
  for (const k of ["title", "kicker", "lead", "subtitle", "takeaway", "speaker", "num"] as const) {
    const v = p[k], at = `${loc}（${kind}）.${k}`;
    if (typeof v === "string") checkNoEmphasis(v, at, pageAt(k));
    else if (isDict(v)) {
      for (const key of ["text", "subtitle", "num"] as const)
        if (typeof v[key] === "string") checkNoEmphasis(v[key], `${at}.${key}`, pageAt(k, key));
    }
  }
  const kw: Obj = Object.fromEntries(Object.entries(p).filter(([k]) => !["type", "body", "takeaway", "source", "factIds", "speakerNotes", "authorNotes", "suppress", "areas"].includes(k))
    .map(([k, v]) => [PAGE_ARGS[k] ?? k, k === "backgroundColor" ? specColor(v) : v]));
  const badges = (p.badges ?? []) as Obj[];
  badges.forEach((b, i) => {
    const at = `${loc}（${kind}）.badges[${i}]`;
    const bOrigin = getOrigin(b) ?? (pageOrigin ? childOrigin(childOrigin(pageOrigin, "badges"), i) : undefined);
    specCheck(b, BADGE, at, null, bOrigin);
    if (!b.text.trim() || /[\n\v]/.test(b.text) || specPlain(specMd(b.text, MUTED, at)) !== b.text)
      throw new KumuError(`${at}.text: 札の文字は記法なしの 1 行で書く（改行・<br>・**・リンク・\\ は書けない）: ${showValue(b.text)}`, bOrigin ? childOrigin(bOrigin, "text") : undefined);
  });
  // 文字の色は地の色から決める（地がなければ、Deck がページの地の明るさで枠線の札にする）
  if (badges.length) kw.badges = badges.map((b) => ({ text: b.text, ...(b.backgroundColor ? { fill: specColor(b.backgroundColor), color: specColor(onGround(b.backgroundColor)[0]) } : {}) }));
  const paged = kind === "page" || kind === "blank";
  if (paged) pageLayoutOf(d.layoutDefs, p.pageLayout, loc); // ない版面・本文のページに使えない版面なら、場所を付けて止める
  const sp = new SpecPage(base, p.backgroundColor ?? null, env);
  const origins = sp.origins;
  if (composer) origins.push(composer.origins);
  if (composer) sp.quiet = composer.quiet;
  if (p.background) { // 画像は部品の image の src と同じ書き方
    const { overlay, src, ...rest } = p.background;
    kw.background = { ...rest, image: imageSrc(sp, { src }, `${loc}.background`), ...(overlay ? { overlay: { ...overlay, color: specColor(overlay.color) } } : {}) };
  }
  d.at = loc;
  d.currentOrigin = pageOrigin;
  const sid = (d[(kind === "blank" ? "slide" : kind) as "page"] as (kw: Obj) => string).call(d, kw);
  d.currentOrigin = undefined;
  const ground = d.pageBackgrounds[sid];
  sp.bg = ground == null ? null : Object.keys(ROLE).find((k) => ROLE[k] === ground) ?? ground;
  const lay: PageLayout = d.layoutDefs.pageLayouts[d.pageLayouts[sid] ?? "page"] ?? BUILTIN.page!;
  if (name) {
    if (has(d.pageNames, name)) throw new KumuError(`${loc}: ページの名前「${name}」が 2 つある（ファイル名をページの名前にする。同じファイルを 2 回並べない）`, pageOrigin);
    d.pageNames[name] = sid;
  }
  const band = p.takeaway ?? null;
  const b: Obj | null = typeof band === "string" ? { text: band } : band;
  const body = lay.body ?? BUILTIN.page!.body!, srcY = (lay.source ?? BUILTIN.page!.source!).y;
  const hasSource = sourceParts ? sourceParts.length > 0 : !!p.source;
  const srcLimit = hasSource ? srcY - 0.08 : Infinity;
  const bandLimit = band ? body.bottom - bandH(b!.text, b!.subtitle ?? null, body.w, env.theme.metrics) - 0.2 : Infinity;
  const limit = Math.min(body.bottom, srcLimit, bandLimit);
  // 組み込みの本文の下端と出典の行は同じ高さなので、既存の警告の文を残す
  const edge = limit === bandLimit ? "結論バンド" : limit === srcLimit || Math.abs(limit - (srcY - 0.08)) <= 0.005 ? "出典の行" : "版面の本文の下端";
  [sp.body, sp.room] = [`${loc}.body`, limit];
  const areaBottoms = placeAreas(sp, p, lay, d.pageLayouts[sid] ?? "page", d.layoutDefs, kind, loc, prepareContent, origins, chapter, env);
  const bottom = placeItems(sp, p.body ?? [], body.x, p.lead ? snap(body.y + LEAD_GAP) : body.y, body.w, GAP_BODY, `${loc}.body`);
  sp.loneText();
  const chrome: Rect[] = [...(d.textBounds[sid] ?? [])];
  if (badges.length) chrome.push(...badgeBoxes(d.layoutDefs.badgeSlot, badges.map((b) => b.text), `${loc}.badges`, (p.badgePlacement ?? "slot") as BadgePlacement, env.theme.metrics));
  if (kind !== "blank" || p.footer !== false) chrome.push(...Object.values(footerFrames(d.layoutDefs.footer)));
  if (p.source) chrome.push([body.x, srcY, body.w, 0.3]);
  if (band) chrome.push([body.x, bandLimit + 0.2, body.w, body.bottom - bandLimit - 0.2]);
  resolveElementBadges(sp, chrome);
  connectArrows(sp);
  sp.tangles();
  for (const w of origins.flatMap((o) => o.warns)) d.warn(w.message, null, undefined, w.origin); // expand の ctx.warn は、元の場所を付けてある
  for (const w of sp.warns) d.warn(w.message, null, undefined, w.origin); // 場所は警告が持つ。ページの位置で上書きしない
  const m = d.mark(sid);
  drawEls(d, sid, sp.out);
  if (!paged && Object.keys(areaBottoms).length) d.toBack(sid, m); // 表紙と扉の領域の部品（テーマの既定の中身も）は、タイトルより下（背景はさらに下）
  if (band) {
    d.at = `${loc}.takeaway`;
    d.currentOrigin = pageOrigin ? childOrigin(pageOrigin, "takeaway") : undefined;
    d.band(sid, b!.text, b!.subtitle ?? null, null, b!.shape);
    d.currentOrigin = undefined;
  }
  const badgePlacement = (p.badgePlacement ?? "slot") as BadgePlacement;
  if (badges.length) { // 札は本文の外に置くので、版面の領域や blank の部品が届けば知らせる
    const rs = badgeBoxes(d.layoutDefs.badgeSlot, badges.map((b) => b.text), `${loc}.badges`, badgePlacement, env.theme.metrics);
    for (const [, l, r] of sp.placed) {
      const i = rs.findIndex((b) => rectCross(b, r));
      if (i >= 0) d.warn(`右上の札（${loc}.badges[${i}]）が ${l} に重なる。部品を下げるか、札を外す`, `${loc}.badges[${i}]`, undefined, pageAt("badges", i));
    }
  }
  if (kind === "page" && isDict(p.kicker) && p.kicker.placement === "corner") {
    const tab = kickerCornerBoxes(p.kicker, env.theme.metrics).all;
    for (const [, l, r] of sp.placed) {
      if (rectCross(tab, r)) d.warn(`左上のキッカーのタブ（${loc}.kicker）が ${l} に重なる。部品を下げるか、kicker.placement を title にする`, `${loc}.kicker`, undefined, pageAt("kicker"));
    }
  }
  if (p.body?.length && bottom > limit + 0.01)
    d.warn(`本文が${edge}に重なる見込み（${loc}.body の下端 ${fixed(bottom)} in > ${fixed(limit)} in）。中身を減らすか、ページを分ける`, `${loc}.body`, undefined, pageAt("body"));
  for (const [n, [bot, a]] of Object.entries(areaBottoms))
    if (bot > a.y + a.h + 0.01) d.warn(`領域 ${n} の中身が、領域の下端を越える見込み（${loc}.areas.${n} の下端 ${fixed(bot)} in > ${fixed(a.y + a.h)} in）。中身を減らすか、版面の領域を広げる`, `${loc}.areas.${n}`, undefined, pageAt("areas", n));
  const src = p.source;
  if (hasSource) {
    d.at = `${loc}.source`;
    d.currentOrigin = pageOrigin ? childOrigin(pageOrigin, "source") : undefined;
    d.source(sid, sourceParts ?? specMd(src, MUTED, `${loc}.source`)); // 足した先頭も含める
    d.currentOrigin = undefined;
  }
  if (spot) { // タイトル・結論の帯・出典も覆うので、ページの最後に描く
    const rects = spot.focus.map((id, i) => {
      const r = sp.ids.get(id);
      if (!r) throw new KumuError(`${spot.loc}.focus[${i}]: id「${showText(id)}」の部品が ${loc} にない（あるもの: ${[...sp.ids.keys()].join("・") || "なし。強調する部品に id を書く"}）`, spot.origin ? childOrigin(childOrigin(spot.origin, "focus"), i) : undefined);
      const focusedLoc = sp.idLoc.get(id)!;
      const attached = sp.badges.filter((b) => b.loc === focusedLoc || b.loc.startsWith(`${focusedLoc}.`))
        .map((b) => sp.badgeRects.find(([l]) => l === `${b.loc}.badge`)![2]);
      const rs = [r, ...attached];
      return [Math.min(...rs.map((a) => a[0])), Math.min(...rs.map((a) => a[1])),
        Math.max(...rs.map((a) => a[0] + a[2])), Math.max(...rs.map((a) => a[1] + a[3]))];
    });
    const m = spot.margin; // 枠の線と角丸を切らない
    const grown = (spot.separate ? rects : [[0, 1, 2, 3].map((k) => (k < 2 ? Math.min : Math.max)(...rects.map((r) => r[k]!)))])
      .map((r) => [r[0]! - m, r[1]! - m, r[2]! + m, r[3]! + m]);
    const holes = mergeHoles(grown).map(([x0, y0, x1, y1]): [number, number, number, number] => [x0!, y0!, x1! - x0!, y1! - y0!]);
    d.at = spot.loc;
    const footer = footerFrames(d.layoutDefs.footer);
    // フッターは finish で描く。先頭のページにはページ番号を描かない。
    const inks = [...(d.textBounds[sid] ?? []), ...(p.footer === false ? [] : [footer.copyright, ...(sid === d.slides[0] ? [] : [footer.pageNumber])])];
    d.spotlight(sid, holes, spot.text ? spotText(spot, holes, base, body, kind === "page", d, sp, inks, env) : []);
  }
  d.at = null;
  if (p.speakerNotes) d.note(sid, p.speakerNotes);
  d.readFiles.push(...sp.read);
  // 解いた形は Deck の名前で持つ
  const deckBand = typeof band === "string" ? band : band && { text: b!.text, ...(has(b!, "subtitle") ? { sub: b!.subtitle } : {}), ...(has(b!, "shape") ? { shape: b!.shape } : {}) };
  d.resolved.push({ type: kind === "blank" ? "slide" : kind, loc, ...kw, els: sp.out, ...(band ? { band: deckBand } : {}), ...(has(p, "source") ? { source: p.source } : {}),
    ...(has(p, "speakerNotes") ? { speakerNotes: p.speakerNotes } : {}) });
  return sid;
}

/** spotlight の文字を、覆いの上の濃い地の太字として、穴を囲む四角の左右の中央にそろえ、穴から SPOT_TEXT_GAP 下に置く（下のほうが読みやすい）。
 * 字の幅から左右の端（SPOT_TEXT_END）を除いた所が覆いの下の文字に、字の高さの SPOT_TEXT_GRAZE より深くかぶれば、かぶった部品の下へずらす。穴から SPOT_TEXT_FAR を越えるか
 * ページの下に入らなければ、同じ決まりで穴の上を探す。どちらにも置けなければ、穴のすぐ下に置いて警告する。戻りは解いた形の部品。 */
function spotText(spot: Spot, holes: [number, number, number, number][], base: string, body: Body, titled: boolean, d: SpecDeck, sp: SpecPage, fields: Rect[], env: SpecEnv): DrawCall[] {
  const loc = `${spot.loc}.text`, text = spot.text!;
  const textOrigin = spot.origin ? childOrigin(spot.origin, "text") : undefined;
  const [x0, y0, x1, y1] = [0, 1, 2, 3].map((k) => (k < 2 ? Math.min : Math.max)(...holes.map((r) => (k < 2 ? r[k]! : r[k - 2]! + r[k]!))));
  // 枠は穴の左右の中央を中心に、本文の幅に収まるいちばん広い幅にする（中央寄せなので行は穴の中央にそろい、無用に折り返さない）。
  // 穴が端に寄って広く取れなければ、穴の幅（SPOT_TEXT_W より狭ければ SPOT_TEXT_W）にして本文の内へ寄せる
  const cx = (x0! + x1!) / 2, w = Math.min(Math.max(2 * Math.min(cx - body.x, body.x + body.w - cx), x1! - x0!, SPOT_TEXT_W), body.w), x = Math.min(Math.max(cx - w / 2, body.x), body.x + body.w - w);
  const inks: Rect[] = [...fields, ...(titled ? [[body.x, 0, body.w, body.y] as Rect] : [])]; // 見出しとリードの段
  /** 渡す y を y にした文字。ink は字の四角、hits は字の中ほどがかぶる部品 */
  const put = (y: number) => {
    const q = new SpecPage(base, "INVERSE", env); // 覆いは黒なので、塗りのない文字を濃い地の色にする
    const item: Obj = { type: "text", text, fontSize: spot.fontSize, bold: true, align: "center" };
    if (textOrigin) setOrigin(item, textOrigin);
    placeItems(q, [item], x, y, w, GAP_BODY, loc);
    const ink = q.solids()[0]?.[2];
    if (!ink) throw new KumuError(`${loc}: 表示する文字がない（箇条書きの印や記法だけでなく、説明の文字を書く）`, textOrigin);
    const end = Math.min(SPOT_TEXT_END, ink[2] / 4);
    const graze = (r: Rect) => Math.min(ink[1] + ink[3], r[1] + r[3]) - Math.max(ink[1], r[1]) <= ink[3] * SPOT_TEXT_GRAZE;
    return { q, ink, hits: inks.filter((r) => rectCross([ink[0] + end, ink[1], ink[2] - 2 * end, ink[3]], r) && !graze(r)) };
  };
  const [, shift, , ih] = put(0).ink; // 渡す y から字の上端までと、字の高さ
  /** 字の上端を、穴の下（down）か上から SPOT_TEXT_GAP の所に置き、かぶった部品の先へずらしていく。置けなければ null */
  const search = (down: boolean) => {
    for (let top = down ? y1! + SPOT_TEXT_GAP : y0! - SPOT_TEXT_GAP - ih; ;) {
      if (top < SPOT_TEXT_TOP || top + ih > PAGE_H - SPOT_TEXT_TOP || (down ? top - y1! : y0! - top - ih) > SPOT_TEXT_FAR) return null;
      const c = put(top - shift);
      if (!c.hits.length) return c;
      top = down ? Math.max(...c.hits.map((r) => r[1] + r[3])) + SPOT_TEXT_CLEAR : Math.min(...c.hits.map((r) => r[1])) - SPOT_TEXT_CLEAR - ih;
    }
  };
  let best = search(true) ?? search(false);
  if (!best) {
    best = put(y1! + SPOT_TEXT_GAP - shift);
    d.warn(`spotlight の文字を、覆いの下の文字にかぶらずに置ける所が、穴の上下 ${SPOT_TEXT_FAR} in の内にない（${loc}）。穴のすぐ下に置いた。文字を短くするか、fontSize を下げるか、focus の部品を変える`, loc, undefined, textOrigin);
  }
  for (const m of best.q.warns) d.warn(m.message.replaceAll(`${loc}[0]`, loc), loc, undefined, textOrigin);
  return best.q.out.map((e) => {
    const out = { ...e, loc };
    if (textOrigin) setOrigin(out, textOrigin);
    return out;
  }); // 合成した配列の [0] は元の text にはない
}

/** ページの areas を、選んだ版面の領域ごとに、本文と同じ決まりで左上から積む。ページが書かない領域は、テーマに書いた既定の中身（content）を積む。
 * 戻りは領域の名前 → [中身の下端, 領域]。領域の中の画像で w・h を書かなければ、領域の大きさにする（縦横の比は要らない）。 */
function placeAreas(sp: SpecPage, p: Obj, lay: PageLayout, layName: string, defs: LayoutDefs, kind: string, loc: string, prepareContent: PrepareContent | undefined, origins: Origins[], chapter: Chapter | null, env: SpecEnv): Record<string, [number, Area]> {
  const out: Record<string, [number, Area]> = {};
  const have = Object.keys(lay.areas);
  const name = (p.pageLayout as string | undefined) ?? (kind === "page" || kind === "blank" ? "page" : kind === "cover" ? "表紙のパターンの版面" : "扉のパターンの版面");
  const fill = (items: Obj[], a: Area) => items.map((e) => {
    if (!(isDict(e) && e.type === "image" && !has(e, "w") && !has(e, "h"))) return e;
    const sized = { ...e, h: a.h }, o = getOrigin(e);
    if (o) setOrigin(sized, o);
    return sized;
  });
  for (const [n, items] of Object.entries((p.areas ?? {}) as Record<string, Obj[]>)) {
    const a = lay.areas[n];
    if (!a) throw new KumuError(`${loc}.areas.${n}: 版面（${name}）に領域 ${n} がない（${have.length ? `ある領域: ${have.join("・")}` : "この版面に領域はない。テーマの pageLayouts で areas を書くか、image-left などの版面を選ぶ"}）`, getOrigin(p.areas) && childOrigin(getOrigin(p.areas)!, n));
    out[n] = [placeItems(sp, fill(items, a), a.x, a.y, a.w, GAP_BODY, `${loc}.areas.${n}`), a];
  }
  const file = defs.themeFile, base = sp.base;
  for (const [n, a] of Object.entries(lay.areas)) {
    if (!a.content || has(p.areas ?? {}, n)) continue;
    // 継承した領域は元の Area を共有する。展開と参照位置も、選んだ版面でなく定義した版面に結ぶ。
    const owner = defs.pageLayouts[lay.extends]?.areas[n] === a ? lay.extends : layName;
    const area = `${defs.themeLabel ?? `${file ?? "デッキのテーマ"}（theme）`}.pageLayouts.${owner === "section" ? "divider" : owner}.areas.${n}`;
    const where = `${area}.content`;
    const prepared = prepareContent?.(a.content, area, chapter);
    if (prepared) origins.push(prepared.origins);
    sp.base = defs.themeBaseDir !== undefined ? defs.themeBaseDir : file ? env.fs.dirname(file) : null; // 目印由来だけ起点がなく、手元の画像は読めない
    try {
      out[n] = [placeItems(sp, fill(cloneWithOrigins(prepared?.items ?? a.content) as Obj[], a), a.x, a.y, a.w, GAP_BODY, where), a];
    } finally { sp.base = base; }
  }
  return out;
}

/** Pass 1（Load）→ Pass 2（Compose）。元の入力・書き換えたページ・章・場所の対応を組版へ渡す。 */
export function prepareSpec(src: unknown, composer: ResolvedComposer = resolveComposer(undefined), env: SpecEnv, checkDeck?: CheckDeck): ((d: SpecDeck) => string[]) & { referenceMeta: DeckReferenceMeta; suppressions: DeckSuppressionItem[] } {
  if (typeof src !== "string") {
    src = cloneWithOrigins(src);
    attachOrigins(src);
  }
  const referenceScopes: ReferenceContext[] = [];
  const allSuppressScopes: DeckSuppressScope[] = [];
  const rawPages: { spec: SpecFile; sources: SpecSources; file?: string; base?: string; identity?: FileIdentity; baseIdentity?: FileIdentity }[] = [];
  // 同じ版面と同じ章の別ページで expand を繰り返さず、テーマの目印の値は変えない。
  const content = new Map<string, PreparedContent>();
  const prepareContent: PrepareContent = (items, where, chapter) => {
    const key = `${where}\0${chapter ? `${chapter.num}\0${chapter.title}` : ""}`;
    if (!content.has(key)) {
      const r = expandBody({ content: cloneWithOrigins(items) }, where, false, composer, chapter, env.theme);
      content.set(key, { items: r.body.content, origins: r.origins });
    }
    return content.get(key)!;
  };
  const readFiles: string[] = [];
  let sources: SpecSources = {};
  let origins: Origins | null = null;
  const rethrow = (e: unknown): never => {
    if (e instanceof FileInputError) throw e;
    if (e instanceof KumuError) throw new SpecSourceError(e, sources);
    throw e;
  };
  // Pass 1（Load）: JSON の読み込みと参照解決のみ（composer は呼ばない）
  try {
    for (const spec of specFiles(src, null, null, false, readFiles, (loc, value) => { sources = { [loc]: value }; origins = null; }, undefined, env.fs, new Set(), checkDeck, undefined, referenceScopes, [], allSuppressScopes)) {
      const spot = spec[4], contentFile = sources[spec[2]]?.file;
      const file = spot ? Object.values(spot.sources)[0]?.file : contentFile;
      rawPages.push({ spec, sources: { ...sources, ...spot?.sources }, file, base: spot ? contentFile : undefined,
        identity: !spot && file ? env.fs.identity(file) : undefined,
        baseIdentity: spot && contentFile ? env.fs.identity(contentFile) : undefined });
    }
  } catch (e) { rethrow(e); }

  // Pass 2（Compose）: デッキ全体の章進行を確定してから、各ページに composer と色名変換を適用する
  let currentChapter: Chapter | null = null;
  const chapterByEntry = new Map<string, Chapter | null>();
  const chapterByTarget = new Map<string, Chapter | null>();
  const chapters: (Chapter | null)[] = rawPages.map((raw) => {
    const [p, , , , spot, element] = raw.spec;
    if (spot) return null; // spotlight は元ページの章をあとで引く
    if (!element && isDict(p) && p.type === "divider" && typeof p.num === "string" && typeof p.title === "string") {
      currentChapter = Object.freeze({ num: p.num, title: p.title });
    }
    if (raw.identity) {
      chapterByEntry.set(raw.identity.entry, currentChapter);
      if (!chapterByTarget.has(raw.identity.target)) chapterByTarget.set(raw.identity.target, currentChapter);
    }
    return currentChapter;
  });
  rawPages.forEach((raw, i) => {
    if (raw.baseIdentity) {
      const { entry, target } = raw.baseIdentity;
      chapters[i] = chapterByEntry.has(entry) ? chapterByEntry.get(entry)! : chapterByTarget.get(target) ?? null;
    }
  });

  const pages: { spec: SpecFile; sources: SpecSources; origins: Origins | null; file?: string; base?: string; identity?: FileIdentity; baseIdentity?: FileIdentity; chapter: Chapter | null }[] = [];
  for (let i = 0; i < rawPages.length; i++) {
    const raw = rawPages[i]!, chapter = chapters[i] ?? null;
    const [p, baseDir, loc, name, spot, element, scope, supScopes] = raw.spec;
    sources = raw.sources;
    origins = null;
    try {
      let composed: Obj;
      if (element) {
        // kind: "element" 単体は page.expand を通さず、components.expand のみ通す
        const r = expandBody(p.body[0], loc, true, composer, chapter, env.theme);
        origins = r.origins.size || r.origins.warns.length ? r.origins : null;
        composed = { ...p, body: [r.body] };
        const pageOrigin = getOrigin(p);
        if (pageOrigin) setOrigin(composed, pageOrigin); // 要素だけのファイルのページは、そのファイルの頭を指す
      } else {
        const pageType = isDict(p) ? (has(p, "type") ? p.type : "page") : null;
        const known = pageType === "page" || pageType === "cover" || pageType === "divider" || pageType === "blank";
        const pageRes = known ? expandPage(p, loc, pageType, composer, chapter, env.theme) : { body: p, warns: [] };
        const bodyRes = expandBody(pageRes.body, loc, false, composer, chapter, env.theme);
        if (pageRes.warns.length) bodyRes.origins.warns.unshift(...pageRes.warns);
        origins = bodyRes.origins.size || bodyRes.origins.warns.length ? bodyRes.origins : null;
        composed = bodyRes.body;
      }
      pages.push({ spec: [composed, baseDir, loc, name, spot, element, scope, supScopes], sources: raw.sources, origins, file: raw.file, base: raw.base, identity: raw.identity, baseIdentity: raw.baseIdentity, chapter });
    } catch (e) { rethrow(e); }
  }

  const referenceMeta: DeckReferenceMeta = {};
  const suppressions: DeckSuppressionItem[] = [];
  return Object.assign((d: SpecDeck) => {
    const out: string[] = [], pageSources = d.specSources ??= {};
    const looks = new Map<string, Map<string, [number, string]>>(); // 札の文字 → 地の色 → (最初のページ, 場所)
    const scopeSlides = new Map<DeckSuppressScope, string[]>();
    const pageSuppressByEntry = new Map<string, { slideIds: string[] }[]>();
    const pageSuppressByTarget = new Map<string, { slideIds: string[] }[]>();
    const builtSuppressions: DeckSuppressionItem[] = [];
    const spotlights: { sid: string; spot: Spot; baseIdentity?: FileIdentity }[] = [];
    d.readFiles.push(...readFiles);
    for (const page of pages) {
      ({ sources, origins } = page);
      const [p, base, loc, name, spot, , scope, supScopes] = page.spec;
      try {
        // 組版は card の items などを内部形へ変えるので、準備した入力を保つ。
        const resolved = resolveReferences(p, scope);
        const sid = specPage(d, cloneWithOrigins(p), base, loc, name, origins ? { origins, quiet: composer.quiet } : composer.quiet.size ? { origins: new Origins(), quiet: composer.quiet } : null, prepareContent, spot, page.chapter, env, resolved.parts);
        if (resolved.meta) referenceMeta[sid] = resolved.meta;
        for (const w of resolved.warnings) d.warn(w.message, null, undefined, w.origin);
        pageSources[sid] = sources;
        out.push(sid);
        if (page.file) d.pageFiles[sid] = page.file;
        if (page.base) d.pageBases[sid] = page.base;
        for (const sc of supScopes ?? []) {
          const list = scopeSlides.get(sc) ?? [];
          list.push(sid);
          scopeSlides.set(sc, list);
        }
        if (spot) {
          spotlights.push({ sid, spot, baseIdentity: page.baseIdentity });
        } else if (isDict(p) && has(p, "suppress")) {
          const pageOrigin = getOrigin(p);
          const validated = validateSuppressions(p.suppress, SLIDES_RULES, `${loc}.suppress`, pageOrigin ? childOrigin(pageOrigin, "suppress") : undefined);
          const shared: { slideIds: string[] }[] = [];
          validated.forEach((s, idx) => {
            const slideIds = [sid];
            const entry = { ...s, scope: "page" as const, slideIds, ownerSlideId: sid, where: `${loc}.suppress[${idx}]`, origin: pageOrigin ? childOrigin(childOrigin(pageOrigin, "suppress"), idx) : undefined };
            builtSuppressions.push(entry);
            shared.push(entry);
          });
          if (page.identity && shared.length) {
            pageSuppressByEntry.set(page.identity.entry, shared);
            if (!pageSuppressByTarget.has(page.identity.target)) pageSuppressByTarget.set(page.identity.target, shared);
          }
        }
        ((isDict(p) && Array.isArray(p.badges) ? p.badges : []) as Obj[]).forEach((b, i) => {
          const m = looks.get(b.text) ?? looks.set(b.text, new Map()).get(b.text)!, c = b.backgroundColor ? b.backgroundColor : "枠線だけ";
          if (!m.has(c)) m.set(c, [d.slides.indexOf(sid) + 1, `${loc}.badges[${i}]`]);
        });
      } catch (e) { rethrow(e); }
    }
    // spotlight は元ページの suppress を引き継ぎ（同じファイルがデッキにあれば共有、単独なら spotlight に紐付ける）、自身の suppress も足す
    for (const { sid, spot, baseIdentity } of spotlights) {
      const inherited = baseIdentity ? (pageSuppressByEntry.get(baseIdentity.entry) ?? pageSuppressByTarget.get(baseIdentity.target)) : undefined;
      if (inherited) {
        for (const e of inherited) e.slideIds.push(sid);
      } else if (spot.baseSuppress) {
        const { items, loc, origin } = spot.baseSuppress;
        const shared = items.map((s, idx): DeckSuppressionItem & { slideIds: string[] } => ({ ...s, scope: "page", slideIds: [sid], ownerSlideId: sid, where: `${loc}.suppress[${idx}]`, origin: origin ? childOrigin(childOrigin(origin, "suppress"), idx) : undefined }));
        builtSuppressions.push(...shared);
        if (baseIdentity) {
          pageSuppressByEntry.set(baseIdentity.entry, shared);
          pageSuppressByTarget.set(baseIdentity.target, shared);
        }
      }
      if (spot.suppress) {
        spot.suppress.forEach((s, idx) => builtSuppressions.push({ ...s, scope: "page", slideIds: [sid], ownerSlideId: sid, where: `${spot.loc}.suppress[${idx}]`, origin: spot.origin ? childOrigin(childOrigin(spot.origin, "suppress"), idx) : undefined }));
      }
    }
    const deckSuppressions: DeckSuppressionItem[] = [];
    for (const sc of allSuppressScopes) {
      sc.items.forEach((s, idx) => {
        deckSuppressions.push({
          ...s, scope: "deck",
          ...(sc.outer ? {} : { slideIds: scopeSlides.get(sc) ?? [] }),
          ownerOrigin: sc.origin,
          where: `${sc.loc}.suppress[${idx}]`,
          origin: sc.origin ? childOrigin(childOrigin(sc.origin, "suppress"), idx) : undefined,
        });
      });
    }
    suppressions.length = 0;
    // page スコープを先に並べることで、同じ規則がページとデッキ両方にあれば、より狭いページ側の理由が優先される
    suppressions.push(...builtSuppressions, ...deckSuppressions);
    for (const [text, m] of looks) if (m.size > 1) { // エージェントがページごとに札の色を考え直してばらつくのを防ぐ
      const seen = [...m].map(([c, [n]]) => `p${n}: ${c}`).join("、");
      d.warn(`札「${text}」の地の色がページによって違う（${seen}）。同じ札は同じ backgroundColor にそろえる`, [...m.values()][1]![1], [...m.values()][1]![0]);
    }
    for (const scope of referenceScopes) for (const w of unusedReferences(scope)) d.warn(w.message, null, 0, w.origin);
    return out;
  }, { referenceMeta, suppressions });
}

/** Deck.spec: JSON で書いたページを解いて組み、ページの ID の並びを返す。 */
export function specDeck(d: SpecDeck, src: unknown, composer: ResolvedComposer = resolveComposer(undefined), env: SpecEnv): string[] {
  return prepareSpec(src, composer, env)(d);
}
