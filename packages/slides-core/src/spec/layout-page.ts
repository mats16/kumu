import { pageStyles } from "../css/style.ts";
import { AUTHOR_FIELDS, type Author } from "@kumu/core/author";
import { KumuError } from "@kumu/core/errors";
import { childOrigin, cloneWithOrigins, getOrigin, setOrigin, type SourceOrigin } from "@kumu/core/origin";
import { roundHalfEven } from "@kumu/core/py";
import { showValue } from "@kumu/core/schema";
import type { Part, Parts } from "@kumu/core/text";
import { GAP_BODY } from "../layout/constants.ts";
import { onGround, ROLE, MUTED } from "@kumu/elements/palette";
import { badgeBoxes, kickerCornerBoxes, pageLayoutOf, type BadgePlacement, type KickerSpec, LEAD_GAP } from "../layout/page-layout.ts";
import { BUILTIN, PAGE_W, PAGE_H, footerFrames, snap, type Area, type Body, type LayoutDefs, type PageLayout } from "@kumu/elements/layouts";
import { bandH } from "../measure.ts";
import { checkNoEmphasis, specColor, specMd, specPlain } from "@kumu/elements/spec/md";
import { ElementLayout, type SpecEnv } from "./element-layout.ts";
import { draw, type DrawCall, type DrawTarget } from "./draw.ts";
import { resolveElementBadges } from "./elements/badge.ts";
import { connectArrows } from "./elements/arrow.ts";
import { placeItems, stackGap } from "./elements/container.ts";
import { imageSrc } from "./elements/image.ts";
import { rectCross, type Rect } from "./geometry.ts";
import { BADGE, has, isDict, SPEC_EL, type Obj } from "@kumu/elements/spec/schema";
import { SPEC_PAGE, checkSlideSpec } from "./schema.ts";
import { Origins, type Chapter } from "@kumu/elements/composer";
import type { PageSource, Spot } from "./read-pages.ts";

const fixed = (x: number, n = 2): string => (Number.isFinite(x) ? roundHalfEven(x, n).toFixed(n) : String(x));
const showText = (v: unknown): string => (typeof v === "string" ? v : showValue(v));

/** 解いた形のページ。els のほかはページのメソッドに渡したキー（Deck の名前） */
export type ResolvedPage = { type: string; loc: string; els: DrawCall[]; [key: string]: unknown };

/** layoutPage が Deck に求めるもの。部品のメソッドは引数を 1 つの dict で受ける（解いた形の els の call と同じ）。 */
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
  /** spec が読んだファイル（ページの JSON と、code の src） */
  readFiles: string[];
  /** ページごとの code.src と画像の検索先 */
  pageReads?: Record<string, string[]>;
  /** ページの ID → そのページを書いた JSON のファイル */
  pageFiles: Record<string, string>;
  /** spotlight のページの ID → 元のページ・要素のファイル */
  pageBases: Record<string, string>;
  /** ページに描いた文字の四角（部品の中の文字も含む） */
  textBounds: Record<string, Rect[]>;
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
  cover(kw: { title: string; kicker?: string; sub?: string; speaker?: Author; variant?: number; badgePlacement?: BadgePlacement }): string;
  divider(kw: { num: string; title: string; sub?: string; variant?: number; badgePlacement?: BadgePlacement }): string;
  slide(kw: { bg?: string; foot?: boolean; pageLayout?: string; badgePlacement?: BadgePlacement }): string;
  band(sid: string, head: string, sub?: string | null, h?: number | null, shape?: "rectangle" | "round-rectangle"): unknown;
  /** 出典の行。足した先頭も含めた parts を返す */
  source(sid: string, parts: Parts): Part[];
  note(sid: string, text: string): void;
  /** holes（[x, y, w, h] in）のほかを半透明の黒で覆う */
  spotlight(sid: string, holes: [number, number, number, number][], els: DrawCall[]): void;
}
/** spotlight の穴の、部品からの余白の既定（in）。separate の穴どうしの間がこれより狭くなれば、両方を囲む 1 つの穴にする（細い覆いの帯は見づらい） */
const SPOT_MERGE = 0.3;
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
/** spotlight の最小の幅（in）、穴との間（in）、置ける上端（in）、
 * 覆いの下の文字にかぶってよい、行の左右の端の幅（in。字の幅の 1/4 まで。避けすぎると置く所がなくなる） */
const SPOT_TEXT_W = 4, SPOT_TEXT_GAP = 0.5, SPOT_TEXT_TOP = 0.3, SPOT_TEXT_END = 0.75;
/** spotlight の文字を、かぶった部品の先へずらすときの、部品との間（in）と、穴からの間の上限（in。これより離すと、どこを指す文字か分からなくなる） */
const SPOT_TEXT_CLEAR = 0.15, SPOT_TEXT_FAR = 2;
/** 覆いの下の文字に、縦にかぶってよい割合（spotlight の字の高さに対して）。真上に重ならなければ読めるので、端が少しかぶるのは許す */
const SPOT_TEXT_GRAZE = 1 / 3;
/** 解いた形の部品の並び（els）を d に組む。矢印の link を、部品の場所からつなぎ先の ID に直す。
 * 印のあるカードは、card と、同じ場所に . を付けた続きの部品（.icon・.num・.image・.head・.text）を 1 つのグループにする。 */
export function drawElements(d: SpecDeck, sid: string, els: DrawCall[]): void {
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
    d.at = c.loc; // 図形の ID には元の JSON の場所を結ぶ（composer が書き換えた部品も、ElementLayout が元の場所で書く）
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

export type PreparedContent = { items: Obj[]; origins: Origins };
export type PrepareContent = (items: unknown[], where: string, chapter: Chapter | null) => PreparedContent;

/** 1 ページを解いて d に組み、ページの ID を返す。 */
export function layoutPage(d: SpecDeck, source: PageSource, chapter: Chapter | null, composer: { origins: Origins; quiet: ReadonlySet<string> } | null, prepareContent: PrepareContent, env: SpecEnv): string {
  const { baseDir: base, loc, name, spot } = source;
  const p = cloneWithOrigins(source.page);
  const pageOrigin = getOrigin(p);
  const pageAt = (...keys: (string | number)[]) => keys.reduce<SourceOrigin | undefined>((o, k) => o && childOrigin(o, k), pageOrigin);
  const kind = isDict(p) ? (has(p, "type") ? p.type : "page") : null;
  if (!has(SPEC_PAGE, kind)) throw new KumuError(`${loc}: unknown type "${showText(kind)}". Page types: ${Object.keys(SPEC_PAGE).join(", ")}. Element types: ${Object.keys(SPEC_EL).join(", ")}.`, pageOrigin ? childOrigin(pageOrigin, "type") : undefined);
  checkSlideSpec(p, SPEC_PAGE[kind]!, `${loc} (${kind})`, null, pageOrigin);
  for (const k of ["title", "kicker", "lead", "subtitle", "takeaway", "speaker", "num"] as const) {
    const v = p[k], at = `${loc} (${kind}).${k}`;
    if (typeof v === "string") checkNoEmphasis(v, at, pageAt(k));
    else if (isDict(v)) {
      for (const key of k === "speaker" ? AUTHOR_FIELDS : ["text", "subtitle", "num"])
        if (typeof v[key] === "string") checkNoEmphasis(v[key], `${at}.${key}`, pageAt(k, key));
    }
  }
  const kw: Obj = Object.fromEntries(Object.entries(p).filter(([k]) => !["type", "body", "takeaway", "citation", "factIds", "speakerNotes", "authorNotes", "suppress", "areas"].includes(k))
    .map(([k, v]) => [PAGE_ARGS[k] ?? k, k === "backgroundColor" ? specColor(v) : v]));
  const badges = (p.badges ?? []) as Obj[];
  badges.forEach((b, i) => {
    const at = `${loc} (${kind}).badges[${i}]`;
    const bOrigin = getOrigin(b) ?? (pageOrigin ? childOrigin(childOrigin(pageOrigin, "badges"), i) : undefined);
    checkSlideSpec(b, BADGE, at, null, bOrigin);
    if (!b.text.trim() || /[\n\v]/.test(b.text) || specPlain(specMd(b.text, MUTED, at)) !== b.text)
      throw new KumuError(`${at}.text: use one line of plain text for the badge. Remove line breaks, <br>, **, links and backslashes: ${showValue(b.text)}`, bOrigin ? childOrigin(bOrigin, "text") : undefined);
  });
  // 文字の色は地の色から決める（地がなければ、Deck がページの地の明るさで枠線の札にする）
  if (badges.length) kw.badges = badges.map((b) => ({ text: b.text, ...(b.backgroundColor ? { fill: specColor(b.backgroundColor), color: specColor(onGround(b.backgroundColor)[0]) } : {}) }));
  const paged = kind === "page" || kind === "blank";
  if (paged) pageLayoutOf(d.layoutDefs, p.pageLayout, loc); // ない版面・本文のページに使えない版面なら、場所を付けて止める
  const sp = new ElementLayout(base, p.backgroundColor ?? null, env, [0, 0, PAGE_W, PAGE_H]);
  sp.collectIds(p.body);
  for (const items of Object.values(p.areas ?? {})) sp.collectIds(items);
  if (env.sheet) {
    sp.styles = pageStyles(env.sheet, p, kind);
    sp.styles.add(p.body);
    kw.css = sp.styles.style;
    if (kw.bg === undefined && kw.css.bg) kw.bg = kw.css.bg;
  }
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
    if (has(d.pageNames, name)) throw new KumuError(`${loc}: duplicate page name "${name}". Page names come from filenames. List each file only once.`, pageOrigin);
    d.pageNames[name] = sid;
  }
  const band = p.takeaway ?? null;
  const b: Obj | null = typeof band === "string" ? { text: band } : band;
  const body = lay.body ?? BUILTIN.page!.body!, srcY = (lay.citation ?? BUILTIN.page!.citation!).y;
  const hasSource = !!p.citation;
  const srcLimit = hasSource ? srcY - 0.08 : Infinity;
  const bandLimit = band ? body.bottom - bandH(b!.text, b!.subtitle ?? null, body.w, env.theme.metrics) - 0.2 : Infinity;
  const limit = Math.min(body.bottom, srcLimit, bandLimit);
  // 組み込みの本文の下端と出典の行は同じ高さなので、既存の警告の文を残す
  const edge = limit === bandLimit ? "the takeaway band" : limit === srcLimit || Math.abs(limit - (srcY - 0.08)) <= 0.005 ? "the citation line" : "the bottom of the layout body";
  const areaBottoms = placeAreas(sp, p, lay, d.pageLayouts[sid] ?? "page", d.layoutDefs, kind, loc, prepareContent, origins, chapter, env);
  const bottom = placeItems(sp, p.body ?? [], body.x, p.lead ? snap(body.y + LEAD_GAP) : body.y, body.w, sp.styles?.style.gap ?? stackGap(sp, p.body ?? [], GAP_BODY), `${loc}.body`, {
    fitLast(element, y, height) {
      // 固定の本文枠の余りは、最後の部品だけが使える。
      const room = limit - y;
      if (element.type === "gantt") height += Math.min(0.4 * element.rows.length, Math.max(room - height, 0));
      if (element.type === "image" && !has(element, "h") && room > 0) height = Math.min(height, room);
      if (element.type === "row" && element.valign === "middle") y += Math.max(room - height, 0) / 2;
      return [y, height];
    },
  });
  sp.loneText();
  const chrome: Rect[] = [...(d.textBounds[sid] ?? [])];
  if (badges.length) chrome.push(...badgeBoxes(d.layoutDefs.badgeSlot, badges.map((b) => b.text), `${loc}.badges`, (p.badgePlacement ?? "slot") as BadgePlacement, env.theme.metrics));
  if (kind !== "blank" || p.footer !== false) chrome.push(...Object.values(footerFrames(d.layoutDefs.footer)));
  if (p.citation) chrome.push([body.x, srcY, body.w, 0.3]);
  if (band) chrome.push([body.x, bandLimit + 0.2, body.w, body.bottom - bandLimit - 0.2]);
  resolveElementBadges(sp, chrome);
  connectArrows(sp);
  sp.tangles();
  for (const w of origins.flatMap((o) => o.warns)) d.warn(w.message, null, undefined, w.origin); // expand の ctx.warn は、元の場所を付けてある
  for (const w of sp.warns) d.warn(w.message, null, undefined, w.origin); // 場所は警告が持つ。ページの位置で上書きしない
  const m = d.mark(sid);
  drawElements(d, sid, sp.out);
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
      if (i >= 0) d.warn(`Top-right badge (${loc}.badges[${i}]) overlaps ${l}. Move the element down or remove the badge.`, `${loc}.badges[${i}]`, undefined, pageAt("badges", i));
    }
  }
  if (kind === "page" && isDict(p.kicker) && p.kicker.placement === "corner") {
    const tab = kickerCornerBoxes(p.kicker, env.theme.metrics).all;
    for (const [, l, r] of sp.placed) {
      if (rectCross(tab, r)) d.warn(`Top-left kicker tab (${loc}.kicker) overlaps ${l}. Move the element down or set kicker.placement to title.`, `${loc}.kicker`, undefined, pageAt("kicker"));
    }
  }
  if (p.body?.length && bottom > limit + 0.01)
    d.warn(`Body may overlap ${edge} (${loc}.body bottom ${fixed(bottom)} in > ${fixed(limit)} in). Reduce content or split the page.`, `${loc}.body`, undefined, pageAt("body"));
  for (const [n, [bot, a]] of Object.entries(areaBottoms))
    if (bot > a.y + a.h + 0.01) d.warn(`Content may exceed area ${n} (${loc}.areas.${n} bottom ${fixed(bot)} in > ${fixed(a.y + a.h)} in). Reduce content or enlarge the layout area.`, `${loc}.areas.${n}`, undefined, pageAt("areas", n));
  const src = p.citation;
  if (hasSource) {
    d.at = `${loc}.citation`;
    d.currentOrigin = pageOrigin ? childOrigin(pageOrigin, "citation") : undefined;
    d.source(sid, specMd(src, MUTED, `${loc}.citation`)); // 足した先頭も含める
    d.currentOrigin = undefined;
  }
  if (spot) { // タイトル・結論の帯・出典も覆うので、ページの最後に描く
    const rects = spot.focus.map((id, i) => {
      const r = sp.ids.get(id);
      if (!r) throw new KumuError(`${spot.loc}.focus[${i}]: no element with id "${showText(id)}" in ${loc}. Available IDs: ${[...sp.ids.keys()].join(", ") || "none. Assign an id to the element to highlight."}`, spot.origin ? childOrigin(childOrigin(spot.origin, "focus"), i) : undefined);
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
    d.spotlight(sid, holes, spot.text ? spotText(spot, holes, base, body, kind === "page", d, inks, env) : []);
  }
  d.at = null;
  if (p.speakerNotes) d.note(sid, p.speakerNotes);
  d.readFiles.push(...sp.read);
  if (d.pageReads) d.pageReads[sid] = [...new Set([...sp.read, ...sp.assetPaths])];
  // 解いた形は Deck の名前で持つ
  const deckBand = typeof band === "string" ? band : band && { text: b!.text, ...(has(b!, "subtitle") ? { sub: b!.subtitle } : {}), ...(has(b!, "shape") ? { shape: b!.shape } : {}) };
  d.resolved.push({ type: kind === "blank" ? "slide" : kind, loc, ...kw, els: sp.out, ...(band ? { band: deckBand } : {}), ...(has(p, "citation") ? { citation: p.citation } : {}),
    ...(has(p, "speakerNotes") ? { speakerNotes: p.speakerNotes } : {}) });
  return sid;
}

/** spotlight の文字を、覆いの上の濃い地の太字として、穴を囲む四角の左右の中央にそろえ、穴から SPOT_TEXT_GAP 下に置く（下のほうが読みやすい）。
 * 字の幅から左右の端（SPOT_TEXT_END）を除いた所が覆いの下の文字に、字の高さの SPOT_TEXT_GRAZE より深くかぶれば、かぶった部品の下へずらす。穴から SPOT_TEXT_FAR を越えるか
 * ページの下に入らなければ、同じ決まりで穴の上を探す。どちらにも置けなければ、穴のすぐ下に置いて警告する。戻りは解いた形の部品。 */
function spotText(spot: Spot, holes: [number, number, number, number][], base: string, body: Body, titled: boolean, d: SpecDeck, fields: Rect[], env: SpecEnv): DrawCall[] {
  const loc = `${spot.loc}.text`, text = spot.text!;
  const textOrigin = spot.origin ? childOrigin(spot.origin, "text") : undefined;
  const [x0, y0, x1, y1] = [0, 1, 2, 3].map((k) => (k < 2 ? Math.min : Math.max)(...holes.map((r) => (k < 2 ? r[k]! : r[k - 2]! + r[k]!))));
  // 枠は穴の左右の中央を中心に、本文の幅に収まるいちばん広い幅にする（中央寄せなので行は穴の中央にそろい、無用に折り返さない）。
  // 穴が端に寄って広く取れなければ、穴の幅（SPOT_TEXT_W より狭ければ SPOT_TEXT_W）にして本文の内へ寄せる
  const cx = (x0! + x1!) / 2, w = Math.min(Math.max(2 * Math.min(cx - body.x, body.x + body.w - cx), x1! - x0!, SPOT_TEXT_W), body.w), x = Math.min(Math.max(cx - w / 2, body.x), body.x + body.w - w);
  const inks: Rect[] = [...fields, ...(titled ? [[body.x, 0, body.w, body.y] as Rect] : [])]; // 見出しとリードの段
  /** 渡す y を y にした文字。ink は字の四角、hits は字の中ほどがかぶる部品 */
  const put = (y: number) => {
    const q = new ElementLayout(base, "INVERSE", env, [0, 0, PAGE_W, PAGE_H]); // 覆いは黒なので、塗りのない文字を濃い地の色にする
    const item: Obj = { type: "text", text, fontSize: spot.fontSize, bold: true, align: "center" };
    if (textOrigin) setOrigin(item, textOrigin);
    placeItems(q, [item], x, y, w, GAP_BODY, loc);
    const ink = q.solids()[0]?.[2];
    if (!ink) throw new KumuError(`${loc}: no visible text. Add content beyond bullet markers or markup.`, textOrigin);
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
    d.warn(`No space within ${SPOT_TEXT_FAR} in above or below the spotlight opening avoids the underlying text (${loc}). Placed the text immediately below the opening. Shorten it, reduce fontSize or change the focus elements.`, loc, undefined, textOrigin);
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
function placeAreas(sp: ElementLayout, p: Obj, lay: PageLayout, layName: string, defs: LayoutDefs, kind: string, loc: string, prepareContent: PrepareContent, origins: Origins[], chapter: Chapter | null, env: SpecEnv): Record<string, [number, Area]> {
  const out: Record<string, [number, Area]> = {};
  const have = Object.keys(lay.areas);
  const name = (p.pageLayout as string | undefined) ?? (kind === "page" || kind === "blank" ? "page" : kind === "cover" ? "cover variant layout" : "divider variant layout");
  const preparedAreas = new Map<string, { area: string; content: ReturnType<PrepareContent> }>();
  for (const [areaName, areaSpec] of Object.entries(lay.areas)) {
    if (!areaSpec.content || has(p.areas ?? {}, areaName)) continue;
    // 継承した領域は元の Area を共有する。展開と参照位置も、選んだ版面でなく定義した版面に結ぶ。
    const owner = defs.pageLayouts[lay.extends]?.areas[areaName] === areaSpec ? lay.extends : layName;
    const area = `${defs.themeLabel ?? `${defs.themeFile ?? "deck theme"} (theme)`}.pageLayouts.${owner === "section" ? "divider" : owner}.areas.${areaName}`;
    const content = prepareContent(areaSpec.content, area, chapter);
    sp.collectIds(content.items);
    preparedAreas.set(areaName, { area, content });
  }
  const fill = (items: Obj[], a: Area) => {
    const filled = items.map((e) => {
      if (!(isDict(e) && e.type === "image" && !has(e, "w") && !has(e, "h"))) return e;
      const sized = { ...e, h: a.h }, o = getOrigin(e);
      if (o) setOrigin(sized, o);
      return sized;
    });
    sp.styles?.add(filled);
    return filled;
  };
  for (const [n, items] of Object.entries((p.areas ?? {}) as Record<string, Obj[]>)) {
    const a = lay.areas[n];
    if (!a) throw new KumuError(`${loc}.areas.${n}: layout ${name} has no area named ${n} (${have.length ? `available areas: ${have.join(", ")}` : "this layout has no areas. Define areas in the theme pageLayouts or choose a layout such as image-left."})`, getOrigin(p.areas) && childOrigin(getOrigin(p.areas)!, n));
    out[n] = [placeItems(sp, fill(items, a), a.x, a.y, a.w, GAP_BODY, `${loc}.areas.${n}`), a];
  }
  const file = defs.themeFile, base = sp.base;
  for (const [n, a] of Object.entries(lay.areas)) {
    if (!a.content || has(p.areas ?? {}, n)) continue;
    const { area, content: prepared } = preparedAreas.get(n)!;
    const where = `${area}.content`;
    origins.push(prepared.origins);
    sp.base = defs.themeBaseDir !== undefined ? defs.themeBaseDir : file ? env.fs.dirname(file) : null; // 目印由来だけ起点がなく、手元の画像は読めない
    try {
      out[n] = [placeItems(sp, fill(cloneWithOrigins(prepared.items) as Obj[], a), a.x, a.y, a.w, GAP_BODY, where), a];
    } finally { sp.base = base; }
  }
  return out;
}
