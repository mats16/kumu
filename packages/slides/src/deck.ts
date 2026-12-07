// ページを組む要求（batchUpdate）を貯める Deck。Google の API は呼ばない。
// 部品のメソッドは (ページ, 引数の dict) で呼ぶ。引数の名前は解いた形の els の call と同じ（spec が d[call](sid, kw) で呼ぶ）。
import { fitImage } from "#host";
import { contrast, lum } from "@kumu/core/color";
import { FONT, TEXT, WHITE } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import type { SourceOrigin } from "@kumu/core/origin";
import { strip, sum } from "@kumu/core/py";
import { emWidth, estLines, phraseParts, wrapLines, type Part, type Parts } from "@kumu/core/text";
import {
  ALIGN, BAND_PAD_X, BG, CARD, CARD_DOWN, CARD_EDGE_W, CARD_EDGES, COPYRIGHT_PT, CORNERS, deckShape, EMPH_PT, HEAD, INSET, NAVY, NUM, NUM_SHAPES, ON_RED, PANEL, RED, RED_ON_NAVY,
  RED_TEXT, RULE, SHAPES, SITE, SUB, SUB_ON_NAVY, TERM_BAR, TERM_GAP, TERM_LIGHTS, TONES, VALIGN, W, X,
} from "./consts.ts";
import { BADGE_CLEAR, BADGE_PT, badgeBoxes, BUILTIN, COVER_TITLE_GAP, footerFrames, KICKER_TAB_PT, kickerCornerBoxes, LEAD_AT, PAGE_W, pageLayoutOf, SECTION_SUB_GAP, SECTION_TITLE_GAP, snap, TITLE_GAP, type BadgePlacement, type Block, type KickerSpec, type LayoutDefs, type PageLayout } from "./layouts.ts";
import { allBold, bandH, bulletIndent, cardGrow, cardH, cardItems, cardPx, cardTop, cellParts, numW, specPlain, tableGrid, tableH, textEnvelope, textFrame, type Cell } from "./measure.ts";
import { defaultFs, type VirtualFS } from "./read.ts";
import { DEFAULT_THEME_CONTEXT, emu, hexOf, monoReqs, numberStyle, numInk, paint, place, pt, runStyle, type Dict, type ThemeContext } from "./theme.ts";
import type { SpecSources } from "./spec/files.ts";
import { imageRatio } from "./spec/page.ts";
import { rectCross } from "./spec/geometry.ts";

type Num = number;
type Color = string;
type Tuple4 = [Num, Num, Num, Num];

/** 幅の継承先はタイトルと x が違うことがあるので、それぞれの枠の右端で制限する。 */
function blockWidth(b: Block, fallback: number, where: string, field: string): number {
  const w = b.w !== undefined ? b.w + 2 * INSET : Math.min(fallback, PAGE_W - (b.x - INSET));
  if (w <= 2 * INSET)
    throw new KumuError(`${where}: ${field}.x から右端まで文字の幅がない。${field}.x を左に戻すか ${field}.w を書く`);
  if (b.x - INSET + w > PAGE_W + 0.01)
    throw new KumuError(`${where}: 文字の枠がページの右端を越える。${field}.x か ${field}.w を小さくする`);
  return w;
}

/** 値があるか（空の並び・空の文字・0・null は偽）。 */
const truthy = (v: unknown): boolean => !(v === null || v === undefined || v === false || v === 0 || v === "" || (Array.isArray(v) && v.length === 0));
const runText = (p: Part): string => (typeof p === "string" ? p : p[0]);
const runSt = (p: Part): Dict => (typeof p === "string" ? {} : (p[1] as Dict));
const uniq = <T>(xs: T[], key: (x: T) => string = String): T[] => {
  const seen = new Set<string>();
  return xs.filter((x) => !seen.has(key(x)) && (seen.add(key(x)), true));
};

/** urllib.parse.quote_plus（安全な字は英数字と _.-~）。 */
const quotePlus = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%7E/g, "~").replace(/%20/g, "+");

/** SVG の URL を、Slides API が読める PNG の URL にする（wsrv.nl が幅 w px に描く）。 */
export function png(url: string, w = 1024): string {
  return "https://wsrv.nl/?" + [["url", url], ["output", "png"], ["w", String(w)]].map(([k, v]) => `${k}=${quotePlus(v!)}`).join("&");
}

/** Iconify のアイコン（"tabler:database"）の PNG の URL。color（6 桁）は 1 色のセットにだけ効く。
 * 名前があるかは、組む前に buildPlan と new が checkIcons で確かめる（Deck は回線を使わない）。 */
export function iconify(name: string, color: string = TEXT, w = 512): string {
  const svg = "https://api.iconify.design/" + name.replace(":", "/") + ".svg";
  return png(`${svg}?color=%23${color}`, w);
}

const REACT_SETS: Record<string, string> = { Tb: "tabler", Si: "simple-icons" };

/** react-icons のアイコン。組めないので、Iconify の名前への書き換え方を返して止める。
 * 名前は自動で書き換えない（同じ名前でも別の図柄のことがある）。 */
export function renderIcon(name: string, _color: string): string {
  const set = REACT_SETS[name.slice(0, 2)];
  const guess = set && /^[A-Z0-9]/.test(name.slice(2)) ? `"${set}:${name.slice(2).replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Za-z])(?=[0-9])/g, "-").toLowerCase()}"` : '"tabler:database" など';
  throw new KumuError(`react-icons のアイコン（${name}）は組めない。Iconify の名前（${guess}）に書き換え、https://icon-sets.iconify.design/ で同じ図柄か確かめる`);
}

/** 縦横の比が w:h の、灰色 1 色の仮の PNG のパス（#host の fitImage。Node は一時フォルダに書く。ブラウザーはパスだけで、手元の描画は置き換えたあとの本物の画像を読む）。
 * fit: cover の画像を枠の大きさで作るため（Slides の createImage は画像の比で枠を縮めるので、枠と同じ比の画像で作ってから、本物の画像に CENTER_CROP で置き換える）。 */
export const fitPng = (w: Num, h: Num): string => fitImage(w, h);

/** ページの背景（JSON の background。image は解いたパスか URL） */
export type Background = { image: string; fit?: "cover" | "contain"; overlay?: { color: Color; opacity: Num }; tone?: "dark" | "light" };
/** spotlight の覆いの色と不透明度。色は黒に決め、暗さは不透明度だけで決める */
export const SPOTLIGHT = ["000000", 0.6] as const;

/** ページ（pw × ph in）から holes（[x, y, w, h] in）を除いた所を覆う四角。穴は外へ 1/12 in（6pt）の目に広げ、目の数の整数で切る。
 * 目の境は 60・72・96・120・144 px/in で画素の境に乗るので、半透明の四角のつなぎ目に明るい線が出ない。
 * 穴の上下の辺で横の帯に切り、帯の中の穴の外を四角にする。上の帯と同じ左右の四角は 1 つにつなぐ（つなぎ目を減らす）。 */
export function veilRects(holes: [number, number, number, number][], pw: number, ph: number): [number, number, number, number][] {
  const G = 12, W = Math.round(pw * G), H = Math.round(ph * G);
  const cells = holes.map(([x, y, w, h]) => [Math.floor(x * G), Math.floor(y * G), Math.ceil((x + w) * G), Math.ceil((y + h) * G)] as const);
  const ys = [...new Set([0, H, ...cells.flatMap(([, y0, , y1]) => [y0, y1]).map((v) => Math.min(Math.max(v, 0), H))])].sort((a, b) => a - b);
  const out: [number, number, number, number][] = []; // [左, 上, 右, 下]（目の数）
  const put = (x0: number, y0: number, x1: number, y1: number) => {
    const up = out.find((r) => r[0] === x0 && r[2] === x1 && r[3] === y0);
    if (up) up[3] = y1;
    else out.push([x0, y0, x1, y1]);
  };
  for (const [i, y0] of ys.slice(0, -1).entries()) {
    const y1 = ys[i + 1]!;
    let x = 0;
    for (const [a, , b] of cells.filter(([, t, , u]) => t < y1 && u > y0).sort((p, q) => p[0] - q[0])) {
      if (a > x && x < W) put(x, y0, Math.min(a, W), y1);
      x = Math.max(x, b);
    }
    if (x < W) put(x, y0, W, y1);
  }
  return out.map(([x0, y0, x1, y1]) => [x0 / G, y0 / G, (x1 - x0) / G, (y1 - y0) / G]);
}

/** 背景の地の明るさ。tone を書かなければ overlay の色の明るさ、overlay もなければ null（ページの決め方のまま） */
export const backgroundTone = (b: Background, theme: ThemeContext = DEFAULT_THEME_CONTEXT): "dark" | "light" | null =>
  b.tone ?? (b.overlay ? (lum(hexOf(b.overlay.color, theme)) < 0.179 ? "dark" : "light") : null); // 0.179 は白と黒のコントラストが等しくなる輝度

let lastRun = 0;
/** Deck の ID の先頭。ミリ秒の時刻で、同じプロセスの中でも繰り返さない。 */
export function newRun(): string {
  lastRun = Math.max(Date.now(), lastRun + 1);
  return `r${lastRun}`;
}

export type BoxOpts = { x: Num; y: Num; w: Num; h: Num; fill?: Color | null; line?: Color | null; kind?: string | null; radius?: Num | null; inner?: Num; dash?: boolean; weight?: Num | null; alt?: string | null; title?: string | null };
export type TextOpts = {
  x: Num; y: Num; w: Num; h: Num; parts: Parts; size?: Num; color?: Color; bold?: boolean; align?: string; valign?: string; spacing?: Num | null; fill?: Color | null; line?: Color | null;
  bullets?: boolean; kind?: string | null; fit?: boolean; radius?: Num | null; edge?: boolean; pad?: Num | null; gap?: Num; dash?: boolean; weight?: Num | null; mono?: boolean; wide?: boolean;
};
/** ページの右上の札。fill がなければ枠線だけの札（文字と枠の色はページの地の明るさで決まる） */
export type Badge = { text: string; fill?: Color; color?: Color };
export type ArrowOpts = { x1: Num; y1: Num; x2: Num; y2: Num; color?: Color; head?: boolean; dash?: boolean; weight?: Num; link?: [string, string, string, string] | null; bent?: boolean };
export type TableOpts = {
  x: Num; y: Num; widths: Num[]; rows: unknown[][]; size?: Num; row_h?: Num | Num[]; header?: boolean | Num; first_col?: boolean; zebra?: boolean; align?: string[] | null;
  mono_cols?: Num[]; fills?: [Num | null, Num | null, Color][]; vlines?: [Num, Num] | null; valign?: string; borders?: string;
};
export type CardOpts = {
  x: Num; y: Num; w: Num; h?: Num | null; head?: string | null; body?: Parts | null; items?: [string, string][] | null; fill?: Color | null; line?: Color | null; step?: Num | null;
  bullets?: boolean; corner?: string; size?: Num; head_size?: Num | null; edge?: string | null; edge_color?: Color;
};

export class Deck {
  reqs: Dict[] = [];
  notes: Record<string, string> = {};
  slides: string[] = [];
  images: string[] = [];
  /** cover の手元の画像の比率。仮想ファイルを解放したあとも localJson が切り抜きを計算できるよう、組む間に読む */
  imageRatios: Record<number, number | null> = {};
  /** 使った Iconify のアイコンの名前（組む前に checkIcons が確かめる） */
  icons: Record<string, Set<string>> = {};
  n = 0;
  /** 濃紺の地のページ（表紙・扉。フッターとページ番号を SUB_ON_NAVY にする） */
  dark = new Set<string>();
  /** 表紙・扉のパターンのページの、フッターとページ番号の色 */
  footc: Record<string, string> = {};
  /** ページへのリンク（要求, ページ番号か {page}）。すべてのページを作ってから付ける */
  links: [Dict, number | { page: string }][] = [];
  nofoot = new Set<string>();
  /** 文字色を選ぶ地。パターンや背景画像では、塗りの色名ではなく確定した tone に従う */
  pageBackgrounds: Record<string, string | null> = {};
  /** ページごとの、一番上の階層の要素の ID（作った順。グループにした子はグループの ID に置き換える） */
  top: Record<string, string[]> = {};
  /** グループの要求。文字を書き終わってから finish で、作った順（子のグループが先）に送る */
  groups: Dict[] = [];
  private tableIds = new Set<string>();
  warnings: string[] = [];
  warningSources: { page: number; message: string; where: string | null; origin?: SourceOrigin }[] = [];
  run: string;
  /** JSON のページのファイル名（拡張子なし）→ ページの ID */
  pageNames: Record<string, string> = {};
  pageFiles: Record<string, string> = {};
  pageBases: Record<string, string> = {};
  textBounds: Record<string, Tuple4[]> = {};
  readFiles: string[] = [];
  resolved: Dict[] = [];
  specIndex: Record<string, [string, string][]> = {};
  specEsc: [string, string, string][] = [];
  /** 組んでいる JSON の部品の場所と、図形の ID → その場所。lint の指摘に元の場所を付ける */
  at: string | null = null;
  specLocs: Record<string, string> = {};
  specSources: Record<string, SpecSources> = {};
  /** 最後に戻った部品の、矢印をつなぐ図形の ID（グループにはつなげないので、箱と同じ大きさの図形）。何も描かなければ null */
  anchor: string | null = null;
  /** ページの ID → 版面の名前（lint が本文の領域を引く） */
  pageLayouts: Record<string, string> = {};
  /** code の本文の図形の ID（lint が本文の行数から外す。和文の run は本文の書体なので、書体では見分けられない） */
  codeIds: string[] = [];
  /** 組んだときの版面とフッターの値（組み込みとテーマを合わせたもの。lint に渡す） */
  layoutDefs: LayoutDefs;
  /** ページの ID → 版面（結論バンドと出典の行の位置） */
  private lay: Record<string, PageLayout> = {};
  /** ページの ID → 背景の地の明るさ（文字とフッターの色） */
  private tones: Record<string, "dark" | "light" | undefined> = {};
  /** ページの ID → いちばん下に送る背景の要素（finish で送る。表紙と扉の領域の部品より下にする） */
  private backs: Record<string, string[]> = {};
  private veils: Record<string, [[Num, Num, Num, Num][], Dict[]]> = {}; // spotlight のページ → [覆わない四角, 覆いの上の部品]
  /** グループが finish で作られてから下に送る領域の要素 */
  private lower: string[][] = [];

  name: string;

  radius: number;

  readonly theme: ThemeContext;
  readonly fs: VirtualFS;

  get copyright(): string {
    return this.theme.copyright;
  }

  /** 組んだ composer の名前（Google のデッキの appProperties の kumu_composer に残す） */
  composer = "default";

  private logWarnings: boolean;

  constructor(name: string, o: { run?: string; radius?: number; logWarnings?: boolean; theme?: ThemeContext; fs?: VirtualFS } = {}) {
    this.name = name;
    this.theme = o.theme ?? DEFAULT_THEME_CONTEXT;
    this.fs = o.fs ?? defaultFs;
    this.layoutDefs = this.theme.layouts;
    this.run = o.run ?? newRun();
    this.radius = o.radius ?? this.theme.radius;
    this.logWarnings = o.logWarnings ?? true;
  }

  oid(): string {
    this.n += 1;
    const id = `${this.run}_${String(this.n).padStart(4, "0")}`;
    if (this.at) this.specLocs[id] = this.at;
    return id;
  }

  warn(msg: string, where: string | null = this.at, page = this.slides.length, origin?: SourceOrigin): void {
    this.warningSources.push({ page, message: msg, where, ...(origin ? { origin } : {}) });
    msg = `[p${page}] ${msg}`;
    this.warnings.push(msg);
    if (this.logWarnings) console.error("警告:", msg);
  }

  // ---- ページ ----
  slide({ bg = BG as Color | null, foot = true, layout = "@LAYOUT", pageLayout = null, background = null, badges = null, badgePlacement = "slot" }: { bg?: Color | null; foot?: boolean; layout?: string; pageLayout?: string | null; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement } = {}): string {
    const sid = this.oid();
    this.slides.push(sid);
    this.pageBackgrounds[sid] = bg;
    const name = pageLayout ?? "page";
    this.pageLayouts[sid] = name;
    this.lay[sid] = this.layoutDefs.pageLayouts[name] ?? BUILTIN.page!;
    if (bg === NAVY) this.dark.add(sid);
    if (!foot) this.nofoot.add(sid);
    this.reqs.push({ createSlide: { objectId: sid, slideLayoutReference: { layoutId: layout }, placeholderIdMappings: [{ layoutPlaceholder: { type: "SLIDE_NUMBER" }, objectId: sid + "_n" }] } });
    if (bg) this.reqs.push({ updatePageProperties: { objectId: sid, pageProperties: { pageBackgroundFill: { solidFill: { color: paint(bg, this.theme) } } }, fields: "pageBackgroundFill" } });
    if (background) this.background(sid, background);
    this.badges(sid, badges, badgePlacement);
    return sid;
  }

  /** ページの右上の札（slot はテーマの badgeSlot に右寄せ、corner はページの右上角に四角で右寄せ）。札のグループの ID は <ページの ID>_b1・_b2…（lint が札を見つける）。戻りは札の四角。 */
  private badges(sid: string, bs: Badge[] | null, placement: BadgePlacement = "slot"): [Num, Num, Num, Num][] {
    if (!bs?.length) return [];
    const at = this.at, dark = this.dark.has(sid);
    const rs = badgeBoxes(this.layoutDefs.badgeSlot, bs.map((b) => b.text), at ? `${at}.badges` : "badges", placement, this.theme.metrics);
    const shape = placement === "corner" ? { kind: "RECTANGLE" } : {};
    bs.forEach((b, i) => {
      this.at = at ? `${at}.badges[${i}]` : null;
      const [x, y, w, h] = rs[i]!;
      const ink = b.color ?? TEXT;
      this.text(sid, { x, y, w, h, parts: b.text, size: BADGE_PT, bold: true, align: "CENTER", valign: "MIDDLE", spacing: 100, fit: false, ...shape,
        ...(b.fill ? { fill: b.fill, color: contrast(hexOf(ink, this.theme), hexOf(b.fill, this.theme)) >= 4.5 ? ink : numInk(b.fill, 4.5, this.theme) } : { line: dark ? SUB_ON_NAVY : RULE, color: dark ? WHITE : TEXT }) }, `${sid}_b${i + 1}`);
      if (placement === "corner") (this.textBounds[sid] ??= []).push([x, y, w, h]);
    });
    this.at = at;
    return rs;
  }

  /** ページの全面に画像を敷き、overlay があれば半透明の色の四角を重ねる。finish で、ページのいちばん下（ページ番号の枠より下）に送る。
   * 代替テキストは付けない（装飾なので、スクリーンリーダーに読ませない）。 */
  background(sid: string, b: Background): void {
    const pw = 12192000 / 914400, ph = 6858000 / 914400; // Slides の 16:9 のページ（13.33 × 7.5 in）
    const ids = [this.image(sid, { src: b.image, x: 0, y: 0, w: pw, h: ph, fit: b.fit ?? "cover" })];
    if (b.overlay) ids.push(this._veil(sid, [0, 0, pw, ph], b.overlay.color, b.overlay.opacity));
    this.backs[sid] = ids;
    const tone = backgroundTone(b, this.theme);
    if (tone) { // 地の明るさでフッターとページ番号の色を決める
      this.tones[sid] = tone;
      this.pageBackgrounds[sid] = tone === "dark" ? NAVY : null;
      this.footc[sid] = TONES[tone]![3];
      if (tone === "dark") this.dark.add(sid);
      else this.dark.delete(sid);
    }
  }

  /** 枠のない半透明の四角。 */
  _veil(sid: string, [x, y, w, h]: [Num, Num, Num, Num], color: Color, alpha: Num): string {
    const e = this._add(sid, this.oid());
    this.reqs.push(
      { createShape: { objectId: e, shapeType: "RECTANGLE", elementProperties: place(sid, x, y, w, h) } },
      { updateShapeProperties: { objectId: e, shapeProperties: { shapeBackgroundFill: { solidFill: { color: paint(color, this.theme), alpha } }, outline: { propertyState: "NOT_RENDERED" } },
        fields: "shapeBackgroundFill,outline" } },
    );
    return e;
  }

  /** holes（強調する部品の四角 [x, y, w, h] in）のほかを、半透明の黒で覆う。Slides の図形には穴を開けられないので、穴のない四角に分けて並べる。 */
  spotlight(sid: string, holes: [Num, Num, Num, Num][], els: Dict[] = []): void {
    this.veils[sid] = [holes, els]; // フッターも覆うので、finish でフッターのあとに描く。els（解いた形の部品）は覆いの上
  }

  /** mark のあとに作った一番上の階層の要素を、ページのいちばん下に送る（表紙と扉の領域の部品を、タイトルより下にする）。背景は finish でさらに下に送る。 */
  toBack(sid: string, m: number): void {
    const ids = (this.top[sid] ?? []).slice(m);
    if (ids.length) this.lower.push(ids);
  }

  /** 表紙・扉のパターン n のページを作る。戻り: [ページ, 文字の幅, 文字の色 TONES, 版面]。
   * パターンはテーマの cover・divider（this.theme.variants）。書いていなければ 1 番だけ（地は INVERSE、tone は dark）。文字の枠の幅は、版面の title.w か W。 */
  variant(kind: "cover" | "section", n: number, background: Background | null = null): [string, number, [string, string, string, string], PageLayout] {
    const vs = this.theme.variants[kind] ?? [];
    const v = vs.length ? vs[n - 1] : n === 1 ? { tone: "dark", pageLayout: null, bg: NAVY } : undefined;
    const what = kind === "cover" ? "表紙" : "扉";
    if (!v) {
      const have = vs.map((x, i) => `${i + 1}（地: ${x.tone}）`).join(", ") || "1";
      throw new KumuError(`${what}のパターン ${n} がない（テーマの ${kind === "cover" ? "cover" : "divider"} にあるのは ${have}）`);
    }
    const name = v.pageLayout ?? kind;
    const l = this.layoutDefs.pageLayouts[name] ?? BUILTIN[kind]!;
    const s = this.slide({ bg: v.bg, pageLayout: name, background });
    const tone = this.tones[s] ?? v.tone; // 背景の地の明るさが、パターンの地に勝つ
    this.pageBackgrounds[s] = tone === "dark" ? NAVY : tone === "accent" ? RED : BG;
    if (vs.length && !this.tones[s]) {
      this.footc[s] = TONES[tone]![3];
      if (tone === "dark") this.dark.add(s);
      else this.dark.delete(s);
    }
    const tw = blockWidth(l.title, Math.min(W + 2 * INSET, PAGE_W - (X - INSET)) - (l.title.x - X), `${what}のタイトル（版面 ${name} の title）`, "title");
    return [s, tw, TONES[tone]!, l];
  }

  note(sid: string, text: string): void {
    this.notes[sid] = text;
  }

  /** ページの一番上の階層に要素を足す。 */
  _add(sid: string, e: string): string {
    (this.top[sid] ??= []).push(e);
    return e;
  }

  /** 今の位置。groupSince に渡す。 */
  mark(sid: string): number {
    return (this.top[sid] ??= []).length;
  }

  /** mark のあとに作った一番上の階層の要素を 1 つのグループにし、その ID を返す。1 つ以下ならまとめずに、その ID（なければ null）を返す。 */
  groupSince(sid: string, m: number, id: string | null = null): string | null {
    const kids = (this.top[sid] ??= []).slice(m);
    if (kids.length < 2) {
      if (id) throw new Error(`グループの ID ${id} を付ける図形が 2 つない`); // 札は塗りか枠の図形と文字の 2 つ以上
      return kids[0] ?? null;
    }
    if (kids.some((id) => this.tableIds.has(id))) throw new KumuError("表はグループにまとめられない");
    this.top[sid]!.splice(m);
    const g = id ?? this.oid();
    if (id && this.at) this.specLocs[id] = this.at;
    this.groups.push({ groupObjects: { groupObjectId: g, childrenObjectIds: kids } });
    return this._add(sid, g);
  }

  // ---- 図形と文字 ----
  /** Google の 1 図形。 */
  _shape(sid: string, x: Num, y: Num, w: Num, h: Num, fill: Color | null = null, line: Color | null = null, kind = "RECTANGLE", sx = 1, sy = 1, dash = false, weight = 0.75): string {
    const e = this._add(sid, this.oid());
    const outline = line ? { outlineFill: { solidFill: { color: paint(line, this.theme) } }, weight: pt(weight), ...(dash ? { dashStyle: "DASH" } : {}) } : null;
    const props = { shapeBackgroundFill: fill ? { solidFill: { color: paint(fill, this.theme) } } : { propertyState: "NOT_RENDERED" }, outline: outline || { propertyState: "NOT_RENDERED" } };
    this.reqs.push(
      { createShape: { objectId: e, shapeType: kind, elementProperties: place(sid, x, y, w, h, sx, sy) } },
      { updateShapeProperties: { objectId: e, shapeProperties: props, fields: "shapeBackgroundFill,outline" } },
    );
    return e;
  }

  /** 塗りの箱は半径 0.1 in の角丸が既定（四角と円の合成で半径を固定する）。戻りは文字の枠の ID。inner がなければ this.anchor と同じ。
   * 角丸の部品はグループにつなげないので、箱と同じ大きさの透明の四角を足し、背景と 1 つのグループにする。 */
  box(sid: string, o: BoxOpts): string {
    const { x, y, w, h, inner = 0 } = o;
    const kind = o.kind || (o.fill ? "ROUND_RECTANGLE" : "RECTANGLE");
    const inset = inner > 0 && (kind !== "ROUND_RECTANGLE" || o.radius === null);
    if (inset && (o.alt || o.title)) throw new KumuError("alt・title は 1 つの図形で描く箱（四角か Google 規定の角丸）だけに付けられる");
    const m = this.mark(sid);
    const [, shape] = this._bg(sid, o);
    const a = shape ?? this._shape(sid, x, y, w, h);
    const frame = inner !== 0 && (inset || !shape) ? this._shape(sid, x + inner, y, w - 2 * inner, h) : a;
    this.groupSince(sid, m);
    this.anchor = a;
    return frame;
  }

  /** 箱の背景だけを描く。戻りは [背景の ID, 背景が図形 1 つならその ID（角丸の部品なら null）]。 */
  _bg(sid: string, o: BoxOpts): [string, string | null] {
    const { x, y, w, h, fill = null, line = null, radius = this.radius, dash = false, alt = null, title = null } = o;
    const weight = o.weight || (line === RED ? EMPH_PT : 0.75);
    const kind = o.kind || (fill ? "ROUND_RECTANGLE" : "RECTANGLE");
    const one = (e: string): [string, string] => [e, e];
    if (kind !== "ROUND_RECTANGLE" || radius === null) {
      const e = this._shape(sid, x, y, w, h, fill, line, kind, 1, 1, dash, weight);
      if (alt || title) this.reqs.push({ updatePageElementAltText: { objectId: e, title: title || "", description: alt || "" } });
      return one(e);
    }
    if (alt || title) throw new KumuError("alt・title は 1 つの図形で描く箱（四角か Google 規定の角丸）だけに付けられる");
    if (!Number.isFinite(radius) || radius < 0 || w <= 0 || h <= 0) throw new KumuError("角丸の半径は有限の非負値、幅と高さは正の値にする");
    const r = Math.min(radius, w / 2, h / 2);
    if (r === 0 || !(fill || line)) return one(this._shape(sid, x, y, w, h, fill, line, "RECTANGLE", 1, 1, dash, weight));

    const m = this.mark(sid);
    /** 塗りだけの角丸。円を先に置き、十字の 2 つの四角で内側の円弧を覆う。 */
    const solid = (x0: Num, y0: Num, w0: Num, h0: Num, r0: Num, color: Color): void => {
      if (r0 <= 1e-8) {
        this._shape(sid, x0, y0, w0, h0, color);
        return;
      }
      const cs = uniq<[Num, Num]>([[x0 + r0, y0 + r0], [x0 + w0 - r0, y0 + r0], [x0 + r0, y0 + h0 - r0], [x0 + w0 - r0, y0 + h0 - r0]], (c) => c.join(","));
      for (const [cx, cy] of cs) this._shape(sid, cx - r0, cy - r0, 2 * r0, 2 * r0, color, null, "ELLIPSE");
      const rects: Tuple4[] = [[x0 + r0, y0, w0 - 2 * r0, h0], [x0, y0 + r0, w0, h0 - 2 * r0]];
      for (const [bx, by, bw, bh] of rects) if (bw > 1e-8 && bh > 1e-8) this._shape(sid, bx, by, bw, bh, color);
    };
    const edge = (x1: Num, y1: Num, x2: Num, y2: Num) => {
      if (Math.hypot(x2 - x1, y2 - y1) < 1e-8) return;
      this.arrow(sid, { x1, y1, x2, y2, color: line!, head: false, dash, weight });
    };
    // 塗りのない角丸の輪郭: 辺は線、角は Google の円弧（ARC。既定で右上の 1/4 円）を反転して 4 隅に置く
    const ring = () => {
      for (const p of [[x + r, y, x + w - r, y], [x + r, y + h, x + w - r, y + h], [x, y + r, x, y + h - r], [x + w, y + r, x + w, y + h - r]] as Tuple4[]) edge(...p);
      for (const [cx, cy, sx, sy] of [[x + w - r, y + r, 1, 1], [x + r, y + r, -1, 1], [x + w - r, y + h - r, 1, -1], [x + r, y + h - r, -1, -1]] as Tuple4[])
        this._shape(sid, cx - r * sx, cy - r * sy, 2 * r, 2 * r, null, line, "ARC", sx, sy, dash, weight);
    };
    if (fill && line && dash) {
      solid(x, y, w, h, r, fill);
      ring();
    } else if (fill) {
      // 枠線は線で引かず、線の色の角丸に、線の太さだけ内側へ縮めた塗りの角丸を重ねる
      const lw = line ? weight / 72 : 0;
      if (line) solid(x, y, w, h, r, line);
      solid(x + lw, y + lw, w - 2 * lw, h - 2 * lw, Math.max(r - lw, 0), fill);
    } else ring();
    return [this.groupSince(sid, m)!, null];
  }

  /** parts は文字列か、[文字列, {bold, color, size, link}] の並び。\n は段落、\v は段落の中の改行。 */
  text(sid: string, o: TextOpts, gid: string | null = null): string | null {
    const metrics = this.theme.metrics;
    const frame = textFrame(o, metrics);
    let { x, y, w, h, spacing, parts, full } = frame;
    const { size = 11, color = TEXT, bold = false, align = "START", valign = "TOP", fill = null, line = null, bullets = false, kind = null, fit = true, radius = this.radius,
      gap = 0, dash = false, mono = false } = o;
    const weight = o.weight || (line === RED ? EMPH_PT : 0.75);
    if (!full) return fill || line ? this.box(sid, { x, y, w, h, fill, line, kind, radius, dash, weight }) : (this.anchor = null); // 空の文字は API が受け付けない
    const ink = textEnvelope({ ...o, fill: null, line: null }, metrics);
    if (ink) (this.textBounds[sid] ??= []).push(ink);
    const { inner, ring, avail } = frame;
    if (fit) {
      const over = new Set<string>();
      for (const p of parts) {
        const [t, sz, b] = typeof p === "string" ? [p, size, bold] : [p[0], runSt(p).size ?? size, runSt(p).bold ?? bold];
        for (const ln of /[\n\v]/.test(t) ? t.split(/[\n\v]/) : [])
          if (ln && estLines(ln, avail, sz, mono, b, metrics) > 1) {
            over.add(ln);
            this.warn(`手で改行した行が枠に収まらない見込み「${ln}」（${((emWidth(ln, mono, b, undefined, metrics) * sz) / 72).toFixed(2)} in > ${avail.toFixed(2)} in）`, this.at, this.slides.indexOf(sid) + 1);
          }
      }
      for (const ln of full.split(/[\n\v]/)) {
        const [n, last] = wrapLines(ln, avail, size, mono, allBold(parts, bold), true, metrics);
        if (n > 1 && last <= 2 && !over.has(ln)) this.warn(`折り返した最終行が 2 字以下の見込み「${ln}」（${n} 行。言い換えか <br> で行を決める）`, this.at, this.slides.indexOf(sid) + 1);
      }
    }
    if (spacing === null) spacing = estLines(full.replace(/^\n+|\n+$/g, ""), avail, size, mono, allBold(parts, bold), metrics) > 1 ? 125 : 100;
    parts = phraseParts(parts, avail, size, bold, mono, metrics) as Part[]; // 文節の切れ目の改行（見込みの行数と同じ位置）
    full = specPlain(parts);
    // 背景は箱の座標、文字の枠は文字の座標に置き、1 つのグループにする。つなぎ先は箱と同じ大きさの図形
    const m = this.mark(sid);
    let a: string | null = null;
    if (fill || line) {
      const [bx, by, bw, bh] = ring ?? [x, y, w, h];
      a = this._bg(sid, { x: bx, y: by, w: bw, h: bh, fill, line, kind, radius, dash, weight })[1];
      if (!a && !ring && inner > 0) a = this._shape(sid, x, y, w, h); // 文字の枠より下に置き、文字を直すときに選ばれないようにする
    }
    const fi = ring ? 0 : inner; // 正円・番号の丸の文字の枠は、広げた座標のまま
    const e = this._shape(sid, x + fi, y, w - 2 * fi, h);
    this.groupSince(sid, m, gid);
    this.anchor = a ?? e;
    this.reqs.push(
      { updateShapeProperties: { objectId: e, shapeProperties: { contentAlignment: valign }, fields: "contentAlignment" } },
      { insertText: { objectId: e, insertionIndex: 0, text: full } },
      { updateTextStyle: { objectId: e, textRange: { type: "ALL" }, style: { fontFamily: FONT, fontSize: pt(size), bold, foregroundColor: { opaqueColor: paint(color, this.theme) } }, fields: "fontFamily,fontSize,bold,foregroundColor" } },
      { updateParagraphStyle: { objectId: e, textRange: { type: "ALL" }, style: { alignment: align, lineSpacing: spacing, spaceAbove: pt(0), spaceBelow: pt(0) }, fields: "alignment,lineSpacing,spaceAbove,spaceBelow" } },
    );
    this.runs(e, parts, color);
    if (mono) this.reqs.push(...monoReqs(e, full, null, this.theme));
    if (spacing > 100) this.bigParas(e, parts, size);
    if (gap && full.includes("\n"))
      this.reqs.push({ updateParagraphStyle: { objectId: e, textRange: { type: "FIXED_RANGE", startIndex: 0, endIndex: full.lastIndexOf("\n") + 1 }, style: { spaceBelow: pt(gap) }, fields: "spaceBelow" } });
    if (bullets) // 黒丸の左端を本文の左端にそろえる（文字の大きさの半分だけ字下げする）
      this.reqs.push(
        { createParagraphBullets: { objectId: e, textRange: { type: "ALL" }, bulletPreset: "BULLET_DISC_CIRCLE_SQUARE" } },
        { updateParagraphStyle: { objectId: e, textRange: { type: "ALL" }, style: { indentStart: pt(bulletIndent(size).start), indentFirstLine: pt(bulletIndent(size).first) }, fields: "indentStart,indentFirstLine" } },
      );
    return e;
  }

  /** 基準（size）の 2 倍以上の文字の段落（大きな数字）の行間を 100 にする。 */
  bigParas(oid: string, parts: Part[], size: Num, cell: Dict | null = null): void {
    const loc = cell ? { cellLocation: cell } : {}, n = specPlain(parts).length;
    let start = 0, big = 0, i = 0;
    const seq: [string, Num][] = [...parts.map((p): [string, Num] => (typeof p === "string" ? [p, size] : [p[0], runSt(p).size ?? size])), ["\n", 0]];
    for (const [s, sz] of seq)
      s.split("\n").forEach((piece, k) => {
        if (k) {
          if (big >= 2 * size)
            this.reqs.push({ updateParagraphStyle: { objectId: oid, ...loc, textRange: { type: "FIXED_RANGE", startIndex: start, endIndex: Math.min(i + 1, n) }, style: { lineSpacing: 100 }, fields: "lineSpacing" } });
          i += 1;
          [start, big] = [i, 0];
        }
        i += piece.length;
        big = piece ? Math.max(big, sz) : big;
      });
  }

  /** parts の run の書式を、文字の枠か表のセルに付ける。ページへのリンクは finish で付ける。 */
  runs(oid: string, parts: Part[], color: Color, cell: Dict | null = null): void {
    const loc = cell ? { cellLocation: cell } : {};
    let i = 0;
    for (const p of parts) {
      const s = runText(p), st = runSt(p);
      if (Object.keys(st).length) {
        const [style, fields] = runStyle(st, color, this.theme);
        const req = { updateTextStyle: { objectId: oid, ...loc, textRange: { type: "FIXED_RANGE", startIndex: i, endIndex: i + s.length }, style, fields } };
        if (typeof st.link === "number" || (st.link && typeof st.link === "object")) this.links.push([req, st.link]);
        else this.reqs.push(req);
      }
      i += s.length;
    }
  }

  /** 番号。(cx, cy) は図形の中心。数字は、RED の塗りなら ON_RED、ほかの塗りなら num_ink。 */
  num(sid: string, { n, cx, cy, size = "medium", fill = RED, shape = "ellipse" }: { n: string | Num; cx: Num; cy: Num; size?: string; fill?: Color; shape?: string }): string | null {
    if (!(size in NUM)) throw new KumuError(`番号の大きさ '${size}' は書けない（${Object.keys(NUM).join("・")}）`);
    if (!(NUM_SHAPES as readonly string[]).includes(shape)) throw new KumuError(`番号の形 '${shape}' は書けない（${NUM_SHAPES.join("・")}）`);
    const [dia, p] = NUM[size]!;
    const w = numW(n, size, shape, this.theme.metrics);
    const on = fill === RED ? ON_RED : numInk(fill, p >= 11 ? 3 : 4.5, this.theme);
    return this.text(sid, { x: cx - w / 2, y: cy - dia / 2, w, h: dia, parts: String(n), size: p, color: on, bold: true, align: "CENTER", valign: "MIDDLE", fill, kind: SHAPES[shape]!, wide: true });
  }

  /** 塗りの箱と、その中の短い言葉（札・日付・工程の名前）。 */
  label(sid: string, o: { v: Parts; x: Num; y: Num; w: Num; h: Num; fill?: Color | null; color?: Color; size?: Num; bold?: boolean; align?: string; kind?: string | null; radius?: Num | null; pad?: Num | null; mono?: boolean }): string | null {
    const { v, x, y, w, h, fill = PANEL, color = HEAD, size = 11, bold = true, align = "CENTER", kind = null, radius = this.radius, pad = null, mono = false } = o;
    return this.text(sid, { x, y, w, h, parts: v, size, color, bold, align, valign: "MIDDLE", fill, kind, radius, pad, mono });
  }

  /** 濃紺のコードの箱。hot の行（0 始まり）は濃紺の上の赤の太字。title を渡すとターミナルの窓にする。 */
  code(sid: string, o: { x: Num; y: Num; w: Num; h: Num; lines: string[]; hot?: Num[]; size?: Num; title?: string | null; kind?: string | null }): string | null {
    const { x, y, w, h, lines, hot = [], size = 11, title = null, kind = null } = o;
    const top = title === null ? 0 : TERM_BAR;
    const square = kind === "RECTANGLE";
    const shape = kind ? { kind } : {};
    // 帯と地の継ぎ目が外側の丸みにかからないよう、同じ半径を両方に使う。
    const radius = square ? 0 : title === null ? this.radius : Math.min(this.radius, top / 2, w / 2, (h - top) / 2);
    const m = this.mark(sid);
    const a = this.box(sid, { x, y, w, h, fill: title === null ? NAVY : PANEL, ...shape, radius });
    if (title !== null) {
      this.box(sid, { x, y: y + top, w, h: h - top, fill: NAVY, ...shape, radius });
      if (!square && radius > 0) this._shape(sid, x, y + top, w, radius, NAVY); // 地の上の角を四角にして帯につなぐ
      this.text(sid, { x, y, w, h: top, parts: title, size: 9, color: HEAD, bold: true, align: "CENTER", valign: "MIDDLE", fill: PANEL, ...shape, radius });
      const m = (top - 0.11) / 2;
      TERM_LIGHTS.forEach((c, i) => this._shape(sid, x + m + i * 0.17, y + m, 0.11, 0.11, c, null, "ELLIPSE"));
    }
    const cmd = lines.map((ln) => title !== null && ln.startsWith("$ "));
    const parts: Part[] = lines.map((ln, i) => [ln + (i < lines.length - 1 ? "\n" : ""), hot.includes(i) ? { color: RED_ON_NAVY, bold: true } : cmd[i] ? { color: WHITE, bold: true } : {}]);
    const e = this.text(sid, { x: x + 0.22, y: y + top + 0.14, w: w - 0.4, h: h - top - 0.24, parts, size, color: title === null ? WHITE : SUB_ON_NAVY, spacing: 110, edge: true, mono: true })!;
    this.codeIds.push(e);
    let at = 0;
    lines.forEach((ln, i) => {
      if (i && cmd[i])
        this.reqs.push({ updateParagraphStyle: { objectId: e, textRange: { type: "FIXED_RANGE", startIndex: at, endIndex: at + ln.length }, style: { spaceAbove: pt(TERM_GAP) }, fields: "spaceAbove" } });
      at += ln.length + 1;
    });
    this.groupSince(sid, m);
    this.anchor = a;
    return e;
  }

  /** 見出しと本文の箱。h を省くと中身から決める（card_h）。戻りは箱の下端（in）。 */
  card(sid: string, o: CardOpts): number {
    const { x, y, w, head = null, body = null, items = null, fill = CARD, line = RULE, step = null, bullets = false, edge = null, edge_color = RED, size = 11, head_size = null } = o;
    const corner = o.corner ?? (edge ? "square" : "round");
    let h = o.h ?? null;
    if (!(CORNERS as readonly string[]).includes(corner)) throw new KumuError(`カードの角 '${corner}' は書けない（${CORNERS.join("・")}）`);
    if (edge !== null && !(CARD_EDGES as readonly string[]).includes(edge)) throw new KumuError(`カードの帯 '${edge}' は書けない（${CARD_EDGES.join("・")}）`);
    // 角丸の箱に四角の帯を重ねると角が欠けて見え、帯を角丸に沿わせる図形も Slides にない
    if (edge !== null && corner !== "square") throw new KumuError(`帯（edge）のあるカードの角は四角だけ（corner '${corner}'）`);
    if (h === null) {
      if (!(truthy(head) || truthy(body) || truthy(items))) throw new KumuError("中身を自分で組むカードは h を渡す");
      h = cardH(w, { head, body, items, step, bullets, size, hs: head_size }, this.theme.metrics);
    }
    const m = this.mark(sid);
    const a = this.box(sid, { x, y, w, h, fill, line, kind: ({ square: "RECTANGLE", pill: "ROUND_RECTANGLE" } as Record<string, string>)[corner] ?? null, radius: corner === "pill" ? Math.min(w, h) / 2 : this.radius });
    if (edge !== null) this.box(sid, { x, y, w: edge === "left" ? Math.min(CARD_EDGE_W, w) : w, h: edge === "top" ? Math.min(CARD_EDGE_W, h) : h, fill: edge_color, kind: "RECTANGLE" });
    const hs = head_size || size;
    const big = head ? Math.max(hs, size) : size;
    const g = cardGrow(big), px = cardPx(big), top = y + cardTop(w, head, hs, big, this.theme.metrics);
    if (head) this.text(sid, { x: x + px, y: y + 0.1 + CARD_DOWN + g, w: w - 2 * px, h: top - y - 0.16 - CARD_DOWN - g, parts: head, size: hs, color: HEAD, bold: true, spacing: 100 });
    const bh = Math.max(h - (top - y) - 0.1 - g, 0.2);
    if (truthy(items) && step === null) this.text(sid, { x: x + px, y: top, w: w - 2 * px, h: bh, parts: cardItems(items!), size, spacing: 125 });
    (step !== null ? items ?? [] : []).forEach((item, i) => this.text(sid, { x: x + px, y: top + i * step!, w: w - 2 * px, h: step! - 0.08, parts: cardItems([item]), size, spacing: 125 }));
    if (truthy(body)) this.text(sid, { x: x + px, y: top, w: w - 2 * px, h: bh, parts: body!, size, spacing: 125, bullets });
    this.groupSince(sid, m);
    this.anchor = a;
    return y + h;
  }

  /** 表。戻りは表の下端の見込み（in）。 */
  table(sid: string, o: TableOpts): number {
    const { x, y, widths, rows, size = 11, row_h = 0.36, header = true, first_col = true, zebra = true, align = null, mono_cols = [], fills = [], vlines = null, valign = "middle", borders = "rows" } = o;
    const t = this._add(sid, this.oid()), nr = rows.length, nc = widths.length, nh = Number(header);
    const grid = tableGrid(rows, nc, true);
    const hs = Array.isArray(row_h) ? [...row_h] : rows.map(() => row_h);
    if (hs.length !== nr) throw new KumuError(`row_h の数（${hs.length}）が行の数（${nr}）と違う`);
    const whole = { location: { rowIndex: 0, columnIndex: 0 }, rowSpan: nr, columnSpan: nc };
    const rng = (r: Num, c: Num, rs = 1, cs = 1) => ({ location: { rowIndex: r, columnIndex: c }, rowSpan: rs, columnSpan: cs });
    const border = (pos: string, alpha: Num, at: Dict = whole) => ({
      updateTableBorderProperties: { objectId: t, tableRange: at, borderPosition: pos, tableBorderProperties: { tableBorderFill: { solidFill: { color: paint(RULE, this.theme), alpha } }, weight: pt(0.75) }, fields: "tableBorderFill,weight" },
    });
    const cellProps = (at: Dict, props: Dict, fields: string) => ({ updateTableCellProperties: { objectId: t, tableRange: at, tableCellProperties: props, fields } });
    const fillReq = (at: Dict, color: Color) => cellProps(at, { tableCellBackgroundFill: { solidFill: { color: paint(color, this.theme) } } }, "tableCellBackgroundFill");
    const lines = borders === "rows" ? [border("ALL", 0), border("INNER_HORIZONTAL", 1), border("BOTTOM", 1)] : borders === "grid" ? [border("ALL", 1)] : borders === "none" ? [border("ALL", 0)] : null;
    if (!lines) throw new KumuError(`表の罫線 '${borders}' は書けない（rows・grid・none）`);
    this.tableIds.add(t);
    this.reqs.push(
      { createTable: { objectId: t, rows: nr, columns: nc, elementProperties: place(sid, x, y, sum(widths), sum(hs)) } },
      ...lines,
      ...(truthy(vlines) ? ["LEFT", "INNER_VERTICAL", "RIGHT"].map((pos) => border(pos, 1, rng(nh, vlines![0], nr - nh, vlines![1]))) : []),
      cellProps(whole, { contentAlignment: VALIGN[valign] }, "contentAlignment"),
      ...uniq(hs).map((h) => ({ updateTableRowProperties: { objectId: t, rowIndices: hs.flatMap((v, r) => (v === h ? [r] : [])), tableRowProperties: { minRowHeight: emu(h) }, fields: "minRowHeight" } })),
    );
    this.reqs.push(...widths.map((w, j) => ({ updateTableColumnProperties: { objectId: t, columnIndices: [j], tableColumnProperties: { columnWidth: emu(w) }, fields: "columnWidth" } })));
    for (let r = 0; r < nr; r++) this.reqs.push(fillReq(rng(r, 0, 1, nc), r < nh ? NAVY : zebra && (r - nh) % 2 ? PANEL : CARD));
    for (const [r, c, color] of fills) this.reqs.push(fillReq(rng(r ?? 0, c ?? 0, r === null ? nr : 1, c === null ? nc : 1), color));
    // セルの塗りと寄せは、結合する前に覆う範囲の全部に付ける
    const span = new Map<string, Dict>(grid.map(([r, c, d]) => [`${r},${c}`, rng(r, c, d.rowspan ?? 1, d.colspan ?? 1)]));
    const at = (r: Num, c: Num) => span.get(`${r},${c}`)!;
    for (const [r, c, d] of grid) if (d.fill) this.reqs.push(fillReq(at(r, c), d.fill));
    for (const [r, c, d] of grid) if (d.valign) this.reqs.push(cellProps(at(r, c), { contentAlignment: VALIGN[d.valign] }, "contentAlignment"));
    for (const [r, c, d] of grid) if ((d.rowspan ?? 1) > 1 || (d.colspan ?? 1) > 1) this.reqs.push({ mergeTableCells: { objectId: t, tableRange: at(r, c) } });
    const metrics = this.theme.metrics;
    for (const [r, c, d] of grid as [Num, Num, Cell][]) {
      const head = r < nh, bul = d.bullets ?? false;
      let parts = cellParts(d);
      const first = first_col && c === 0 && !head, mono = mono_cols.includes(c) && !head;
      let s = specPlain(parts);
      const avail = sum(widths.slice(c, c + (d.colspan ?? 1))) - 2 * INSET - (bul ? (size * 1.3) / 72 : 0);
      for (const ln of s.split(/[\n\v]/))
        if (ln && estLines(ln, avail, size, mono, head || first, metrics) > 1) this.warn(`表のセルが折り返す見込み「${ln}」（列の幅 ${(avail + 2 * INSET).toFixed(2)} in）`);
      if (!s) continue;
      const loc = { rowIndex: r, columnIndex: c }, color = d.color || (head ? WHITE : first ? HEAD : TEXT);
      const spacing = estLines(s, avail, size, mono, head || first, metrics) > 1 ? 120 : 100;
      parts = phraseParts(parts, avail, size, head || first, mono, metrics) as Part[]; // 文節の切れ目の改行（table_h の見込みと同じ位置）
      s = specPlain(parts);
      this.reqs.push(
        { insertText: { objectId: t, cellLocation: loc, insertionIndex: 0, text: s } },
        { updateTextStyle: { objectId: t, cellLocation: loc, textRange: { type: "ALL" }, style: { fontFamily: FONT, fontSize: pt(size), bold: head || first, foregroundColor: { opaqueColor: paint(color, this.theme) } }, fields: "fontFamily,fontSize,bold,foregroundColor" } },
        { updateParagraphStyle: { objectId: t, cellLocation: loc, textRange: { type: "ALL" }, style: { lineSpacing: spacing, spaceAbove: pt(0), spaceBelow: pt(0), alignment: ALIGN[d.align || (align || Array(nc).fill("left"))[c]] }, fields: "lineSpacing,spaceAbove,spaceBelow,alignment" } },
      );
      this.runs(t, parts, color, loc);
      if (spacing > 100) this.bigParas(t, parts, size, loc);
      if (mono) this.reqs.push(...monoReqs(t, s, loc, this.theme));
      if (bul)
        this.reqs.push(
          { createParagraphBullets: { objectId: t, cellLocation: loc, textRange: { type: "ALL" }, bulletPreset: "BULLET_DISC_CIRCLE_SQUARE" } },
          { updateParagraphStyle: { objectId: t, cellLocation: loc, textRange: { type: "ALL" }, style: { indentStart: pt(size * 1.3), indentFirstLine: pt(size / 2) }, fields: "indentStart,indentFirstLine" } },
        );
    }
    const h = tableH(widths, rows, size, hs, header, mono_cols, first_col, metrics);
    (this.textBounds[sid] ??= []).push([x, y, sum(widths), h]); // 行は文字に合わせて伸びるので、最小行高からセルの位置を推測しない
    return y + h;
  }

  /** 細い線。link は [始めの図形の ID, 辺, 終わりの図形の ID, 辺] で、線を図形の辺の中央につなぐ。bent は折れ線（両端をつないだときだけ）。 */
  arrow(sid: string, o: ArrowOpts): string {
    const { x1, y1, x2, y2, color = SUB, head = true, dash = false, weight = 1.25, link = null, bent = false } = o;
    if (bent && !link) throw new KumuError("折れ線（bent）は、両端を図形につないだときだけ引ける");
    const e = this._add(sid, this.oid());
    const props: Dict = { lineFill: { solidFill: { color: paint(color, this.theme) } }, weight: pt(weight), endArrow: head ? "FILL_ARROW" : "NONE" };
    if (dash) props.dashStyle = "DASH";
    if (link) {
      const [a, sa, b, sb] = link;
      Object.assign(props, { startConnection: { connectedObjectId: a, connectionSiteIndex: SITE[sa] }, endConnection: { connectedObjectId: b, connectionSiteIndex: SITE[sb] } });
    }
    this.reqs.push(
      { createLine: { objectId: e, category: bent ? "BENT" : "STRAIGHT", elementProperties: place(sid, x1, y1, Math.abs(x2 - x1), Math.abs(y2 - y1), x2 >= x1 ? 1 : -1, y2 >= y1 ? 1 : -1) } },
      { updateLineProperties: { objectId: e, lineProperties: props, fields: Object.keys(props).join(",") } },
    );
    return e;
  }

  /** src は PNG・JPG・GIF の URL か、手元の画像のパス（build のときに Slides API が読める URL にする）。 */
  image(sid: string, o: { src: string; x: Num; y: Num; w: Num; h: Num; alt?: string | null; fit?: "contain" | "cover" | null }): string {
    const { x, y, w, h, alt = null, fit = null } = o;
    let src = o.src;
    const e = this._add(sid, this.oid());
    if (src.startsWith("http") && /\.svg($|[?#])/i.test(src)) throw new KumuError(`Slides API は SVG の URL を読めない: ${src}。png(<URL>) で PNG の URL にする（../images.md）`);
    if (!src.startsWith("http")) {
      this.images.push(this.fs.resolve(src));
      if (fit === "cover") this.imageRatios[this.images.length - 1] = imageRatio(src, this.fs);
      src = `@IMG${this.images.length - 1}`;
    }
    if (fit === "cover") { // 枠と同じ比の仮の画像で作り、同じ束の中で本物の画像に置き換える（枠を埋め、はみ出しを中央で切る）
      this.images.push(fitPng(w, h));
      this.reqs.push({ createImage: { objectId: e, url: `@IMG${this.images.length - 1}`, elementProperties: place(sid, x, y, w, h) } },
        { replaceImage: { imageObjectId: e, url: src, imageReplaceMethod: "CENTER_CROP" } });
    } else this.reqs.push({ createImage: { objectId: e, url: src, elementProperties: place(sid, x, y, w, h) } });
    if (alt) this.reqs.push({ updatePageElementAltText: { objectId: e, title: alt, description: alt } });
    return e;
  }

  /** アイコンを size（in）の正方形に置く。name は Iconify の名前（"tabler:database"）。color は役割の名前か 6 桁。 */
  icon(sid: string, o: { name: string; x: Num; y: Num; size: Num; color?: Color }): string {
    const { name, x, y, size } = o;
    const color = hexOf(o.color ?? TEXT, this.theme); // 画像の色はテーマの色を指せないので、デッキの配色の 6 桁にする
    if (!/^[0-9A-Fa-f]{6}$/.test(String(color))) throw new KumuError(`アイコンの色は役割の名前か 6 桁で渡す: ${name} に '${color}'`);
    if (name.includes(":")) (this.icons[sid] ??= new Set()).add(name);
    return this.image(sid, { src: name.includes(":") ? iconify(name, color) : renderIcon(name, color), x, y, w: size, h: size, alt: name });
  }

  // ---- 1 枚の型 ----
  private fieldText(sid: string, field: string, o: TextOpts): string | null {
    const at = this.at;
    this.at = at ? `${at}.${field}` : null;
    try {
      return this.text(sid, o);
    } finally {
      this.at = at;
    }
  }

  page({ title, lead = null, kicker = null, pageLayout = null, background = null, badges = null, badgePlacement = "slot" }: { title: string; lead?: string | null; kicker?: string | KickerSpec | null; pageLayout?: string | null; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement }): string {
    const metrics = this.theme.metrics;
    const t = pageLayoutOf(this.layoutDefs, pageLayout, "page").title, tw = t.w!;
    const sid = this.slide({ pageLayout, background });
    const dark = this.tones[sid] === "dark"; // 暗い背景の画像の上は、表紙と同じ色
    const [head, accent, ink] = dark ? [TONES.dark![0], TONES.dark![1], WHITE] : [HEAD, RED_TEXT, TEXT];
    const badgeRects = this.badges(sid, badges, badgePlacement);
    const titleBox: Tuple4 = [t.x - INSET, snap(t.y + TITLE_GAP), tw + 2 * INSET, 0.5];
    if (badgePlacement === "corner") {
      const hit = badgeRects.findIndex((r) => rectCross(r, titleBox));
      if (hit >= 0) this.warn(`右上角の札（${this.at ? `${this.at}.badges[${hit}]` : `badges[${hit}]`}）がタイトルに重なる。版面の title.y を下げるか、札を外す`, this.at ? `${this.at}.badges[${hit}]` : null);
    }
    if (kicker && typeof kicker === "object" && kicker.placement === "corner") {
      const boxes = kickerCornerBoxes(kicker, metrics);
      if (boxes.num && kicker.num) {
        const [nx, ny, nw, nh] = boxes.num;
        const numColor = contrast(hexOf(ON_RED, this.theme), hexOf(RED, this.theme)) >= 3 ? ON_RED : numInk(RED, 3, this.theme);
        this.fieldText(sid, "kicker.num", { x: nx, y: ny, w: nw, h: nh, parts: kicker.num, size: KICKER_TAB_PT, color: numColor, bold: true, align: "CENTER", valign: "MIDDLE", spacing: 100, fit: false, fill: RED, kind: "RECTANGLE" });
        (this.textBounds[sid] ??= []).push(boxes.num);
      }
      if (boxes.text && kicker.text) {
        const [tx, ty, tw2, th] = boxes.text;
        const textColor = contrast(hexOf(WHITE, this.theme), hexOf(NAVY, this.theme)) >= 3 ? WHITE : numInk(NAVY, 3, this.theme);
        this.fieldText(sid, "kicker.text", { x: tx, y: ty, w: tw2, h: th, parts: kicker.text, size: KICKER_TAB_PT, color: textColor, bold: true, align: "CENTER", valign: "MIDDLE", spacing: 100, fit: false, fill: NAVY, kind: "RECTANGLE" });
        (this.textBounds[sid] ??= []).push(boxes.text);
      }
      const badgeHit = badgeRects.findIndex((r) => rectCross(boxes.all, r));
      if (badgeHit >= 0) this.warn(`左上のキッカーのタブが右上の札（${this.at ? `${this.at}.badges[${badgeHit}]` : `badges[${badgeHit}]`}）に重なる。キッカーか札を短くする`, this.at ? `${this.at}.kicker` : null);
      if (rectCross(boxes.all, titleBox)) this.warn("左上のキッカーのタブがタイトルに重なる。版面の title.y を下げるか、kicker.placement を title にする", this.at ? `${this.at}.kicker` : null);
    } else if (kicker) {
      const obj = typeof kicker === "object";
      const text = obj ? (kicker.num ? `${kicker.num} ${kicker.text!}` : kicker.text!) : kicker;
      const field = obj ? "kicker.text" : "kicker";
      // キッカーに重なる札だけ、その手前で枠を縮める（別の行に移した札は幅を削らない）
      const left = badgeRects.find((r) => rectCross(r, [t.x - INSET, t.y, tw + 2 * INSET, 0.26]))?.[0] ?? null;
      const kw = left === null ? tw + 2 * INSET : Math.min(tw + 2 * INSET, left - BADGE_CLEAR - (t.x - INSET));
      if (left !== null && (kw <= 2 * INSET || estLines(text, kw - 2 * INSET, 11, false, true, metrics) > 1))
        this.warn(`キッカーが右上の札の手前で折り返す見込み「${text}」（使える幅 ${Math.max(kw - 2 * INSET, 0).toFixed(2)} in）。キッカーを短くするか、札を減らす`, this.at ? `${this.at}.${field}` : null);
      this.fieldText(sid, field, { x: t.x - INSET, y: t.y, w: Math.max(kw, 2 * INSET + 0.1), h: 0.26, parts: text, size: 11, color: accent, bold: true });
    }
    let sz = 24; // 1 行に収まらなければ 18pt まで縮め、警告する
    while ((emWidth(title, false, true, undefined, metrics) * sz) / 72 > tw && sz > 18) sz -= 0.5;
    if (sz < 24) this.warn(`見出しを ${sz}pt に縮めた「${title}」`, this.at ? `${this.at}.title` : null);
    this.fieldText(sid, "title", { x: t.x - INSET, y: snap(t.y + TITLE_GAP), w: tw + 2 * INSET, h: 0.5, parts: title, size: sz, color: head, bold: true });
    if (lead) {
      if (estLines(lead, tw, 12, false, false, metrics) > 1) this.warn(`リードが 2 行の見込み「${lead}」`, this.at ? `${this.at}.lead` : null);
      this.fieldText(sid, "lead", { x: t.x - INSET, y: snap(t.y + LEAD_AT), w: tw + 2 * INSET, h: 0.34, parts: lead, size: 12, ...(dark ? { color: ink } : {}) });
    }
    return sid;
  }

  /** 表紙: 小見出し → タイトル（2 行まで）→ 副題、左下に社名。 */
  cover({ title, kicker, sub = null, speaker = null, variant = 1, background = null, badges = null, badgePlacement = "slot" }: { title: string; kicker: string; sub?: string | null; speaker?: string | null; variant?: number; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement }): string {
    const [s, tw, [head, accent, , foot], l] = this.variant("cover", variant, background);
    this.badges(s, badges, badgePlacement);
    const t = l.title, ty = snap(t.y + COVER_TITLE_GAP);
    this.fieldText(s, "kicker", { x: t.x - INSET, y: t.y, w: tw, h: 0.3, parts: kicker, size: 11, color: accent, bold: true });
    const lines = title.split("\n").length;
    this.fieldText(s, "title", { x: t.x - INSET, y: ty, w: tw, h: 0.62 * lines, parts: title, size: 34, color: head, bold: true, spacing: 110 });
    if (sub) this.fieldText(s, "sub", { x: t.x - INSET, y: ty + 0.62 * lines + 0.23, w: tw, h: 0.4, parts: sub, size: 13, color: accent, bold: true });
    const at = (b: Block, field: "company" | "speaker") => ({ x: b.x - INSET, y: b.y, w: blockWidth(b, tw, `表紙の${field === "company" ? "会社名" : "話す人"}`, field) });
    if (speaker) this.fieldText(s, "speaker", { ...at(l.speaker!, "speaker"), h: 0.3, parts: speaker, size: 12, color: head });
    if (this.theme.company) this.text(s, { ...at(l.company!, "company"), h: 0.3, parts: this.theme.company, size: 11, color: foot });
    return s;
  }

  /** 章の扉: 章番号（飾り）→ 章タイトル → 副題。 */
  divider({ num, title, sub = null, variant = 1, background = null, badges = null, badgePlacement = "slot" }: { num: string; title: string; sub?: string | null; variant?: number; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement }): string {
    const [s, tw, [head, accent, decor], l] = this.variant("section", variant, background);
    this.badges(s, badges, badgePlacement);
    const t = l.title;
    this.fieldText(s, "num", { x: t.x - INSET, y: t.y, w: tw, h: 1.4, parts: num, size: 88, color: decor, bold: true });
    this.fieldText(s, "title", { x: t.x - INSET, y: snap(t.y + SECTION_TITLE_GAP), w: tw, h: 0.6, parts: title, size: 30, color: head, bold: true });
    if (sub) this.fieldText(s, "sub", { x: t.x - INSET, y: snap(t.y + SECTION_SUB_GAP), w: tw, h: 0.4, parts: sub, size: 12.5, color: accent, bold: true });
    return s;
  }

  /** 結論バンド。下端を版面の本文の下端に固め、中身に合わせて上へ伸ばす。左右は本文の領域。戻りはバンドの上端（in）。 */
  band(sid: string, head: string, sub: string | null = null, h: Num | null = null, shape?: "rectangle" | "round-rectangle"): Num {
    const b = (this.lay[sid] ?? BUILTIN.page!).body ?? BUILTIN.page!.body!;
    h = h || bandH(head, sub, b.w, this.theme.metrics);
    const parts: Part[] = [[head, { bold: true, size: 13 }], ...(sub ? [["\n" + sub, { size: 11, color: SUB_ON_NAVY }] as Part] : [])];
    this.box(sid, { x: b.x, y: b.bottom - h, w: b.w, h, fill: NAVY, ...(shape ? { kind: SHAPES[deckShape(shape)] } : {}) });
    this.text(sid, { x: b.x + BAND_PAD_X - INSET, y: b.bottom - h, w: b.w - 2 * (BAND_PAD_X - INSET), h, parts, color: WHITE, valign: "MIDDLE", spacing: 115, fit: false });
    return b.bottom - h;
  }

  /** 出典の行。頭に「出典:」「Source:」がなければ、資料の言語のもの（this.theme.sourceHead）を足す。 */
  source(sid: string, parts: Parts): Part[] {
    const ps: Part[] = typeof parts === "string" ? [parts] : [...parts];
    if (!/^(出典|Sources?)[：:]/.test(runText(ps[0]!))) ps.unshift(this.theme.sourceHead);
    const r = (this.lay[sid] ?? BUILTIN.page!).source ?? BUILTIN.page!.source!;
    this.text(sid, { x: r.x - INSET, y: r.y, w: r.w! + 2 * INSET, h: 0.3, parts: ps, size: 11, color: SUB, fit: false });
    return ps;
  }

  /** 全ページの左下に著作権表示。表紙のページ番号の枠は消す。ページへのリンクを、ページの ID で付ける。 */
  finish(): void {
    const footer = this.theme.copyright;
    const [crx, cry, crw, crh] = footerFrames(this.layoutDefs.footer).copyright;
    for (const sid of this.slides) {
      if (this.nofoot.has(sid)) {
        if (sid !== this.slides[0]) this.reqs.push({ deleteObject: { objectId: sid + "_n" } });
        continue;
      }
      const c = this.footc[sid] || (this.dark.has(sid) ? SUB_ON_NAVY : SUB);
      this.text(sid, { x: crx, y: cry, w: crw, h: crh, parts: footer, size: COPYRIGHT_PT, color: c });
      if (sid !== this.slides[0]) this.reqs.push(...numberStyle(sid + "_n", c, this.theme));
    }
    for (const [sid, [holes, els]] of Object.entries(this.veils)) {
      for (const r of veilRects(holes, 12192000 / 914400, 6858000 / 914400)) this._veil(sid, r, SPOTLIGHT[0], SPOTLIGHT[1]);
      for (const { call, loc, ...kw } of els) {
        this.at = loc;
        (this[call as "text"] as (sid: string, kw: Dict) => unknown).call(this, sid, kw);
      }
      this.at = null;
    }
    for (const [req, n] of this.links) {
      let target: string;
      if (typeof n === "object") {
        if (!Object.hasOwn(this.pageNames, n.page)) throw new KumuError(`リンク先のページ「${n.page}」がない（このデッキの JSON のページ: ${Object.keys(this.pageNames).join("・") || "なし"}）`);
        target = this.pageNames[n.page]!;
      } else if (!(1 <= n && n <= this.slides.length)) throw new KumuError(`リンク先の p.${n} がない（${this.slides.length} 枚）`);
      else target = this.slides[n - 1]!;
      req.updateTextStyle.style.link = { pageObjectId: target };
      this.reqs.push(req);
    }
    this.reqs.push(...this.groups);
    for (const ids of [...this.lower, ...Object.values(this.backs)]) this.reqs.push({ updatePageElementsZOrder: { pageElementObjectIds: ids, operation: "SEND_TO_BACK" } });
    if (this.slides.length) this.reqs.push({ deleteObject: { objectId: this.slides[0] + "_n" } });
  }
}

/** make でデッキを組み、finish まで済ませる。 */
export function makeDeck(make: (d: Deck) => void, name: string, o: { run?: string; radius?: number; logWarnings?: boolean; theme?: ThemeContext; fs?: VirtualFS } = {}): Deck {
  const d = new Deck(name, o);
  for (const w of d.theme.layoutWarns) d.warn(w);
  make(d);
  d.finish();
  return d;
}
