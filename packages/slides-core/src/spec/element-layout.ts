// 部品の寸法を求め、与えられた領域内に配置して描画命令に変える。
import type { Sheet } from "../css/theme.ts";
import type { pageStyles } from "../css/style.ts";
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin, setOrigin, type SourceOrigin } from "@kumu/core/origin";
import { defaultFs, type VirtualFS } from "@kumu/core/fs";
import { png } from "@kumu/core/icons";
import { roundHalfEven } from "@kumu/core/py";
import { emWidth, type TextMetrics } from "@kumu/core/text";
import { type RoleColor } from "@kumu/elements/palette";
import { BOX_IN, CONNECT, CONTAINERS, EDGED, GAP, NUM, OUTLINE, VALIGN_LAST } from "../layout/constants.ts";
import { NO_H, NO_SIZE } from "@kumu/elements/spec/vocabulary";
import { DEFAULT_THEME_CONTEXT, hexOf as themeHexOf, type ElementTheme } from "@kumu/elements/theme";
import { numW, textEnvelope } from "../measure.ts";
import { dist, partly, pointIn, rectIn, segDist, segHits, type Pt, type Rect } from "./geometry.ts";
import { checkNoEmphasis, specMd, specPlain } from "@kumu/elements/spec/md";
import type { DrawCall, DrawKind, DrawOptions } from "./draw.ts";
import { _GEO, has, isDict, SPEC_EL, specCheck, type FieldMap, type Obj } from "@kumu/elements/spec/schema";
import type { BuiltinElement, Origins } from "@kumu/elements/composer";
import type { ElementOptions } from "@kumu/elements/options";
import { checkBars, barsItems, checkElementBadge, cardItems, resolveCodeSource, checkGantt, checkStat, checkTable } from "@kumu/elements/spec/validate";
import { measureBars, placeBars } from "./elements/bars.ts";
import { type BadgeContainer, type PendingBadge } from "./elements/badge.ts";
import { checkCard, measureCard, placeCard } from "./elements/card.ts";
import { measureCode, placeCode } from "./elements/code.ts";
import { elementId, measureRow, measureStack, placeGroup, placeItems, placeRow, stackGap } from "./elements/container.ts";
import { checkFlow, measureFlow, placeFlow } from "./elements/flow.ts";
import { measureGantt, placeGantt } from "./elements/gantt.ts";
import { measureImage, placeIcon, placeImage, placeNum } from "./elements/image.ts";
import { checkList, measureList, placeList } from "./elements/list.ts";
import { measureStat, placeStat } from "./elements/stat.ts";
import { measureTable, placeTable } from "./elements/table.ts";
import { measureText, placeBox, placeText } from "./elements/text.ts";
import { fixed, pairs, show, truth } from "@kumu/elements/spec/util";

/** 1 回のコンパイルで ElementLayout が受け取る不変コンテキスト。 */
export type SpecEnv = {
  readonly sheet?: Sheet;
  readonly onReference?: ElementOptions["onReference"];
  readonly badgeShape: "round-rectangle" | "rectangle" | "pill";
  readonly theme: ElementTheme;
  readonly fs: VirtualFS;
  readonly hexOf: (c: string) => string;
  readonly asset: (path: string, paths: string[]) => string;
  readonly png: (url: string, w?: number) => string;
};

export function createSpecEnv(o: {
  sheet?: Sheet;
  onReference?: ElementOptions["onReference"];
  badgeShape?: () => "round-rectangle" | "rectangle" | "pill";
  theme?: ElementTheme;
  fs?: VirtualFS;
  hexOf?: (c: string) => string;
  asset?: SpecEnv["asset"];
  png?: (url: string, w?: number) => string;
} = {}): SpecEnv {
  const theme = o.theme ?? DEFAULT_THEME_CONTEXT;
  const fs = o.fs ?? defaultFs;
  return {
    theme,
    sheet: o.sheet,
    fs,
    onReference: o.onReference,
    get badgeShape() { return o.badgeShape?.() ?? "round-rectangle"; },
    hexOf: o.hexOf ?? ((c) => themeHexOf(c, theme)),
    asset: o.asset ?? ((path: string) => { throw new KumuError(`Asset not found: ${path}`); }),
    png: o.png ?? png,
  };
}

import type { SpecElement, ElementOf } from "@kumu/elements/spec/types";
/** 種類の和 U のどのキーも読める形（その種類にないキーは undefined） */
export type Merged<U> = { type: U extends { type: infer T } ? T : never } & { [K in U extends unknown ? keyof U : never]?: U extends unknown ? (K extends keyof U ? U[K] : never) : never };
/** 種類をまたいで読む形 */
export type AnyElement = Merged<SpecElement>;

export type R = [number, number, number, number];
/** 置いた部品の (種類, 場所, 位置, 塗りの箱か, 塗りのない文字か, 部品) */
export type Placed = [string, string, R, boolean, boolean, AnyElement];
/** 引いた矢印の (場所, 折れ点, 矢じりか, 両端の部品の場所, 札の場所, 番号の場所, 矢印の JSON の場所) */
type Line = [string, Pt[], boolean, Set<string>, string | null, string | null, SourceOrigin | undefined];
type ArrowEntry = [ElementOf<"arrow">, string, Pt, [number, number] | null];

import { imageRatio } from "./image-meta.ts";
export { imageRatio };

/** 場所を持たずに止めた誤りに、確かめていた部品の場所を付ける（入れ子では、いちばん内の部品の場所になる）。
 * 場所を持つ誤りと、KumuError の派生（ファイルの誤りなど）はそのまま投げ直す */
function withOrigin<T>(origin: SourceOrigin | undefined, f: () => T): T {
  try {
    return f();
  } catch (x) {
    if (origin && x instanceof KumuError && x.constructor === KumuError && !x.origin) throw new KumuError(x.message, origin);
    throw x;
  }
}

export class ElementLayout {
  badges: PendingBadge[] = [];
  badgeRects: [string, string, Rect][] = [];
  private container: BadgeContainer | null = null;
  private frameBounds: R;
  readonly bounds: R;
  out: DrawCall[] = []; // 解いた形
  ids = new Map<string, R>(); // id → (x, y, w, h)
  declaredIds = new Set<string>();
  arrows: ArrowEntry[] = []; // あとで引く矢印
  /** 組むときの警告と、出したときに確かめ・置いていた部品の場所 */
  warns: { message: string; origin?: SourceOrigin }[] = [];
  warn(message: string, origin: SourceOrigin | undefined = this.activeOrigin): void {
    this.warns.push({ message, ...(origin ? { origin } : {}) });
  }
  placed: Placed[] = [];
  anchors = new Map<string, string>(); // id → 矢印をつなぐ部品の場所
  slots: Map<ElementOf<"arrow">, Record<string, number>> | null = null; // U 字の矢印の端の、辺の上の位置
  numMarks: Rect[] = []; // 番号のある矢印の丸と札の見込みの四角
  idLoc = new Map<string, string>();
  lines: Line[] = [];
  numbered: [ElementOf<"arrow">, string, Pt[], RoleColor][] = [];

  /** composer が止めた、組み込みの決まりの警告の ID（composer.ts の QUIET_RULES） */
  quiet: ReadonlySet<string> = new Set();

  /** code の src で読んだファイル（serve が見張る） */
  read: string[] = [];
  /** 優先するフォルダへの後からの追加でも、同じ asset が別の画像になる。 */
  assetPaths: string[] = [];

  /** 手元の画像を解くフォルダ。null なら手元の画像は読めない（デッキの目印から読んだテーマの領域の中身） */
  base: string | null;
  bg: string | null; // ページの地（slide の bg）。塗りのない文字の色を地から決める
  readonly env: SpecEnv;
  styles?: ReturnType<typeof pageStyles>;
  private styled = new WeakSet<object>();

  constructor(base: string, bg: string | null, env: SpecEnv, bounds: R = [0, 0, Infinity, Infinity]) {
    this.bounds = this.frameBounds = bounds;
    this.base = base;
    this.bg = bg;
    this.env = env;
  }

  get metrics(): TextMetrics {
    return this.env.theme.metrics;
  }

  /** Deck の呼び出しを解いた形に足す。 */
  emit<K extends DrawKind>(call: K, loc: string, e: object | null, kw: DrawOptions[K], origin?: SourceOrigin): void {
    const entry = { call, loc, ...Object.fromEntries(Object.entries(kw).map(([k, v]) => [k, typeof v === "number" ? roundHalfEven(v, 4) : v])) } as DrawCall;
    const orig = origin ?? (e ? getOrigin(e) : undefined) ?? this.activeOrigin; // 部品の中の図形は、渡された JSON の場所か、置いている部品の場所
    if (orig) setOrigin(entry, orig);
    this.out.push(entry);
  }
  /** 置いている部品の中のキー・番号の場所（JSON の値をたどる。文字列の場所は読まない） */
  originAt(...keys: (string | number)[]): SourceOrigin | undefined {
    return keys.reduce<SourceOrigin | undefined>((o, k) => o && childOrigin(o, k), this.activeOrigin);
  }
  /** f の間、部品の中の図形の場所を origin にする（棒グラフの項目、リストの項目） */
  within<T>(origin: SourceOrigin | undefined, f: () => T): T {
    const prev = this.activeOrigin;
    if (origin) this.activeOrigin = origin;
    try { return withOrigin(origin, f); } finally { this.activeOrigin = prev; }
  }
  /** 置いている部品の origin（部品が組む図形に、書いた場所を付ける） */
  activeOrigin?: SourceOrigin;

  /** 同じページの地・設定で、何も置いていない試しの組版（置き場所を測るため） */
  probe(): ElementLayout {
    const p = new ElementLayout(this.base ?? "", this.bg, this.env, this.bounds);
    p.origins = this.origins;
    p.read = this.read;
    p.assetPaths = this.assetPaths;
    return p;
  }

  collectIds(items: unknown): void {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!isDict(item)) continue;
      const id = elementId(item);
      if (id !== undefined) this.declaredIds.add(id);
      if ((CONTAINERS as readonly unknown[]).includes(item.type)) this.collectIds(item.items);
      if (item.type === "flow") this.collectIds(item.nodes);
    }
  }

  /** composer が書き換えた部品の元の場所（ページと、テーマの領域の中身の書き換え）。止める文と警告は、この場所で書く */
  origins: Origins[] = [];
  /** 部品 e の、人が読む場所（書き換えていなければ、組むときの位置 loc のまま） */
  whereOf(e: unknown, loc: string): string {
    for (const o of this.origins) {
      const l = o.locOf(e);
      if (l) return l;
    }
    return loc;
  }

  /** 部品 e と、その中の部品を確かめ、type を返す。x・y は frame・group の中だけに書ける。 */
  check(e: unknown, loc: string, inFrame: boolean): string {
    loc = this.whereOf(e, loc);
    const prev = this.activeOrigin;
    this.activeOrigin = getOrigin(e) ?? prev;
    try { return withOrigin(getOrigin(e), () => this.checkInner(e, loc, inFrame)); } finally { this.activeOrigin = prev; }
  }

  private checkInner(e: unknown, loc: string, inFrame: boolean): string {
    const kind = isDict(e) ? e.type : null;
    if (!has(SPEC_EL, kind)) throw new KumuError(`${loc}: expected an element {"type": …}. Allowed types: ${Object.keys(SPEC_EL).join(", ")}`, getOrigin(e));
    const geo: FieldMap = Object.fromEntries(Object.entries(_GEO).filter(([k]) => !((NO_SIZE as readonly string[]).includes(kind) && (k === "w" || k === "h")) && !((NO_H as readonly string[]).includes(kind) && k === "h") && (inFrame || (k !== "x" && k !== "y"))));
    if (kind === "card" && isDict(e) && has(e, "num") && e.shape === "ellipse")
      throw new KumuError(`${loc} (card).shape: use numShape: ellipse for the number. shape controls the card outline.`, getOrigin(e));
    // 中の形に直した items は、書く形の確かめにもう通さない（stack・frame の子は 2 度確かめる）
    if (!isDict(e)) throw new KumuError(`${loc}: expected an object`, getOrigin(e));
    if (!this.inside.has(e) && !this.styled.has(e)) {
      specCheck(e, SPEC_EL[kind]!, `${loc} (${kind})`, { ...geo, class: "string" }, getOrigin(e));
      const style = this.styles?.elements.get(e);
      if (style) {
        Object.assign(e, style.values);
        this.styled.add(e);
      }
    }
    if (typeof e.num === "string") checkNoEmphasis(e.num, `${loc} (${kind}).num`, this.originAt("num"));
    const el = e as SpecElement; // specCheck で書く形を確かめた。card・bars・code は下で中の形に直す
    if (el.type === "card" || el.type === "image") checkElementBadge(el, loc);
    switch (el.type) {
      case "code":
        if (el.src !== undefined) this.env.onReference?.("code", this.base, el.src);
        resolveCodeSource(el, loc, this.base, this.env.fs, this.read);
        break;
      case "card": this.inItems(e, kind, loc); checkCard(this, el, loc); break;
      case "bars": this.inItems(e, kind, loc); checkBars(el, loc); break;
      case "table": checkTable(el, loc); break;
      case "gantt": checkGantt(el, loc); break;
      case "flow": checkFlow(el, loc); break;
      case "stat": checkStat(el, loc); break;
      case "list": checkList(el, loc); break;
    }
    if (e.w === "fit" && kind !== "tag") throw new KumuError(`${loc} (${kind}).w: only tag supports "fit" to match the content width`, childOrigin(getOrigin(e)!, "w"));
    const noSize = (NO_SIZE as readonly string[]).includes(kind);
    if (inFrame && kind !== "arrow" && (!has(e, "x") || !has(e, "y") || (!has(e, "w") && !noSize)))
      throw new KumuError(`${loc} (${kind}): elements inside a frame require x, y${!noSize ? ", w" : ""} in inches from the top-left corner of the frame`);
    if (["row", "stack", "grid", "frame", "group"].includes(kind))
      (e.items as Obj[]).forEach((c, i) => {
        if (this.check(c, `${loc}.items[${i}]`, kind === "frame" || kind === "group") === "arrow" && (kind === "row" || kind === "grid"))
          throw new KumuError(`${loc}.items[${i}]: use "arrows": true on a row to draw arrows between items instead of adding arrows inside a row or grid`, getOrigin(c));
        if ((kind === "row" || kind === "grid") && c.type === "row" && c.valign === "middle") throw new KumuError(`${loc}.items[${i}] (row): ${VALIGN_LAST}`, getOrigin(c) && childOrigin(getOrigin(c)!, "valign"));
      });
    return kind;
  }

  private inside = new WeakSet<object>();
  /** card・bars の items（書く形はオブジェクトの並び）を確かめ、中の形（Python から写した [見出し, 説明]・[名前, 数]）に直す。
   * bars の項目の highlight・tentative は、中の形の棒の番号の並び（highlight・tentative）にする。同じ部品を 2 度確かめても 1 度だけ直す。 */
  private inItems(e: Obj, kind: string, loc: string): void {
    if (this.inside.has(e) || !has(e, "items")) return;
    this.inside.add(e);
    if (kind === "card") cardItems(e as BuiltinElement<"card">, loc);
    else barsItems(e as BuiltinElement<"bars">, loc);
  }

  /** flow が引く矢印の場所。座標を書かないので、置き直しを勧める警告を出さない */
  flowEdges = new Set<string>();

  // ---- 大きさ ----
  fixedW(e: SpecElement): number | null {
    const v: AnyElement = e;
    if (v.w === "fit") { // 札の幅を中身の文字に合わせる（左右に 1 字分）
      const size = v.fontSize ?? 11;
      const mono = v.mono ?? false, bold = v.bold ?? e.type === "tag";
      return (Math.max(...specPlain(specMd(v.text!, undefined, this.whereOf(e, ""))).replace(/\v/g, "\n").split("\n").map((ln) => emWidth(ln, mono, bold, undefined, this.metrics))) * size) / 72 + (2 * size) / 72 + 0.06;
    }
    return v.w || (e.type === "num" ? numW(e.num, e.size ?? "medium", e.shape ?? "ellipse", this.metrics) : e.type === "icon" ? (e.size ?? 0.5) : null);
  }

  /** 縦に並べるときの幅。書いた幅か決まった幅、なければ並びの幅（超えない）。 */
  slotW(e: SpecElement, w: number): number {
    return Math.min(this.fixedW(e) || w, w);
  }

  /** 幅 w に置いたときの高さ（in）。least なら、文字（と印）が箱に収まる最小の高さ。 */
  measure(e: SpecElement, w: number, loc: string, least = false): number {
    loc = this.whereOf(e, loc);
    if ("h" in e && !least) return e.h!;
    switch (e.type) {
      case "text": case "tag": return measureText(this, e, w, loc, least);
      case "card": return measureCard(this, e, w, loc, least);
      case "stat": return measureStat(this, e, w, least);
      case "code": return measureCode(this, e, w);
      case "table": return measureTable(this, e, w, loc);
      case "gantt": return measureGantt(this, e, w, loc);
      case "bars": return measureBars(e);
      case "image": return measureImage(this, e, w, loc);
      case "num": return NUM[e.size ?? "medium"]![0]; // 角丸の番号は幅と高さが違う
      case "icon": return this.fixedW(e)!;
      case "list": return measureList(this, e, w, loc);
      case "box": return 0;
      case "flow": return measureFlow(this, e, w, loc);
      case "stack": return measureStack(this, e, w, loc);
      default: return measureRow(this, e as ElementOf<"row" | "grid">, w, loc); // frame は h を書き、arrow は測らない
    }
  }

  /** 塗りの箱の中に、ほかの部品がなく、塗りのない文字が 1 つだけ入っていたら止める。 */
  loneText(): void {
    for (const [, loc, r, filled] of this.placed) {
      if (!filled) continue;
      const ins = this.placed.filter((p) => p[1] !== loc && rectIn(p[2], r));
      if (ins.length === 1 && ins[0]![4])
        throw new KumuError(`${ins[0]![1]} (text): text overlays the filled box ${loc}. Combine them into a tag or text with backgroundColor. Use a card with a marker to include an icon.`, getOrigin(ins[0]![5]));
    }
  }

  place(e: SpecElement, x: number, y: number, w: number, h: number, loc: string): void {
    loc = this.whereOf(e, loc);
    const prev = this.activeOrigin, orig = getOrigin(e);
    if (orig) this.activeOrigin = orig;
    const start = this.out.length, parent = this.container, bounds = this.frameBounds, bg = this.bg;
    if (["row", "stack", "grid", "frame", "group"].includes(e.type)) this.container = { loc, type: e.type };
    if (e.type === "frame" || e.type === "group") this.frameBounds = [x, y, w, h];
    if (e.type === "group" && e.backgroundColor) this.bg = e.backgroundColor;
    try {
      withOrigin(orig, () => this.placeInner(e, x, y, w, h, loc));
      if ((e.type === "card" || e.type === "image") && e.badge !== undefined)
        this.badges.push({ e, loc, rect: [x, y, w, h], calls: this.out.slice(start), parent, bounds, origin: orig });
    } finally { this.activeOrigin = prev; this.container = parent; this.frameBounds = bounds; this.bg = bg; }
  }

  private placeInner(e: SpecElement, x: number, y: number, w: number, h: number, loc: string): void {
    if (e.type === "group") return placeGroup(this, e, x, y, w, h, loc);
    const kind = e.type, v: AnyElement = e;
    if (kind === "icon" || kind === "num") [w, h] = [this.fixedW(e)!, this.measure(e, 0, loc)];
    const i = elementId(e);
    if (i !== undefined && i !== null) {
      if (this.ids.has(i)) throw new KumuError(`${loc}: duplicate id "${i}"`);
      this.ids.set(i, [x, y, w, h]);
      this.idLoc.set(i, loc);
      if ((CONNECT as readonly string[]).includes(kind) && (kind !== "text" || truth(e.backgroundColor) || truth(e.borderColor))
        && (!(OUTLINE as readonly string[]).includes(kind) || ["rectangle", "round-rectangle", "pill"].includes(v.shape ?? "rectangle"))) this.anchors.set(i, loc);
    }
    const fill = v.backgroundColor ?? null;
    const groupFrame = this.container?.type === "group" && this.container.loc === loc;
    if (!(CONTAINERS as readonly string[]).includes(kind)) this.placed.push([kind, loc, [x, y, w, h], kind === "box" && truth(fill) && !groupFrame, kind === "text" && !(truth(fill) || truth(e.borderColor)), e]);
    if (has(e, "h") && (["card", "stat", "tag"].includes(kind) || (kind === "text" && (truth(fill) || truth(v.borderColor))))) {
      const need = this.measure(e, w, loc, true);
      if (need > v.h! + 0.05) {
        const full = this.measure(Object.fromEntries(Object.entries(e).filter(([k]) => k !== "h")) as SpecElement, w, loc);
        this.warn(`${loc} (${kind}): h of ${show(v.h)} in may be too small for content requiring ${fixed(need)} in. Omit h to use ${fixed(full)} in or shorten the text.`);
      }
    }
    if (v.shape === "rectangle" && kind !== "card" && (truth(fill) || ["tag", "stat", "code", "gantt"].includes(kind)) && !this.quiet.has("square-box"))
      this.warn(`${loc}: shape: rectangle gives the filled box square corners. Omit shape for the default rounded corners unless square corners are intentional (square-box).`);
    switch (kind) {
      case "text": case "tag": return placeText(this, e, x, y, w, h, loc);
      case "card": return placeCard(this, e, x, y, w, h, loc);
      case "stat": return placeStat(this, e, x, y, w, h, loc);
      case "code": return placeCode(this, e, x, y, w, h, loc);
      case "table": return placeTable(this, e, x, y, w, loc);
      case "image": return placeImage(this, e, x, y, w, h, loc);
      case "icon": return placeIcon(this, e, x, y, w, loc);
      case "num": return placeNum(this, e, x, y, w, h, loc);
      case "box": return placeBox(this, e, x, y, w, h, loc);
      case "gantt": return placeGantt(this, e, x, y, w, h, loc);
      case "list": return placeList(this, e, x, y, w, loc);
      case "bars": return placeBars(this, e, x, y, w, h, loc);
      case "frame": placeItems(this, e.items, x, y, w, 0, `${loc}.items`, { frame: h }); return;
      case "stack": placeItems(this, e.items, x, y, w, e.gap ?? stackGap(this, e.items, GAP), `${loc}.items`); return;
      case "flow": return placeFlow(this, e, x, y, w, loc);
      default: return placeRow(this, e as ElementOf<"row" | "grid">, x, y, w, loc); // arrow は置かない（placeItems があとで引く）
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
    }).concat(this.badgeRects);
  }

  /** 矢印と部品の位置を、解いた形で確かめる（組むときの警告）。 */
  tangles(): void {
    const rs = this.solids();
    const at = new Map(this.placed.map(([, l, , , , e]) => [l, getOrigin(e)])); // 置いた部品の場所 → JSON の場所
    const rings = new Set(this.placed.filter(([kind, , , , , e]) => (OUTLINE as readonly string[]).includes(kind) && e.shape === "ellipse").map(([, l]) => l));
    rs.forEach(([l1, k1, a], i) => {
      for (const [l2, k2, b] of rs.slice(i + 1)) {
        if (k2 === "badge" && l2 === `${l1}.badge` || k1 === "badge" && l1 === `${l2}.badge`) continue;
        if (!rings.has(l1) && partly(a, b)) this.warn(`${l1} (${k1}) and ${l2} (${k2}) partially overlap. Separate them or place one entirely inside the other.`, at.get(l1));
      }
    });
    const edged = this.placed.filter(([kind, , , , , e]) => (EDGED as readonly string[]).includes(kind) || (kind === "text" && (truth(e.backgroundColor) || truth(e.borderColor)))).map(([kind, loc, r]) => [loc, kind, r] as const);
    for (const [kind, l1, a, , , e] of this.placed) { // 囲みの中の縁のある部品は、4 辺から BOX_IN 以上内側に
      if (kind === "box" && e.shape !== "ellipse")
        for (const [l2, k2, b] of edged) {
          if (l2 === l1 || !rectIn(b, a)) continue;
          const gap = Math.min(b[0] - a[0], a[0] + a[2] - b[0] - b[2], b[1] - a[1], a[1] + a[3] - b[1] - b[3]);
          if (gap < BOX_IN - 0.005)
            this.warn(`${l2} (${k2}) is ${fixed(Math.max(gap, 0))} in from the edge of ${l1}. Narrow the contents or reduce the gaps to leave at least ${BOX_IN} in on all sides (slides-visual-044, deck-design).`, at.get(l2));
        }
    }
    const circles = new Set(this.placed.filter(([kind, , , , , e]) => kind === "num" && (e.shape ?? "ellipse") === "ellipse").map(([, l]) => l));
    const hits = (p: Pt, q: Pt, l2: string, r: Rect): boolean => (circles.has(l2) ? segDist([r[0] + r[2] / 2, r[1] + r[3] / 2], p, q) < r[3] / 2 - 0.03 : segHits(p, q, r));
    for (const [loc, pts, , ends, lab, nm, origin] of this.lines)
      for (const [l2, k2, r] of rs)
        if (!ends.has(l2) && l2 !== nm && !pointIn(pts[0]!, r) && !pointIn(pts.at(-1)!, r) && pairs(pts).some(([p, q]) => hits(p, q, l2, r)))
          this.warn(l2 === lab ? (pts.length === 2 ? `${loc}: label overlaps the diagonal line. Align the endpoints vertically or use a bent arrow.`
            : `${loc}: label overlaps the bent arrow. Switch sides with labelSide or lengthen the segment holding the label.`)
            : `${loc}: arrow crosses ${l2} (${k2}). Move the element or arrow endpoint.`, origin);
    const heads = this.lines.filter(([, , head]) => head).map(([loc, pts, , , , , origin]) => [loc, pts.at(-1)!, origin] as const);
    heads.forEach(([l1, p, origin], i) => {
      // flow の合流の矢じりは同じ点に重なり、1 つに見える
      for (const [l2, q] of heads.slice(i + 1)) if (dist(p, q) < 0.1 && !(this.flowEdges.has(l1) && this.flowEdges.has(l2))) this.warn(`${l1} and ${l2}: arrowheads converge at (${fixed(p[0])}, ${fixed(p[1])} in). Change the target side or position.`, origin);
    });
  }
}
