// プラットフォーム中立な型付き Scene Graph IR（SceneDeck）と、実フォントによるテキスト行確定（resolveTextLayout）。
// 座標単位はすべて pt。Layout は core/text.ts の見積もりで位置・大きさ・文節 \v を決め（SceneDeck<"estimated">）、
// 実フォント（Node TTF Faces / ブラウザー DomGlyphs）を使うのは resolveTextLayout のみとする。
import { codePoints } from "./py.ts";
import { FONT, MONO_DEFAULT, MONO_EM } from "./brand.ts";
import { KumuError } from "./errors.ts";
import type { Metrics } from "./font.ts";
import type { SourceOrigin } from "./origin.ts";
import { DEFAULT_TEXT_METRICS, emWidth, NO_HEAD, OPEN_BRACKET, type TextMetrics } from "./text.ts";

export const SCENE_FORMAT = "kumu-scene/1" as const;

export type TextLayoutState = "resolved" | "estimated";
export type RectPt = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

export type ResolvedColor = {
  /** Google テーマスロット（DARK1, ACCENT1 等）へ写像したい場合のみ保持 */
  readonly role?: string;
  /** 6 桁大文字 16 進（# なし） */
  readonly hex: string;
  /** 0..1（省略時は 1） */
  readonly alpha?: number;
};

export type TextLink =
  | { readonly url: string }
  | { readonly pageId: string }
  | { readonly pageIndex: number } // 0 始まり
  | { readonly pageName: string };

/** SVG と同じ順のアフィン変換。移動量は pt。 */
export type SceneTransform = readonly [number, number, number, number, number, number];

export function pageLinkIndex(link: Exclude<TextLink, { url: string }>, pages: readonly ScenePage[]): number {
  if ("pageId" in link) {
    const i = pages.findIndex((p) => p.id === link.pageId);
    if (i < 0) throw new KumuError(`No page with link target ID "${link.pageId}"`);
    return i;
  }
  if ("pageName" in link) {
    const i = pages.findIndex((p) => p.pageName === link.pageName);
    if (i < 0) throw new KumuError(`Link target "${link.pageName}" not found. JSON pages in this deck: ${pages.flatMap((p) => p.pageName ? [p.pageName] : []).join(", ") || "none"}`);
    return i;
  }
  if (!Number.isInteger(link.pageIndex) || link.pageIndex < 0 || link.pageIndex >= pages.length)
    throw new KumuError(`Link target p.${link.pageIndex + 1} out of range (deck size: ${pages.length} pages)`);
  return link.pageIndex;
}

export type TextRun = {
  readonly text: string;
  readonly fontFamily: string;
  readonly fontSize: number; // pt
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strikethrough?: boolean;
  readonly baselineOffset?: "SUPERSCRIPT" | "SUBSCRIPT";
  readonly color: ResolvedColor;
  readonly link?: TextLink;
};

export type TextParagraph = {
  /** HTML の組版で確定した折り返し。段落内のコードポイント位置。空配列なら再折り返しもしない。 */
  readonly measuredWraps?: readonly number[];
  /** 自動改行で表示しない通常空白のコードポイント位置。原文と書式の位置は保つ。 */
  readonly collapsedWrapSpaces?: readonly number[];
  readonly runs: readonly TextRun[];
  readonly align: "START" | "CENTER" | "END" | "JUSTIFIED";
  readonly lineSpacing: number; // %（例: 100, 120, 125）
  readonly spaceAbove?: number; // pt
  readonly spaceBelow?: number; // pt
  readonly bullet?: boolean;
  readonly bulletLabel?: string;
  readonly indentStart?: number; // pt
  readonly indentFirstLine?: number; // pt
  /** 段落を閉じる改行の字の書式（Google は改行にも文字の書式を持つ。書かなければ枠の基準の書式） */
  readonly end?: Omit<TextRun, "text">;
};

export type ResolvedPiece = {
  readonly text: string;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly drawSize: number;
  readonly weight: number;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strikethrough?: boolean;
  readonly baselineOffset?: "SUPERSCRIPT" | "SUBSCRIPT";
  readonly color: ResolvedColor;
  readonly link?: TextLink;
  readonly w: number; // pt
  readonly at: number; // 段落内の UTF-16 オフセット
};

export type ResolvedTextLine = {
  readonly pieces: readonly ResolvedPiece[];
  readonly w: number;
  readonly big: number;
  readonly top: number;
  readonly height: number;
  readonly base: number;
  readonly indent: number;
  readonly first: boolean;
  readonly soft: boolean;
  readonly at: number; // 全文内の UTF-16 オフセット
  readonly paraIndex: number;
  readonly align: "START" | "CENTER" | "END" | "JUSTIFIED";
  readonly bullet: boolean;
  readonly bulletLabel?: string;
  readonly indentFirstLine?: number;
  readonly lineSpacing: number;
  readonly bulletColor?: ResolvedColor;
};

export type StrokeStyle = {
  readonly color: ResolvedColor;
  readonly width: number; // pt
  readonly dash?: "SOLID" | "DOT" | "DASH" | "DASH_DOT" | "LONG_DASH" | "LONG_DASH_DOT";
};

export type ShapeNode = {
  readonly kind: "shape";
  readonly id: string;
  readonly rect: RectPt;
  readonly shapeType: string; // RECTANGLE, ROUND_RECTANGLE, ELLIPSE, CAN, CHEVRON, HOME_PLATE, FOLDED_CORNER, DIAMOND, TRIANGLE, RIGHT_TRIANGLE, ARC
  /** ROUND_RECTANGLE の固定角丸半径（pt）。undefined なら Google 既定の短い辺 × 1/6 */
  readonly cornerRadius?: number;
  readonly fill?: ResolvedColor;
  readonly stroke?: StrokeStyle;
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  readonly alt?: string;
  readonly title?: string;
  readonly link?: TextLink;
  /** 矢印の接続先アンカー用の透明図形か */
  readonly anchor?: boolean;
  readonly origin?: SourceOrigin;
};

export type TextNode<L extends TextLayoutState = TextLayoutState> = {
  readonly kind: "text";
  readonly id: string;
  readonly rect: RectPt;
  readonly valign: "TOP" | "MIDDLE" | "BOTTOM";
  readonly shapeType?: string;
  /** 省略時は shapeTextFrame（TEXT_X=6.79pt, insetY=7.2pt）を使う */
  readonly insetX?: number;
  readonly insetY?: number;
  readonly paragraphs: readonly TextParagraph[];
  readonly lines: L extends "resolved" ? readonly ResolvedTextLine[] : readonly ResolvedTextLine[] | undefined;
  readonly textHeight?: number;
  /** Google の updateTextStyle で基準フォントサイズ・太字・色を設定するための基本スタイル */
  readonly baseStyle?: {
    readonly fontFamily: string;
    readonly fontSize: number;
    readonly bold?: boolean;
    readonly color: ResolvedColor;
    readonly mono?: boolean;
  };
  readonly codeBlock?: boolean;
  /** 文書のアウトラインに載せる見出しの階層。改ページで分かれた場合は先頭の断片だけに付く */
  readonly headingLevel?: 1 | 2 | 3;
  readonly footer?: boolean;
  readonly placeholder?: "SLIDE_NUMBER";
  readonly origin?: SourceOrigin;
};

export type LineNode = {
  readonly kind: "line";
  readonly id: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly category: "STRAIGHT" | "BENT" | "CURVED";
  readonly lineType?: string;
  readonly color: ResolvedColor;
  readonly width: number; // pt
  readonly dash?: "SOLID" | "DOT" | "DASH" | "DASH_DOT" | "LONG_DASH" | "LONG_DASH_DOT";
  readonly startArrow?: string;
  readonly endArrow?: string;
  readonly startConnection?: { readonly nodeId: string; readonly site: number };
  readonly endConnection?: { readonly nodeId: string; readonly site: number };
  readonly origin?: SourceOrigin;
};

export type ImageNode = {
  readonly kind: "image";
  readonly id: string;
  readonly rect: RectPt;
  readonly ref: string;
  readonly fit?: "contain" | "cover";
  readonly aspectRatio?: number | null;
  readonly crop?: { readonly left?: number; readonly right?: number; readonly top?: number; readonly bottom?: number };
  readonly alt?: string;
  readonly origin?: SourceOrigin;
};

export type IconNode = {
  readonly kind: "icon";
  readonly id: string;
  readonly rect: RectPt;
  readonly name: string; // 例: "tabler:cloud"
  readonly color: ResolvedColor;
  readonly alt?: string;
  readonly origin?: SourceOrigin;
};

export type TableBorder = {
  readonly color: ResolvedColor;
  readonly width: number;
  readonly dash?: "SOLID" | "DOT" | "DASH" | "DASH_DOT" | "LONG_DASH" | "LONG_DASH_DOT";
};

export type TableCellNode<L extends TextLayoutState = TextLayoutState> = {
  readonly row: number;
  readonly col: number;
  readonly rowSpan: number;
  readonly colSpan: number;
  readonly fill?: ResolvedColor;
  readonly valign: "TOP" | "MIDDLE" | "BOTTOM";
  readonly paragraphs: readonly TextParagraph[];
  readonly lines: L extends "resolved" ? readonly ResolvedTextLine[] : readonly ResolvedTextLine[] | undefined;
  readonly textHeight?: number;
  readonly baseStyle?: {
    readonly fontFamily: string;
    readonly fontSize: number;
    readonly bold?: boolean;
    readonly color: ResolvedColor;
    readonly mono?: boolean;
  };
};

export type TableNode<L extends TextLayoutState = TextLayoutState> = {
  readonly kind: "table";
  readonly id: string;
  readonly rect: RectPt;
  readonly cellPadX?: number;
  readonly cellPadY?: number;
  readonly colWidths: readonly number[]; // pt
  readonly rowHeights: readonly number[]; // pt（resolved 後は自動伸長済み）
  readonly minRowHeights: readonly number[]; // pt
  readonly borderMode?: "rows" | "grid" | "none";
  readonly borderColor?: ResolvedColor;
  readonly vlines?: readonly [number, number];
  readonly headerRows?: number;
  readonly tableValign?: "TOP" | "MIDDLE" | "BOTTOM";
  readonly rowFills?: readonly ResolvedColor[];
  readonly rangeFills?: readonly { readonly row: number | null; readonly col: number | null; readonly color: ResolvedColor }[];
  readonly cells: readonly TableCellNode<L>[];
  readonly horizontalBorders?: readonly (readonly (TableBorder | null)[])[];
  readonly verticalBorders?: readonly (readonly (TableBorder | null)[])[];
  readonly origin?: SourceOrigin;
};

export type GroupNode<L extends TextLayoutState = TextLayoutState> = {
  readonly kind: "group";
  readonly id: string;
  readonly children: readonly SceneNode<L>[];
  readonly role?: "badge" | "card" | "box" | "code";
  readonly badgeIndex?: number;
  readonly origin?: SourceOrigin;
};

export type SceneNode<L extends TextLayoutState = TextLayoutState> = (
  | ShapeNode
  | TextNode<L>
  | LineNode
  | ImageNode
  | IconNode
  | TableNode<L>
  | GroupNode<L>) & { readonly transform?: SceneTransform };

export type SceneDiagnostic = {
  readonly rule: string;
  readonly layer: "json" | "layout" | "google";
  readonly severity: "error" | "warn";
  readonly page: number;
  readonly message: string;
  readonly nodeId?: string;
  readonly where?: string;
  readonly path?: string;
  readonly file?: string;
  readonly origin?: SourceOrigin;
};

export type SceneSuppressedDiagnostic = SceneDiagnostic & {
  readonly reason: string;
  readonly scope: "deck" | "page" | "document";
  readonly match?: string;
};

export type ScenePage<L extends TextLayoutState = TextLayoutState> = {
  readonly id: string; // Scene 論理 ID（例: "p1"）
  readonly pageName?: string; // ファイル名 stem（pageKey・リンク用）
  readonly pageLayout: string;
  readonly background?: ResolvedColor;
  readonly backgroundNodes?: readonly SceneNode<L>[];
  readonly lowerGroups?: readonly (readonly string[])[]; // 最背面へ送る論理ノード ID の束（表紙・扉の領域）
  readonly footer?: boolean;
  readonly dark?: boolean;
  readonly footColor?: ResolvedColor;
  readonly footerStyles?: Record<"copyright" | "pageNumber", { fontSize: number; color: ResolvedColor }>;
  readonly notes: string;
  readonly origin?: SourceOrigin;
  readonly nodes: readonly SceneNode<L>[];
  readonly overlayNodes?: readonly SceneNode<L>[]; // フッターより前に描く spotlight の覆いと文字
};

export function footerTextStyles(page: ScenePage): NonNullable<ScenePage["footerStyles"]> {
  if (page.footerStyles) return page.footerStyles;
  const color = page.footColor ?? (page.dark ? { hex: "DCE0E2" } : { role: "ACCENT5", hex: "5A6F77" });
  const style = { fontSize: 9, color };
  return { copyright: style, pageNumber: style };
}

export type SceneDeck<L extends TextLayoutState = TextLayoutState> = {
  readonly format: typeof SCENE_FORMAT;
  readonly title: string;
  readonly pageSize: { readonly w: number; readonly h: number }; // 960 x 540 pt
  readonly themeName: string;
  readonly font: string;
  readonly mono: string;
  readonly cornerRadius: number; // pt
  readonly copyright: string;
  readonly footerCopyright?: RectPt; // pt（テーマの footer 設定から算出）
  readonly footerPageNumber?: RectPt; // pt
  readonly pageNumbers?: boolean;
  readonly composer: string;
  readonly textLayout: L;
  readonly pages: readonly ScenePage<L>[];
  readonly diagnostics: readonly SceneDiagnostic[];
};

/** SceneDeck の形式バージョンを検証し、欠落または未知の版であれば直し方を示して止める。 */
export function assertSceneFormat(value: unknown): asserts value is SceneDeck {
  if (!value || typeof value !== "object" || (value as { format?: unknown }).format !== SCENE_FORMAT) {
    const got = value && typeof value === "object" ? JSON.stringify((value as { format?: unknown }).format) : typeof value;
    throw new KumuError(`Expected SceneDeck format ${SCENE_FORMAT}, got ${got}. Match the compileDeck and viewer versions and rebuild.`);
  }
}

// ---- テキスト行確定エンジン（scene.ts のアルゴリズムを Scene IR へ直結） ----

export const TEXT_X = 6.79;
export const CELL_X = TEXT_X;
export const CELL_Y = 7.2;
export const LINE = 1.2;
export const MARGIN = 0.1;

const NO_START = new Set(NO_HEAD);
const NO_END = new Set([...OPEN_BRACKET, ..."¥￥＄£￡€₩￦₹"]);
const NO_BOLD = new Set([MONO_DEFAULT]);

/** Google は楕円の文字を、内接する四角のさらに 0.1 in 内側に置く */
export function shapeTextFrame(type: string | undefined, b: RectPt, insetX = TEXT_X, insetY = 7.2): RectPt {
  const k = type === "ELLIPSE" ? Math.SQRT1_2 : 1;
  return { x: b.x + (b.w * (1 - k)) / 2 + insetX, y: b.y + (b.h * (1 - k)) / 2 + insetY, w: b.w * k - 2 * insetX, h: b.h * k - 2 * insetY };
}

/** 字幅と kern を返すインターフェース。Node（Faces）・ブラウザー（DomGlyphs）・見積もりで共有する。 */
export interface Glyphs {
  glyph(c: string, fam: string, w: number): [string, number, number];
  kern(a: string, b: string, fam: string, w: number): number;
  vertical(fam: string, w: number): [number, number];
  readonly margin?: number;
  advances?(s: string, fam: string, w: number): number[] | undefined;
  width?(s: string, fam: string, w: number): number | undefined;
}

/** 渡した書体ファイル（TTF Metrics）の字幅で測る Glyphs 実装。 */
export class Faces implements Glyphs {
  readonly margin = MARGIN;
  private by = new Map<string, Metrics>();
  private list: Metrics[];
  private missing = new Set<string>();
  private warn: (m: string) => void;
  private textMetrics: TextMetrics;
  constructor(list: Metrics[], warn: (m: string) => void = () => {}, textMetrics: TextMetrics = DEFAULT_TEXT_METRICS) {
    this.list = list;
    this.warn = warn;
    this.textMetrics = textMetrics;
    for (const m of list) this.by.set(`${m.family}:${m.weight}`, m);
  }
  has(c: string, fam: string, w: number): boolean {
    return c in (this.by.get(`${fam}:${w}`)?.widths ?? {});
  }
  glyph(c: string, fam: string, w: number): [string, number, number] {
    const own = this.by.get(`${fam}:${w}`);
    if (!own) return [fam, emWidth(c, fam in MONO_EM, w >= 700, fam, this.textMetrics), w];
    if (c in own.widths) return [fam, own.widths[c]! / own.upem, w];
    const alt = this.list.find((m) => m.weight === w && c in m.widths) ?? this.list.find((m) => c in m.widths);
    if (alt) return [alt.family, alt.widths[c]! / alt.upem, alt.weight];
    if (!this.missing.has(c) && /\S/u.test(c)) {
      this.missing.add(c);
      this.warn(`No font can render "${c}" (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}) in ${fam}`);
    }
    return [fam, emWidth(c, fam in MONO_EM, w >= 700, fam, this.textMetrics), w];
  }
  kern(a: string, b: string, fam: string, w: number): number {
    const m = this.by.get(`${fam}:${w}`);
    return m ? (m.kern?.[a + b] ?? 0) / m.upem : 0;
  }
  vertical(fam: string, w: number): [number, number] {
    const m = this.by.get(`${fam}:${w}`) ?? this.by.get(`${fam}:400`);
    return m ? [m.ascent / m.upem, m.descent / m.upem] : [1.16, 0.288];
  }
}

const runDrawSize = (r: TextRun): number => (r.baselineOffset === "SUPERSCRIPT" || r.baselineOffset === "SUBSCRIPT" ? r.fontSize * 0.6 : r.fontSize);
export const runWeight = (r: TextRun): number => (!NO_BOLD.has(r.fontFamily) && r.bold ? 700 : 400);

function sameStyle(a: ResolvedPiece, b: ResolvedPiece): boolean {
  return a.fontFamily === b.fontFamily && a.fontSize === b.fontSize && a.drawSize === b.drawSize && a.weight === b.weight
    && a.italic === b.italic && a.underline === b.underline && a.strikethrough === b.strikethrough && a.baselineOffset === b.baselineOffset
    && a.color.hex === b.color.hex && a.color.alpha === b.color.alpha && a.link === b.link;
}

function wrapRuns(glyphs: Glyphs, runs: readonly TextRun[], avail: number, noBreakBefore?: ReadonlySet<number>): { pieces: ResolvedPiece[]; soft: boolean }[] {
  type MutPiece = { -readonly [K in keyof ResolvedPiece]: ResolvedPiece[K] };
  type Tok = { pieces: MutPiece[]; w: number; k: number; space: boolean; head: string; tail: string; kr: number; brk?: boolean };
  const neg = (k: number): number => Math.min(k, 0);
  const over = (w: number, k: number, actual?: number) => w - k > avail - (glyphs.margin ?? 0) || (actual !== undefined && actual > avail - (glyphs.margin ?? 0));
  const measured = (ps: MutPiece[]): number | undefined => {
    if (!glyphs.width) return undefined;
    let total = 0;
    for (let i = 0; i < ps.length;) {
      const p = ps[i++]!;
      let text = p.text;
      while (i < ps.length && sameStyle(ps[i]!, p)) text += ps[i++]!.text;
      const width = glyphs.width(text, p.fontFamily, p.weight);
      if (width === undefined) return undefined;
      total += width * p.drawSize;
    }
    return total;
  };
  const toks: (Tok | null)[] = [];
  const kr = new Map<MutPiece, number>();
  let base = 0;
  for (const r of runs) {
    const sz = runDrawSize(r), fam = r.fontFamily || FONT, wt = runWeight(r);
    const all = [...r.text], gs = all.map((c) => glyphs.glyph(c, fam, wt)), adv = glyphs.advances?.(r.text, fam, wt);
    const ks = all.map((c, i) => { const g = gs[i]!, n = gs[i + 1]; return n && n[0] === g[0] && n[2] === g[2] ? (adv ? adv[i]! - g[1] : glyphs.kern(c, all[i + 1]!, g[0], g[2])) * sz : 0; });
    const offs: number[] = [];
    all.reduce((u, c) => { offs.push(u); return u + c.length; }, base);
    base += r.text.length;
    let at = 0;
    for (const seg of r.text.match(/[\v\n]|[!-~]+| +|[^]/gu) ?? []) {
      const n = [...seg].length, i0 = at;
      at += n;
      if (seg === "\v" || seg === "\n") { toks.push(null); continue; }
      const cs = [...seg].map((c, j) => { const [f, em, weight] = gs[i0 + j]!; return { c, f, weight, w: em * sz + ks[i0 + j]!, kk: ks[i0 + j]!, k: neg(ks[i0 + j]!), at: offs[i0 + j]! }; });
      const last = cs[cs.length - 1]!, tw = cs.reduce((a, x) => a + x.w, 0) - last.kk, tk = cs.reduce((a, x) => a + x.k, 0) - last.k;
      const actual = glyphs.width?.(seg, fam, wt);
      const parts = over(tw, tk, actual === undefined ? undefined : actual * sz) && cs.length > 1 && seg.trim() ? cs.map((x) => [x]) : [cs];
      parts.forEach((p, j0) => {
        const pieces: MutPiece[] = p.map((x) => ({
          text: x.c, fontFamily: x.f, fontSize: r.fontSize, drawSize: sz, weight: x.weight,
          ...(r.italic ? { italic: true } : {}), ...(r.underline ? { underline: true } : {}),
          ...(r.strikethrough ? { strikethrough: true } : {}), ...(r.baselineOffset ? { baselineOffset: r.baselineOffset } : {}),
          color: r.color, ...(r.link ? { link: r.link } : {}), w: x.w, at: x.at,
        }));
        pieces.forEach((q, j) => kr.set(q, p[j]!.kk));
        const prev = toks.at(-1);
        const token = { pieces, w: p.reduce((a, x) => a + x.w, 0), k: p.reduce((a, x) => a + x.k, 0), space: noBreakBefore ? /^ +$/.test(seg) : !seg.trim(), head: p[0]!.c, tail: p[p.length - 1]!.c, kr: p[p.length - 1]!.kk, brk: parts.length > 1 && j0 === 0 };
        // 書式が変わっても、分割できない語は幅判定の前に一つにする。
        if (prev && noBreakBefore?.has(pieces[0]!.at)) {
          for (const piece of pieces) prev.pieces.push(piece);
          prev.w += token.w;
          prev.k += token.k;
          prev.tail = token.tail;
          prev.kr = token.kr;
          prev.space = false;
        } else toks.push(token);
      });
    }
  }
  const lines: Tok[][] = [[]], softs = [false];
  let cur = 0, curK = 0, soft = false;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (!t) { lines.push([]); softs.push(false); cur = curK = 0; soft = false; continue; }
    const ln = lines[lines.length - 1]!;
    if (!t.space && cur > 0 && ((t.brk && ln.some((q) => !q.space && !NO_END.has(q.tail))) || over(cur + t.w - t.kr, curK + t.k - neg(t.kr), glyphs.width ? measured([...ln, t].flatMap((q) => q.pieces)) : undefined))) {
      const head = (k: number) => (k === ln.length ? t : ln[k]!).head;
      let k = ln.length;
      while (k > 0 && !ln[k - 1]!.space && (NO_START.has(head(k)) || NO_END.has(ln[k - 1]!.tail))) k--;
      const next = [...ln.splice(k || ln.length), t];
      while (next[0]!.space) next.shift();
      if (over(next.reduce((a, x) => a + x.w, 0) - t.kr, next.reduce((a, x) => a + x.k, 0) - neg(t.kr), glyphs.width ? measured(next.flatMap((q) => q.pieces)) : undefined) && t.pieces.length > 1) {
        next.pop();
        toks.splice(i, 1, ...t.pieces.map((p) => ({ pieces: [p], w: p.w, k: neg(kr.get(p)!), space: false, head: p.text, tail: p.text, kr: kr.get(p)! })));
        i--;
      }
      lines.push(next);
      softs.push(true);
      cur = next.reduce((a, x) => a + x.w, 0);
      curK = next.reduce((a, x) => a + x.k, 0);
      soft = true;
      continue;
    }
    if (soft && cur === 0 && t.space) continue;
    ln.push(t);
    cur += t.w;
    curK += t.k;
  }
  return lines.map((ln, li) => {
    const out: MutPiece[] = [], ps = ln.flatMap((t) => t.pieces);
    const last = ps[ps.length - 1];
    if (last) ps[ps.length - 1] = { ...last, w: last.w - kr.get(last)! };
    for (const p of ps) {
      const prev = out[out.length - 1];
      if (prev && sameStyle(prev, p)) { prev.text += p.text; prev.w += p.w; } else out.push({ ...p });
    }
    for (const p of out) {
      const actual = glyphs.width?.(p.text, p.fontFamily, p.weight);
      if (actual !== undefined) p.w = actual * p.drawSize;
    }
    return { pieces: out, soft: softs[li]! && out.length > 0 };
  });
}

function paragraphLines(glyphs: Glyphs, p: TextParagraph, width: number, noBreakBefore?: ReadonlySet<number>) {
  const cuts = p.measuredWraps;
  if (!cuts) return wrapRuns(glyphs, p.runs, width, noBreakBefore);
  if (!cuts.length) return wrapRuns(glyphs, p.runs, Infinity);
  const text = p.runs.map(r => r.text).join("");
  const spaces = new Set(p.collapsedWrapSpaces);
  const boundaries = new Set(Array.from(new Intl.Segmenter().segment(text), g => g.index));
  const lines: ReturnType<typeof wrapRuns> = [];
  let start = 0, point = 0, offset = 0, next = 0;
  let runs: TextRun[] = [];
  const flush = () => {
    const parts = wrapRuns(glyphs, runs, Infinity);
    for (const [i, line] of parts.entries()) {
      lines.push({ soft: i === 0 && start > 0, pieces: line.pieces.map(piece => ({ ...piece, at: piece.at + start })) });
    }
    runs = [];
    start = offset;
  };
  for (const run of p.runs) {
    let part = "";
    for (const ch of codePoints(run.text)) {
      if (cuts[next] === point) {
        if (!point || !boundaries.has(offset) || /[\n\v]/.test(text[offset - 1]! + ch))
          throw new KumuError("Invalid measured wrap. Measure complete graphemes between explicit breaks.");
        if (part) runs.push({ ...run, text: part });
        flush();
        next++;
        part = "";
      }
      if (ch !== " " || cuts[next] !== point + 1 || !spaces.has(point)) part += ch;
      offset += ch.length;
      point++;
    }
    if (part) runs.push({ ...run, text: part });
  }
  if (next !== cuts.length) throw new KumuError("Measured wrap offsets must increase within the paragraph.");
  flush();
  return lines;
}

export type TextLayoutOptions = {
  /** 段落内の UTF-16 位置。HTML の初回組版で書式をまたぐ語をまとめる。 */
  readonly noBreakBefore?: ReadonlySet<number>;
  readonly lineHeight?: (ctx: { big: number; asc: number; desc: number; sp: number; family: string; weight: number }) => number;
};

/** 段落配列を幅 availPt（余白引き後）で行確定する。段落内の \v は強制改行として扱う。 */
export function layoutParagraphs(glyphs: Glyphs, paras: readonly TextParagraph[], availPt: number, cell = false, options: TextLayoutOptions = {}): { lines: ResolvedTextLine[]; height: number } {
  const lines: ResolvedTextLine[] = [];
  let cy = 0;
  let paraStart = 0;
  paras.forEach((p, paraIndex) => {
    const sp = (p.lineSpacing || 100) / 100;
    const indent = p.indentStart ?? 0, first = p.indentFirstLine ?? 0;
    const sz0 = p.runs.length ? Math.max(...p.runs.map((r) => r.fontSize)) : 14;
    cy += p.spaceAbove ?? 0;
    // HTML の空行は、その行を終える改行の書式を使う。
    let hardLine = -1;
    let breaks: TextRun[] | undefined;
    paragraphLines(glyphs, p, Math.max(availPt - indent, 1), options.noBreakBefore).forEach(({ pieces, soft }, j) => {
      const lead = pieces.length ? pieces.reduce((a, q) => (q.fontSize > a.fontSize ? q : a)) : null;
      if (!soft) hardLine++;
      if (!lead && (p.measuredWraps || options.noBreakBefore))
        breaks ??= p.runs.flatMap(r => (r.text.match(/[\v\n]/g) ?? []).map(() => r));
      const blank = breaks && (breaks[hardLine] ?? p.end);
      const big = lead?.fontSize ?? blank?.fontSize ?? sz0;
      const family = lead?.fontFamily ?? blank?.fontFamily ?? p.runs[0]?.fontFamily ?? FONT, weight = lead?.weight ?? (blank?.bold ? 700 : 400);
      const [asc, desc] = glyphs.vertical(family, weight);
      const lh = options.lineHeight?.({ big, asc, desc, sp, family, weight }) ?? big * LINE * sp;
      lines.push({
        pieces,
        w: pieces.reduce((a, q) => a + q.w, 0),
        big,
        top: cy,
        height: lh,
        base: options.lineHeight ? cy + lh / sp * asc / (asc + desc) - big * 0.02 : cy + big * (LINE * asc / (asc + desc) - 0.02),
        indent: j === 0 && !(p.bullet || p.bulletLabel) ? first : indent,
        first: j === 0,
        soft,
        at: paraStart + (pieces[0]?.at ?? 0),
        paraIndex,
        align: p.align,
        bullet: !!(p.bullet || p.bulletLabel),
        ...(p.bulletLabel !== undefined ? { bulletLabel: p.bulletLabel } : {}),
        ...(p.indentFirstLine !== undefined ? { indentFirstLine: p.indentFirstLine } : {}),
        lineSpacing: p.lineSpacing,
        ...(p.runs[0]?.color ? { bulletColor: p.runs[0].color } : {}),
      });
      cy += lh;
    });
    cy += p.spaceBelow ?? 0;
    paraStart += p.runs.reduce((a, r) => a + r.text.length, 0) + 1; // 段落末の \n 相当
  });
  const last = lines.at(-1);
  if (cell && last && !options.lineHeight) {
    const trimmed = last.big * LINE;
    cy -= last.height - trimmed;
    lines[lines.length - 1] = { ...last, height: trimmed };
  }
  return { lines, height: cy };
}

export function resolveNode(node: SceneNode, glyphs: Glyphs, options: TextLayoutOptions = {}): SceneNode<"resolved"> {
  if (node.kind === "text") {
    const frame = shapeTextFrame(node.shapeType, node.rect, node.insetX ?? TEXT_X, node.insetY ?? 7.2);
    const { lines, height } = layoutParagraphs(glyphs, node.paragraphs, frame.w, false, options);
    return { ...node, lines, textHeight: height };
  }
  if (node.kind === "table") {
    const rh = [...node.minRowHeights];
    const resolvedCells: TableCellNode<"resolved">[] = node.cells.map((cell) => {
      const avail = node.colWidths.slice(cell.col, cell.col + cell.colSpan).reduce((a, b) => a + b, 0) - 2 * (node.cellPadX ?? CELL_X);
      const { lines, height } = layoutParagraphs(glyphs, cell.paragraphs, avail, true, options);
      return { ...cell, lines, textHeight: height };
    });
    // 結合の少ないセルから順に、行の高さを Google と同じ自動伸長で確定する（契約 1: 表の行高さのみ変更許可）
    for (const cell of [...resolvedCells].sort((a, b) => a.rowSpan - b.rowSpan)) {
      const hasText = cell.paragraphs.some((p) => p.runs.some((r) => r.text.length > 0));
      const need = hasText ? (cell.textHeight ?? 0) + 2 * (node.cellPadY ?? CELL_Y) : 14 * LINE + 2 * (node.cellPadY ?? CELL_Y);
      const cur = rh.slice(cell.row, cell.row + cell.rowSpan).reduce((a, b) => a + b, 0);
      if (need > cur) rh[cell.row + cell.rowSpan - 1]! += need - cur;
    }
    return { ...node, rowHeights: rh, cells: resolvedCells };
  }
  if (node.kind === "group") {
    return { ...node, children: node.children.map((c) => resolveNode(c, glyphs, options)) };
  }
  return node;
}

/** SceneDeck の全テキストノード・表セルを実フォント（glyphs）で行確定し、SceneDeck<"resolved"> を返す。
 * 段落内 \v は強制改行として扱い、形状変更は表の行高さのみに限定する（契約 1）。 */
export function resolveTextLayout(scene: SceneDeck, glyphs: Glyphs, options: TextLayoutOptions = {}): SceneDeck<"resolved"> {
  assertSceneFormat(scene);
  return {
    ...scene,
    textLayout: "resolved",
    pages: scene.pages.map(({ backgroundNodes, overlayNodes, ...page }) => ({
      ...page,
      ...(backgroundNodes ? { backgroundNodes: backgroundNodes.map((n) => resolveNode(n, glyphs, options)) } : {}),
      nodes: page.nodes.map((n) => resolveNode(n, glyphs, options)),
      ...(overlayNodes ? { overlayNodes: overlayNodes.map((n) => resolveNode(n, glyphs, options)) } : {}),
    })),
  };
}
