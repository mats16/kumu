// 1 ページを解く。部品を in の絶対位置に置き、Deck の呼び出し（解いた形）を out に貯める。
import { KumuError } from "@kumu/core/errors";
import { defaultFs, FileInputError, type VirtualFS } from "../read.ts";
import { fsum, roundHalfEven, strip, sum } from "@kumu/core/py";
import { emWidth, estLines, type Part, type Parts, type TextMetrics } from "@kumu/core/text";
import {
  ALIGN, ARROW_PAD, B_DOT, B_DRAW, B_FILL, B_GAP, B_GROUP, B_H, B_KEY, B_KEY_GAP, B_LABEL, B_LINE, B_LINE_GAP, B_MAX, B_ROW, B_BAR, B_SEG, B_SERIES, B_VMAX, BAR_MARK,
  BOX_IN, CONNECT, CONTAINERS, EDGED, G_BAR, G_COL, G_COL_MIN, G_GROW, G_HEAD, G_INSET, G_LANE, G_MARK, G_MARK_GAP, G_NOTE, G_PAD, GANTT_STATUS, GAP, GAP_ARROW,
  HEAD_GAP, HEAD_IN, HEAD_PT, INSET, LABEL_GAP, LIST_GAP, MARK, MARK_CLEAR, MARK_END, MARK_GAP, MARK_IMG, MARK_IN, MARK_TOP, NO_ESC, NO_H, NO_SIZE, NUM, NUM_END,
  deckShape, ON_FILL, onGround, OUTLINE, PILL_MAX, RED, RED_TEXT, RULE, SHAPES, SITE, STAT_PAD, STRETCH, SUB, TERM_BAR, TERM_GAP, U_GAP, VALIGN, VALIGN_LAST,
} from "../consts.ts";
import { DEFAULT_THEME_CONTEXT, hexOf as themeHexOf, type ThemeContext } from "../theme.ts";
import { boxTextPad, cardGrow, cardH, firstPt, numW, specTextH, specTextW, tableGrid, tableH, textEnvelope } from "../measure.ts";
import { barTicks, commaNum, decFixed, places } from "./decimal.ts";
import { partly, pointIn, rectCross, rectDist, rectIn, segCross, segDist, segHits, type Pt, type Rect } from "./geometry.ts";
import { MD, specBullets, specColor, specMd, specPlain } from "./md.ts";
import { dist, fixed, show, showText, splitlines } from "./py.ts";
import { _ESC, _GEO, BARS_ITEM, BARS_LINE, BARS_THRESHOLD, CARD_ITEM, FLOW_EDGE, FLOW_NODE, GANTT_BAR, GANTT_MARK, GANTT_ROW, has, isDict, LIST_ITEM, SPEC_EL, specCheck, TABLE_CELL, type Obj, type Types } from "./schema.ts";

/** urllib.parse.quote_plus */
const quotePlus = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, "+");

/** SVG の URL を、Slides API が読める PNG の URL にする */
export const defaultPng = (url: string, w = 1024): string =>
  "https://wsrv.nl/?" + [["url", url], ["output", "png"], ["w", String(w)]].map(([k, v]) => `${quotePlus(k!)}=${quotePlus(v!)}`).join("&");

/** 1 回のコンパイルで SpecPage が受け取る不変コンテキスト。 */
export type SpecEnv = {
  readonly theme: ThemeContext;
  readonly fs: VirtualFS;
  readonly hexOf: (c: string) => string;
  readonly asset: (path: string) => string;
  readonly png: (url: string, w?: number) => string;
};

export function createSpecEnv(o: {
  theme?: ThemeContext;
  fs?: VirtualFS;
  hexOf?: (c: string) => string;
  asset?: (path: string) => string;
  png?: (url: string, w?: number) => string;
} = {}): SpecEnv {
  const theme = o.theme ?? DEFAULT_THEME_CONTEXT;
  const fs = o.fs ?? defaultFs;
  return {
    theme,
    fs,
    hexOf: o.hexOf ?? ((c) => themeHexOf(c, theme)),
    asset: o.asset ?? ((path: string) => { throw new KumuError(`assets にない: ${path}`); }),
    png: o.png ?? defaultPng,
  };
}

export const DEFAULT_SPEC_ENV: SpecEnv = createSpecEnv();

/** Deck のメソッドの引数（raw に書けるもの。self・sid・title と、box の alt を除く。inspect.signature の順）。 */
export const DECK_PARAMS: Record<string, string[]> = {
  box: ["x", "y", "w", "h", "fill", "line", "kind", "radius", "inner", "dash", "weight"],
  text: ["x", "y", "w", "h", "parts", "size", "color", "bold", "align", "valign", "spacing", "fill", "line", "bullets", "kind", "fit", "radius", "edge", "pad", "gap", "dash", "weight", "mono", "wide"],
  num: ["n", "cx", "cy", "size", "fill", "shape"],
  label: ["v", "x", "y", "w", "h", "fill", "color", "size", "bold", "align", "kind", "radius", "pad", "mono"],
  code: ["x", "y", "w", "h", "lines", "hot", "size", "kind"],
  card: ["x", "y", "w", "h", "head", "body", "items", "fill", "line", "step", "bullets", "corner", "size", "head_size", "edge", "edge_color"],
  table: ["x", "y", "widths", "rows", "size", "row_h", "header", "first_col", "zebra", "align", "mono_cols", "fills", "vlines", "valign", "borders"],
  arrow: ["x1", "y1", "x2", "y2", "color", "head", "dash", "weight", "link", "bent"],
  image: ["src", "x", "y", "w", "h", "alt"],
  icon: ["name", "x", "y", "size", "color"],
};

type R = [number, number, number, number];
/** 置いた部品の (種類, 場所, 位置, 塗りの箱か, 塗りのない文字か, 部品) */
type Placed = [string, string, R, boolean, boolean, Obj];
/** 引いた矢印の (場所, 折れ点, 矢じりか, 両端の部品の場所, 札の場所, 番号の場所) */
type Line = [string, Pt[], boolean, Set<string>, string | null, string | null];
type ArrowEntry = [Obj, string, Pt, [number, number] | null];

/** 値があるか（空の並び・dict・文字列、0、null は偽）。 */
export const truth = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : isDict(v) ? Object.keys(v).length > 0 : Boolean(v));
const nonEmpty = (p: Parts | null | undefined): boolean => p !== null && p !== undefined && p.length > 0;
const MD1 = new RegExp(MD.source, "u");
const LR = ["left", "right"], TB = ["top", "bottom"];
const maxBy = <T,>(xs: T[], key: (x: T) => number): T => xs.reduce((a, b) => (key(b) > key(a) ? b : a));
const minBy = <T,>(xs: T[], key: (x: T) => number): T => xs.reduce((a, b) => (key(b) < key(a) ? b : a));
const cmpTuple = (a: (number | boolean)[], b: (number | boolean)[]): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return Number(a[i]) < Number(b[i]) ? -1 : 1;
  return 0;
};
const sameRect = (a: Rect, b: Rect): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
const pairs = <T,>(xs: T[]): [T, T][] => xs.slice(1).map((q, i) => [xs[i]!, q]);
/** 前に書けたキーと、書けた部品、書き換え先 */
const OLD_KEYS: [string, string[], string][] = [
  ["corner", ["card"], "shape に変わった（round → round-rectangle、square → rectangle、pill → pill）"],
  ["edge", ["card"], "accentBar に変わった（{side: left・top, color: 色の役割}）"],
  ["edge_color", ["card"], "accentBar に変わった（{side: left・top, color: 色の役割}）"],
  ["radius", ["tag", "text", "box"], "書けなくなった。角丸の半径はテーマの cornerRadius（既定 0.1 in）で決まる。両端を半円にするなら shape: pill"],
  ...([
    ["size", ["text", "tag", "card", "stat", "code", "table"], "fontSize"], ["line", ["text", "box", "card", "stat"], "borderColor"], ["weight", ["text", "box"], "borderWidth"],
    ["weight", ["arrow"], "lineWidth"], ["head", ["arrow"], "arrowhead"], ["label_side", ["arrow"], "labelSide"], ["pad", ["text", "tag"], "padding"], ["spacing", ["text"], "lineSpacing"],
    ["para_gap", ["text"], "paragraphSpacing"], ["border_left_color", ["card"], "accentBar"], ["border_top_color", ["card"], "accentBar"], ["head_size", ["card"], "titleFontSize"],
    ["num_shape", ["card"], "numShape"], ["step", ["card"], "itemPitch"], ["label", ["stat", "bars"], "caption"], ["sub", ["stat"], "subtitle"], ["hot", ["code"], "highlightLines"],
    ["header", ["table"], "headerRows"], ["first_col", ["table"], "headerColumn"], ["mono_cols", ["table"], "monoColumns"], ["row_h", ["table"], "rowHeight"], ["name", ["icon"], "icon"],
    ["n", ["num"], "num"], ["fill", ["list"], "markColor"], ["color", ["list"], "markColor"], ["cols", ["gantt"], "periods"], ["cols", ["grid"], "columns"], ["line", ["bars"], "lineChart"],
    ["stack", ["bars"], "stacked"], ["head", ["card"], "title"], ["headFontSize", ["card"], "titleFontSize"],
    ["itemGap", ["card"], "itemPitch"], ["paragraphGap", ["text"], "paragraphSpacing"], ["widths", ["table"], "columnRatios"],
    ["widths", ["row"], "itemRatios"], ["align", ["table"], "columnAlign"], ["highlight", ["code"], "highlightLines"], ["text", ["code"], "code"],
    ["borderLeftColor", ["card"], "accentBar（side: left）"], ["borderTopColor", ["card"], "accentBar（side: top）"],
  ] as const).map(([k, kinds, to]): [string, string[], string] => [k, [...kinds], `${to} に変わった`]),
  ...(["hot", "highlight", "tentative"] as const).map((k): [string, string[], string] => [k, ["bars"], `強調と見込みは items の項目に書く（{"name": …, "value": …, "${k === "tentative" ? "tentative" : "highlight"}": true}）`]),
];
/** text・tag・box の shape の、Deck の引数。pill は短い辺の半分の丸みの角丸。 */
const outline = (e: Obj, w: number, h: number): Obj =>
  e.shape === undefined ? {} : e.shape === "pill" ? { kind: "ROUND_RECTANGLE", radius: Math.min(w, h) / 2 } : { kind: SHAPES[deckShape(e.shape)] };

/** 手元の画像の幅 / 高さ（PNG・GIF・JPEG・SVG）。読めなければ null。 */
export function imageRatio(path: string, fs: VirtualFS = defaultFs): number | null {
  const b = fs.readBytes(path);
  const latin1 = (i: number, j: number): string => String.fromCharCode(...b.subarray(i, j));
  const be = (i: number, n: number): number => b.subarray(i, i + n).reduce((a, x) => a * 256 + x, 0), le = (i: number, n: number): number => b.subarray(i, i + n).reduceRight((a, x) => a * 256 + x, 0);
  let w: number, h: number;
  if (latin1(0, 8) === "\x89PNG\r\n\x1a\n") [w, h] = [be(16, 4), be(20, 4)];
  else if (["GIF87a", "GIF89a"].includes(latin1(0, 6))) [w, h] = [le(6, 2), le(8, 2)];
  else if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    w = 0;
    h = 0;
    while (i + 9 < b.length && b[i] === 0xff) {
      if (b[i + 1] === 0xff) { // 印の前の詰めの FF
        i += 1;
        continue;
      }
      if (b[i + 1]! >= 0xc0 && b[i + 1]! <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[i + 1]!)) { // SOF の印に高さと幅がある
        [h, w] = [be(i + 5, 2), be(i + 7, 2)];
        break;
      }
      i += 2 + be(i + 2, 2);
    }
    if (!w) return null;
  } else {
    const head = latin1(0, 4096);
    const m = /viewBox="[\d.\-]+[ ,]+[\d.\-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/.exec(head);
    const mw = /<svg[^>]*\swidth="([\d.]+)(?:px)?"/.exec(head), mh = /<svg[^>]*\sheight="([\d.]+)(?:px)?"/.exec(head);
    if (m) [w, h] = [Number(m[1]), Number(m[2])];
    else if (mw && mh) [w, h] = [Number(mw[1]), Number(mh[1])]; // viewBox のない SVG
    else return null;
  }
  return h ? w / h : null;
}

export class SpecPage {
  out: Obj[] = []; // 解いた形
  ids = new Map<string, R>(); // id → (x, y, w, h)
  arrows: ArrowEntry[] = []; // あとで引く矢印
  index: [string, string][] = []; // (場所, 文字)
  esc: [string, string][] = []; // 形の外の書き方（場所, キー）
  warns: string[] = []; // 組むときの警告
  placed: Placed[] = [];
  anchors = new Map<string, string>(); // id → 矢印をつなぐ部品の場所
  body: string | null = null; // 本文の場所
  room: number | null = null; // 本文の下端の限り
  slots: Map<Obj, Record<string, number>> | null = null; // U 字の矢印の端の、辺の上の位置
  numMarks: Rect[] = []; // 番号のある矢印の丸と札の見込みの四角
  idLoc = new Map<string, string>();
  lines: Line[] = [];
  numbered: [Obj, string, Pt[], string][] = [];

  /** composer が止めた、組み込みの決まりの警告の ID（composer.ts の QUIET_RULES） */
  quiet: ReadonlySet<string> = new Set();

  /** code の src で読んだファイル（serve が見張る） */
  read: string[] = [];

  /** 手元の画像を解くフォルダ。null なら手元の画像は読めない（デッキの目印から読んだテーマの領域の中身） */
  base: string | null;
  bg: string | null; // ページの地（slide の bg）。塗りのない文字の色を地から決める
  readonly env: SpecEnv;

  constructor(base: string, bg: string | null = null, env: SpecEnv = DEFAULT_SPEC_ENV) {
    this.base = base;
    this.bg = bg;
    this.env = env;
  }

  private get metrics(): TextMetrics {
    return this.env.theme.metrics;
  }

  /** Deck の呼び出しを解いた形に足す。部品 e の raw は同じメソッドの引数に重ねる。 */
  emit(call: string, loc: string, e: Obj | null, kw: Obj): void {
    const raw = e ? e.raw : undefined;
    if (truth(raw)) {
      const ps = DECK_PARAMS[call]!;
      const bad = Object.keys(raw).filter((k) => !ps.includes(k));
      if (bad.length) throw new KumuError(`${loc}（${e!.type}）.raw: ${call} の引数にない ${bad.join(", ")}（書けるもの: ${ps.join("・")}）`);
      kw = { ...kw, ...Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, ["fill", "line", "color", "bg", "edge_color"].includes(k) ? specColor(v) : v])) };
      this.esc.push(...Object.keys(raw).map((k) => [loc, `${e!.type}.raw.${k}`] as [string, string]));
    }
    this.out.push({ call, loc, ...Object.fromEntries(Object.entries(kw).map(([k, v]) => [k, typeof v === "number" ? roundHalfEven(v, 4) : v])) });
  }

  /** 部品 e と、その中の部品を確かめ、type を返す。x・y は frame の中だけに書ける。 */
  check(e: unknown, loc: string, inFrame: boolean): string {
    const kind = isDict(e) ? e.type : null;
    if (kind === "label") throw new KumuError(`${loc}: type label は tag に変わった`);
    if (!has(SPEC_EL, kind)) throw new KumuError(`${loc}: 部品は {"type": …} で書き、type は ${Object.keys(SPEC_EL).join("・")}`);
    const geo: Types = Object.fromEntries(Object.entries(_GEO).filter(([k]) => !((NO_SIZE as readonly string[]).includes(kind) && (k === "w" || k === "h")) && !((NO_H as readonly string[]).includes(kind) && k === "h") && (inFrame || (k !== "x" && k !== "y"))));
    const old = !this.inside.has(e as object) && OLD_KEYS.find(([k, kinds]) => kinds.includes(kind) && has(e as Obj, k));
    if (old) throw new KumuError(`${loc}（${kind}）.${old[0]}: ${old[2]}`);
    if (kind === "card" && isDict(e) && has(e, "num") && e.shape === "ellipse")
      throw new KumuError(`${loc}（card）.shape: 番号の形は numShape: ellipse に書く（shape はカードの輪郭）`);
    // 中の形に直した items は、書く形の確かめにもう通さない（stack・frame の子は 2 度確かめる）
    if (!isDict(e)) throw new KumuError(`${loc}: {…} で書く`);
    if (!this.inside.has(e)) specCheck(e, SPEC_EL[kind]!, `${loc}（${kind}）`, { ...geo, ...((NO_ESC as readonly string[]).includes(kind) ? {} : _ESC) });
    if (kind === "code") this.codeSrc(e, loc);
    if (kind === "card" || kind === "bars") this.inItems(e, kind, loc);
    if (kind === "table") this.tableCheck(e, loc);
    if (kind === "gantt") this.ganttCheck(e, loc);
    if (kind === "bars") this.barsCheck(e, loc);
    if (kind === "flow") this.flowCheck(e, loc);
    if (kind === "stat") {
      const bad = ["value", "unit", "caption", "subtitle"].find((k) => MD1.test(showText(e[k] ?? "")));
      if (bad) throw new KumuError(`${loc}（stat）.${bad}: 記法（{48:…}・**・リンク・<br>・\`）は書けない。数字の大きさは fontSize で決める`);
    }
    if (kind === "card" && has(e, "numShape") && !has(e, "num")) throw new KumuError(`${loc}（card）.numShape: 番号（num）の形なので、num を書いたカードで使う`);
    if (kind === "card" && SpecPage.border(e) && e.shape !== undefined && e.shape !== "rectangle")
      this.warns.push(`${loc}（card）: 帯（${SpecPage.border(e)}）は四角のカードにだけ描くので、shape: ${e.shape} のカードには描かない。帯を描くなら shape を外す`);
    if (kind === "card" && has(e, "num") && e.shape === "round-rectangle" && !has(e, "numShape"))
      this.warns.push(`${loc}（card）.shape: カードの輪郭の形になった（round-rectangle は既定の角丸）。番号の形なら numShape に書く`);
    if (kind === "list")
      (e.items as unknown[]).forEach((it0, i) => {
        const l = `${loc}（list）.items[${i}]`;
        if (isDict(it0)) {
          specCheck(it0, LIST_ITEM, l);
          const ms = ["icon", "num", "image"].filter((k) => has(it0, k));
          if (ms.length > 1) throw new KumuError(`${l}: 項目の印は icon・num・image のどれか 1 つ: ${ms.join("・")}`);
        }
        const it: Obj = typeof it0 === "string" ? { text: it0 } : (it0 as Obj);
        if (!(strip(specPlain(specMd(it.text ?? ""))) || strip(it.title ?? ""))) throw new KumuError(`${l}: text か title を書く（空の項目は印だけになる）`);
        if (specBullets(it.text ?? "", l)[1]) throw new KumuError(`${l}: 項目の本文に箇条書き（- ）は書けない。項目を分けるか、card にする`);
      });
    if (e.w === "fit" && kind !== "tag") throw new KumuError(`${loc}（${kind}）.w: "fit"（中身の幅）は tag だけ`);
    const noSize = (NO_SIZE as readonly string[]).includes(kind);
    if (inFrame && kind !== "arrow" && (!has(e, "x") || !has(e, "y") || (!has(e, "w") && !noSize)))
      throw new KumuError(`${loc}（${kind}）: frame の中の部品には x・y${!noSize ? "・w" : ""} を書く（frame の左上からの in）`);
    if (["row", "stack", "grid", "frame"].includes(kind))
      (e.items as Obj[]).forEach((c, i) => {
        if (this.check(c, `${loc}.items[${i}]`, kind === "frame") === "arrow" && (kind === "row" || kind === "grid"))
          throw new KumuError(`${loc}.items[${i}]: row・grid の中の矢印は、row の "arrows": true で引く`);
        if ((kind === "row" || kind === "grid") && c.type === "row" && c.valign === "middle") throw new KumuError(`${loc}.items[${i}]（row）: ${VALIGN_LAST}`);
      });
    return kind;
  }

  private inside = new WeakSet<object>();
  /** card・bars の items（書く形はオブジェクトの並び）を確かめ、中の形（Python から写した [見出し, 説明]・[名前, 数]）に直す。
   * bars の項目の highlight・tentative は、中の形の棒の番号の並び（highlight・tentative）にする。同じ部品を 2 度確かめても 1 度だけ直す。 */
  inItems(e: Obj, kind: string, loc: string): void {
    if (this.inside.has(e) || !has(e, "items")) return;
    this.inside.add(e);
    if (kind === "card") {
      e.items = (e.items as Obj[]).map((it, i) => (specCheck(it, CARD_ITEM, `${loc}（card）.items[${i}]`), [it.title, it.text]));
      return;
    }
    const k = (e.series ?? []).length, hot: number[] = [], tent: (number | number[])[] = [];
    e.items = (e.items as Obj[]).map((it, i) => {
      const l = `${loc}（bars）.items[${i}]`, key = k ? "values" : "value";
      specCheck(it, BARS_ITEM, l);
      if (!has(it, key) || has(it, k ? "value" : "values") || (k && it.values.length !== k))
        throw new KumuError(`${l}: ` + (k ? `series が ${k} 個なので、values に数を系列の順に ${k} つ並べる` : "value に数を 1 つ書く（values は series を書いたときだけ）"));
      if (it.highlight && it.tentative) throw new KumuError(`${l}: highlight と tentative は一緒に書けない（確定していない数を強調しない。強調は確定した数だけ）`);
      if (it.highlight) {
        if (k) throw new KumuError(`${l}.highlight: series と一緒には書けない（色が系列を表す）`);
        hot.push(i + 1);
      }
      if (it.tentative === true) tent.push(i + 1);
      else if (Array.isArray(it.tentative)) {
        const bad = (it.tentative as number[]).filter((j) => j > k);
        if (!k || bad.length) throw new KumuError(`${l}.tentative: ` + (k ? `系列の番号は 1〜${k}` : "系列の番号は series を書いたときだけ（1 系列なら true）"));
        tent.push(...(it.tentative as number[]).map((j) => [i + 1, j]));
      }
      return [it.name, it[key]];
    });
    if (hot.length) e.highlight = hot;
    if (tent.length) e.tentative = tent;
  }

  /** 表の列の数（1 行目のセルの colspan の合計）。 */
  static tableCols(e: Obj): number {
    return sum((e.rows[0] as unknown[]).map((c) => (isDict(c) ? (c.colspan ?? 1) : 1)));
  }

  /** 表の列の幅（in）と、Deck.table に渡す行（セルは dict）。 */
  tableCells(e: Obj, w: number, loc: string): [number[], Obj[][]] {
    const n = SpecPage.tableCols(e), nh = Number(e.headerRows ?? true);
    const ws: number[] = truth(e.columnRatios) ? (e.columnRatios as number[]).map((r) => (w * r) / sum(e.columnRatios)) : Array(n).fill(w / n);
    const grid = tableGrid(e.rows, n)[Symbol.iterator]();
    const out: Obj[][] = [];
    (e.rows as unknown[][]).forEach((row, i) => {
      out.push([]);
      row.forEach((_src, j) => {
        const [r, c, d] = grid.next().value!;
        const l = `${loc}（table）.rows[${i}][${j}]`;
        const fill = d.backgroundColor || ([...(e.backgroundColors ?? [])].reverse().find(([fr, fc]: unknown[]) => (fr === "all" || fr === r + 1) && (fc === "all" || fc === c + 1))?.[2] ?? null);
        let on: string | null, emph: string;
        if (fill && onGround(fill)[0] !== "TEXT") [on, emph] = onGround(fill);
        else if (fill && r < nh) [on, emph] = ["TEXT", "RED_TEXT"]; // 見出しの行の淡い塗り
        else [on, emph] = [null, r < nh ? "RED_ON_NAVY" : "RED_TEXT"]; // 文字の色は Deck.table の既定
        const [text, bul] = specBullets(d.text as string, l);
        const cell: Obj = { text: specMd(text, specColor(emph), l), bullets: bul, ...Object.fromEntries(["colspan", "rowspan", "align", "valign"].filter((k) => has(d, k)).map((k) => [k, d[k]])) };
        if (d.backgroundColor) cell.fill = specColor(d.backgroundColor);
        const color = d.color || on;
        if (color) cell.color = specColor(color);
        out[out.length - 1]!.push(cell);
      });
    });
    return [ws, out];
  }

  tableCheck(e: Obj, loc: string): void {
    const rows = e.rows as unknown[][];
    rows.forEach((r, i) => r.forEach((c, j) => {
      if (isDict(c)) specCheck(c, TABLE_CELL, `${loc}（table）.rows[${i}][${j}]`);
    }));
    const n = SpecPage.tableCols(e);
    if ((e.columnRatios ?? Array(n).fill(1)).length !== n) throw new KumuError(`${loc}（table）: columnRatios の数（${e.columnRatios.length}）が列の数（${n}。1 行目のセルの colspan の合計）と違う`);
    let grid: ReturnType<typeof tableGrid>;
    try {
      grid = tableGrid(rows, n);
    } catch (x) {
      if (x instanceof KumuError) throw new KumuError(`${loc}（table）.rows: ${x.message}`);
      throw x;
    }
    const covered = new Set<string>();
    for (const [r, c, d] of grid)
      for (let i = 0; i < (d.rowspan ?? 1); i++) for (let j = 0; j < (d.colspan ?? 1); j++) if (i || j) covered.add(`${r + i},${c + j}`);
    const fills = (e.backgroundColors ?? []) as unknown[][];
    let bad = fills.filter((f) => f[0] !== "all" && f[1] !== "all" && covered.has(`${(f[0] as number) - 1},${(f[1] as number) - 1}`));
    if (bad.length) throw new KumuError(`${loc}（table）.backgroundColors: ${show(bad)} は結合したセルが覆う位置（塗っても出ない）。結合したセルは、そのセルの backgroundColor に書く`);
    const nh = Number(e.headerRows ?? true);
    if (nh > rows.length) throw new KumuError(`${loc}（table）.headerRows: 見出しの行の数（${Number(e.headerRows)}）が行の数（${rows.length}）より多い`);
    // 文字の色は地の色から決まるので、地のあるセルには color を書かせない（zebra の淡い地と地のないセルは書ける）
    const ground = (r: number, c: number, d: Obj): string | null => {
      if (d.backgroundColor) return "セルの backgroundColor";
      const k = fills.map((f, i) => [f, i] as const).reverse().find(([[fr, fc]]) => (fr === "all" || fr === r + 1) && (fc === "all" || fc === c + 1));
      return k ? `表の backgroundColors の ${k[1] + 1} 番目 ${show(k[0])}` : r < nh ? "見出しの行" : null;
    };
    let at = 0;
    rows.forEach((row, i) => row.forEach((_c, j) => {
      const [r, c, d] = grid[at++]!, g = d.color ? ground(r, c, d) : null;
      if (g) throw new KumuError(`${loc}（table）.rows[${i}][${j}].color: このセルの地の色は ${g} で決まり、文字の色は地の色から決まる。color を外す。一部を強調するなら ***…*** と書く`);
    }));
    if ((e.columnAlign ?? Array(n).fill(null)).length !== n) throw new KumuError(`${loc}（table）: columnAlign の数が列の数（${n}）と違う`);
    if (Array.isArray(e.rowHeight) && e.rowHeight.length !== rows.length) throw new KumuError(`${loc}（table）.rowHeight: 行ごとに書くなら、行の数（${rows.length}）だけ並べる`);
    bad = fills.filter((f) => (f[0] !== "all" && (f[0] as number) > rows.length) || (f[1] !== "all" && (f[1] as number) > n));
    if (bad.length) throw new KumuError(`${loc}（table）.backgroundColors: 表にない行か列 ${show(bad)}（${rows.length} 行 ${n} 列。1 から数え、"all" はその列か行の全部）`);
  }

  barsCheck(e: Obj, loc: string): void {
    const items = e.items as [string, any][];
    const n = items.length, k = (e.series ?? []).length;
    if (has(e, "series")) {
      const bad = [...(truth(e.horizontal) ? ["horizontal"] : []), ...(has(e, "lineChart") ? ["lineChart"] : [])];
      if (bad.length) throw new KumuError(`${loc}（bars）.${bad[0]}: series と一緒には書けない（色が系列を表す。横の棒と折れ線は 1 系列だけ）`);
      const series = e.series as string[];
      if (!series.every((x) => strip(x)) || new Set(series.map(strip)).size < k) throw new KumuError(`${loc}（bars）.series: 系列の名前は空にせず、重ねない（凡例で色を見分ける）: ${show(series)}`);
      const one = [...series, e.unit ?? ""].find((x: string) => x && show(splitlines(x)) !== show([x]));
      if (one) throw new KumuError(`${loc}（bars）.series: 系列の名前と unit は凡例の 1 行に書く（改行しない）: ${show(one)}`);
      const big = items.flatMap(([, vs]) => (Array.isArray(vs) ? vs : [])).find((v: number) => v > B_VMAX);
      if (big !== undefined) throw new KumuError(`${loc}（bars）.items: series の数は 1e+15 まで（${show(big)}）。unit を大きくして桁を減らす`);
    } else if (truth(e.stacked)) throw new KumuError(`${loc}（bars）.stacked: 積み上げるのは 2 系列以上。series に系列の名前を書く`);
    if (has(e, "lineChart")) {
      specCheck(e.lineChart, BARS_LINE, `${loc}（bars）.lineChart`);
      if (truth(e.horizontal)) throw new KumuError(`${loc}（bars）.lineChart: 折れ線は縦の棒（時の流れ）だけに重ねる。横の棒には書けない`);
      if (e.lineChart.values.length !== n) throw new KumuError(`${loc}（bars）.lineChart.values: 数の数（${e.lineChart.values.length}）が棒の数（${n}）と違う（items の順に 1 つずつ）`);
    }
    if (has(e, "threshold")) specCheck(e.threshold, BARS_THRESHOLD, `${loc}（bars）.threshold`);
    if (has(e, "max")) {
      const cand: number[] = items.map(([, v]) => (truth(e.stacked) ? fsum(v) : k ? Math.max(...v) : v));
      if (has(e, "threshold")) cand.push(e.threshold.value);
      const peak = Math.max(...cand);
      if (peak > e.max * (1 + 1e-9)) throw new KumuError(`${loc}（bars）.max: 目盛りの上限 ${show(e.max)} より大きい数 ${show(peak)} がある（max は割合の 100 や満点など、数が越えない上限）`);
    }
    const lines = splitlines(e.caption ?? "");
    if (!(lines.length === 0 || (lines.length === 1 && lines[0] === e.caption))) throw new KumuError(`${loc}（bars）.caption: 何の数かは 1 行に書く（改行しない）: ${show(e.caption)}`);
  }

  /** flow のノードと矢印を確かめる。矢印の両端は、同じ flow のノード。 */
  flowCheck(e: Obj, loc: string): void {
    const ids = new Map<string, number>();
    (e.nodes as Obj[]).forEach((n, i) => {
      const l = `${loc}（flow）.nodes[${i}]`;
      specCheck(n, FLOW_NODE, l);
      if (ids.has(n.id)) throw new KumuError(`${l}.id: 「${n.id}」は nodes[${ids.get(n.id)}] と同じ（ノードの id は 1 つずつ違う名前にする）`);
      ids.set(n.id, i);
    });
    const names = [...ids.keys()].join("・");
    (e.edges as Obj[]).forEach((g, i) => {
      const l = `${loc}（flow）.edges[${i}]`;
      specCheck(g, FLOW_EDGE, l);
      const [a, b] = (["from", "to"] as const).map((k) => {
        const v: string = g[k], at = v.lastIndexOf(".");
        const [id, side] = ids.has(v) || at < 0 ? [v, null] : [v.slice(0, at), v.slice(at + 1)];
        if (!ids.has(id)) throw new KumuError(`${l}.${k}: 「${v}」は nodes の id にない（nodes の id: ${names}。flow の外の部品とつなぐなら、flow の外に arrow を書く）`);
        if (side !== null && !has(SITE, side)) throw new KumuError(`${l}.${k}: 「${v}」の辺「${side}」はない（top・bottom・left・right）`);
        return id;
      });
      if (a === b) throw new KumuError(`${l}: from と to が同じノード「${a}」（自分へ戻る矢印は引けない）`);
    });
  }

  /** flow の段: ノードを左から順の段に分け、ノードの (tag, x, y, w, h) を flow の左上から、矢印を arrow の形で、全体の高さを返す。
   * 戻る矢印（書いた順に辿って、辿っている途中のノードへ戻るもの）は段の計算から外す。戻り・飛び越しは、同じ段のノードをよけて外を回る。 */
  flowLayout(e: Obj, w: number, loc: string): { h: number; nodes: [Obj, number, number, number, number][]; edges: Obj[] } {
    const nodes = e.nodes as Obj[], edges = e.edges as Obj[], at = new Map(nodes.map((n, i) => [n.id as string, i]));
    const end = (v: string): [number, string | null] => (at.has(v) ? [at.get(v)!, null] : [at.get(v.slice(0, v.lastIndexOf(".")))!, v.slice(v.lastIndexOf(".") + 1)]);
    const ends = edges.map((g) => [end(g.from), end(g.to)] as const);
    const outs = nodes.map((_, i) => ends.flatMap(([[a], [b]], k) => (a === i ? [[k, b] as const] : [])));
    const seen = nodes.map(() => 0), back = new Set<number>();
    const visit = (u: number): void => {
      seen[u] = 1;
      for (const [k, v] of outs[u]!) if (seen[v] === 1) back.add(k); else if (!seen[v]) visit(v);
      seen[u] = 2;
    };
    nodes.forEach((_, u) => { if (!seen[u]) visit(u); });
    const rank = nodes.map(() => 0); // 戻る矢印を除けば循環はないので、ノードの数だけ回せば最長の道の段に決まる
    for (let n = 0; n < nodes.length; n++) ends.forEach(([[a], [b]], k) => { if (!back.has(k)) rank[b] = Math.max(rank[b]!, rank[a]! + 1); });
    const nr = Math.max(...rank) + 1;
    const cols = Array.from({ length: nr }, (_, r) => nodes.flatMap((_, i) => (rank[i] === r ? [i] : [])));
    const labelW = (g: Obj): number => specTextW(specMd(g.label, RED_TEXT, loc), 11, false, false, this.metrics) + 0.06;
    const route = ends.map(([[a, sa], [b, sb]], k): string => {
      if (sa || sb) return sa === sb ? sa! : "sided";
      const horizontalLabel = has(edges[k]!, "label") && TB.includes(edges[k]!.labelSide);
      if (!back.has(k) && rank[b]! - rank[a]! === 1) return "next";
      const side = back.has(k) ? "bottom" : "top", other = side === "bottom" ? "top" : "bottom";
      const clear = (s: string): boolean => [a, b].every((i) => cols[rank[i]!]!.at(s === "top" ? 0 : -1) === i);
      if (clear(side)) return side;
      if (clear(other)) return other;
      return Math.abs(rank[b]! - rank[a]!) === 1 && !horizontalLabel ? "next" : `around-${side}`;
    });
    const gaps = Array.from({ length: nr - 1 }, (_, r) => Math.max(GAP_ARROW, ...edges.flatMap((g, k) => {
      const [[a, sa], [b, sb]] = ends[k]!;
      const facing = rank[a]! < rank[b]! ? sa === "right" && sb === "left" : sa === "left" && sb === "right";
      const around = route[k]!.startsWith("around-") || (route[k] === "next" && has(g, "label") && TB.includes(g.labelSide) && [a, b].some((i) => cols[rank[i]!]!.length > 1));
      if (Math.abs(rank[b]! - rank[a]!) !== 1 || Math.min(rank[a]!, rank[b]!) !== r || !(route[k] === "next" || facing || around)) return [];
      const straight = cols[r]!.length === 1 && cols[r + 1]!.length === 1; // 1 つだけの段どうしは中央がそろう
      const tip = (g.arrowhead ?? true) ? HEAD_IN * (g.lineWidth ?? 1.25) : 0;
      return [...(has(g, "label") ? [straight ? labelW(g) + 2 * ARROW_PAD + 0.1 : 2 * (labelW(g) + 2 * LABEL_GAP + (has(g, "num") ? NUM.xsmall![0] / 2 : 0)) + 0.1] : []),
        ...(has(g, "num") ? [(around ? 2 : 1) * (2 * (NUM.xsmall![0] / 2 + NUM_END) + tip + 0.05)] : [])];
    })));
    const rad = NUM.xsmall![0] / 2;
    const room = (side: string): number => sum(edges.map((g, k) => (route[k] === side ? U_GAP + (has(g, "num") ? rad : 0)
      + (has(g, "label") ? labelW(g) + 2 * LABEL_GAP : 0) : 0)));
    const cw = (w - sum(gaps) - room("left") - room("right")) / nr;
    const tags: Obj[] = nodes.map((n) => ({ type: "tag", ...n }));
    tags.forEach((t, i) => {
      const size = t.fontSize ?? 11, parts = specMd(t.text, RED_TEXT, `${loc}.nodes[${i}]`);
      const center = (t.align ?? "center") === "center";
      const pad = center || t.shape === "ellipse" ? INSET : boxTextPad(parts, size, t.padding ?? null);
      // 見積もりと描画が、run の文字サイズから決まる同じ余白を使う。
      if (!center && t.shape !== "ellipse") t.padding = pad;
      const need = specTextW(parts, size, t.mono ?? false, t.bold ?? true, this.metrics) + 2 * pad;
      if (need > cw + 0.01)
        throw new KumuError(`${loc}（flow）.nodes[${i}]: 「${specPlain(specMd(t.text))}」の 1 行が、1 段の幅 ${fixed(cw)} in に収まらない（段が ${nr} つあり、この行には ${fixed(need)} in 要る）。`
          + "文を短くするか、<br> で行を分けるか、flow を 2 つに分ける");
    });
    const rh = cols.map((c) => Math.max(...c.map((i) => this.measure(tags[i]!, cw, `${loc}.nodes[${i}]`))));
    const ch = cols.map((c, r) => c.length * rh[r]! + GAP * (c.length - 1));
    const body = Math.max(...ch);
    const out: [Obj, number, number, number, number][] = [];
    let x = 0;
    cols.forEach((c, r) => {
      c.forEach((i, j) => out[i] = [tags[i]!, x, (body - ch[r]!) / 2 + j * (rh[r]! + GAP), cw, rh[r]!]);
      x += cw + (gaps[r] ?? 0);
    });
    ends.forEach(([[a], [b]], k) => {
      // 横の区間が既にあれば直線を保ち、実際に折れる辺だけ外側へ回す。
      if (route[k] === "next" && has(edges[k]!, "label") && TB.includes(edges[k]!.labelSide)
        && Math.abs(out[a]![2] + out[a]![4] / 2 - out[b]![2] - out[b]![4] / 2) > 0.01) route[k] = "around-top";
    });
    const arrows = edges.map((g, k) => {
      const [[ai, sa], [bi, sb]] = ends[k]!;
      // flow の外の id で辺の意味が変わらないよう、解いた両端をそのまま渡す。
      const a: Obj = { type: "arrow", ...g, _ends: [[nodes[ai]!.id, sa], [nodes[bi]!.id, sb]] };
      if (!sa && !sb && (route[k] === "bottom" || route[k] === "top")) a._ends.forEach((p: [string, string | null]) => p[1] = route[k]!);
      else if (route[k] === "next") a.route = "bent"; // 中央がそろえば link がまっすぐ引く
      else if (route[k]!.startsWith("around-")) {
        // 外側の横区間へは列間から出て、同じ列のノードをよける。
        const [, ax, ay, aw, ah] = out[ai]!, [, bx, by, bw, bh] = out[bi]!;
        const forward = rank[ai]! < rank[bi]!, sx = forward ? ax + aw : ax, tx = forward ? bx : bx + bw;
        // 隣り合う列でも外側に横の区間を残し、上下の札を置けるようにする。
        const lane = Math.abs(rank[bi]! - rank[ai]!) === 1 ? 4 : 2;
        const gx = sx + (forward ? gaps[rank[ai]!]! / lane : -gaps[rank[ai]! - 1]! / lane);
        const hx = tx + (forward ? -gaps[rank[bi]! - 1]! / lane : gaps[rank[bi]!]! / lane);
        const side = route[k] === "around-bottom" ? "bottom" : "top";
        if (has(g, "label")) a.labelSide = g.labelSide ?? side;
        const y = side === "bottom" ? body + U_GAP : -U_GAP;
        a._path = [[sx, ay + ah / 2], [gx, ay + ah / 2], [gx, y], [hx, y], [hx, by + bh / 2], [tx, by + bh / 2]];
      }
      return a;
    });
    // 札・番号・U 字の範囲は、実際に引く処理で測る。後続の部品をよけて U 字が伸びないよう、深さもここで確定する。
    const probeArrows = (outside: boolean): SpecPage => {
      const p = new SpecPage(this.base ?? "", this.bg);
      out.forEach(([t, nx, ny, nw, nh], i) => p.place(t, nx, ny, nw, nh, `${loc}.nodes[${i}]`));
      arrows.forEach((a, i) => { if (outside || !a._path) p.arrows.push([a, `${loc}.edges[${i}]`, [0, 0], null]); });
      p.connectArrows();
      return p;
    };
    if (arrows.some((a) => a._path)) {
      // 横に重なる経路と札だけをよけ、別の列間では同じ高さの帯を使う。
      const natural = probeArrows(false);
      const occupied = natural.placed.map(([, , r]) => r);
      arrows.forEach((a, k) => {
        if (!a._path) return;
        const path = a._path as Pt[], down = path[2]![1] > body, radius = has(a, "num") ? rad : 0;
        const lab = has(a, "label") ? this.arrowLabel(a, `${loc}.edges[${k}]`, 0, 0, TB.includes(a.labelSide), radius, false) : null;
        const low = Math.min(-radius, lab?.[1] ?? 0), high = Math.max(radius, lab ? lab[1] + lab[3] : 0);
        const verticalRoom = lab && has(a, "num") && !TB.includes(a.labelSide) ? 2 * (radius + NUM_END) + lab[3] + 2 * MARK_CLEAR : 0;
        const xs = path.map(([px]) => px), mids = has(a, "num") ? [path[2]![0], path[3]![0]] : [(path[2]![0] + path[3]![0]) / 2];
        const left = Math.min(...xs, ...(lab ? mids.map((mx) => mx + lab[0]) : []));
        const right = Math.max(...xs, ...(lab ? mids.map((mx) => mx + lab[0] + lab[2]) : []));
        const hits = occupied.filter(([x, , w]) => x < right && left < x + w);
        let y = down ? body + U_GAP + Math.max(-low, verticalRoom) : -U_GAP - Math.max(high, verticalRoom);
        for (;;) {
          const clashes = hits.filter(([, ry, , rh]) => y + low < ry + rh + U_GAP - 1e-9 && ry < y + high + U_GAP - 1e-9);
          if (!clashes.length) break;
          y = down ? Math.max(...clashes.map(([, ry, , rh]) => ry + rh)) + U_GAP + Math.max(-low, verticalRoom)
            : Math.min(...clashes.map(([, ry]) => ry)) - U_GAP - Math.max(high, verticalRoom);
        }
        for (const i of [2, 3]) path[i] = [path[i]![0], y];
        occupied.push([left, y + low, right - left, high - low]);
      });
    }
    const probe = probeArrows(true);
    arrows.forEach((a, i) => {
      const u = probe.uEnds(a);
      if (!u) return;
      const side = u[0]![1], flat = TB.includes(side), sign = side === "bottom" || side === "right" ? 1 : -1;
      const base = Math.max(...u.map(([id]) => {
        const [nx, ny, nw, nh] = probe.ids.get(id)!;
        return sign * (flat ? ny + (sign > 0 ? nh : 0) : nx + (sign > 0 ? nw : 0));
      }));
      const pts = probe.lines.find(([l]) => l === `${loc}.edges[${i}]`)![1];
      a.depth = sign * pts[1]![flat ? 1 : 0] - base;
    });
    const rects = probe.placed.map(([, , r]) => r);
    const points = probe.lines.flatMap(([, ps]) => ps);
    const left = Math.min(0, ...rects.map(([rx]) => rx), ...points.map(([px]) => px));
    const right = Math.max(...rects.map(([rx, , rw]) => rx + rw), ...points.map(([px]) => px));
    const top = Math.min(0, ...rects.map(([, ry]) => ry), ...points.map(([, py]) => py));
    const bottom = Math.max(...rects.map(([, ry, , rh]) => ry + rh), ...points.map(([, py]) => py));
    if (right - left > w + 0.01) throw new KumuError(`${loc}（flow）: 矢印と札を含む幅 ${fixed(right - left)} in が ${fixed(w)} in に収まらない。札を短くするか、辺を変えるか、flow を 2 つに分ける`);
    out.forEach((n) => { n[1] -= left; n[2] -= top; });
    arrows.forEach((a) => { if (a._path) a._path = a._path.map(([px, py]: Pt) => [px - left, py - top]); });
    return { h: bottom - top, nodes: out, edges: arrows };
  }

  connectArrows(): void {
    // U 字は狭いものから引き、広いものがその外を回る（ほかの矢印は書いた順のまま先に）
    const order = this.arrows.map((a) => [a, Boolean(this.uEnds(a[0])), this.uSpan(a[0])] as const);
    order.sort((x, y) => Number(x[1]) - Number(y[1]) || x[2] - y[2]);
    for (const [[e, l, origin, bounds]] of order) this.link(e, l, origin, bounds);
    this.marks();
  }

  /** flow が引く矢印の場所。座標を書かないので、置き直しを勧める警告を出さない */
  private flowEdges = new Set<string>();

  ganttCheck(e: Obj, loc: string): void {
    const n = e.periods.length;
    const MDISH = /\*\*|`|\]\(|<br>/;
    const badCol = (e.periods as string[]).find((c) => MDISH.test(c));
    if (badCol) throw new KumuError(`${loc}（gantt）.periods: ガントの列の名前には記法を書けない: ${show(badCol)}`);
    (e.rows as Obj[]).forEach((r, i) => {
      const l = `${loc}（gantt）.rows[${i}]`;
      specCheck(r, GANTT_ROW, l);
      const k = ["name", "note"].find((k) => MDISH.test(r[k] ?? ""));
      if (k && r[k]) throw new KumuError(`${l}: ガントの項目と補足には記法を書けない（改行は \\n）: ${show(r[k])}`);
      (r.bars ?? []).forEach((b: unknown, j: number) => {
        specCheck(b, GANTT_BAR, `${l}.bars[${j}]`);
        if (!(b.from <= b.to && b.to <= n)) throw new KumuError(`${l}.bars[${j}]: from・to は 1〜${n}（periods の何列目か。両端を含む）で、from ≤ to`);
        if ((b.text ?? "").split("\n").length - 1 > 1) throw new KumuError(`${l}.bars[${j}].text: バーの文字は 2 行まで（1 行 5 字ほど。改行の位置は \\n で決める。slides-pages-010）`);
      });
      (r.marks ?? []).forEach((m: unknown, j: number) => {
        specCheck(m, GANTT_MARK, `${l}.marks[${j}]`);
        if (!(1 <= m.at && m.at <= n + 1)) throw new KumuError(`${l}.marks[${j}].at: 1〜${n + 1}（today と同じ。1 が 1 列目の左端、1.5 が 1 列目の中ほど）`);
        if (m.text.includes("\n")) throw new KumuError(`${l}.marks[${j}].text: 節目の言葉は 1 行（短い名前にし、詳しいことは補足の列に書く）`);
        if (MDISH.test(m.text)) throw new KumuError(`${l}.marks[${j}].text: 節目の言葉には記法を書けない: ${show(m.text)}`);
      });
    });
    if (has(e, "today") && !(1 <= e.today && e.today <= n + 1)) throw new KumuError(`${loc}（gantt）.today: 1〜${n + 1}（1 が 1 列目の左端、1.5 が 1 列目の中ほど）`);
  }

  /** ガントの列の幅、月の列の幅、表のセル、見出しの行の高さ、行の高さ（余りを足す前）、行ごとの (段の数, [(段, 何番目, バー)])。 */
  ganttLayout(e: Obj, w: number, loc: string): [number[], number, string[][], number, number[], [number, [number, number, Obj][]][]] {
    const n = e.periods.length, note = (e.rows as Obj[]).some((r) => has(r, "note"));
    const cw = note ? Math.min(G_COL, (w - G_HEAD - G_NOTE) / n) : (w - G_HEAD) / n;
    if (cw < G_COL_MIN) throw new KumuError(`${loc}（gantt）: 列が多くて 1 列が ${fixed(cw)} in になる（${G_COL_MIN} in 以上。期間を分けるか、週を月にまとめる）`);
    const widths = [G_HEAD, ...Array(n).fill(cw), ...(note ? [w - G_HEAD - n * cw] : [])];
    const rows: string[][] = [["", ...e.periods, ...(note ? [""] : [])], ...(e.rows as Obj[]).map((r) => [r.name, ...Array(n).fill(""), ...(note ? [r.note ?? ""] : [])])];
    const hs: number[] = [], lanes: [number, [number, number, Obj][]][] = [];
    (e.rows as Obj[]).forEach((r, ri) => {
      const cells = rows[ri + 1]!;
      // バーと節目が占める [左, 右)。左から順に、空いたいちばん上の段に置く
      const spans: [number, number, number, Obj][] = [...(r.bars ?? []).map((b: Obj, j: number) => [b.from, b.to + 1, j, b]),
        ...(r.marks ?? []).map((m: Obj, j: number) => { const g = SpecPage.ganttMark(m, cw, n, this.metrics); return [g[0], g[1], j, m]; })];
      const ends: number[] = [], lane: [number, number, Obj][] = [];
      for (const [a, z, j, o] of [...spans].sort((p, q) => p[0] - q[0])) {
        let k = ends.findIndex((end) => end <= a + 1e-9);
        if (k < 0) k = ends.length;
        ends.splice(k, 1, z);
        lane.push([k, j, o]);
      }
      const nl = Math.max(ends.length, 1);
      hs.push(Math.max(nl * G_BAR + (nl - 1) * G_LANE + 2 * G_PAD, tableH(widths, [cells], 11, 0.36, false, [], true, this.metrics)));
      lanes.push([nl, lane]);
    });
    return [widths, cw, rows, tableH(widths, rows.slice(0, 1), 11, 0.36, true, [], true, this.metrics), hs, lanes];
  }

  /** 節目の印と言葉が占める [左, 右)、言葉の幅（in）、言葉を印の左に置くか。 */
  static ganttMark(m: Obj, cw: number, n: number, metrics?: TextMetrics): [number, number, number, boolean] {
    const tw = (emWidth(m.text, false, false, undefined, metrics) * 11) / 72 + 0.1;
    const side = (G_MARK / 2 + G_MARK_GAP + tw) / cw;
    const left = m.at + side > n + 1;
    return left ? [m.at - side, m.at + G_MARK / 2 / cw, tw, true] : [m.at - G_MARK / 2 / cw, m.at + side, tw, false];
  }

  /** [slides-component-025] ガント */
  gantt(e: Obj, x: number, y: number, w: number, h: number, loc: string): void {
    const [widths, cw, rows, hd, hs0, lanes] = this.ganttLayout(e, w, loc);
    const n = e.periods.length;
    const hs = hs0.map((v) => v + Math.max(h - hd - sum(hs0), 0) / hs0.length);
    this.index.push([loc, rows.flat().join(" ")]);
    this.emit("table", loc, e, { x, y, widths, rows, size: 11, header: true, first_col: true, zebra: false, align: ["left", ...Array(n).fill("center"), ...Array(widths.length - n - 1).fill("left")],
      mono_cols: [], row_h: [hd, ...hs], fills: [], vlines: [1, n] });
    const x0 = x + G_HEAD;
    let top = y + hd;
    if (has(e, "today")) { // バーの下に引く
      const tx = x0 + (e.today - 1) * cw;
      this.emit("arrow", `${loc}.today`, null, { x1: tx, y1: top, x2: tx, y2: top + sum(hs), color: RED, head: false, weight: 1.5 });
    }
    lanes.forEach(([nl, lane], i) => {
      const rh = hs[i]!;
      const by = top + (rh - nl * G_BAR - (nl - 1) * G_LANE) / 2;
      for (const [k, j, b] of lane) {
        const ly = by + k * (G_BAR + G_LANE);
        if (has(b, "at")) { // 節目
          const l = `${loc}.rows[${i}].marks[${j}]`, [a, , tw, left] = SpecPage.ganttMark(b, cw, n, this.metrics);
          const mx = x0 + (b.at - 1) * cw;
          if (left && a < 1 - 1e-9) this.warns.push(`${l}.text: 節目の言葉「${b.text}」が表の月の列に収まらない見込み。短くする`);
          this.index.push([l, b.text]);
          this.emit("box", l, null, { x: mx - G_MARK / 2, y: ly + (G_BAR - G_MARK) / 2, w: G_MARK, h: G_MARK, fill: specColor("RED"), kind: "DIAMOND" });
          this.emit("text", `${l}.text`, null, { x: left ? mx - G_MARK / 2 - G_MARK_GAP - tw : mx + G_MARK / 2 + G_MARK_GAP, y: ly, w: tw, h: G_BAR,
            parts: b.text, size: 11, color: specColor("TEXT"), align: left ? "END" : "START", valign: "MIDDLE", spacing: 100, edge: true });
          continue;
        }
        const l = `${loc}.rows[${i}].bars[${j}]`, status = b.status ?? "plan";
        const fill = GANTT_STATUS[status]!, tbd = status === "tbd";
        const [on, emph] = status === "critical" ? ["RED_TEXT", "RED_TEXT"] : (ON_FILL[fill] ?? ["TEXT", "RED_TEXT"]);
        const parts = specMd(b.text ?? "", specColor(emph), l);
        this.index.push([l, specPlain(parts)]);
        const bw = (b.to - b.from + 1) * cw - 2 * G_INSET;
        if (sum(specPlain(parts).split("\n").map((ln) => estLines(ln, bw - 2 * INSET, 9, false, true, this.metrics))) > 2)
          this.warns.push(`${l}.text: バーの文字が 3 行以上に折り返す見込み「${specPlain(parts)}」。短くするか、\\n で 2 行に分ける（1 行 5 字ほど）`);
        this.emit("text", l, null, { x: x0 + (b.from - 1) * cw + G_INSET, y: ly, w: bw, h: G_BAR,
          parts, size: 9, color: specColor(on), bold: true, align: "CENTER", valign: "MIDDLE", spacing: 100, fill: specColor(fill), line: tbd ? SUB : null, dash: tbd, ...(has(e, "shape") ? { kind: SHAPES[deckShape(e.shape)] } : {}) });
      }
      top += rh;
    });
  }

  static barTicks = barTicks;

  /** [slides-component-026] 棒グラフ（slides-visual-055、deck-design）。 */
  bars(e: Obj, x: number, y: number, w: number, h: number, loc: string): void {
    const items = e.items as [string, any][], hot = new Set<number>(e.highlight ?? []), line = e.lineChart ?? null, th = e.threshold ?? null, names: string[] | null = e.series ?? null, stack = e.stacked ?? null;
    const tent = new Set<string>(((e.tentative ?? []) as (number | number[])[]).map((t) => (Array.isArray(t) ? t.join(",") : String(t)))); // 棒の番号か "棒,系列"
    const nums: number[] = [...items.flatMap(([, vs]) => (names ? vs : [vs])), ...(th ? [th.value] : [])];
    let dp: number | null = Math.max(...nums.map(places)); // 棒と直線の数字の小数の桁は、いちばん桁の多い値にそろえる
    dp = 0 < dp && dp <= 6 ? dp : null;
    const sums: number[] = truth(stack) ? items.map(([, vs]) => (dp ? roundHalfEven(fsum(vs), dp) : fsum(vs))) : [];
    let top: number = e.max || Math.max(...nums, ...sums) || 1;
    if (truth(e.ticks) && !has(e, "max")) top = barTicks(top, true).at(-1)![0];
    const unitDefault = names ? "" : (e.unit ?? "");
    const fmt = (v: number, unit: string = unitDefault, d: number | null = dp): string =>
      (d !== null ? decFixed(v + 0, d) : commaNum(v)) + (strip(unit) ? " " + strip(unit) : "");
    const tl = th ? [strip(th.label ?? ""), fmt(th.value)].filter(Boolean).join(" ") : null;
    const tw = th ? (emWidth(tl!, false, false, undefined, this.metrics) * 11) / 72 + 0.1 : 0;
    const cells = (vs: any): string => (names ? names.map((s, j) => `${s} ${fmt(vs[j])}`).join(" ") : fmt(vs));
    const unit = strip(e.unit ?? "");
    this.index.push([loc, (e.caption ? e.caption + " " : "") + items.map(([n, v], i) => `${n} ${cells(v)}` + (truth(stack) ? ` 計 ${fmt(sums[i]!)}` : "")).join(" ") + (th ? ` ${tl}` : "") + (names && unit ? ` 単位: ${unit}` : "")]);
    const bar = (i: number): string => specColor(hot.has(i) ? "RED" : hot.size && !line ? "SUB" : "NAVY");
    const isT = (i: number, j: number | null = null): boolean => tent.has(String(i)) || (j !== null && tent.has(`${i},${j + 1}`));
    const look = (i: number, fill: string, j: number | null = null): Obj => (isT(i, j) ? { fill: specColor("CARD"), line: fill, dash: true } : { fill });
    const tag = (i: number, j: number | null = null): string => (isT(i, j) ? "（仮）" : "");
    const num = (i: number, v: number, inside = false): Part[] => {
      const [plain, emph] = inside && !isT(i) ? ["WHITE", "ON_RED"] : ["TEXT", "RED_TEXT"];
      return [[fmt(v), { bold: true, color: specColor(hot.has(i) ? emph : plain) }]];
    };
    const common = { size: 11, color: specColor("TEXT"), spacing: 100, edge: true }, pad = 11 / 72 + 0.02;
    const fits = (t: string, hh: number, bw: number): boolean => hh >= B_LABEL && (emWidth(t, false, true, undefined, this.metrics) * 11) / 72 + 2 * INSET <= bw;
    const thr = (k: Obj): void => this.emit("arrow", `${loc}.threshold`, null, { ...k, color: RED, head: false, dash: true, weight: 1.25 });
    if (e.caption) {
      this.emit("text", `${loc}.caption`, null, { x, y, w, h: B_LABEL - 0.04, parts: [[e.caption, { bold: true }]], align: "CENTER", valign: "BOTTOM", ...common });
      if (estLines(e.caption, w, 11, false, true, this.metrics) > 1) this.warns.push(`${loc}: 何の数か（caption）「${e.caption}」が折り返す見込み（幅 ${fixed(w)} in）。短くする`);
      [y, h] = [y + B_LABEL, h - B_LABEL];
    }
    const thl = (k: Obj): void => this.emit("text", `${loc}.threshold.label`, null, { ...k, parts: [[tl, { color: specColor("RED_TEXT") }]], ...common });
    const ticks: [number, string, number][] = truth(e.ticks) ? barTicks(top).map(([v, s]) => [v, s, (emWidth(s, false, false, undefined, this.metrics) * 11) / 72 + 0.1]) : [];
    const tick = (i: number, s: string, k: Obj): void => this.emit("text", `${loc}.ticks[${i}]`, null, { ...k, parts: [[s, { color: SUB }]], ...common });
    const crowd = (gap: number, need: number): void => {
      if (gap < need) this.warns.push(`${loc}: 目盛りの数字が重なる見込み（間が ${fixed(gap)} in）。グラフを広げるか、ticks を外す`);
    };
    if (truth(e.horizontal)) {
      h -= ticks.length ? B_LABEL : 0; // 目盛りの数の行
      const lw = Math.min((Math.max(...items.map(([n]) => emWidth(n, false, false, undefined, this.metrics))) * 11) / 72 + 0.1, w * 0.35);
      const vw = (Math.max(...items.map(([, v]) => emWidth(fmt(v), false, true, undefined, this.metrics))) * 11) / 72 + 0.05;
      const y0 = y + (th ? B_LABEL : 0); // 直線の札の行
      const x0 = x + lw + 0.1, pw = w - lw - vw - 0.2, rh = (y + h - y0) / items.length;
      if (rh < B_ROW - 1e-6) throw new KumuError(`${loc}（bars）: h が小さくて 1 本の行が ${fixed(rh)} in になる（${B_ROW} in 以上。h を省くと 1 本 ${B_ROW} in）`);
      const bh = Math.min((rh * B_BAR) / B_ROW, B_MAX);
      if (pw < 1) throw new KumuError(`${loc}（bars）: 棒を引く幅が ${fixed(pw)} in しかない（名前か数字が長い。短くするか、幅を広げる）`);
      if (th && tw > w) throw new KumuError(`${loc}（bars）: 直線の札「${tl}」が幅 ${fixed(w)} in に収まらない（label を短くするか、幅を広げる）`);
      const tx = th ? x0 + (th.value / top) * pw : 0;
      items.forEach(([n, v], i0) => {
        const i = i0 + 1;
        const cy = y0 + (i - 1) * rh, bl = (v / top) * pw, l = `${loc}.items[${i - 1}]`;
        if (estLines(n, lw, 11, false, false, this.metrics) > 1) this.warns.push(`${l}: 棒の名前「${n}」が折り返す見込み（名前の列 ${fixed(lw)} in）。短くする`);
        this.emit("text", `${l}.name`, null, { x, y: cy, w: lw, h: rh, parts: n, align: "END", valign: "MIDDLE", ...common });
        if (bl >= B_DRAW) this.emit("box", l, null, { x: x0, y: cy + (rh - bh) / 2, w: bl, h: bh, ...look(i, bar(i)), kind: "RECTANGLE", title: BAR_MARK, alt: `${n}${tag(i)} ${fmt(v)}` });
        const nw = (emWidth(fmt(v), false, true, undefined, this.metrics) * 11) / 72;
        if (th && x0 + bl <= tx && tx <= x0 + bl + 0.08 + nw) { // 直線が数字を通る
          if (bl < nw + 2 * pad) this.warns.push(`${l}: 直線（threshold）が数字「${fmt(v)}」に重なる見込み（棒が短くて数字を中に入れられない）`);
          else {
            this.emit("text", `${l}.value`, null, { x: x0 + bl - nw - pad - 0.1, y: cy, w: nw + 0.1, h: rh, parts: num(i, v, true), align: "END", valign: "MIDDLE", ...common });
            return;
          }
        }
        this.emit("text", `${l}.value`, null, { x: x0 + bl + 0.08, y: cy, w: vw, h: rh, parts: num(i, v), valign: "MIDDLE", ...common });
      });
      this.emit("arrow", `${loc}.base`, null, { x1: x0, y1: y0, x2: x0, y2: y + h, color: RULE, head: false, weight: 0.75 });
      if (ticks.length) {
        this.emit("arrow", `${loc}.axis`, null, { x1: x0, y1: y + h, x2: x0 + pw, y2: y + h, color: RULE, head: false, weight: 0.75 });
        ticks.forEach(([v, s, sw], i) => tick(i, s, { x: x0 + (v / top) * pw - sw / 2, y: y + h, w: sw, h: B_LABEL, align: "CENTER", valign: "MIDDLE" }));
        crowd((ticks[1]![0] / top) * pw, Math.max(...ticks.map((t) => t[2])) - 0.04);
      }
      if (th) {
        thr({ x1: tx, y1: y0, x2: tx, y2: y + h });
        thl({ x: Math.max(Math.min(tx - tw / 2, x + w - tw), x), y, w: tw, h: B_LABEL - 0.04, align: "CENTER", valign: "BOTTOM" });
      }
      return;
    }
    let keys: [string, string][] = [];
    if (names) { // 凡例の行: 色の四角と名前を左から、単位を右端に
      keys = B_SERIES.slice(0, names.length).map(([f, c]) => [specColor(f), specColor(c)]);
      let kx = x;
      names.forEach((s, j) => {
        const nw = (emWidth(s, false, false, undefined, this.metrics) * 11) / 72 + 0.1;
        this.emit("box", `${loc}.series[${j}]`, null, { x: kx, y: y + (B_LABEL - B_KEY) / 2, w: B_KEY, h: B_KEY, fill: keys[j]![0], kind: "RECTANGLE" });
        this.emit("text", `${loc}.series[${j}].name`, null, { x: kx + B_KEY + 0.06, y, w: nw, h: B_LABEL, parts: s, valign: "MIDDLE", ...common });
        kx += B_KEY + 0.06 + nw + B_KEY_GAP;
      });
      let end = kx - B_KEY_GAP; // 最後の名前の右端
      if (unit) {
        const uw = (emWidth(`単位: ${unit}`, false, false, undefined, this.metrics) * 11) / 72 + 0.1;
        this.emit("text", `${loc}.unit`, null, { x: x + w - uw, y, w: uw, h: B_LABEL, parts: [[`単位: ${unit}`, { color: SUB }]], align: "END", valign: "MIDDLE", ...common });
        end = kx + uw;
      }
      if (end > x + w) this.warns.push(`${loc}: 凡例の行が幅 ${fixed(w)} in に収まらない見込み。系列の名前か単位を短くするか、幅を広げる`);
      [y, h] = [y + B_LABEL, h - B_LABEL];
    }
    let tcw = 0;
    if (ticks.length) { // 目盛りの数の列を左に取る
      tcw = Math.max(...ticks.map((t) => t[2])) + 0.04;
      [x, w] = [x + tcw, w - tcw];
    }
    const lh = line ? B_LINE + (line.caption ? B_LABEL : 0) : 0; // 折れ線の段
    const pw = w - (th ? tw + 0.08 : 0); // 直線の札は棒の右に置く
    if (th && pw < 1) throw new KumuError(`${loc}（bars）: 直線の札「${tl}」を右に置くと、棒を引く幅が ${fixed(pw)} in しかない（label を短くするか、幅を広げる）`);
    const slot = pw / items.length, ph = h - 2 * B_LABEL - lh;
    let bw = Math.min(slot * B_FILL, B_MAX);
    const base = y + h - B_LABEL;
    if (ph < 0.5)
      throw new KumuError(`${loc}（bars）: h が小さくて棒を引く高さが ${fixed(ph)} in しかない` + (line ? `（折れ線の段に ${fixed(lh)} in を使う。h を省くと棒の段は ${B_H - 2 * B_LABEL} in）` : "")
        + (names ? `（凡例の行に ${B_LABEL} in を使う）` : ""));
    if (ticks.length) {
      this.emit("arrow", `${loc}.axis`, null, { x1: x, y1: base - ph, x2: x, y2: base, color: RULE, head: false, weight: 0.75 });
      ticks.forEach(([v, s], i) => tick(i, s, { x: x - tcw, y: base - (v / top) * ph - B_LABEL / 2, w: tcw - 0.04, h: B_LABEL, align: "END", valign: "MIDDLE" }));
      crowd((ticks[1]![0] / top) * ph, (11 * 1.2) / 72);
    }
    const ty = th ? base - (th.value / top) * ph : 0;
    if (names) {
      const k = names.length;
      const gw = truth(stack) ? Math.min(slot * B_FILL, B_MAX) : Math.min(slot * B_GROUP, k * B_MAX + (k - 1) * B_GAP);
      bw = truth(stack) ? gw : (gw - (k - 1) * B_GAP) / k;
      if (bw < 0.1) throw new KumuError(`${loc}（bars）: 棒が ${fixed(bw)} in と細すぎる（名前 ${items.length} 個に ${k} 系列。幅を広げるか、名前か系列を減らす）`);
      items.forEach(([n, vs], i0) => {
        const i = i0 + 1;
        const sx = x + (i - 1) * slot, l = `${loc}.items[${i - 1}]`;
        const bx = sx + (slot - gw) / 2;
        let cur = base;
        let last = -1; // 積み上げで描くいちばん上の段
        if (truth(stack)) (vs as number[]).forEach((v, j) => { if ((v / top) * ph >= B_DRAW) last = j; });
        if (estLines(n, slot, 11, false, false, this.metrics) > 1) this.warns.push(`${l}: 棒の名前「${n}」が折り返す見込み（1 束の幅 ${fixed(slot)} in）。短くする`);
        for (let j = 0; j < Math.min(names.length, vs.length); j++) {
          const s = names[j]!, v = vs[j] as number;
          const bh = (v / top) * ph, lj = `${l}[${j}]`, [fill, ink0] = keys[j]!, t = fmt(v);
          const ink = isT(i, j) ? specColor("TEXT") : ink0; // 点線の枠の中は地が淡い
          const alt = `${n} ${s}${tag(i, j)} ${t}` + (unit ? ` ${unit}` : "");
          if (truth(stack)) {
            if (v === 0) continue;
            const g = j < last ? Math.min(B_SEG, bh / 2) : 0; // 上に段があれば、間を地の色で空ける
            const sy = cur - bh + g, sh = bh - g;
            if (sh >= B_DRAW) this.emit("box", lj, null, { x: bx, y: sy, w: bw, h: sh, ...look(i, fill, j), kind: "RECTANGLE", title: BAR_MARK, alt });
            if (!fits(t, sh, bw)) this.warns.push(`${lj}: 「${s}」の段が低いか細くて、数字「${t}」を中に書けない（書かずに組んだ。要るなら本文に書く）`);
            else {
              if (th && Math.abs(ty - (sy + sh / 2)) < B_LABEL / 2) this.warns.push(`${lj}: 直線（threshold）が段の数字「${t}」に重なる見込み`);
              this.emit("text", `${lj}.value`, null, { x: bx, y: sy, w: bw, h: sh, parts: [[t, { bold: true, color: ink }]], align: "CENTER", valign: "MIDDLE", ...common });
            }
            cur -= bh;
            continue;
          }
          const bj = bx + j * (bw + B_GAP);
          let vy = base - bh - B_LABEL, inside = false;
          if (bh >= B_DRAW) this.emit("box", lj, null, { x: bj, y: base - bh, w: bw, h: bh, ...look(i, fill, j), kind: "RECTANGLE", title: BAR_MARK, alt });
          if (estLines(t, bw + B_GAP, 11, false, true, this.metrics) > 1) this.warns.push(`${lj}: 数字「${t}」が 1 本の幅（${fixed(bw + B_GAP)} in）に収まらない見込み。unit を大きくして桁を減らすか、幅を広げる`);
          if (th && vy <= ty && ty <= base - bh) { // 直線が数字を通る
            if (fits(t, bh - pad, bw)) [vy, inside] = [base - bh + pad, true];
            else this.warns.push(`${lj}: 直線（threshold）が数字「${t}」に重なる見込み（棒が低いか細くて数字を中に入れられない）`);
          }
          this.emit("text", `${lj}.value`, null, { x: bj - B_GAP / 2, y: vy, w: bw + B_GAP, h: B_LABEL - 0.04, parts: [[t, { bold: true, color: inside ? ink : specColor("TEXT") }]],
            align: "CENTER", valign: inside ? "TOP" : "BOTTOM", ...common });
        }
        if (truth(stack)) {
          const vy = cur - B_LABEL;
          if (estLines(fmt(sums[i - 1]!), slot, 11, false, true, this.metrics) > 1) this.warns.push(`${l}: 合計「${fmt(sums[i - 1]!)}」が折り返す見込み（1 本の幅 ${fixed(slot)} in）。unit を大きくして桁を減らすか、幅を広げる`);
          if (th && vy <= ty && ty <= cur) this.warns.push(`${l}: 直線（threshold）が合計「${fmt(sums[i - 1]!)}」に重なる見込み`);
          this.emit("text", `${l}.total`, null, { x: sx, y: vy, w: slot, h: B_LABEL - 0.04, parts: [[fmt(sums[i - 1]!), { bold: true, color: specColor("TEXT") }]], align: "CENTER", valign: "BOTTOM", ...common });
        }
        this.emit("text", `${l}.name`, null, { x: sx, y: base + 0.06, w: slot, h: B_LABEL - 0.06, parts: n, align: "CENTER", ...common });
      });
    } else {
      items.forEach(([n, v], i0) => {
        const i = i0 + 1;
        const sx = x + (i - 1) * slot, bh = (v / top) * ph, l = `${loc}.items[${i - 1}]`;
        const bad = ([[n, false], [fmt(v), true]] as [string, boolean][]).filter(([t, b]) => estLines(t, slot, 11, false, b, this.metrics) > 1).map(([t]) => t);
        if (bad.length) this.warns.push(`${l}: 棒の名前か数字「${bad[0]}」が折り返す見込み（1 本の幅 ${fixed(slot)} in）。短くするか、横の棒（horizontal）にする`);
        if (bh >= B_DRAW) this.emit("box", l, null, { x: sx + (slot - bw) / 2, y: base - bh, w: bw, h: bh, ...look(i, bar(i)), kind: "RECTANGLE", title: BAR_MARK, alt: `${n}${tag(i)} ${fmt(v)}` });
        let vy = base - bh - B_LABEL, inside = false;
        if (th && vy <= ty && ty <= base - bh) { // 直線が数字を通る
          if (!fits(fmt(v), bh - pad, bw)) this.warns.push(`${l}: 直線（threshold）が数字「${fmt(v)}」に重なる見込み（棒が低いか細くて数字を中に入れられない）`);
          else [vy, inside] = [base - bh + pad, true];
        }
        this.emit("text", `${l}.value`, null, { x: sx, y: vy, w: slot, h: B_LABEL - 0.04, parts: num(i, v, inside), align: "CENTER", valign: inside ? "TOP" : "BOTTOM", ...common });
        this.emit("text", `${l}.name`, null, { x: sx, y: base + 0.06, w: slot, h: B_LABEL - 0.06, parts: n, align: "CENTER", ...common });
      });
    }
    this.emit("arrow", `${loc}.base`, null, { x1: x, y1: base, x2: x + pw, y2: base, color: RULE, head: false, weight: 0.75 });
    if (th) {
      thr({ x1: x, y1: ty, x2: x + pw, y2: ty });
      thl({ x: x + pw + 0.08, y: ty - B_LABEL / 2, w: tw, h: B_LABEL, valign: "MIDDLE" });
    }
    if (line) { // 点は、段の上の数字の行の下から、棒の段の B_LINE_GAP 上まで
      const vals = line.values as number[], lu = line.unit ?? "";
      const low = y + lh - B_LINE_GAP - B_DOT / 2, span = B_LINE - B_LABEL - B_LINE_GAP - B_DOT, lo = Math.min(...vals), hi = Math.max(...vals);
      const pts: Pt[] = vals.map((v, i) => [x + (i + 0.5) * slot, low - (hi > lo ? (v - lo) / (hi - lo) : 0.5) * span]);
      this.index.push([`${loc}.lineChart`, strip([line.caption ?? "", ...vals.map((v) => fmt(v, lu, null))].join(" "))]);
      if (line.caption) this.emit("text", `${loc}.lineChart.caption`, null, { x, y, w: pw, h: B_LABEL - 0.04, parts: [[line.caption, { color: SUB }]], valign: "BOTTOM", ...common });
      pairs(pts).forEach(([[px, py], [qx, qy]], i) =>
        this.emit("arrow", `${loc}.lineChart.seg[${i}]`, null, { x1: px, y1: py, x2: qx, y2: qy, color: SUB, head: false, weight: 2, dash: isT(i + 1) || isT(i + 2) }));
      pts.forEach(([px, py], i) => {
        const v = vals[i]!, l = `${loc}.lineChart.values[${i}]`;
        if (estLines(fmt(v, lu, null), slot, 11, false, true, this.metrics) > 1) this.warns.push(`${l}: 折れ線の数字「${fmt(v, lu, null)}」が折り返す見込み（1 本の幅 ${fixed(slot)} in）。単位を短くするか、幅を広げる`);
        this.emit("box", l, null, { x: px - B_DOT / 2, y: py - B_DOT / 2, w: B_DOT, h: B_DOT, ...(isT(i + 1) ? { fill: specColor("CARD"), line: SUB, weight: 1.25 } : { fill: SUB }), kind: "ELLIPSE" });
        this.emit("text", `${l}.value`, null, { x: px - slot / 2, y: py - B_DOT / 2 - B_LABEL, w: slot, h: B_LABEL - 0.04, parts: [[fmt(v, lu, null), { bold: true, color: SUB }]],
          align: "CENTER", valign: "BOTTOM", ...common });
      });
    }
  }

  // ---- 大きさ ----
  fixedW(e: Obj): number | null {
    if (e.w === "fit") { // 札の幅を中身の文字に合わせる（左右に 1 字分）
      const size = e.fontSize ?? 11;
      const mono = e.mono ?? false, bold = e.bold ?? e.type === "tag";
      return (Math.max(...specPlain(specMd(e.text)).replace(/\v/g, "\n").split("\n").map((ln) => emWidth(ln, mono, bold, undefined, this.metrics))) * size) / 72 + (2 * size) / 72 + 0.06;
    }
    return e.w || (e.type === "num" ? numW(e.num, e.size ?? "medium", deckShape(e.shape ?? "ellipse"), this.metrics) : e.type === "icon" ? (e.size ?? 0.5) : null);
  }

  /** 縦に並べるときの幅。書いた幅か決まった幅、なければ並びの幅（超えない）。 */
  slotW(e: Obj, w: number): number {
    return Math.min(this.fixedW(e) || w, w);
  }

  widths(e: Obj, w: number, loc: string): [number[], number] {
    const items = (e.items as Obj[]).filter((c) => c.type !== "arrow");
    const gap: number = e.gap ?? (truth(e.arrows) ? GAP_ARROW : GAP);
    if (e.type === "grid") return [Array(items.length).fill((w - gap * (e.columns - 1)) / e.columns), gap];
    const free = w - gap * (items.length - 1);
    const r = e.itemRatios;
    if (truth(r)) {
      if (r.length !== items.length) throw new KumuError(`${loc}: itemRatios の数（${r.length}）が items の数（${items.length}）と違う`);
      return [(r as number[]).map((x) => (free * x) / sum(r)), gap];
    }
    const fx = items.map((c) => this.fixedW(c));
    const flex = fx.filter((f) => f === null).length, used = sum(fx.filter((f): f is number => !!f)), rest = free - used;
    if (rest < 0 || (flex && rest <= 0.3)) throw new KumuError(`${loc}: 幅が足りない（${fixed(w)} in に、決まった幅の部品が ${fixed(used)} in と間が ${fixed(gap * (items.length - 1))} in）`);
    return [fx.map((f) => (f !== null ? f : rest / flex)), gap];
  }

  rowsOf(e: Obj): Obj[][] {
    const items = (e.items as Obj[]).filter((c) => c.type !== "arrow");
    const n = e.type === "grid" ? e.columns : items.length;
    const out: Obj[][] = [];
    for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
    return out;
  }

  /** 幅 w に置いたときの高さ（in）。least なら、文字（と印）が箱に収まる最小の高さ。 */
  measure(e: Obj, w: number, loc: string, least = false): number {
    const kind: string = e.type, size = e.fontSize ?? 11;
    if (has(e, "h") && !least) return e.h;
    if (kind === "text" || kind === "tag") {
      const [s, bul] = kind === "text" ? specBullets(e.text, `${loc}（text）`) : [e.text as string, false];
      const boxed = kind === "tag" || truth(e.backgroundColor) || truth(e.borderColor);
      const center = (e.align ?? (kind === "tag" ? "center" : "left")) === "center";
      const inner = boxed && !center && e.shape !== "ellipse" ? Math.max((e.padding === undefined || e.padding === null ? size / 72 : e.padding) - INSET, 0) : 0;
      const avail = (boxed ? w - 2 * INSET - 2 * inner : w) - (bul ? (size * 1.3) / 72 : 0);
      const body = specTextH(specMd(s, RED_TEXT, loc), avail, size, e.lineSpacing ?? null, e.paragraphSpacing ?? 0, e.mono ?? false, e.bold ?? kind === "tag", false, this.metrics);
      if (least) return body + 2 * INSET;
      if (kind === "tag") return Math.max(0.4, body + (2 * size) / 72);
      return body + (boxed ? (2 * size) / 72 + 0.1 : 0.02);
    }
    if (kind === "card" && (this.mark(e) || this.darkCard(e, loc))) return this.marked(e, 0, 0, w, null, loc)![least ? "least" : "h"];
    if (kind === "stat") {
      const [parts] = this.statParts(e);
      const inner = e.align === "center" ? 0 : STAT_PAD - INSET;
      return specTextH(parts, w - 2 * INSET - 2 * inner, 11, 110, 2, false, false, false, this.metrics) + (least ? 2 * INSET : 2 * STAT_PAD + 0.1);
    }
    if (kind === "card") {
      if (has(e, "itemPitch")) return cardH(w, { head: e.title ?? null, items: (e.items ?? []).map((x: string[]) => [...x]), step: e.itemPitch, size, least, hs: e.titleFontSize ?? null }, this.metrics);
      const [body, bul] = this.cardBody(e, loc);
      return cardH(w, { head: e.title ?? null, body, bullets: bul, size, least, hs: e.titleFontSize ?? null }, this.metrics);
    }
    if (kind === "code") {
      const lines = (e.code as string).split("\n");
      const term = has(e, "title") ? TERM_BAR + (lines.slice(1).filter((ln) => ln.startsWith("$ ")).length * TERM_GAP) / 72 : 0;
      return (sum(lines.map((ln) => estLines(ln, w - 0.4, size, true, false, this.metrics))) * size * 1.2 * 1.1) / 72 + 0.28 + term;
    }
    if (kind === "table") {
      const [ws, rows] = this.tableCells(e, w, loc);
      return tableH(ws, rows, size, e.rowHeight ?? 0.36, e.headerRows ?? true, (e.monoColumns ?? []).map((c: number) => c - 1), e.headerColumn ?? true, this.metrics);
    }
    if (kind === "gantt") {
      const [, , , hd, hs] = this.ganttLayout(e, w, loc);
      return hd + sum(hs);
    }
    if (kind === "bars") {
      if (truth(e.horizontal)) return e.items.length * B_ROW + (has(e, "threshold") ? B_LABEL : 0) + (e.caption ? B_LABEL : 0) + (truth(e.ticks) ? B_LABEL : 0);
      return (e.caption ? B_LABEL : 0) + B_H + (has(e, "lineChart") ? B_LINE + (e.lineChart.caption ? B_LABEL : 0) : 0) + (has(e, "series") ? B_LABEL : 0);
    }
    if (kind === "image") {
      const src = this.src(e, loc);
      const r = src.startsWith("http") ? null : imageRatio(src, this.env.fs);
      if (!r) throw new KumuError(`${loc}（image）: 画像の縦横の比が分からないので h を書く（URL の画像と、読めない形式の手元の画像）`);
      return w / r;
    }
    if (kind === "num") return NUM[e.size ?? "medium"]![0]; // 角丸の番号は幅と高さが違う
    if (kind === "icon") return this.fixedW(e)!;
    if (kind === "list") {
      const rows = this.listRows(e, w, loc);
      return sum(rows.map((r) => r[9])) + (e.gap ?? LIST_GAP) * (rows.length - 1);
    }
    if (kind === "box") return 0;
    if (kind === "flow") return this.flowLayout(e, w, loc).h;
    if (kind === "stack") {
      const hs = (e.items as Obj[]).map((c, i) => [c, i] as const).filter(([c]) => c.type !== "arrow").map(([c, i]) => this.measure(c, this.slotW(c, w), `${loc}.items[${i}]`));
      return sum(hs) + (e.gap ?? GAP) * Math.max(hs.length - 1, 0);
    }
    const [ws, gap] = this.widths(e, w, loc);
    let k = 0;
    const rows = this.rowsOf(e);
    return sum(rows.map((row) => Math.max(...row.map((c) => this.measure(c, ws[k++]!, loc))))) + gap * (rows.length - 1);
  }

  /** list の項目ごとの (場所, 印の種類, 印, 見出しの parts, 本文の parts, 見出しの高さ, 本文の高さ, 文字の上端, 印の上端, 項目の高さ)。 */
  listRows(e: Obj, w: number, loc: string): [string, string, any, Part[], Parts, number, number, number, number, number][] {
    const d = NUM[e.size ?? "medium"]![0], emph = specColor((has(ON_FILL, this.bg) ? ON_FILL[this.bg!]! : ["TEXT", "RED_TEXT"])[1]!);
    const marks = SpecPage.listMarks(e);
    const mw = SpecPage.listMarkW(e, marks, this.metrics);
    const tw = w - mw - MARK_GAP;
    if (tw <= 0.3) throw new KumuError(`${loc}（list）: 幅が足りない（${fixed(w)} in に、印 ${fixed(mw)} in と間 ${MARK_GAP} in）`);
    return (e.items as unknown[]).map((it0, i) => {
      const [kind, v] = marks[i]!;
      const it: Obj = typeof it0 === "string" ? { text: it0 } : (it0 as Obj), l = `${loc}.items[${i}]`;
      const head: Part[] = strip(it.title ?? "") ? [[it.title, { bold: true, size: HEAD_PT }]] : []; // 空白だけの見出しは置かない
      let body: Parts = specMd(it.text ?? "", emph, l);
      body = strip(specPlain(body)) ? body : []; // 記法を外して空白だけの本文は置かない
      const hh = head.length ? specTextH(head, tw, HEAD_PT, 100, 0, false, false, false, this.metrics) : 0;
      const bh = nonEmpty(body) ? specTextH(body, tw, 11, null, 0, false, false, false, this.metrics) : 0;
      const first = ((head.length ? HEAD_PT : firstPt(body, 11, tw, this.metrics)) * 1.2) / 72; // 1 行目の高さ
      const ty = Math.max((d - first) / 2, 0), my = Math.max((first - d) / 2, 0);
      return [l, kind, v, head, body, hh, bh, ty, my, Math.max(my + d, ty + hh + (head.length && nonEmpty(body) ? HEAD_GAP : 0) + bh)];
    });
  }

  /** list の項目ごとの (印の種類, 印)。 */
  static listMarks(e: Obj): [string, any][] {
    return (e.items as unknown[]).map((it0, i) => {
      const it: Obj = isDict(it0) ? it0 : {};
      const m = ["icon", "num", "image"].find((k) => has(it, k));
      const [kind, v] = m ? [m, it[m]] : has(e, "icon") ? ["icon", e.icon] : ["num", (e.start ?? 1) + i];
      return [kind, kind === "num" && Number.isInteger(v) && has(e, "digits") ? (v < 0 ? "-" + String(-v).padStart(e.digits - 1, "0") : String(v).padStart(e.digits, "0")) : v];
    });
  }

  /** list の印の列の幅。いちばん広い印に合わせる。 */
  static listMarkW(e: Obj, marks: [string, any][], metrics?: TextMetrics): number {
    const size = e.size ?? "medium", shape = deckShape(e.shape ?? "ellipse");
    return Math.max(...marks.map(([kind, v]) => (kind === "num" ? numW(v, size, shape, metrics) : NUM[size]![0])));
  }

  list(e: Obj, x: number, y: number, w: number, loc: string): void {
    const dark = has(ON_FILL, this.bg);
    const on = specColor(dark ? ON_FILL[this.bg!]![0] : "TEXT");
    const size = e.size ?? "medium";
    const d = NUM[size]![0], mw = SpecPage.listMarkW(e, SpecPage.listMarks(e), this.metrics);
    const tx = x + mw + MARK_GAP, tw = w - mw - MARK_GAP, mx = x + (mw - d) / 2; // mx はアイコン・画像の左端
    for (const [l, kind, v, head, body, hh, bh, ty, my, ih] of this.listRows(e, w, loc)) {
      this.index.push([l, specPlain(head) + specPlain(body)]);
      if (kind === "num") this.emit("num", `${l}.num`, null, { n: v, cx: x + mw / 2, cy: y + my + d / 2, size, fill: specColor(e.markColor ?? "RED"), ...(has(e, "shape") ? { shape: deckShape(e.shape) } : {}) });
      else if (kind === "icon") this.emit("icon", `${l}.icon`, null, { name: v, x: mx, y: y + my, size: d, color: this.env.hexOf(has(e, "markColor") ? specColor(e.markColor) : on) });
      else this.emit("image", `${l}.image`, null, { src: this.src({ src: v }, l), x: mx, y: y + my, w: d, h: d, alt: specPlain(head.length ? head : body) });
      if (head.length) this.emit("text", `${l}.head`, null, { x: tx, y: y + ty, w: tw, h: Math.max(hh, 0.2), parts: head, size: HEAD_PT, color: dark ? on : specColor("HEAD"), spacing: 100, edge: true });
      if (nonEmpty(body)) // 見出しがあれば、本文は灰色の補足
        this.emit("text", `${l}.text`, null, { x: tx, y: y + ty + hh + (head.length ? HEAD_GAP : 0), w: tw, h: Math.max(bh, 0.2), parts: body, size: 11,
          color: specColor(head.length ? (dark ? "SUB_ON_NAVY" : "SUB") : on), edge: true });
      y += ih + (e.gap ?? LIST_GAP);
    }
  }

  /** カードの印（icon・num・image のどれか）。2 つ以上なら止める。 */
  mark(e: Obj): string | null {
    const ms = ["icon", "num", "image"].filter((k) => has(e, k));
    if (ms.length > 1) throw new KumuError(`カードの印は icon・num・image のどれか 1 つ: ${ms.join("・")}`);
    return ms[0] ?? null;
  }

  /** カードに書いた装飾帯のキー。 */
  static border(e: Obj): string | undefined {
    return has(e, "accentBar") ? "accentBar" : undefined;
  }

  /** カードの角と帯の、書いたときだけ渡す Deck の引数。帯は四角のカードにだけ描く（角丸に沿う帯は Slides で描けない）。 */
  cardEdge(e: Obj): Obj {
    const s: string | undefined = e.shape, b = SpecPage.border(e);
    const corner = s === undefined ? {} : { corner: ({ rectangle: "square", "round-rectangle": "round" } as Record<string, string>)[s] ?? s };
    return b && (s === undefined || s === "rectangle") ? { ...corner, edge: e.accentBar.side, edge_color: specColor(e.accentBar.color) } : corner;
  }

  /** 濃い地の印のないカード。 */
  darkCard(e: Obj, loc: string): boolean {
    if (!has(ON_FILL, e.backgroundColor)) return false;
    if (has(e, "itemPitch")) throw new KumuError(`${loc}（card）: 濃い地（${e.backgroundColor}）のカードに itemPitch は使えない（文字の色を地に合わせられない）。地を CARD・PANEL にするか、itemPitch を外す`);
    return true;
  }

  /** 印のあるカード。h が null なら置かずに高さ（と最小の高さ least）を返す。 */
  marked(e: Obj, x: number, y: number, w: number, h: number | null, loc: string): { h: number; least: number } | undefined {
    const m = this.mark(e), fill: string = e.backgroundColor ?? "CARD";
    const [on, emph] = (ON_FILL[fill] ?? ["TEXT", "RED_TEXT"]).map((c) => specColor(c)) as [string, string];
    const size = m === null ? 0 : m === "image" ? MARK_IMG : MARK;
    const mw = m === "num" ? numW(e.num, "medium", deckShape(e.numShape ?? "ellipse"), this.metrics) : size;
    const center = e.align === "center", valign = e.valign ?? null;
    if (center && valign === "middle") throw new KumuError(`${loc}（card）: 印を上に置く align center と、valign middle は一緒に使えない`);
    const [body, bul] = this.cardBody(e, loc, emph);
    const bs = e.fontSize ?? 11;
    const hs = e.titleFontSize || bs;
    const head: Part[] = e.title ? [[e.title, { bold: true, size: hs, color: specColor(has(ON_FILL, fill) ? "WHITE" : "HEAD") }]] : [];
    const g = cardGrow(e.title ? Math.max(hs, bs) : bs);
    const mi = MARK_IN + g;
    const tw = center || m === null ? w - 2 * mi : w - MARK_IN - mi - mw - MARK_GAP;
    const hh = head.length ? specTextH(head, tw, hs, 100, 0, false, false, false, this.metrics) : 0;
    const bh = nonEmpty(body) ? specTextH(body!, tw - (bul ? (bs * 1.3) / 72 : 0), bs, 125, 0, false, false, false, this.metrics) : 0;
    const th = hh + (head.length && nonEmpty(body) ? HEAD_GAP : 0) + bh;
    let start = MARK_TOP - (center ? 0.05 : 0) + g, end = MARK_END + (bh > (0.3 * Math.max(bs, 12)) / 12 ? 0.03 : 0) + g;
    const content = center ? size + (th ? MARK_GAP + th : 0) : th;
    const first = ((head.length || !nonEmpty(body) ? hs : firstPt(body!, bs, tw - (bul ? (bs * 1.3) / 72 : 0), this.metrics)) * 1.2) / 72;
    const mark = center ? 0 : ((valign === "middle" ? th - (nonEmpty(body) ? MARK_TOP - MARK_END : 0) : first) - size) / 2;
    const lo = Math.min(mark, 0), hi = Math.max(content, mark + size);
    if (!th) start = end = MARK_IN - lo; // 文字のない、印だけのカード
    const need = center ? start + content + end : Math.max(start + th + end, size + 2 * (valign === "middle" ? MARK_IN : start + lo));
    const top = valign === "top" || (valign === null && h !== null && h > need - 0.01);
    if (h === null) return { h: need, least: valign === "top" ? start + hi : hi - lo };
    if (!center && valign === null && has(e, "h") && h - need >= 0.1 && hi - lo <= h / 2)
      this.warns.push(`${loc}（card）: 中身の高さ ${fixed(hi - lo)} in がカードの高さ ${fixed(h)} in の半分までで、上寄せのため下が上より ${fixed(h - need)} in 広く空く。`
        + '"valign": "middle" にするか、h を外して中身に合わせる（隣のカードと見出しの高さをそろえるなら "valign": "top" を書く）');
    this.index.push([loc, specPlain(head) + specPlain(body ?? "")]);
    this.emit("card", loc, e, { x, y, w, h, fill: specColor(fill), line: specColor(e.borderColor ?? (fill === "CARD" ? "RULE" : null)), ...this.cardEdge(e) });
    const mx = center ? x + (w - mw) / 2 : x + MARK_IN;
    let uy: number;
    if (top) uy = start + lo;
    else if (valign === "middle") uy = (h - hi + lo) / 2;
    else {
      const gapTop = start + lo, gapEnd = need - start - hi;
      uy = ((h - hi + lo) * gapTop) / (gapTop + gapEnd);
    }
    const cy = y + uy - lo; // 文字の上端
    const ty = center ? cy + size + MARK_GAP : cy;
    const my = cy + mark;
    if (m === "icon") this.emit("icon", `${loc}.icon`, null, { name: e.icon, x: mx, y: my, size, color: this.env.hexOf(on) });
    else if (m === "num") this.emit("num", `${loc}.num`, null, { n: e.num, cx: mx + mw / 2, cy: my + size / 2, size: "medium", fill: RED, ...(has(e, "numShape") ? { shape: deckShape(e.numShape) } : {}) });
    else if (m === "image") this.emit("image", `${loc}.image`, null, { src: this.src({ src: e.image }, loc), x: mx, y: my, w: size, h: size, alt: e.title ?? null });
    const tx = center || m === null ? x + mi : mx + mw + MARK_GAP;
    const align = center ? "CENTER" : "START";
    if (head.length) this.emit("text", `${loc}.head`, null, { x: tx, y: ty, w: tw, h: Math.max(hh, 0.2), parts: head, size: hs, color: on, spacing: 100, edge: true, align });
    if (nonEmpty(body))
      this.emit("text", `${loc}.text`, null, { x: tx, y: ty + hh + (head.length ? HEAD_GAP : 0), w: tw, h: Math.max(bh, 0.2), parts: body, size: bs, color: on, spacing: 125, edge: true, bullets: bul, align });
    return undefined;
  }

  /** 数字の強調の parts と、塗り・線・文字の色。 */
  statParts(e: Obj): [Part[], Obj] {
    const fill: string = e.backgroundColor ?? "CARD";
    const dark = has(ON_FILL, fill);
    const num = specColor(e.color ?? (dark ? ON_FILL[fill]![1] : "RED_TEXT"));
    const vs = e.fontSize ?? 32;
    const parts: Part[] = [[String(e.value), { size: vs, bold: true, color: num }], ...(e.unit ? [[" " + e.unit, { size: roundHalfEven(vs / 2), bold: true, color: num }] as Part] : [])];
    if (e.caption) parts.push(["\n" + e.caption, { size: 12, bold: true, color: specColor(dark ? "WHITE" : "HEAD") }]);
    if (e.subtitle) parts.push(["\n" + e.subtitle, { color: specColor(dark ? "SUB_ON_NAVY" : "SUB") }]);
    return [parts, { fill: specColor(fill), line: specColor(e.borderColor ?? (fill === "CARD" ? "RULE" : null)), color: specColor(dark ? ON_FILL[fill]![0] : "TEXT") }];
  }

  cardBody(e: Obj, loc: string, emph: string = RED_TEXT): [Parts | null, boolean] {
    if (e.text && truth(e.items)) throw new KumuError(`${loc}（card）: text と items はどちらか 1 つ`);
    if ((e.items ?? []).some(([, b]: string[]) => !strip(b!))) throw new KumuError(`${loc}（card）: items に説明のない項目がある。見出しと説明の組でないなら、text の箇条書き（- ）にする`);
    if (truth(e.items)) {
      const parts: Part[] = [];
      (e.items as string[][]).forEach(([h2, b0], i) => {
        const b = specMd(b0!, RED_TEXT, loc);
        parts.push([h2 + "\n", { bold: true }], ...(typeof b === "string" ? [b] : b), ...(i < e.items.length - 1 ? ["\n\n"] : []));
      });
      return [parts, false];
    }
    const [s, bul] = specBullets(e.text ?? "", `${loc}（card）`);
    return [s ? specMd(s, emph, loc) : null, bul];
  }

  src(e: Obj, loc: string): string {
    const s: string = e.src;
    if (s.startsWith("asset:")) return this.env.asset(s.slice(6));
    if (/^https?:\/\//.test(s)) return /\.svg($|[?#])/i.test(s) ? this.env.png(s) : s;
    if (this.base === null) throw new KumuError(`${loc}（image）: 手元の画像 ${s} を読むテーマのファイルがない（デッキの目印からテーマを読んだ）。テーマのファイル（--theme-file）と画像を置いて組み直す`);
    const path = this.env.fs.resolve(this.base, s); // 手元の画像は、JSON のファイルのあるフォルダから
    if (!this.env.fs.exists(path)) throw new KumuError(`${loc}（image）: 画像がない: ${path}`);
    return path;
  }

  /** code の src のファイルか json の値を、code の文字に置き換える（その後は code に書いたときと同じ道を通る）。 */
  codeSrc(e: Obj, loc: string): void {
    const l = `${loc}（code）`, given = ["code", "src", "json"].filter((k) => has(e, k));
    if (given.length !== 1) throw new KumuError(given.length ? `${l}: ${given.join("・")} は 1 つだけ書く（見せる中身は code・src・json のどれか 1 つ）` : `${l}: code（コード）・src（コードのファイルのパス）・json（JSON の値）のどれかを書く`);
    if (has(e, "lines") && !has(e, "src")) throw new KumuError(`${l}.lines: src のファイルから見せる行なので、src と一緒に書く`);
    if (has(e, "json")) {
      e.code = JSON.stringify(e.json, null, 2);
      delete e.json;
      return;
    }
    if (!has(e, "src")) return;
    if (this.base === null) throw new KumuError(`${l}.src: コードのファイル ${e.src} を読むテーマのファイルがない（デッキの目印からテーマを読んだ）。テーマのファイル（--theme-file）とコードのファイルを置いて組み直す`);
    const path = this.env.fs.resolve(this.base, e.src); // 画像の src と同じく、JSON のファイルのあるフォルダから
    let s: string;
    try {
      s = new TextDecoder("utf-8", { fatal: true }).decode(this.env.fs.readBytes(path));
    } catch (err) {
      const why = (err as NodeJS.ErrnoException).code === "ENOENT" ? "ファイルがない" : err instanceof TypeError ? "UTF-8 で読めない" : (err as Error).message;
      throw new FileInputError(`${l}.src: 読めない（${why}: ${path}）`, path, loc);
    }
    const all = s.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
    const [a, b] = (e.lines ?? [1, all.length]) as [number, number];
    if (b > all.length) throw new KumuError(`${l}.lines: [${a}, ${b}] はファイルの外（${path} は ${all.length} 行）`);
    this.read.push(path);
    e.code = all.slice(a - 1, b).join("\n");
    delete e.src;
    delete e.lines;
  }

  // ---- 置く ----
  /** items を上から順に gap を空けて並べ、下端を返す。frame を渡すと、部品の x・y を (x, y) からの位置にする。 */
  placeItems(items: Obj[], x: number, y: number, w: number, gap: number, loc: string, frame: number | null = null): number {
    const origin: Pt = [x, y], spans: [number, number][] = [], first = this.placed.length;
    let bottom = y, arrows = false;
    items.forEach((e, i) => {
      const l = `${loc}[${i}]`;
      if (this.check(e, l, frame !== null) === "arrow") {
        this.arrows.push([e, l, origin, frame ? [w, frame] : null]);
        arrows = true;
        return;
      }
      const ew = frame ? this.fixedW(e)! : this.slotW(e, w);
      let eh = this.measure(e, ew, l);
      const last = loc === this.body && items.slice(i + 1).every((c) => isDict(c) && c.type === "arrow"); // 本文の最後の部品
      if (e.type === "gantt" && last && this.room) eh += Math.min(G_GROW * e.rows.length, Math.max(this.room - y - eh, 0));
      // 幅から求めた画像の高さが本文からはみ出す場合は、残りの高さに収める。
      if (e.type === "image" && !has(e, "h") && last && this.room && this.room - y > 0) eh = Math.min(eh, this.room - y);
      if (e.type === "row" && e.valign === "middle") {
        if (!last) throw new KumuError(`${l}（row）: ${VALIGN_LAST}`);
        y += Math.max(this.room! - y - eh, 0) / 2;
      }
      if (frame && (e.x + ew > w + 0.01 || e.y + eh > frame + 0.01))
        throw new KumuError(`${l}（${e.type}）: frame の外に出る（ページの左上から、部品は右端 ${fixed(x + e.x + ew)} in・下端 ${fixed(y + e.y + eh)} in、`
          + `frame は右端 ${fixed(x + w)} in・下端 ${fixed(y + frame)} in）`);
      this.place(e, frame ? x + e.x : x, frame ? y + e.y : y, ew, eh, l);
      if (frame) spans.push([e.y, e.y + eh]);
      else {
        bottom = y + eh;
        y = bottom + gap;
      }
    });
    if (frame && arrows && spans.length >= 3 && Math.max(...spans.map((s) => s[0])) < Math.min(...spans.map((s) => s[1]))
      && !items.some((c) => c.type === "arrow" && this.uEnds(c)))
      this.warns.push(`${loc}: 横 1 列に並べて矢印でつないだ図は、row の "arrows": true に印のあるカードか tag を並べて書ける（幅を本文いっぱいに使い、`
        + "高さと矢印の位置がそろう）");
    if (frame) {
      const mine = new Set(items.map((_, i) => `${loc}[${i}]`));
      this.besideMark(this.placed.slice(first).filter((p) => mine.has(p[1])));
    }
    return bottom;
  }

  /** frame に x・y で置いた印と、その右の塗りのない文字の、中心のずれを知らせる。 */
  besideMark(placed: Placed[]): void {
    const marks = placed.filter(([k, , r]) => ["icon", "num", "image"].includes(k) && r[3] <= MARK_IMG + 0.01).map(([, l, r, , , e]) => [l, r, e] as const);
    const words = placed.filter(([k]) => k === "text" || k === "tag").map(([, l, r, , plain, e]) => [l, r, plain && (e.valign ?? "top") === "top", e] as const);
    const pairsM = new Map<string, [string, R, Obj, R, Obj]>();
    for (const [ml, [mx, my, mw, mh], me] of marks) {
      const beside = words.filter((t) => mx + mw / 2 < t[1][0] && t[1][0] <= mx + mw + 0.5 && t[1][1] < my + mh && my < t[1][1] + t[1][3]);
      if (!beside.length) continue;
      const [l, r, checkable, e] = minBy(beside, (t) => t[1][1]);
      if (checkable && (!pairsM.has(l) || mx > pairsM.get(l)![1][0])) pairsM.set(l, [ml, [mx, my, mw, mh], me, r, e]);
    }
    for (const [l, [ml, [, my, , mh], me, [, y, w], e]] of pairsM) {
      const [s, bul] = specBullets(e.text);
      const size = e.fontSize ?? 11;
      const line = (firstPt(specMd(s), size, w - (bul ? (size * 1.3) / 72 : 0), this.metrics) * 1.2) / 72;
      const d = my + mh / 2 - (y + line / 2);
      if (my >= y + line || roundHalfEven(Math.abs(d), 2) <= 0.02) continue;
      const fix = ([["text の", e.y + d], ["印の", me.y - d]] as [string, number][]).filter(([, v]) => v >= 0).map(([k, v]) => `${k} y を ${fixed(v)}`).join(" にするか、");
      this.warns.push(`${l}（text）: 左の ${ml}（${me.type}）と中心が ${fixed(Math.abs(d))} in ずれる（印が${d > 0 ? "下" : "上"}）。`
        + `${fix} にする（印と文字を list の項目にすれば、印の中心が 1 行目にそろう）`);
    }
  }

  /** 塗りの箱の中に、ほかの部品がなく、塗りのない文字が 1 つだけ入っていたら止める。 */
  loneText(): void {
    for (const [, loc, r, filled] of this.placed) {
      if (!filled) continue;
      const ins = this.placed.filter((p) => p[1] !== loc && rectIn(p[2], r));
      if (ins.length === 1 && ins[0]![4])
        throw new KumuError(`${ins[0]![1]}（text）: ${loc} の塗りの箱の中に、文字だけを重ねた。塗りの箱と文字は、1 つの tag か、backgroundColor のある text にする（アイコンも置くなら印のあるカード）`);
    }
  }

  place(e: Obj, x: number, y: number, w: number, h: number, loc: string): void {
    const kind: string = e.type;
    if (kind === "icon" || kind === "num") [w, h] = [this.fixedW(e)!, this.measure(e, 0, loc)];
    const i = e.id;
    if (i !== undefined && i !== null) {
      if (this.ids.has(i)) throw new KumuError(`${loc}: id「${i}」が 2 つある`);
      this.ids.set(i, [x, y, w, h]);
      this.idLoc.set(i, loc);
      if ((CONNECT as readonly string[]).includes(kind) && (kind !== "text" || truth(e.backgroundColor) || truth(e.borderColor))
        && (!(OUTLINE as readonly string[]).includes(kind) || ["rectangle", "round-rectangle", "pill"].includes(e.shape ?? "rectangle"))) this.anchors.set(i, loc);
    }
    const fill = e.backgroundColor ?? null;
    if ((kind === "text" || kind === "tag") && truth(fill) && has(e, "color"))
      throw new KumuError(`${loc}（${kind}）.color: 文字の色は地の色（backgroundColor）で決まる。color を外す。一部を強調するなら ***…*** と書く`);
    const ground = fill || (kind === "text" ? this.bg : null); // 文字の下の地
    const [on, emph] = onGround(ground).map((c) => specColor(c)) as [string, string];
    if (!(CONTAINERS as readonly string[]).includes(kind)) this.placed.push([kind, loc, [x, y, w, h], kind === "box" && truth(fill), kind === "text" && !(truth(fill) || truth(e.borderColor)), e]);
    if (has(e, "h") && (["card", "stat", "tag"].includes(kind) || (kind === "text" && (truth(fill) || truth(e.borderColor))))) {
      const need = this.measure(e, w, loc, true);
      if (need > e.h + 0.05) {
        const full = this.measure(Object.fromEntries(Object.entries(e).filter(([k]) => k !== "h")), w, loc);
        this.warns.push(`${loc}（${kind}）: h ${show(e.h)} in では中身が収まらない見込み（中身に要る高さ ${fixed(need)} in。h を省くと ${fixed(full)} in）。h を外すか、文字を短くする`);
      }
    }
    if (kind === "card" && e.shape !== "rectangle" && !(e.shape === undefined && SpecPage.border(e))) {
      const bs = e.fontSize ?? 11;
      const pill = PILL_MAX * (1 + cardGrow(e.title ? Math.max(e.titleFontSize || bs, bs) : bs) / 0.18);
      const diameter = e.shape === "pill" ? Math.min(w, h) : Math.min(this.env.theme.radius * 2, w, h);
      if (diameter > pill)
        this.warns.push(e.shape === "pill" ? `${loc}（card）: ピルの短い辺が ${fixed(Math.min(w, h))} in で ${fixed(pill)} in より大きく、半円が文字にかかる見込み。`
          + "背の高いカードと同じ行に置かない、文字を減らす、shape を外すのどれかにする"
          : `${loc}（card）: 角丸の丸み（テーマの cornerRadius ${fixed(diameter / 2)} in）が文字領域にかかる見込み。cornerRadius を小さくして、文字が輪郭の内側に収まるか確認する`);
    }
    if (e.shape === "rectangle" && kind !== "card" && (truth(fill) || ["tag", "stat", "code", "gantt"].includes(kind)) && !this.quiet.has("slides-visual-018"))
      this.warns.push(`${loc}: 塗りの箱を四角（shape: rectangle）にした。塗りの箱は、書かなければ角丸（slides-visual-018、deck-design）。四角にする理由がなければ shape を外す`);
    if (kind === "text" || kind === "tag") {
      const [s, bul] = kind === "text" ? specBullets(e.text, `${loc}（text）`) : [e.text as string, false];
      const parts = specMd(s, emph, loc);
      const round = e.shape === "pill" || e.shape === "round-rectangle" || (e.shape === undefined && (kind === "tag" || truth(fill)));
      if (round && specPlain(parts).trim() && (kind === "tag" || truth(fill) || truth(e.borderColor))) {
        const radius = e.shape === "pill" ? Math.min(w, h) / 2 : Math.min(this.env.theme.radius, w / 2, h / 2);
        const center = (e.align ?? (kind === "tag" ? "center" : "left")) === "center";
        const inset = center ? INSET : boxTextPad(parts, e.fontSize ?? 11, e.padding ?? null);
        // 文字の長さによらず、通常の余白の内側の四隅が丸みに入る配置を知らせる。
        if (Math.hypot(Math.max(radius - inset, 0), Math.max(radius - INSET, 0)) > radius)
          this.warns.push(e.shape === "pill" ? `${loc}（${kind}）: ピルの丸みが文字領域にかかる見込み。h を減らすか shape を round-rectangle にして、文字が輪郭の内側に収まるか確認する`
            : `${loc}（${kind}）: 角丸の丸み（テーマの cornerRadius ${fixed(radius)} in）が文字領域にかかる見込み。cornerRadius を小さくして、文字が輪郭の内側に収まるか確認する`);
      }
      this.index.push([loc, specPlain(parts)]);
      const kw: Obj = { size: e.fontSize ?? 11, color: specColor(e.color ?? (kind === "tag" && !fill ? "HEAD" : on)), align: ALIGN[e.align ?? (kind === "tag" ? "center" : "left")],
        mono: e.mono ?? false, fill: specColor(fill || (kind === "tag" ? "PANEL" : null)),
        ...Object.fromEntries(([["bold", "bold"], ["padding", "pad"], ["lineSpacing", "spacing"], ["paragraphSpacing", "gap"]] as const).filter(([k]) => has(e, k)).map(([k, k2]) => [k2, e[k]])), ...outline(e, w, h) };
      if (kind === "tag") return this.emit("label", loc, e, { x, y, w, h, v: parts, ...kw });
      const boxed = truth(fill) || truth(e.borderColor);
      return this.emit("text", loc, e, { x, y, w, h, parts, line: specColor(e.borderColor ?? null), bullets: bul, edge: !boxed, valign: VALIGN[e.valign ?? (boxed ? "middle" : "top")], dash: e.dash ?? false,
        weight: e.borderWidth ?? null, ...kw });
    }
    if (kind === "card" && (this.mark(e) || this.darkCard(e, loc))) {
      this.marked(e, x, y, w, h, loc);
      return;
    }
    if (kind === "stat") {
      const [parts, kw] = this.statParts(e);
      this.index.push([loc, specPlain(parts)]);
      return this.emit("text", loc, e, { x, y, w, h, parts, size: 11, valign: "MIDDLE", spacing: 110, gap: 2, pad: STAT_PAD, align: ALIGN[e.align ?? "left"], ...kw, ...(has(e, "shape") ? { kind: SHAPES[deckShape(e.shape)] } : {}) });
    }
    if (kind === "card") {
      if ((e.align || e.valign) && !this.mark(e)) throw new KumuError(`${loc}（card）: align・valign は、印（icon・num・image）のあるカードで使う`);
      const colors = { fill: specColor(e.backgroundColor ?? "CARD"), line: specColor(e.borderColor ?? ((e.backgroundColor ?? "CARD") === "CARD" ? "RULE" : null)), ...this.cardEdge(e) };
      const sizes = Object.fromEntries(([["fontSize", "size"], ["titleFontSize", "head_size"]] as const).filter(([k]) => has(e, k)).map(([k, k2]) => [k2, e[k]])); // 書いたときだけ渡す
      if (has(e, "itemPitch")) {
        if (!truth(e.items) || (e.items as string[][]).some(([, b]) => /\*\*|\]\(|<br>|\{\p{Nd}/u.test(b!))) throw new KumuError(`${loc}（card）: itemPitch は items と使い、items に記法を書かない`);
        this.index.push([loc, (e.title || "") + (e.items as string[][]).map(([a, b]) => a! + b!).join("")]);
        return this.emit("card", loc, e, { x, y, w, h, head: e.title ?? null, items: (e.items as string[][]).map((t) => [...t]), step: e.itemPitch, ...colors, ...sizes });
      }
      const [body, bul] = this.cardBody(e, loc);
      this.index.push([loc, (e.title || "") + specPlain(body ?? "")]);
      return this.emit("card", loc, e, { x, y, w, h, head: e.title ?? null, body, bullets: bul, ...colors, ...sizes });
    }
    if (kind === "code") {
      this.index.push([loc, (e.title ?? "") + e.code]);
      return this.emit("code", loc, e, { x, y, w, h, lines: e.code.split("\n"), hot: (e.highlightLines ?? []).map((n: number) => n - 1), size: e.fontSize ?? 11, ...(has(e, "title") ? { title: e.title } : {}), ...(has(e, "shape") ? { kind: SHAPES[deckShape(e.shape)] } : {}) });
    }
    if (kind === "table") {
      const [ws, rows] = this.tableCells(e, w, loc);
      this.index.push([loc, rows.flatMap((r) => r.map((c) => specPlain(c.text))).join(" ")]);
      return this.emit("table", loc, e, { x, y, widths: ws, rows, size: e.fontSize ?? 11, header: e.headerRows ?? true, first_col: e.headerColumn ?? true,
        zebra: e.zebra ?? true, align: e.columnAlign ?? null, valign: e.valign ?? "middle", borders: e.borders ?? "rows",
        mono_cols: (e.monoColumns ?? []).map((c: number) => c - 1), row_h: e.rowHeight ?? 0.36,
        fills: (e.backgroundColors ?? []).map(([r, c, col]: unknown[]) => [r === "all" ? null : (r as number) - 1, c === "all" ? null : (c as number) - 1, specColor(col)]) });
    }
    if (kind === "image") return this.emit("image", loc, e, { src: this.src(e, loc), x, y, w, h, alt: e.alt ?? null, ...(e.fit ? { fit: e.fit } : {}) });
    if (kind === "icon") return this.emit("icon", loc, e, { name: e.icon, x, y, size: w, color: this.env.hexOf(specColor(e.color ?? "TEXT")) });
    if (kind === "num") return this.emit("num", loc, e, { n: e.num, cx: x + w / 2, cy: y + h / 2, size: e.size ?? "medium", fill: specColor(e.backgroundColor ?? "RED"), ...(has(e, "shape") ? { shape: deckShape(e.shape) } : {}) });
    if (kind === "box") {
      if (h <= 0) throw new KumuError(`${loc}（box）: h がない（row・grid の中なら行の高さになる）`);
      return this.emit("box", loc, e, { x, y, w, h, fill: specColor(fill), line: specColor(e.borderColor ?? null), dash: e.dash ?? false, weight: e.borderWidth ?? null,
        ...outline(e, w, h) });
    }
    if (kind === "gantt") return this.gantt(e, x, y, w, h, loc);
    if (kind === "list") return this.list(e, x, y, w, loc);
    if (kind === "bars") return this.bars(e, x, y, w, h, loc);
    if (kind === "frame") {
      this.placeItems(e.items, x, y, w, 0, `${loc}.items`, h);
      return;
    }
    if (kind === "stack") {
      this.placeItems(e.items, x, y, w, e.gap ?? GAP, `${loc}.items`);
      return;
    }
    if (kind === "flow") {
      const { nodes, edges } = this.flowLayout(e, w, loc);
      nodes.forEach(([t, nx, ny, nw, nh], i) => this.place(t, x + nx, y + ny, nw, nh, `${loc}.nodes[${i}]`));
      edges.forEach((a, i) => {
        this.flowEdges.add(`${loc}.edges[${i}]`);
        this.arrows.push([a, `${loc}.edges[${i}]`, [x, y], null]);
      });
      return;
    }
    // row・grid: 列の幅を決め、行ごとに高さをそろえる
    if (this.rowsOf(e).some((r) => r.some((c) => c.type === "num" || c.type === "icon") && r.some((c) => c.type === "text" && !(truth(c.backgroundColor) || truth(c.borderColor)))))
      this.warns.push(`${loc}（${kind}）: 番号かアイコンと文字を同じ行に並べた（${kind} は上端をそろえるので、文字が印の中心より上に出る）。印と文字の並びは list にする`);
    const [ws, gap] = this.widths(e, w, loc);
    if (kind === "row" && !truth(e.arrows) && Math.max(...ws) - Math.min(...ws) < 0.01 && !this.quiet.has("slides-visual-024")) { // 同じ形の列（slides-visual-024）
      const cols = (e.items as Obj[]).filter((c) => c.type === "stack").map((c) => (c.items as Obj[]).filter((t) => t.type !== "arrow"));
      const shapes = cols.map((c) => c.map((t) => t.type as string));
      if (cols.length === ws.length && ws.length > 1 && shapes[0]!.length > 1 && shapes.every((s) => s.join("\0") === shapes[0]!.join("\0"))) {
        const hs = cols.map((c, ci) => c.map((t) => this.measure(t, this.slotW(t, ws[ci]!), loc)));
        if (Array.from({ length: shapes[0]!.length - 1 }, (_, i) => i).some((i) => Math.max(...hs.map((hh) => hh[i]!)) - Math.min(...hs.map((hh) => hh[i]!)) > 0.03))
          this.warns.push(`${loc}（row）: 同じ形の stack を並べたが、段の高さがそろわず、下の段の上端がずれる。段の順に grid（columns: ${cols.length}）に並べる`
            + "（grid は行ごとに高さをそろえる。slides-visual-024、deck-design）");
      }
    }
    let wi = 0, cy = y, k = 0;
    for (const row of this.rowsOf(e)) {
      const cw = row.map(() => ws[wi++]!);
      const hs = row.map((c, j) => this.measure(c, cw[j]!, `${loc}.items[${k + j}]`));
      const rh = Math.max(...hs);
      const grow = row.map((c) => !has(c, "h") && ((STRETCH as readonly string[]).includes(c.type) || (c.type === "text" && (truth(c.backgroundColor) || truth(c.borderColor)))));
      let cx = x;
      row.forEach((c, j) => {
        const l = `${loc}.items[${k + j}]`;
        this.place(c, cx, cy, cw[j]!, grow[j] ? rh : hs[j]!, l);
        if (truth(e.arrows) && j < row.length - 1)
          this.emit("arrow", `${loc}.arrows[${k + j}]`, null, { x1: cx + cw[j]! + ARROW_PAD, y1: cy + rh / 2, x2: cx + cw[j]! + gap - ARROW_PAD, y2: cy + rh / 2 });
        cx += cw[j]! + gap;
      });
      k += row.length;
      cy += rh + gap;
    }
  }

  /** ID か [x, y] の両端から矢印を引く。 */
  link(e: Obj, loc: string, origin: Pt, bounds: [number, number] | null = null): void {
    const split = (v: unknown, k: string): [unknown, string | null] => { // "<id>.<辺>" を id と辺に分ける
      if (e._ends) return e._ends[k === "from" ? 0 : 1];
      if (typeof v !== "string" || this.ids.has(v) || !v.includes(".")) return [v, null];
      const at = v.lastIndexOf(".");
      const i = v.slice(0, at), side = v.slice(at + 1);
      if (!has(SITE, side))
        throw new KumuError(this.ids.has(i) ? `${loc}（arrow）.${k}: 「${v}」の辺「${side}」はない（top・bottom・left・right）`
          : `${loc}（arrow）.${k}: id「${v}」の部品がない（このページにあるもの: ${[...this.ids.keys()].join("・") || "なし"}）`);
      return [i, side];
    };
    const end = (v: unknown, k: string): R => {
      if (Array.isArray(v)) {
        if (bounds && !(0 <= v[0] && v[0] <= bounds[0] + 0.01 && 0 <= v[1] && v[1] <= bounds[1] + 0.01))
          throw new KumuError(`${loc}（arrow）.${k}: ${show(v)} は frame の外（ページの左上から、点は ${fixed(origin[0] + v[0])}, ${fixed(origin[1] + v[1])} in、`
            + `frame は左端 ${fixed(origin[0])} in・上端 ${fixed(origin[1])} in・右端 ${fixed(origin[0] + bounds[0])} in・下端 ${fixed(origin[1] + bounds[1])} in）`);
        return [origin[0] + v[0], origin[1] + v[1], 0, 0];
      }
      if (!this.ids.has(v as string)) throw new KumuError(`${loc}（arrow）.${k}: id「${showText(v)}」の部品がない（このページにあるもの: ${[...this.ids.keys()].join("・") || "なし"}）`);
      return this.ids.get(v as string)!;
    };
    const [fa, sa] = split(e.from, "from"), [fb, sb] = split(e.to, "to");
    const [ax, ay, aw, ah] = end(fa, "from"), [bx, by, bw, bh] = end(fb, "to");
    if (e._path) {
      this.arrowPath(e, loc, e._path.map(([px, py]: Pt) => [origin[0] + px, origin[1] + py]), fa, fb);
      return;
    }
    let [a, b] = [fa, fb].map((v) => (typeof v === "string" ? (this.anchors.get(v) ?? null) : null)) as [string | null, string | null];
    const route = e.route ?? "straight", off = e.offset ?? 0, sided = Boolean(sa || sb);
    let bent = route === "bent", elbow = false;
    const strs = typeof fa === "string" && typeof fb === "string";
    if (sided && !strs) throw new KumuError(`${loc}（arrow）: 辺を書いた矢印は、両端を id にする（[x, y] の点には辺がない。点まで引くなら、辺を書かない）`);
    if (sided && !(sa && sb)) throw new KumuError(`${loc}（arrow）: 辺は両端に書く（from は「${showText(e.from)}」、to は「${showText(e.to)}」。片方だけでは、もう片方の辺が決まらない）`);
    if (sided && has(e, "route")) throw new KumuError(`${loc}（arrow）.route: 両端に辺を書いたら route は書かない（線の形は辺から決まる。直交する辺は 1 回、向き合う辺は 2 回折れる）`);
    if (off && (route !== "straight" || sided || !strs)) throw new KumuError(`${loc}（arrow）.offset: 線をずらすのは、両端を id で指したまっすぐの矢印だけ（折れ線、辺を書いた端、[x, y] の端には書けない）`);
    if (has(e, "depth") && !(sided && sa === sb)) throw new KumuError(`${loc}（arrow）.depth: 深さは U 字の矢印（両端に同じ向きの辺を書いたもの。"a.bottom" から "b.bottom" など）だけに書ける`);
    const boxed = Boolean(a && b);
    if (off) a = b = null; // ずらした線は図形につながない
    if ((bent || sided) && !(a && b))
      throw new KumuError(`${loc}（arrow）${sided ? "" : ".route"}: ${sided ? "辺を書いた矢印" : "折れ線（bent）"}は、`
        + "両端を id でつなげる部品（card・code・box・tag・stat と、塗りか枠線のある text。shape は四角か角丸）に引く");
    const pa = (aw || ah) && !boxed ? ARROW_PAD : 0, pb = (bw || bh) && !boxed ? ARROW_PAD : 0;
    let sites: [string, string] | null = null;
    let x1: number, y1: number, x2: number, y2: number;
    if (sided && sa === sb) return this.uTurn(e, loc, fa as string, fb as string, sa!, origin, bounds);
    if (sided) { // 指した辺の中央どうしを結ぶ
      const mid = (x: number, y: number, w: number, h: number, side: string): Pt =>
        (({ top: [x + w / 2, y], bottom: [x + w / 2, y + h], left: [x, y + h / 2], right: [x + w, y + h / 2] }) as Record<string, Pt>)[side]!;
      const around = (px: number, py: number, x: number, y: number, w: number, h: number): string =>
        ([["左", px < x], ["右", px > x + w], ["上", py < y], ["下", py > y + h]] as [string, boolean][]).filter(([, c]) => c).map(([n]) => n).join("") || "中";
      [[x1, y1], [x2, y2]] = [mid(ax, ay, aw, ah, sa!), mid(bx, by, bw, bh, sb!)];
      sites = [sa!, sb!];
      const toward: Record<string, Pt> = { right: [1, 0], left: [-1, 0], bottom: [0, 1], top: [0, -1] };
      if (toward[sa!]![0] * (x2 - x1) + toward[sa!]![1] * (y2 - y1) < 0.01)
        throw new KumuError(`${loc}（arrow）.from: 出る辺 ${sa} が相手を向いていない（相手の入る点は、始めの箱の${around(x2, y2, ax, ay, aw, ah)}にある。`
          + "その向きの辺にするか、0.01 in より離す）");
      if (toward[sb!]![0] * (x1 - x2) + toward[sb!]![1] * (y1 - y2) < 0.01)
        throw new KumuError(`${loc}（arrow）.to: 入る辺 ${sb} が始めの箱を向いていない（始めの出る点は、相手の箱の${around(x1, y1, bx, by, bw, bh)}にある。`
          + "その向きの辺にするか、0.01 in より離す）");
      elbow = LR.includes(sa!) !== LR.includes(sb!);
      bent = !elbow;
    } else if (!(aw || ah || bw || bh)) [x1, y1, x2, y2] = [ax, ay, bx, by];
    else if (bx >= ax + aw || ax >= bx + bw) { // 左右に離れている
      [y1, y2] = [ay + ah / 2 + off, by + bh / 2 + off];
      [x1, x2] = bx >= ax + aw ? [ax + aw + pa, bx - pb] : [ax - pa, bx + bw + pb];
      if (off && !(ay < y1 && y1 < ay + ah && by < y2 && y2 < by + bh)) throw new KumuError(`${loc}（arrow）.offset: ${show(e.offset)} in ずらすと、線の端が箱の上下の外に出る（箱の高さの半分より小さくする）`);
      sites = bx >= ax + aw ? ["right", "left"] : ["left", "right"];
    } else if (by >= ay + ah || ay >= by + bh) {
      [x1, x2] = [ax + aw / 2 + off, bx + bw / 2 + off];
      [y1, y2] = by >= ay + ah ? [ay + ah + pa, by - pb] : [ay - pa, by + bh + pb];
      if (off && !(ax < x1 && x1 < ax + aw && bx < x2 && x2 < bx + bw)) throw new KumuError(`${loc}（arrow）.offset: ${show(e.offset)} in ずらすと、線の端が箱の左右の外に出る（箱の幅の半分より小さくする）`);
      sites = by >= ay + ah ? ["bottom", "top"] : ["top", "bottom"];
    } else throw new KumuError(`${loc}（arrow）: 両端の部品が重なっているので引けない`);
    if (bent) { // Google は幅か高さが 0 の折れ線を作れない
      const [along, across] = LR.includes(sites![0]) ? [Math.abs(x1 - x2), Math.abs(y1 - y2)] : [Math.abs(y1 - y2), Math.abs(x1 - x2)];
      if (along < 0.01) throw new KumuError(`${loc}（arrow）.route: 折れ線（bent）の線に 0.01 in より短い区間ができる（箱の間が狭い）。箱を離すか、まっすぐの矢印にする`);
      if (across < 0.01) bent = false; // 中央がそろった箱の折れ線は、まっすぐ引く
    }
    if (bent && route === "bent") {
      const eid = (v: string): string => (this.ids.has(v) || !v.includes(".") ? v : v.slice(0, v.lastIndexOf(".")));
      let nFrom = 0, nTo = 0;
      for (const [a2] of this.arrows) {
        if (typeof a2.from === "string" && eid(a2.from) === fa) nFrom++;
        if (typeof a2.to === "string" && eid(a2.to) === fb) nTo++;
      }
      if (nFrom === 1 && nTo === 1 && !this.flowEdges.has(loc))
        this.warns.push(`${loc}: 枝分かれでも合流でもない 1 本の流れを折れ線（bent）にした。つなぐ 2 つの箱を同じ行か同じ列に置き直し、まっすぐ引く（slides-visual-043、deck-design）`);
    }
    if (boxed && route === "straight" && !sided && Math.abs(x1 - x2) > 0.01 && Math.abs(y1 - y2) > 0.01)
      this.warns.push(`${loc}: 矢印が斜めになる。枝分かれなら、どの枝も "route": "bent" にする（中央が同じ高さの枝はまっすぐ引かれる）か、両端の箱の高さをそろえる`);
    const color = e.color ?? "SUB";
    this.emit("arrow", loc, e, { x1, y1, x2, y2, color: specColor(color), head: e.arrowhead ?? true, dash: e.dash ?? false, weight: e.lineWidth ?? 1.25,
      ...(a && b ? { link: [a, sites![0], b, sites![1]], bent: bent || elbow } : {}) });
    const pts: Pt[] = [[x1, y1], [x2, y2]];
    if (elbow) pts.splice(1, 0, LR.includes(sites![0]) ? [x2, y1] : [x1, y2]);
    if (bent) { // Google は横・縦・横（縦・横・縦）の真ん中で折る（見込み）
      const m = LR.includes(sites![0]) ? (x1 + x2) / 2 : (y1 + y2) / 2;
      pts.splice(1, 0, ...((LR.includes(sites![0]) ? [[m, y1], [m, y2]] : [[x1, m], [x2, m]]) as Pt[]));
    }
    this.lineMarks(e, loc, pts, fa, fb, color);
  }

  arrowPath(e: Obj, loc: string, pts: Pt[], fa: unknown, fb: unknown): void {
    const color = e.color ?? "SUB";
    pairs(pts).forEach(([p, q], n) => this.emit("arrow", loc, e, { x1: p[0], y1: p[1], x2: q[0], y2: q[1], color: specColor(color), head: (e.arrowhead ?? true) && n === pts.length - 2,
      dash: e.dash ?? false, weight: e.lineWidth ?? 1.25 }));
    this.lineMarks(e, loc, pts, fa, fb, color);
  }

  /** 引いた矢印の折れ点 pts を tangles に渡し、札を置く。 */
  lineMarks(e: Obj, loc: string, pts: Pt[], fa: unknown, fb: unknown, color: string): void {
    if (has(e, "labelSide") && !has(e, "label")) throw new KumuError(`${loc}（arrow）.labelSide: label がない`);
    const lab = has(e, "label") ? `${loc}.label` : null, nm = has(e, "num") ? `${loc}.num` : null;
    this.lines.push([loc, pts, e.arrowhead ?? true, new Set([fa, fb].filter((v): v is string => typeof v === "string").map((v) => this.idLoc.get(v)!)), lab, nm]);
    const half = Math.floor(pts.length / 2);
    if (has(e, "num")) { // 番号の丸と札は、ほかの矢印をすべて引いてから置く
      if (e.num > 99) throw new KumuError(`${loc}（arrow）.num: ${show(e.num)} は丸に収まらない（2 桁まで）`);
      this.numbered.push([e, loc, pts, color]);
      const [[px, py], [qx, qy]] = [pts.at(half - 1)!, pts[half]!];
      const mx = (px + qx) / 2, my = (py + qy) / 2, rad = NUM.xsmall![0] / 2, flat = Math.abs(qx - px) >= Math.abs(qy - py);
      this.numMarks.push([mx - rad, my - rad, 2 * rad, 2 * rad]);
      if (has(e, "label") && (!has(e, "labelSide") || TB.includes(e.labelSide) === flat)) this.numMarks.push(this.arrowLabel(e, loc, mx, my, flat, rad, false));
    } else if (has(e, "label")) { // 札は線の真ん中の区間に付ける
      const [[px, py], [qx, qy]] = [pts.at(half - 1)!, pts[half]!];
      this.arrowLabel(e, loc, (px + qx) / 2, (py + qy) / 2, Math.abs(qx - px) >= Math.abs(qy - py));
    }
  }

  /** "<id>.<辺>" なら (id, 辺)、ほかは null。 */
  uEnd(v: unknown): [string, string] | null {
    if (typeof v !== "string" || this.ids.has(v) || !v.includes(".")) return null;
    const at = v.lastIndexOf(".");
    const i = v.slice(0, at), side = v.slice(at + 1);
    return this.ids.has(i) && has(SITE, side) ? [i, side] : null;
  }

  /** U 字の矢印なら、両端の (id, 辺, 辺の中央の辺に沿った座標)。ほかは null。 */
  uEnds(e: Obj): [string, string, number][] | null {
    const ends = e._ends ?? [this.uEnd(e.from), this.uEnd(e.to)];
    if (!ends[0]?.[1] || !ends[1]?.[1] || ends[0][1] !== ends[1][1]) return null;
    return (ends as [string, string][]).map(([i, side]) => {
      const [x, y, w, h] = this.ids.get(i)!;
      return [i, side, TB.includes(side) ? x + w / 2 : y + h / 2];
    });
  }

  /** U 字の矢印の両端の間（辺に沿った長さ）。ほかの矢印は 0。 */
  uSpan(e: Obj): number {
    const ends = this.uEnds(e);
    return ends ? Math.abs(ends[0]![2] - ends[1]![2]) : 0;
  }

  /** U 字の矢印の端の、辺の上の位置（辺の左か上の端から 0〜1）。 */
  uSlots(): Map<Obj, Record<string, number>> {
    if (this.slots === null) {
      type G = [[boolean, number, number], Obj, string];
      const groups = new Map<string, [string, string, G[]]>();
      this.arrows.forEach(([e], n) => {
        const ends = this.uEnds(e);
        if (!ends) return;
        ["from", "to"].forEach((k, j) => {
          const d = ends[1 - j]![2] - ends[j]![2];
          const key = `${ends[j]![0]}\0${ends[j]![1]}`;
          if (!groups.has(key)) groups.set(key, [ends[j]![0], ends[j]![1], []]);
          groups.get(key)![2].push([[d > 0, -d, d > 0 ? -n : n], e, k]);
        });
      });
      const slots = new Map<Obj, Record<string, number>>();
      const set = (e: Obj, k: string, v: number): void => {
        if (!slots.has(e)) slots.set(e, {});
        slots.get(e)![k] = v;
      };
      for (const [i, side, g] of groups.values()) {
        const [x, y, w, h] = this.ids.get(i)!;
        const c: Pt = (({ top: [x + w / 2, y], bottom: [x + w / 2, y + h], left: [x, y + h / 2], right: [x + w, y + h / 2] }) as Record<string, Pt>)[side]!;
        g.sort((p, q) => cmpTuple(p[0], q[0]));
        if (this.lines.some(([, ps]) => [ps[0]!, ps.at(-1)!].some((pt) => dist(c, pt) <= ARROW_PAD + 0.01))) { // 中央はほかの線の端
          for (const [halfB, lo] of [[false, 0], [true, 0.5]] as [boolean, number][]) {
            const part = g.filter((t) => t[0][0] === halfB);
            part.forEach((t, n) => set(t[1], t[2], lo + (0.5 * (n + 1)) / (part.length + 1)));
          }
        } else g.forEach((t, n) => set(t[1], t[2], (n + 1) / (g.length + 1)));
      }
      this.slots = slots;
    }
    return this.slots;
  }

  /** 両端が同じ向きの辺の矢印（U 字）を、辺から外へ出て、底を渡り、戻って入る 3 本の線で引く。 */
  uTurn(e: Obj, loc: string, fa: string, fb: string, side: string, origin: Pt, bounds: [number, number] | null): void {
    const flat = TB.includes(side), sign = side === "bottom" || side === "right" ? 1 : -1;
    const out = (p: readonly number[]): number => sign * (flat ? p[1]! : p[0]!);
    const at = (p: Pt, depth: number): Pt => (flat ? [p[0], sign * depth] : [sign * depth, p[1]]);
    const far = (r: Rect): number => Math.max(out([r[0], r[1]]), out([r[0] + r[2], r[1] + r[3]]));
    const near = (r: Rect): number => Math.min(out([r[0], r[1]]), out([r[0] + r[2], r[1] + r[3]]));
    const point = (i: string, k: string): Pt => {
      const [x, y, w, h] = this.ids.get(i)!;
      const t = this.uSlots().get(e)![k]!;
      return (({ top: [x + w * t, y], bottom: [x + w * t, y + h], left: [x, y + h * t], right: [x + w, y + h * t] }) as Record<string, Pt>)[side]!;
    };
    const p1 = point(fa, "from"), p2 = point(fb, "to");
    const span = (flat ? [p1[0], p2[0]] : [p1[1], p2[1]]).sort((a, b) => a - b) as [number, number];
    const across = (r: Rect): boolean => { // 四角が、底の線の渡る範囲にかかるか
      const [a0, a1] = flat ? [r[0], r[0] + r[2]] : [r[1], r[1] + r[3]];
      return a1 > span[0] + 0.01 && a0 < span[1] - 0.01;
    };
    if (Math.abs(flat ? p1[0] - p2[0] : p1[1] - p2[1]) < 0.01)
      throw new KumuError(`${loc}（arrow）: 両端の点が辺に沿って同じ位置なので、U 字にならない（両端の箱を辺に沿ってずらすか、向き合う辺にする）`);
    if (has(e, "label")) e = { ...e, labelSide: e.labelSide ?? side }; // 札は既定で U 字の外
    const ends = new Set([this.idLoc.get(fa), this.idLoc.get(fb)]);
    const grow = (r: Rect, m: number): Rect => [r[0] - m, r[1] - m, r[2] + 2 * m, r[3] + 2 * m];
    const solids = this.solids().filter(([l]) => !ends.has(l)).map(([l, , r]) => [l, r] as [string, Rect]);
    const holders = solids.filter(([, r]) => rectIn(this.ids.get(fa)!, r) && rectIn(this.ids.get(fb)!, r)); // 両端の箱を収める囲み
    let rects: Rect[] = [...solids.filter(([l, r]) => !holders.some(([hl, hr]) => hl === l && sameRect(hr, r))).map(([, r]) => r),
      ...this.lines.flatMap(([, ps]) => pairs(ps).map(([p, q]) => grow([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1])], 0.06))),
      ...this.numMarks]; // 線は太さのある四角として見る
    const rad = has(e, "num") ? NUM.xsmall![0] / 2 : 0;
    if (holders.length) { // 囲みの中の U 字は、その囲みの中のものだけをよける
      const inner = minBy(holders.map(([, r]) => r), (r) => r[2] * r[3]);
      rects = rects.filter((r) => rectIn(r, inner));
    }
    const shape = (depth: number): [Pt, Pt, Rect | null] => {
      const q1 = at(p1, depth), q2 = at(p2, depth);
      return [q1, q2, has(e, "label") ? this.arrowLabel(e, loc, (q1[0] + q2[0]) / 2, (q1[1] + q2[1]) / 2, flat, rad, false) : null];
    };
    const base = Math.max(out(p1), out(p2));
    const room = holders.length ? Math.min(...holders.map(([, r]) => far(r) - base)) : 9e9;
    const gap = room > 0 ? Math.min(U_GAP, room / 2) : U_GAP;
    let depth = base + (e.depth ?? gap);
    while (!has(e, "depth")) {
      const [, , lab] = shape(depth);
      let hit = [...rects.filter((r) => across(r) && near(r) < depth + gap && far(r) > depth - gap).map((r) => far(r) + gap),
        ...(lab ? [...rects, this.ids.get(fa)!, this.ids.get(fb)!].filter((r) => rectCross(grow(lab, gap / 4), r)).map((r) => depth + far(r) - near(lab) + gap / 4) : [])];
      hit = hit.filter((v) => v > depth + 1e-6);
      if (!hit.length) break;
      depth = Math.max(...hit);
    }
    const [q1, q2, lab] = shape(depth);
    for (const [[p, q], z] of [[[p1, q1], fb], [[p2, q2], fa]] as [[Pt, Pt], string][])
      if (segHits(p, q, this.ids.get(z)!))
        throw new KumuError(`${loc}（arrow）: U 字の${flat ? "縦" : "横"}の区間が「${z}」の上を通る（両端の箱が ${side} の向きに重なっている）。出る辺か入る辺を変える`);
    const reach = Math.max(depth, lab ? far(lab) : depth);
    for (const [l, r] of [...holders, ...(bounds ? [["frame", [origin[0], origin[1], bounds[0], bounds[1]]] as [string, Rect]] : [])]) {
      const over = reach - far(r);
      if (over > 0.01)
        this.warns.push(`${loc}: U 字の矢印の${lab ? "底と札" : "底"}が${l === "frame" ? " frame " : `囲みの ${l} `}の外に ${fixed(over)} in 出る。`
          + `${l === "frame" ? "frame を広げて図を内に寄せる" : "囲みを広げるか、中の部品を辺から離す"}か、`
          + (has(e, "depth") ? "depth を小さくする" : lab ? "札を U 字の内に置く（labelSide）" : "両端の箱を縁から離す"));
    }
    const pts: Pt[] = [p1, q1, q2, p2];
    for (const [l, ps] of this.lines)
      if (pairs(pts).some(([p, q]) => pairs(ps).some(([a, b]) => segCross(p, q, a, b))))
        this.warns.push(`${loc}: U 字の矢印の線が ${l} の線と交わるか重なる。U 字の両端の辺か箱の位置を変える（U 字どうしなら、一方の両端の間にもう一方を収める）`);
    this.arrowPath(e, loc, pts, fa, fb);
  }

  /** 矢印の札を、区間の (mx, my) の横に置き、札の四角 (x, y, w, h) を返す。put=false は置かずに四角だけを返す。 */
  arrowLabel(e: Obj, loc: string, mx: number, my: number, flat: boolean, r = 0, put = true): R {
    const side: string = e.labelSide ?? (flat ? "top" : "right");
    if (TB.includes(side) !== flat)
      throw new KumuError(`${loc}（arrow）.labelSide: ${side} は${flat ? "縦" : "横"}の線の置き場所。札を置く区間は${flat ? "横" : "縦"}の線なので、`
        + `${flat ? "top か bottom" : "left か right"}にする`);
    const t = { type: "text", text: e.label, color: "SUB", align: ({ top: "center", bottom: "center", left: "right", right: "left" } as Record<string, string>)[side] };
    const lw = specTextW(specMd(e.label, RED_TEXT, loc), 11, false, false, this.metrics) + 0.06;
    const lh = this.measure(t, lw, `${loc}.label`);
    const lx = side === "left" ? mx - r - lw - 2 * LABEL_GAP : side === "right" ? mx + r + 2 * LABEL_GAP : mx - lw / 2;
    const ly = side === "top" ? my - r - lh - LABEL_GAP : side === "bottom" ? my + r + LABEL_GAP : my - lh / 2;
    if (put) this.place(t, lx, ly, lw, lh, `${loc}.label`);
    return [lx, ly, lw, lh];
  }

  /** 矢印の番号の丸（num。線の色の xsmall の正円）と、その矢印の札を置く。 */
  marks(): void {
    const r = NUM.xsmall![0] / 2;
    const end = r + NUM_END, step = 0.01, g = MARK_CLEAR;
    for (const [e, loc, pts, color] of this.numbered) {
      const segs = pairs(pts);
      const tip = (e.arrowhead ?? true) ? HEAD_IN * (e.lineWidth ?? 1.25) : 0;
      const tips = segs.map((_, i) => (i === segs.length - 1 ? tip : 0)); // 区間の終わりの矢じりの長さ
      const len = (i: number): number => dist(segs[i]![0], segs[i]![1]);
      const at = (i: number, d: number): Pt => {
        const [p, q] = segs[i]!, n = len(i);
        return [p[0] + ((q[0] - p[0]) * d) / n, p[1] + ((q[1] - p[1]) * d) / n];
      };
      const room = (i: number): number => len(i) - tips[i]!; // 矢じりを除いた長さ
      const center = (i: number): Pt => at(i, room(i) > 0 ? room(i) / 2 : len(i) / 2);
      const flat = segs.map(([p, q]) => Math.abs(q[0] - p[0]) >= Math.abs(q[1] - p[1]));
      const mid = Math.floor(pts.length / 2) - 1; // 札を置く区間
      const rest = segs.map((_, i) => i).filter((i) => i !== mid).sort((p, q) => -len(p) - -len(q));
      let order = [mid, ...rest].filter((i) => len(i) >= 0.01); // 長さ 0 の区間（中央のそろった折れ線）は向きがない
      if (has(e, "labelSide")) {
        const want = TB.includes(e.labelSide);
        if (order.length && !(order = order.filter((i) => flat[i] === want)).length)
          throw new KumuError(`${loc}（arrow）.labelSide: ${e.labelSide} は${want ? "横" : "縦"}の線の置き場所だが、この矢印に${want ? "横" : "縦"}の区間がない。`
            + `${want ? "left か right" : "top か bottom"}にする`);
      }
      if (!order.length) throw new KumuError(`${loc}（arrow）.num: 線の長さが 0 なので番号を置けない（両端を離す）`);
      const lines = this.lines.filter(([l]) => l !== loc).flatMap(([, ps]) => pairs(ps));
      const rings = this.placed.filter(([kind, , , , , el]) => kind === "num" && (el.shape ?? "ellipse") === "ellipse").map(([, , rc]) => [[rc[0] + rc[2] / 2, rc[1] + rc[3] / 2], rc[3] / 2] as [Pt, number]);
      const names = new Set(this.lines.map((ln) => ln[4]).filter((lab): lab is string => !!lab)); // 矢印の札の場所
      const labels = this.placed.filter(([, l]) => names.has(l)).map(([, , rc]) => rc);
      const ringed = new Set(this.placed.filter(([kind, , , , , el]) => (OUTLINE as readonly string[]).includes(kind) && el.shape === "ellipse").map(([, l]) => l));
      const solids = this.solids().filter(([l]) => !ringed.has(l)).map(([, kind, rc]) => [kind, rc] as [string, Rect]);
      const hit = (rect: Rect): boolean => solids.some(([kind, rc]) => (kind === "box" ? partly(rect, rc) : rectCross(rect, rc)));
      const rel = new Map<boolean, R>();
      if (has(e, "label")) for (const f of [false, true]) if (order.some((i) => flat[i] === f)) rel.set(f, this.arrowLabel(e, loc, 0, 0, f, r, false)); // 丸の中心から見た札の四角
      const nearL = [...lines, ...segs]; // 札がよける線
      const clear = (c: Pt, i: number): boolean => {
        if (lines.some(([a, b]) => segDist(c, a, b) < r + g) || rings.some(([o, ro]) => dist(c, o) < r + ro + g) || labels.some((rc) => rectDist(c, rc) < r + g)
          || hit([c[0] - r, c[1] - r, 2 * r, 2 * r])) return false;
        if (!has(e, "label")) return true;
        const [x, y, w, h] = rel.get(flat[i]!)!;
        const lr: Rect = [c[0] + x, c[1] + y, w, h], wide: Rect = [c[0] + x - g, c[1] + y - g, w + 2 * g, h + 2 * g];
        return !nearL.some(([a, b]) => segHits(a, b, wide, 0)) && !rings.some(([o, ro]) => rectDist(o, wide) < ro) && !labels.some((rc) => rectCross(wide, rc)) && !hit(lr);
      };
      const free = (i: number): Pt[][] => { // 区間 i の空いた範囲の並び
        const n = Math.trunc((room(i) - 2 * end) / step + 1e-9);
        const runs: Pt[][] = [];
        let cur: Pt[] = [];
        for (let k = 0; k <= n; k++) {
          const c = at(i, end + k * step);
          if (clear(c, i)) cur.push(c);
          else if (cur.length) {
            runs.push(cur);
            cur = [];
          }
        }
        return cur.length ? [...runs, cur] : runs;
      };
      const roomy = order.filter((i) => room(i) >= 2 * end);
      let i = (roomy.length ? roomy : order)[0]!;
      let c = center(i);
      if (!roomy.length) {
        const side = has(e, "labelSide") && segs.some((_, j) => room(j) >= 2 * end) ? `labelSide（${e.labelSide}）の向きの` : "";
        const cut = tip ? `矢じり（${fixed(tip)} in）を除いた` : "";
        this.warns.push(`${loc}（arrow）.num: 番号の丸を置ける長さの${side}区間がない（${cut}長さが、いちばん長いもので ${fixed(Math.max(...order.map(room)))} in）。丸が線の端か矢じりに近づく見込み。`
          + `${side}区間のどれかの${cut}長さが ${fixed(2 * end)} in 以上になるよう、箱をその区間の向きに離す` + (side ? "か、labelSide を変える" : ""));
      } else if (!clear(c, i)) {
        let found = false;
        for (const j of roomy) {
          const runs = free(j);
          if (runs.length) {
            const run = maxBy(runs, (x) => x.length);
            [i, c] = [j, run[Math.floor(run.length / 2)]!];
            found = true;
            break;
          }
        }
        if (!found)
          this.warns.push(`${loc}（arrow）.num: 番号の丸${has(e, "label") ? "と札" : ""}を置ける空いた点がない（ほかの線・番号・札から ${g} in 離し、部品と一部だけ重ならず、`
            + `${has(e, "label") ? "札がその矢印の折れた先の区間にもかからない点。" : "点。"}線の真ん中に置いた）。箱を離して区間を長くする`
            + (has(e, "label") ? "か、札を短くする" : "") + (has(e, "labelSide") ? "か、labelSide を外す" : ""));
      }
      this.place({ type: "num", num: e.num, size: "xsmall", backgroundColor: color }, c[0] - r, c[1] - r, 2 * r, 2 * r, `${loc}.num`);
      if (has(e, "label")) this.arrowLabel(e, loc, c[0], c[1], flat[i]!, r);
    }
  }

  /** 置いた部品の (場所, 種類, 四角)。塗りのない文字は、文字のあるところだけ。 */
  solids(): [string, string, Rect][] {
    const texts = new Map(this.out.filter((o) => o.call === "text").map((o) => [o.loc, o]));
    const ink = (kind: string, loc: string, r: R): Rect | null => {
      if (kind !== "text") return r;
      const t = texts.get(loc)!; // raw を重ね、記法を run にしたあとの値で測る
      return textEnvelope(t as Parameters<typeof textEnvelope>[0], this.metrics);
    };
    return this.placed.flatMap(([kind, loc, r]) => {
      if (r[2] <= 0 || r[3] <= 0) return [];
      const rect = ink(kind, loc, r);
      return rect ? [[loc, kind, rect] as [string, string, Rect]] : [];
    });
  }

  /** 矢印と部品の位置を、解いた形で確かめる（組むときの警告）。 */
  tangles(): void {
    const rs = this.solids();
    const rings = new Set(this.placed.filter(([kind, , , , , e]) => (OUTLINE as readonly string[]).includes(kind) && e.shape === "ellipse").map(([, l]) => l));
    rs.forEach(([l1, k1, a], i) => {
      for (const [l2, k2, b] of rs.slice(i + 1)) if (!rings.has(l1) && partly(a, b)) this.warns.push(`${l1}（${k1}）と ${l2}（${k2}）が一部だけ重なる。離すか、一方をもう一方の中に収める`);
    });
    const edged = this.placed.filter(([kind, , , , , e]) => (EDGED as readonly string[]).includes(kind) || (kind === "text" && (truth(e.backgroundColor) || truth(e.borderColor)))).map(([kind, loc, r]) => [loc, kind, r] as const);
    for (const [kind, l1, a, , , e] of this.placed) { // 囲みの中の縁のある部品は、4 辺から BOX_IN 以上内側に
      if (kind === "box" && e.shape !== "ellipse")
        for (const [l2, k2, b] of edged) {
          if (l2 === l1 || !rectIn(b, a)) continue;
          const gap = Math.min(b[0] - a[0], a[0] + a[2] - b[0] - b[2], b[1] - a[1], a[1] + a[3] - b[1] - b[3]);
          if (gap < BOX_IN - 0.005)
            this.warns.push(`${l2}（${k2}）が囲みの ${l1} の辺から ${fixed(Math.max(gap, 0))} in。中の部品を細くするか間を詰めて、4 辺から ${BOX_IN} in 以上内側に置く（slides-visual-044、deck-design）`);
        }
    }
    const circles = new Set(this.placed.filter(([kind, , , , , e]) => kind === "num" && (e.shape ?? "ellipse") === "ellipse").map(([, l]) => l));
    const hits = (p: Pt, q: Pt, l2: string, r: Rect): boolean => (circles.has(l2) ? segDist([r[0] + r[2] / 2, r[1] + r[3] / 2], p, q) < r[3] / 2 - 0.03 : segHits(p, q, r));
    for (const [loc, pts, , ends, lab, nm] of this.lines)
      for (const [l2, k2, r] of rs)
        if (!ends.has(l2) && l2 !== nm && !pointIn(pts[0]!, r) && !pointIn(pts.at(-1)!, r) && pairs(pts).some(([p, q]) => hits(p, q, l2, r)))
          this.warns.push(l2 === lab ? (pts.length === 2 ? `${loc}: 斜めの線の札（label）が線に重なる。両端の高さをそろえるか、折れ線にする`
            : `${loc}: 折れ線の札（label）が線に重なる。labelSide で反対の側に置くか、札を置く区間を長くする`)
            : `${loc}: 矢印の線が ${l2}（${k2}）の上を通る。部品か矢印の端を動かす`);
    const heads = this.lines.filter(([, , head]) => head).map(([loc, pts]) => [loc, pts.at(-1)!] as const);
    heads.forEach(([l1, p], i) => {
      // flow の合流の矢じりは同じ点に重なり、1 つに見える
      for (const [l2, q] of heads.slice(i + 1)) if (dist(p, q) < 0.1 && !(this.flowEdges.has(l1) && this.flowEdges.has(l2))) this.warns.push(`${l1} と ${l2}: 矢じりの先が 1 点に集まる（${fixed(p[0])}, ${fixed(p[1])} in）。入る辺か位置をずらす`);
    });
  }
}
