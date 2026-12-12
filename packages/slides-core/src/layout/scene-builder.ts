// SpecDeck インターフェースを実装し、Google batchUpdate ではなく型付き SceneDeck<"estimated"> IR を直接構築するビルダー。
// 座標単位はすべて pt。EMU 変換・角丸合成・wsrv.nl Iconify URL 化・fit:cover 仮画像は Google Encoder に閉じ込める。
import type { DeckReferenceMeta } from "@kumu/core/references";
import { FONT, TEXT, WHITE } from "@kumu/core/brand";
import { contrast } from "@kumu/core/color";
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { sum } from "@kumu/core/py";
import {
  LINE, pageLinkIndex, SCENE_FORMAT,
  type GroupNode, type IconNode, type ImageNode, type LineNode, type RectPt,
  type ResolvedColor, type SceneDeck, type SceneDiagnostic, type SceneNode, type ScenePage,
  type ShapeNode, type TableBorder, type TableCellNode, type TableNode, type TextLink,
  type TextNode, type TextParagraph, type TextRun,
} from "@kumu/core/scene";
import { emWidth, estLines, phraseParts, wrapLines, type Part, type Parts } from "@kumu/core/text";
import {
  ALIGN, BAND_PAD_X, BACKGROUND, CARD, CARD_EDGE_W, CARD_EDGES, CORNERS, EMPH_PT,
  HEADING, INSET, NAMED, INVERSE, NUM, NUM_SHAPES, ON_ACCENT, PANEL, ACCENT, INVERSE_ACCENT, ACCENT_TEXT, RULE,
  SHAPES, SITE, SLOTS, MUTED, ON_INVERSE_MUTED, TERM_BAR, TERM_GAP, TERM_LIGHTS, TONES, VALIGN, W, X,
} from "../consts.ts";
import { renderIcon } from "../icons.ts";
import { backgroundTone, googleSize, SPOTLIGHT, veilRects, type Background, type Badge } from "./helpers.ts";
import {
  BADGE_CLEAR, BADGE_PT, badgeBoxes, BUILTIN, COVER_TITLE_GAP, footerFrames, KICKER_TAB_PT, kickerCornerBoxes,
  LEAD_AT, PAGE_W, pageLayoutOf, SECTION_SUB_GAP, SECTION_TITLE_GAP, snap, TITLE_GAP,
  type BadgePlacement, type Block, type KickerSpec, type LayoutDefs, type PageLayout,
} from "../layouts.ts";
import {
  allBold, bandH, bulletIndent, cardH, cardTextFrames, cellParts, numW,
  specPlain, tableGrid, tableH, textEnvelope, textFrame, type Cell,
} from "../measure.ts";
import { defaultFs, type VirtualFS } from "@kumu/core/fs";
import type { DeckSuppressionItem, ResolvedPage, SpecDeck, SpecSources } from "../spec/files.ts";
import { draw, type ArrowOptions, type BoxOptions, type CardOptions, type CodeOptions, type DrawCall, type IconOptions, type ImageOptions, type LabelOptions, type NumOptions, type TableOptions, type TextOptions } from "../spec/draw.ts";
import { rectCross, type Rect } from "../spec/geometry.ts";
import { imageRatio } from "../spec/image-meta.ts";
import { DEFAULT_THEME_CONTEXT, fixed, hexOf, badgeInk, markInk, numInk, type Dict, type ThemeContext } from "../theme.ts";

const IN_PT = 72;
const PAGE_W_PT = (12192000 / 914400) * IN_PT;
const PAGE_H_PT = (6858000 / 914400) * IN_PT;

const truthy = (v: unknown): boolean => !(v === null || v === undefined || v === false || v === 0 || v === "" || (Array.isArray(v) && v.length === 0));
const runText = (p: Part): string => (typeof p === "string" ? p : p[0]);
const runSt = (p: Part): Dict => (typeof p === "string" ? {} : (p[1] as Dict));

function blockWidth(b: Block, fallback: number, where: string, field: string): number {
  const w = b.w !== undefined ? b.w + 2 * INSET : Math.min(fallback, PAGE_W - (b.x - INSET));
  if (w <= 2 * INSET) throw new KumuError(`${where}: ${field}.x から右端まで文字の幅がない。${field}.x を左に戻すか ${field}.w を書く`);
  if (b.x - INSET + w > PAGE_W + 0.01) throw new KumuError(`${where}: 文字の枠がページの右端を越える。${field}.x か ${field}.w を小さくする`);
  return w;
}

/** コンパイル後に点検・Google エンコードが読む情報（ID は論理 ID のまま）。 */
export type TextSource = {
  readonly text?: readonly TextParagraph[];
  readonly cells?: readonly Pick<TableCellNode<"estimated">, "row" | "col" | "paragraphs">[];
};
export type SceneMeta = Readonly<Pick<SceneBuilder,
  "name" | "fs" | "layoutDefs" | "pageFiles" | "pageBases" | "pageLayouts" | "pageBackgrounds"
  | "textBounds" | "readFiles" | "resolved" | "specSources" | "warnings" | "warningSources" | "nodeLocs" | "codeIds" | "textSources"
>> & { readonly description?: string; readonly referenceMeta?: DeckReferenceMeta; readonly suppressions?: readonly DeckSuppressionItem[] };

export function sceneMeta(b: SceneBuilder): SceneMeta {
  const { name, fs, layoutDefs, pageFiles, pageBases, pageLayouts, pageBackgrounds, textBounds, readFiles, resolved, specSources, warnings, warningSources, nodeLocs, codeIds, textSources } = b;
  return { name, fs, layoutDefs, pageFiles, pageBases, pageLayouts, pageBackgrounds, textBounds, readFiles, resolved, specSources, warnings, warningSources, nodeLocs, codeIds, textSources };
}

type PageDraft = {
  id: string;
  pageLayout: string;
  background?: ResolvedColor;
  backgroundNodes: SceneNode<"estimated">[];
  nodes: SceneNode<"estimated">[];
  overlayNodes: SceneNode<"estimated">[];
  lowerGroups: string[][];
  footer: boolean;
  dark: boolean;
  footColor?: ResolvedColor;
  notes: string;
  origin?: SourceOrigin;
  /** ページを組み始めたときの場所（警告の where から JSON の場所を引く） */
  loc: string | null;
  lay: PageLayout;
  tone?: "dark" | "light";
  veils?: [[number, number, number, number][], DrawCall[]];
};

export class SceneBuilder implements SpecDeck {
  readonly theme: ThemeContext;
  readonly fs: VirtualFS;
  readonly layoutDefs: LayoutDefs;
  readonly name: string;
  readonly radius: number;
  composer = "default";

  slides: string[] = [];
  pageBackgrounds: Record<string, string | null> = {};
  pageNames: Record<string, string> = {};
  pageFiles: Record<string, string> = {};
  pageBases: Record<string, string> = {};
  pageLayouts: Record<string, string> = {};
  textBounds: Record<string, Rect[]> = {};
  readFiles: string[] = [];
  resolved: ResolvedPage[] = [];
  specSources: Record<string, SpecSources> = {};
  at: string | null = null;
  currentOrigin?: SourceOrigin;
  anchor: string | null = null;

  warnings: string[] = [];
  warningSources: { page: number; message: string; where: string | null; origin?: SourceOrigin }[] = [];
  private logWarnings: boolean;
  private pages = new Map<string, PageDraft>();
  private seq = new Map<string, number>();
  private tableIds = new Set<string>();

  constructor(name: string, o: { theme?: ThemeContext; fs?: VirtualFS; radius?: number; logWarnings?: boolean } = {}) {
    this.name = name;
    this.theme = o.theme ?? DEFAULT_THEME_CONTEXT;
    this.fs = o.fs ?? defaultFs;
    this.layoutDefs = this.theme.layouts;
    this.radius = o.radius ?? this.theme.radius;
    this.logWarnings = o.logWarnings ?? true;
    for (const w of this.theme.layoutWarns) this.warn(w);
  }

  /** 論理ノードの ID → 組んだ部品の場所（lint の locate が引く） */
  readonly nodeLocs = new Map<string, string>();
  readonly textSources = new Map<string, TextSource>();
  /** code の文字の枠の論理ノード ID */
  readonly codeIds: string[] = [];

  private nextId(sid: string): string {
    const n = (this.seq.get(sid) ?? 0) + 1;
    this.seq.set(sid, n);
    return `${sid}_${n}`;
  }

  private resolveColor(c: string, alpha?: number): ResolvedColor {
    const k = c in this.theme.named ? this.theme.named[c]! : fixed(NAMED[c] ?? c, this.theme);
    const hex = hexOf(c, this.theme).toUpperCase();
    return {
      ...((SLOTS as readonly string[]).includes(k) ? { role: k } : {}),
      hex,
      ...(alpha !== undefined && alpha < 1 ? { alpha } : {}),
    };
  }

  private draft(sid: string): PageDraft {
    const d = this.pages.get(sid);
    if (!d) throw new KumuError(`不明なページ ID: ${sid}`);
    return d;
  }

  warn(msg: string, where: string | null = this.at, page = this.slides.length, origin: SourceOrigin | undefined = this.currentOrigin): void {
    this.warningSources.push({ page, message: msg, where, ...(origin ? { origin } : {}) });
    const full = `[p${page}] ${msg}`;
    this.warnings.push(full);
    if (this.logWarnings) console.error("警告:", full);
  }

  /** 組んでいるページの JSON の中のキー・番号の場所 */
  private pageAt(...keys: (string | number)[]): SourceOrigin | undefined {
    return keys.reduce<SourceOrigin | undefined>((o, k) => o && childOrigin(o, k), this.pages.get(this.slides.at(-1) ?? "")?.origin);
  }

  mark(sid: string): number {
    return this.draft(sid).nodes.length;
  }

  private pushNode<T extends SceneNode<"estimated">>(d: PageDraft, node: T): T {
    const out = !node.origin && this.currentOrigin ? { ...node, origin: this.currentOrigin } : node;
    if (this.at) this.nodeLocs.set(out.id, this.at);
    d.nodes.push(out);
    return out;
  }

  groupSince(sid: string, m: number, role?: GroupNode["role"], badgeIndex?: number): string | null {
    const d = this.draft(sid);
    const kids = d.nodes.slice(m);
    if (kids.length < 2) return kids[0]?.id ?? null;
    if (kids.some((k) => this.tableIds.has(k.id))) throw new KumuError("表はグループにまとめられない");
    d.nodes.splice(m);
    const gid = this.nextId(sid);
    const origin = this.currentOrigin ?? kids.find((k) => k.origin)?.origin;
    const g: GroupNode<"estimated"> = {
      kind: "group",
      id: gid,
      children: kids,
      ...(role ? { role } : {}),
      ...(badgeIndex !== undefined ? { badgeIndex } : {}),
      ...(origin ? { origin } : {}),
    };
    if (this.at) this.nodeLocs.set(gid, this.at);
    d.nodes.push(g);
    return gid;
  }

  toBack(sid: string, m: number): void {
    const d = this.draft(sid);
    const ids = d.nodes.slice(m).map((n) => n.id);
    if (ids.length) d.lowerGroups.push(ids);
  }

  note(sid: string, text: string): void {
    this.draft(sid).notes = text;
  }

  spotlight(sid: string, holes: [number, number, number, number][], els: DrawCall[] = []): void {
    this.draft(sid).veils = [holes, els];
  }

  private toParagraphs(
    parts: Part[],
    o: { fontSize: number; bold: boolean; color: ResolvedColor; align: "START" | "CENTER" | "END" | "JUSTIFIED"; lineSpacing: number; gap?: number; bullets?: boolean; mono?: boolean; spaceAboveByPara?: number[] },
  ): TextParagraph[] {
    const paraRuns: TextRun[][] = [[]];
    const ends: Record<number, Omit<TextRun, "text">> = {};
    const pushPiece = (chunk: string, st: Dict, col: ResolvedColor, link: TextLink | undefined) => {
      const make = (text: string, fontFamily: string): TextRun => ({
        text,
        fontFamily,
        fontSize: st.size ?? o.fontSize,
        ...(st.bold !== undefined ? { bold: st.bold } : o.bold ? { bold: true } : {}),
        ...(link ? { underline: true, link } : {}),
        color: col,
      });
      if (!o.mono || !chunk) { paraRuns.at(-1)!.push(make(chunk, this.theme.font)); return; }
      let last = 0;
      for (const m of chunk.matchAll(/[ -~]+/g)) {
        if (m.index > last) paraRuns.at(-1)!.push(make(chunk.slice(last, m.index), this.theme.font));
        paraRuns.at(-1)!.push(make(m[0], this.theme.mono));
        last = m.index + m[0].length;
      }
      if (last < chunk.length) paraRuns.at(-1)!.push(make(chunk.slice(last), this.theme.font));
    };
    for (const p of parts) {
      const s = runText(p), st = runSt(p);
      const col = st.color ? this.resolveColor(st.color) : o.color;
      const link: TextLink | undefined = typeof st.link === "string"
        ? { url: st.link }
        : typeof st.link === "number"
          ? { pageIndex: st.link - 1 }
          : st.link && typeof st.link === "object"
            ? { pageName: (st.link as { page: string }).page }
            : undefined;
      const chunks = s.split("\n");
      chunks.forEach((chunk, ci) => {
        if (ci > 0) {
          // 改行はそれを書いた部分の書式を持つ（Google の段落の高さに効くため、書いたとおりに渡す）
          ends[paraRuns.length - 1] = { fontFamily: this.theme.font, fontSize: st.size ?? o.fontSize, ...(st.bold !== undefined ? { bold: st.bold } : o.bold ? { bold: true } : {}), ...(link ? { underline: true, link } : {}), color: col };
          paraRuns.push([]);
        }
        if (chunk.length > 0 || chunks.length === 1) pushPiece(chunk, st, col, link);
      });
    }
    return paraRuns.map((runs, idx) => {
      const normalizedRuns = runs.length ? runs : [{ text: "", fontFamily: o.mono ? this.theme.mono : this.theme.font, fontSize: o.fontSize, ...(o.bold ? { bold: true } : {}), color: o.color }];
      const maxSize = Math.max(0, ...normalizedRuns.filter((r) => r.text).map((r) => r.fontSize));
      const lineSpacing = o.lineSpacing > 100 && maxSize >= 2 * o.fontSize ? 100 : o.lineSpacing;
      return {
        runs: normalizedRuns,
        align: o.align,
        lineSpacing,
        ...(o.spaceAboveByPara?.[idx] ? { spaceAbove: o.spaceAboveByPara[idx] } : {}),
        ...(o.gap && idx < paraRuns.length - 1 ? { spaceBelow: o.gap } : {}),
        ...(o.bullets ? { bullet: true, indentStart: o.fontSize * 1.3, indentFirstLine: o.fontSize / 2 } : {}),
        ...(ends[idx] ? { end: ends[idx] } : {}),
      };
    });
  }

  // ---- ページ種別 ----

  slide({ bg = BACKGROUND as string | null, foot = true, pageLayout = null, background = null, badges = null, badgePlacement = "slot" }: { bg?: string | null; foot?: boolean; pageLayout?: string | null; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement } = {}): string {
    const sid = `p${this.slides.length + 1}`;
    this.slides.push(sid);
    this.pageBackgrounds[sid] = bg;
    const layName = pageLayout ?? "page";
    this.pageLayouts[sid] = layName;
    const lay = this.layoutDefs.pageLayouts[layName] ?? BUILTIN.page!;
    const dark = bg === INVERSE;
    const d: PageDraft = {
      id: sid,
      pageLayout: layName,
      ...(bg ? { background: this.resolveColor(bg) } : {}),
      backgroundNodes: [],
      nodes: [],
      overlayNodes: [],
      lowerGroups: [],
      footer: foot,
      dark,
      footColor: this.resolveColor(dark ? ON_INVERSE_MUTED : MUTED),
      notes: "",
      ...(this.currentOrigin ? { origin: this.currentOrigin } : {}),
      loc: this.at,
      lay,
    };
    this.pages.set(sid, d);
    if (background) this.applyBackground(sid, background);
    this.addBadges(sid, badges, badgePlacement);
    return sid;
  }

  private applyBackground(sid: string, b: Background): void {
    const d = this.draft(sid);
    const pw = 12192000 / 914400, ph = 6858000 / 914400;
    const ref = b.image.startsWith("http") ? b.image : this.fs.resolve(b.image);
    const fit = b.fit ?? "cover";
    const imgNode: ImageNode = {
      kind: "image",
      id: this.nextId(sid),
      rect: { x: 0, y: 0, w: pw * IN_PT, h: ph * IN_PT },
      ref,
      fit,
      ...(fit === "cover" && !ref.startsWith("http") ? { aspectRatio: imageRatio(b.image, this.fs) } : {}),
    };
    d.backgroundNodes.push(imgNode);
    if (b.overlay) {
      d.backgroundNodes.push({
        kind: "shape",
        id: this.nextId(sid),
        rect: { x: 0, y: 0, w: pw * IN_PT, h: ph * IN_PT },
        shapeType: "RECTANGLE",
        fill: this.resolveColor(b.overlay.color, b.overlay.opacity),
      });
    }
    const tone = backgroundTone(b, this.theme);
    if (tone) {
      d.tone = tone;
      this.pageBackgrounds[sid] = tone === "dark" ? INVERSE : null;
      d.footColor = this.resolveColor(TONES[tone]![3]);
      d.dark = tone === "dark";
    }
  }

  private addBadges(sid: string, bs: Badge[] | null, placement: BadgePlacement = "slot"): [number, number, number, number][] {
    if (!bs?.length) return [];
    const d = this.draft(sid);
    const at = this.at, prevOrigin = this.currentOrigin;
    const rs = badgeBoxes(this.layoutDefs.badgeSlot, bs.map((b) => b.text), at ? `${at}.badges` : "badges", placement, this.theme.metrics);
    const shape = placement === "corner" ? { kind: "RECTANGLE" } : {};
    bs.forEach((b, i) => {
      this.at = at ? `${at}.badges[${i}]` : null;
      this.currentOrigin = d.origin ? childOrigin(childOrigin(d.origin, "badges"), i) : prevOrigin;
      const [x, y, w, h] = rs[i]!;
      const ink = b.color ?? TEXT;
      this.text(sid, {
        x, y, w, h, parts: b.text, size: BADGE_PT, bold: true, align: "CENTER", valign: "MIDDLE", spacing: 100, fit: false, ...shape,
        ...(b.fill ? { fill: b.fill, color: badgeInk(b.fill, ink, BADGE_PT, this.theme) } : { line: d.dark ? ON_INVERSE_MUTED : RULE, color: d.dark ? WHITE : TEXT }),
      }, i + 1);
      if (placement === "corner") (this.textBounds[sid] ??= []).push([x, y, w, h]);
    });
    this.at = at;
    this.currentOrigin = prevOrigin;
    return rs;
  }

  private variant(kind: "cover" | "section", n: number, background: Background | null = null): [string, number, [string, string, string, string], PageLayout] {
    const vs = this.theme.variants[kind] ?? [];
    const v = vs.length ? vs[n - 1] : n === 1 ? { tone: "dark", pageLayout: null, bg: INVERSE } : undefined;
    const what = kind === "cover" ? "表紙" : "扉";
    if (!v) {
      const have = vs.map((x, i) => `${i + 1}（地: ${x.tone}）`).join(", ") || "1";
      throw new KumuError(`${what}のパターン ${n} がない（テーマの ${kind === "cover" ? "cover" : "divider"} にあるのは ${have}）`);
    }
    const name = v.pageLayout ?? kind;
    const l = this.layoutDefs.pageLayouts[name] ?? BUILTIN[kind]!;
    const sid = this.slide({ bg: v.bg, pageLayout: name, background });
    const d = this.draft(sid);
    const tone = d.tone ?? v.tone;
    this.pageBackgrounds[sid] = tone === "dark" ? INVERSE : tone === "accent" ? ACCENT : BACKGROUND;
    if (vs.length && !d.tone) {
      d.footColor = this.resolveColor(TONES[tone]![3]);
      d.dark = tone === "dark";
    }
    const tw = blockWidth(l.title, Math.min(W + 2 * INSET, PAGE_W - (X - INSET)) - (l.title.x - X), `${what}のタイトル（版面 ${name} の title）`, "title");
    return [sid, tw, TONES[tone]!, l];
  }

  private fieldText(sid: string, field: string, kw: TextOptions): string | null {
    const at = this.at, prevOrigin = this.currentOrigin;
    const base = this.draft(sid).origin;
    this.at = at ? `${at}.${field}` : null;
    this.currentOrigin = base ? field.split(".").reduce((o, seg) => childOrigin(o, seg === "sub" ? "subtitle" : seg), base) : prevOrigin;
    try { return this.text(sid, kw); } finally { this.at = at; this.currentOrigin = prevOrigin; }
  }

  page({ title, lead = null, kicker = null, pageLayout = null, background = null, badges = null, badgePlacement = "slot" }: { title: string; lead?: string | null; kicker?: string | KickerSpec | null; pageLayout?: string | null; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement }): string {
    const metrics = this.theme.metrics;
    const t = pageLayoutOf(this.layoutDefs, pageLayout, "page").title, tw = t.w!;
    const sid = this.slide({ pageLayout, background });
    const dark = this.draft(sid).tone === "dark";
    const [head, accent, ink] = dark ? [TONES.dark![0], TONES.dark![1], WHITE] : [HEADING, ACCENT_TEXT, TEXT];
    const badgeRects = this.addBadges(sid, badges, badgePlacement);
    const titleBox: Rect = [t.x - INSET, snap(t.y + TITLE_GAP), tw + 2 * INSET, 0.5];
    if (badgePlacement === "corner") {
      const hit = badgeRects.findIndex((r) => rectCross(r, titleBox));
      if (hit >= 0) this.warn(`右上角の札（${this.at ? `${this.at}.badges[${hit}]` : `badges[${hit}]`}）がタイトルに重なる。版面の title.y を下げるか、札を外す`, this.at ? `${this.at}.badges[${hit}]` : null, undefined, this.pageAt("badges", hit));
    }
    if (kicker && typeof kicker === "object" && kicker.placement === "corner") {
      const boxes = kickerCornerBoxes(kicker, metrics);
      if (boxes.num && kicker.num) {
        const [nx, ny, nw, nh] = boxes.num;
        const numColor = contrast(hexOf(ON_ACCENT, this.theme), hexOf(ACCENT, this.theme)) >= 3 ? ON_ACCENT : numInk(ACCENT, 3, this.theme);
        this.fieldText(sid, "kicker.num", { x: nx, y: ny, w: nw, h: nh, parts: kicker.num, size: KICKER_TAB_PT, color: numColor, bold: true, align: "CENTER", valign: "MIDDLE", spacing: 100, fit: false, fill: ACCENT, kind: "RECTANGLE" });
        (this.textBounds[sid] ??= []).push(boxes.num);
      }
      if (boxes.text && kicker.text) {
        const [tx, ty, tw2, th] = boxes.text;
        const textColor = contrast(hexOf(WHITE, this.theme), hexOf(INVERSE, this.theme)) >= 3 ? WHITE : numInk(INVERSE, 3, this.theme);
        this.fieldText(sid, "kicker.text", { x: tx, y: ty, w: tw2, h: th, parts: kicker.text, size: KICKER_TAB_PT, color: textColor, bold: true, align: "CENTER", valign: "MIDDLE", spacing: 100, fit: false, fill: INVERSE, kind: "RECTANGLE" });
        (this.textBounds[sid] ??= []).push(boxes.text);
      }
      const badgeHit = badgeRects.findIndex((r) => rectCross(boxes.all, r));
      if (badgeHit >= 0) this.warn(`左上のキッカーのタブが右上の札（${this.at ? `${this.at}.badges[${badgeHit}]` : `badges[${badgeHit}]`}）に重なる。キッカーか札を短くする`, this.at ? `${this.at}.kicker` : null, undefined, this.pageAt("kicker"));
      if (rectCross(boxes.all, titleBox)) this.warn("左上のキッカーのタブがタイトルに重なる。版面の title.y を下げるか、kicker.placement を title にする", this.at ? `${this.at}.kicker` : null, undefined, this.pageAt("kicker"));
    } else if (kicker) {
      const obj = typeof kicker === "object";
      const text = obj ? (kicker.num ? `${kicker.num} ${kicker.text!}` : kicker.text!) : kicker;
      const field = obj ? "kicker.text" : "kicker";
      const left = badgeRects.find((r) => rectCross(r, [t.x - INSET, t.y, tw + 2 * INSET, 0.26]))?.[0] ?? null;
      const kw = left === null ? tw + 2 * INSET : Math.min(tw + 2 * INSET, left - BADGE_CLEAR - (t.x - INSET));
      if (left !== null && (kw <= 2 * INSET || estLines(text, kw - 2 * INSET, 11, false, true, metrics) > 1))
        this.warn(`キッカーが右上の札の手前で折り返す見込み「${text}」（使える幅 ${Math.max(kw - 2 * INSET, 0).toFixed(2)} in）。キッカーを短くするか、札を減らす`, this.at ? `${this.at}.${field}` : null, undefined, obj ? this.pageAt("kicker", "text") : this.pageAt("kicker"));
      this.fieldText(sid, field, { x: t.x - INSET, y: t.y, w: Math.max(kw, 2 * INSET + 0.1), h: 0.26, parts: text, size: 11, color: accent, bold: true });
    }
    let sz = 24;
    while ((emWidth(title, false, true, undefined, metrics) * sz) / 72 > tw && sz > 18) sz -= 0.5;
    if (sz < 24) this.warn(`見出しを ${sz}pt に縮めた「${title}」`, this.at ? `${this.at}.title` : null, undefined, this.pageAt("title"));
    this.fieldText(sid, "title", { x: t.x - INSET, y: snap(t.y + TITLE_GAP), w: tw + 2 * INSET, h: 0.5, parts: title, size: sz, color: head, bold: true });
    if (lead) {
      if (estLines(lead, tw, 12, false, false, metrics) > 1) this.warn(`リードが 2 行の見込み「${lead}」`, this.at ? `${this.at}.lead` : null, undefined, this.pageAt("lead"));
      this.fieldText(sid, "lead", { x: t.x - INSET, y: snap(t.y + LEAD_AT), w: tw + 2 * INSET, h: 0.34, parts: lead, size: 12, ...(dark ? { color: ink } : {}) });
    }
    return sid;
  }

  // kicker を省いた表紙は "" と同じ（空の文字は枠を組まない）
  cover({ title, kicker = "", sub = null, speaker = null, variant = 1, background = null, badges = null, badgePlacement = "slot" }: { title: string; kicker?: string; sub?: string | null; speaker?: string | null; variant?: number; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement }): string {
    const [s, tw, [head, accent, , foot], l] = this.variant("cover", variant, background);
    this.addBadges(s, badges, badgePlacement);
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

  divider({ num, title, sub = null, variant = 1, background = null, badges = null, badgePlacement = "slot" }: { num: string; title: string; sub?: string | null; variant?: number; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement }): string {
    const [s, tw, [head, accent, decor], l] = this.variant("section", variant, background);
    this.addBadges(s, badges, badgePlacement);
    const t = l.title;
    this.fieldText(s, "num", { x: t.x - INSET, y: t.y, w: tw, h: 1.4, parts: num, size: 88, color: decor, bold: true });
    this.fieldText(s, "title", { x: t.x - INSET, y: snap(t.y + SECTION_TITLE_GAP), w: tw, h: 0.6, parts: title, size: 30, color: head, bold: true });
    if (sub) this.fieldText(s, "sub", { x: t.x - INSET, y: snap(t.y + SECTION_SUB_GAP), w: tw, h: 0.4, parts: sub, size: 12.5, color: accent, bold: true });
    return s;
  }

  // ---- プリミティブ ----

  private makeBgShape(sid: string, o: BoxOptions): { node: ShapeNode; singleId: string | null } {
    const { x, y, w, h, fill = null, line = null, radius = this.radius, dash = false, alt = null, title = null } = o;
    const weight = o.weight || (line === ACCENT ? EMPH_PT : 0.75);
    const kind = o.kind || (fill ? "ROUND_RECTANGLE" : "RECTANGLE");
    const rect: RectPt = { x: x * IN_PT, y: y * IN_PT, w: w * IN_PT, h: h * IN_PT };
    const fillCol = fill ? this.resolveColor(fill) : undefined;
    const stroke = line ? { color: this.resolveColor(line), width: weight, ...(dash ? { dash: "DASH" as const } : {}) } : undefined;
    const custom = kind === "ROUND_RECTANGLE" && radius !== null; // 半径を決めた角丸（Google 規定の角丸でない）
    if (custom && (!Number.isFinite(radius) || radius < 0 || w <= 0 || h <= 0)) throw new KumuError("角丸の半径は有限の非負値、幅と高さは正の値にする");
    const synthRound = custom && Math.min(radius, w / 2, h / 2) > 0 && !!(fill || line);
    if (synthRound && (alt || title)) throw new KumuError("alt・title は 1 つの図形で描く箱（四角か Google 規定の角丸）だけに付けられる");
    const id = this.nextId(sid);
    const node: ShapeNode = {
      kind: "shape",
      id,
      rect,
      shapeType: custom && !synthRound ? "RECTANGLE" : kind,
      ...(synthRound ? { cornerRadius: Math.min(radius, w / 2, h / 2) * IN_PT } : {}),
      ...(fillCol ? { fill: fillCol } : {}),
      ...(stroke ? { stroke } : {}),
      ...(alt ? { alt } : {}),
      ...(title ? { title } : {}),
    };
    return { node, singleId: synthRound ? null : id };
  }

  box(sid: string, o: BoxOptions): string {
    const { x, y, w, h, inner = 0 } = o;
    // 内側の枠は、正の inner で、1 つの図形で描く箱（四角か Google 規定の角丸）のときだけ
    const kind = o.kind || (o.fill ? "ROUND_RECTANGLE" : "RECTANGLE");
    const inset = inner > 0 && (kind !== "ROUND_RECTANGLE" || o.radius === null);
    if (inset && (o.alt || o.title)) throw new KumuError("alt・title は 1 つの図形で描く箱（四角か Google 規定の角丸）だけに付けられる");
    const d = this.draft(sid);
    const m = this.mark(sid);
    const { node, singleId } = this.makeBgShape(sid, o);
    this.pushNode(d, node);
    let anchorId = singleId;
    if (!anchorId) {
      const a: ShapeNode = { kind: "shape", id: this.nextId(sid), rect: { x: x * IN_PT, y: y * IN_PT, w: w * IN_PT, h: h * IN_PT }, shapeType: "RECTANGLE", anchor: true };
      this.pushNode(d, a);
      anchorId = a.id;
    }
    let frameId = anchorId;
    if (inner !== 0 && (inset || !singleId)) {
      const f: ShapeNode = { kind: "shape", id: this.nextId(sid), rect: { x: (x + inner) * IN_PT, y: y * IN_PT, w: (w - 2 * inner) * IN_PT, h: h * IN_PT }, shapeType: "RECTANGLE" };
      this.pushNode(d, f);
      frameId = f.id;
    }
    this.groupSince(sid, m);
    this.anchor = anchorId;
    return frameId;
  }

  text(sid: string, o: TextOptions, badgeIndex?: number): string | null {
    const metrics = this.theme.metrics;
    const frame = textFrame(o as Parameters<typeof textFrame>[0], metrics);
    let { x, y, w, h, spacing, parts, full } = frame;
    const { size = 11, color = TEXT, bold = false, align = "START", valign = "TOP", fill = null, line = null, bullets = false, kind = null, fit = true, radius = this.radius, gap = 0, dash = false, mono = false } = o;
    const weight = o.weight || (line === ACCENT ? EMPH_PT : 0.75);
    if (!full) return fill || line ? this.box(sid, { x, y, w, h, fill, line, kind, radius, dash, weight }) : (this.anchor = null);
    const ink = textEnvelope({ ...(o as Parameters<typeof textEnvelope>[0]), fill: null, line: null }, metrics);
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
    const authoredParts = parts;
    parts = phraseParts(parts, avail, size, bold, mono, metrics) as Part[];
    const d = this.draft(sid);
    const m = this.mark(sid);
    let anchorId: string | null = null;
    if (fill || line) {
      const [bx, by, bw, bh] = ring ?? [x, y, w, h];
      const { node, singleId } = this.makeBgShape(sid, { x: bx, y: by, w: bw, h: bh, fill, line, kind, radius, dash, weight });
      this.pushNode(d, node);
      anchorId = singleId;
      if (!anchorId && !ring && inner > 0) {
        const a: ShapeNode = { kind: "shape", id: this.nextId(sid), rect: { x: x * IN_PT, y: y * IN_PT, w: w * IN_PT, h: h * IN_PT }, shapeType: "RECTANGLE", anchor: true };
        this.pushNode(d, a);
        anchorId = a.id;
      }
    }
    const fi = ring ? 0 : inner;
    const textCol = this.resolveColor(color);
    const textId = this.nextId(sid);
    const paragraphStyle = { fontSize: size, bold, color: textCol, align, lineSpacing: spacing, gap, bullets, mono, spaceAboveByPara: o._spaceAboveByPara };
    const paragraphs = this.toParagraphs(parts, paragraphStyle);
    this.textSources.set(textId, { text: this.toParagraphs(authoredParts, paragraphStyle) });
    const textNode: TextNode<"estimated"> = {
      kind: "text",
      id: textId,
      rect: { x: (x + fi) * IN_PT, y: y * IN_PT, w: (w - 2 * fi) * IN_PT, h: h * IN_PT },
      valign,
      paragraphs,
      lines: undefined,
      baseStyle: { fontFamily: FONT, fontSize: size, bold, color: textCol, ...(mono ? { mono: true } : {}) },
      ...(o._codeBlock ? { codeBlock: true } : {}),
    };
    this.pushNode(d, textNode);
    this.groupSince(sid, m, badgeIndex !== undefined ? "badge" : undefined, badgeIndex);
    this.anchor = anchorId ?? textId;
    return textId;
  }

  label(sid: string, o: LabelOptions): string | null {
    const { v, x, y, w, h, fill = PANEL, color = HEADING, size = 11, bold = true, align = "CENTER", kind = null, radius = this.radius, pad = null, mono = false } = o;
    return this.text(sid, { x, y, w, h, parts: v, size, color, bold, align, valign: "MIDDLE", fill, kind, radius, pad, mono });
  }

  num(sid: string, { n, cx, cy, size = "medium", fill = ACCENT, shape = "ellipse" }: NumOptions): string | null {
    if (!(size in NUM)) throw new KumuError(`番号の大きさ '${size}' は書けない（${Object.keys(NUM).join("・")}）`);
    if (!(NUM_SHAPES as readonly string[]).includes(shape)) throw new KumuError(`番号の形 '${shape}' は書けない（${NUM_SHAPES.join("・")}）`);
    const [dia, p] = NUM[size]!;
    const w = numW(n, size, shape, this.theme.metrics);
    const on = markInk(fill, p, this.theme);
    return this.text(sid, { x: cx - w / 2, y: cy - dia / 2, w, h: dia, parts: String(n), size: p, color: on, bold: true, align: "CENTER", valign: "MIDDLE", fill, kind: SHAPES[shape]!, wide: true });
  }

  code(sid: string, o: CodeOptions): string | null {
    const { x, y, w, h, lines, hot = [], size = 11, title = null, kind = null } = o;
    const top = title === null ? 0 : TERM_BAR;
    const square = kind === "RECTANGLE";
    const shape = kind ? { kind } : {};
    const radius = square ? 0 : title === null ? this.radius : Math.min(this.radius, top / 2, w / 2, (h - top) / 2);
    const m = this.mark(sid);
    const a = this.box(sid, { x, y, w, h, fill: title === null ? INVERSE : PANEL, ...shape, radius });
    const d = this.draft(sid);
    if (title !== null) {
      this.box(sid, { x, y: y + top, w, h: h - top, fill: INVERSE, ...shape, radius });
      if (!square && radius > 0) d.nodes.push({ kind: "shape", id: this.nextId(sid), rect: { x: x * IN_PT, y: (y + top) * IN_PT, w: w * IN_PT, h: radius * IN_PT }, shapeType: "RECTANGLE", fill: this.resolveColor(INVERSE) });
      this.text(sid, { x, y, w, h: top, parts: title, size: 9, color: HEADING, bold: true, align: "CENTER", valign: "MIDDLE", fill: PANEL, ...shape, radius });
      const tm = (top - 0.11) / 2;
      TERM_LIGHTS.forEach((c, i) => d.nodes.push({ kind: "shape", id: this.nextId(sid), rect: { x: (x + tm + i * 0.17) * IN_PT, y: (y + tm) * IN_PT, w: 0.11 * IN_PT, h: 0.11 * IN_PT }, shapeType: "ELLIPSE", fill: this.resolveColor(c) }));
    }
    const cmd = (lines as string[]).map((ln) => title !== null && ln.startsWith("$ "));
    const parts: Part[] = (lines as string[]).map((ln, i) => [ln + (i < lines.length - 1 ? "\n" : ""), hot.includes(i) ? { color: INVERSE_ACCENT, bold: true } : cmd[i] ? { color: WHITE, bold: true } : {}]);
    const spaceAboveByPara = (lines as string[]).map((_, i) => (i && cmd[i] ? TERM_GAP : 0));
    const e = this.text(sid, { x: x + 0.22, y: y + top + 0.14, w: w - 0.4, h: h - top - 0.24, parts, size, color: title === null ? WHITE : ON_INVERSE_MUTED, spacing: 110, edge: true, mono: true, _spaceAboveByPara: spaceAboveByPara, _codeBlock: true })!;
    this.codeIds.push(e);
    this.groupSince(sid, m, "code");
    this.anchor = a;
    return e;
  }

  card(sid: string, o: CardOptions): number {
    const { x, y, w, head = null, body = null, items = null, fill = CARD, line = RULE, step = null, bullets = false, edge = null, edge_color = ACCENT, size = 11, head_size = null } = o;
    const corner = o.corner ?? (edge ? "square" : "round");
    let h = o.h ?? null;
    if (!(CORNERS as readonly string[]).includes(corner)) throw new KumuError(`カードの角 '${corner}' は書けない（${CORNERS.join("・")}）`);
    if (edge !== null && !(CARD_EDGES as readonly string[]).includes(edge)) throw new KumuError(`カードの帯 '${edge}' は書けない（${CARD_EDGES.join("・")}）`);
    if (edge !== null && corner !== "square") throw new KumuError(`帯（edge）のあるカードの角は四角だけ（corner '${corner}'）`);
    if (h === null) {
      if (!(truthy(head) || truthy(body) || truthy(items))) throw new KumuError("中身を自分で組むカードは h を渡す");
      h = cardH(w, { head, body, items, step, bullets, size, hs: head_size }, this.theme.metrics);
    }
    const m = this.mark(sid);
    const a = this.box(sid, { x, y, w, h, fill, line, kind: ({ square: "RECTANGLE", pill: "ROUND_RECTANGLE" } as Record<string, string>)[corner] ?? null, radius: corner === "pill" ? Math.min(w, h) / 2 : this.radius });
    if (edge !== null) this.box(sid, { x, y, w: edge === "left" ? Math.min(CARD_EDGE_W, w) : w, h: edge === "top" ? Math.min(CARD_EDGE_W, h) : h, fill: edge_color, kind: "RECTANGLE" });
    for (const frame of cardTextFrames({ x, y, w, h, head, body, items, step, bullets, size, hs: head_size }, this.theme.metrics))
      this.text(sid, frame as TextOptions);
    this.groupSince(sid, m, "card");
    this.anchor = a;
    return y + h;
  }

  table(sid: string, o: TableOptions): number {
    const { x, y, widths, rows, size = 11, row_h = 0.36, header = true, first_col = true, zebra = true, align = null, mono_cols = [], fills = [], vlines = null, valign = "middle", borders = "rows" } = o;
    const nr = rows.length, nc = widths.length, nh = Number(header);
    const grid = tableGrid(rows, nc, true);
    const hs: number[] = Array.isArray(row_h) ? [...row_h] : rows.map(() => row_h);
    if (hs.length !== nr) throw new KumuError(`row_h の数（${hs.length}）が行の数（${nr}）と違う`);
    if (!["rows", "grid", "none"].includes(borders)) throw new KumuError(`表の罫線 '${borders}' は書けない（rows・grid・none）`);
    const metrics = this.theme.metrics;
    const tid = this.nextId(sid);
    this.tableIds.add(tid);

    const rowFills: ResolvedColor[] = Array.from({ length: nr }, (_, r) => this.resolveColor(r < nh ? INVERSE : zebra && (r - nh) % 2 ? PANEL : CARD));
    const rangeFills: { row: number | null; col: number | null; color: ResolvedColor }[] = (fills as [number | null, number | null, string][]).map(([r, c, col]) => ({ row: r, col: c, color: this.resolveColor(col) }));
    const effectiveFill = (r: number, c: number, own?: string): ResolvedColor => {
      if (own) return this.resolveColor(own);
      let res = rowFills[r]!;
      for (const f of rangeFills) if ((f.row === null || f.row === r) && (f.col === null || f.col === c)) res = f.color;
      return res;
    };

    const cells: TableCellNode<"estimated">[] = [];
    const authoredCells: Pick<TableCellNode<"estimated">, "row" | "col" | "paragraphs">[] = [];
    for (const [r, c, d] of grid as [number, number, Cell][]) {
      const head = r < nh, bul = d.bullets ?? false;
      let parts = cellParts(d);
      const first = first_col && c === 0 && !head, mono = mono_cols.includes(c) && !head;
      const s = specPlain(parts);
      const avail = sum(widths.slice(c, c + (d.colspan ?? 1))) - 2 * INSET - (bul ? (size * 1.3) / 72 : 0);
      for (const ln of s.split(/[\n\v]/))
        if (ln && estLines(ln, avail, size, mono, head || first, metrics) > 1) this.warn(`表のセルが折り返す見込み「${ln}」（列の幅 ${(avail + 2 * INSET).toFixed(2)} in）`);
      const color = this.resolveColor(d.color || (head ? WHITE : first ? HEADING : TEXT));
      const spacing = s && estLines(s, avail, size, mono, head || first, metrics) > 1 ? 120 : 100;
      const authoredParts = parts;
      if (s) parts = phraseParts(parts, avail, size, head || first, mono, metrics) as Part[];
      const cellAlign = ALIGN[d.align || (align || Array(nc).fill("left"))[c]] as "START" | "CENTER" | "END";
      const cellValign = (VALIGN[d.valign || valign] ?? "MIDDLE") as "TOP" | "MIDDLE" | "BOTTOM";
      const paragraphStyle = { fontSize: size, bold: head || first, color, align: cellAlign, lineSpacing: spacing, bullets: bul, mono };
      authoredCells.push({ row: r, col: c, paragraphs: s ? this.toParagraphs(authoredParts, paragraphStyle) : [] });
      cells.push({
        row: r,
        col: c,
        rowSpan: d.rowspan ?? 1,
        colSpan: d.colspan ?? 1,
        fill: d.fill ? this.resolveColor(d.fill) : effectiveFill(r, c),
        valign: cellValign,
        paragraphs: s ? this.toParagraphs(parts, paragraphStyle) : [],
        lines: undefined,
        ...(s ? { baseStyle: { fontFamily: FONT, fontSize: size, bold: head || first, color, ...(mono ? { mono: true } : {}) } } : {}),
      });
    }

    this.textSources.set(tid, { cells: authoredCells });

    const ruleCol = this.resolveColor(RULE);
    const bStroke: TableBorder = { color: ruleCol, width: 0.75 };
    const hBorders: (TableBorder | null)[][] = Array.from({ length: nr + 1 }, (_, r) =>
      Array.from({ length: nc }, () => (borders === "grid" || (borders === "rows" && r > 0) ? bStroke : null)),
    );
    const vBorders: (TableBorder | null)[][] = Array.from({ length: nr }, (_, r) =>
      Array.from({ length: nc + 1 }, (_, c) => {
        if (borders === "grid") return bStroke;
        if (vlines && r >= nh && c >= vlines[0] && c <= vlines[0] + vlines[1]) return bStroke;
        return null;
      }),
    );

    const h = tableH(widths, rows, size, hs, header, mono_cols, first_col, metrics);
    const tableNode: TableNode<"estimated"> = {
      kind: "table",
      id: tid,
      rect: { x: x * IN_PT, y: y * IN_PT, w: sum(widths) * IN_PT, h: h * IN_PT },
      colWidths: widths.map((w: number) => w * IN_PT),
      rowHeights: hs.map((v) => v * IN_PT),
      minRowHeights: hs.map((v) => v * IN_PT),
      borderMode: borders,
      borderColor: ruleCol,
      ...(vlines ? { vlines } : {}),
      headerRows: nh,
      tableValign: (VALIGN[valign] ?? "MIDDLE") as "TOP" | "MIDDLE" | "BOTTOM",
      rowFills,
      rangeFills,
      cells,
      horizontalBorders: hBorders,
      verticalBorders: vBorders,
    };
    this.pushNode(this.draft(sid), tableNode);
    (this.textBounds[sid] ??= []).push([x, y, sum(widths), h]);
    return y + h;
  }

  arrow(sid: string, o: ArrowOptions): string {
    const { x1, y1, x2, y2, color = MUTED, head = true, dash = false, weight = 1.25, link = null, bent = false } = o;
    if (bent && !link) throw new KumuError("折れ線（bent）は、両端を図形につないだときだけ引ける");
    const lid = this.nextId(sid);
    const node: LineNode = {
      kind: "line",
      id: lid,
      x1: x1 * IN_PT,
      y1: y1 * IN_PT,
      x2: x2 * IN_PT,
      y2: y2 * IN_PT,
      category: bent ? "BENT" : "STRAIGHT",
      color: this.resolveColor(color),
      width: weight,
      ...(dash ? { dash: "DASH" as const } : {}),
      endArrow: head ? "FILL_ARROW" : "NONE",
      ...(link ? { startConnection: { nodeId: link[0], site: SITE[link[1]]! }, endConnection: { nodeId: link[2], site: SITE[link[3]]! } } : {}),
    };
    this.pushNode(this.draft(sid), node);
    return lid;
  }

  image(sid: string, o: ImageOptions): string {
    const { x, y, w, h, alt = null, fit = null } = o;
    const src: string = o.src;
    if (src.startsWith("http") && /\.svg($|[?#])/i.test(src)) throw new KumuError(`Slides API は SVG の URL を読めない: ${src}`);
    const ref = src.startsWith("http") ? src : this.fs.resolve(src);
    const iid = this.nextId(sid);
    const node: ImageNode = {
      kind: "image",
      id: iid,
      rect: { x: x * IN_PT, y: y * IN_PT, w: w * IN_PT, h: h * IN_PT },
      ref,
      ...(fit ? { fit } : {}),
      ...(fit === "cover" && !ref.startsWith("http") ? { aspectRatio: imageRatio(src, this.fs) } : {}),
      ...(alt ? { alt } : {}),
    };
    this.pushNode(this.draft(sid), node);
    return iid;
  }

  icon(sid: string, o: IconOptions): string {
    const { name, x, y, size } = o;
    const colorHex = hexOf(o.color ?? TEXT, this.theme).toUpperCase();
    if (!/^[0-9A-Fa-f]{6}$/.test(colorHex)) throw new KumuError(`アイコンの色は役割の名前か 6 桁で渡す: ${name} に '${colorHex}'`);
    if (!name.includes(":")) renderIcon(name, colorHex);
    const iid = this.nextId(sid);
    const node: IconNode = {
      kind: "icon",
      id: iid,
      rect: { x: x * IN_PT, y: y * IN_PT, w: size * IN_PT, h: size * IN_PT },
      name,
      color: { hex: colorHex },
      alt: name,
    };
    this.pushNode(this.draft(sid), node);
    return iid;
  }

  band(sid: string, head: string, sub: string | null = null, h: number | null = null, shape?: "rectangle" | "round-rectangle"): number {
    const b = (this.draft(sid).lay ?? BUILTIN.page!).body ?? BUILTIN.page!.body!;
    const bh = h || bandH(head, sub, b.w, this.theme.metrics);
    const parts: Part[] = [[head, { bold: true, size: 13 }], ...(sub ? [["\n" + sub, { size: 11, color: ON_INVERSE_MUTED }] as Part] : [])];
    const m = this.mark(sid);
    this.box(sid, { x: b.x, y: b.bottom - bh, w: b.w, h: bh, fill: INVERSE, ...(shape ? { kind: SHAPES[shape] } : {}) });
    // Google は行間の増分を最終行の下にも足して中央に寄せる。枠の上をその分下げ、字を帯の中央に置く
    const spacing = 115, drop = ((sub ? 11 : 13) * LINE * (spacing / 100 - 1)) / 72;
    this.text(sid, { x: b.x + BAND_PAD_X - INSET, y: b.bottom - bh + drop, w: b.w - 2 * (BAND_PAD_X - INSET), h: bh - drop, parts, color: WHITE, valign: "MIDDLE", spacing, fit: false });
    this.groupSince(sid, m);
    return b.bottom - bh;
  }

  source(sid: string, parts: Parts): Part[] {
    const ps: Part[] = typeof parts === "string" ? [parts] : [...parts];
    if (!/^(出典|Sources?)[：:]/.test(runText(ps[0]!))) ps.unshift(this.theme.sourceHead);
    const r = (this.draft(sid).lay ?? BUILTIN.page!).citation ?? BUILTIN.page!.citation!;
    this.text(sid, { x: r.x - INSET, y: r.y, w: r.w! + 2 * INSET, h: 0.3, parts: ps, size: 11, color: MUTED, fit: false });
    return ps;
  }

  /** spotlight の覆いなどを確定し、SceneDeck<"estimated"> を生成する。 */
  build(themeName: string): SceneDeck<"estimated"> {
    const pages: ScenePage<"estimated">[] = [];
    const nameBySid: Record<string, string> = {};
    for (const [n, sid] of Object.entries(this.pageNames)) nameBySid[sid] = n;

    for (const sid of this.slides) {
      const d = this.draft(sid);
      if (d.veils) {
        const [holes, els] = d.veils;
        const before = d.nodes.length;
        for (const r of veilRects(holes, 12192000 / 914400, 6858000 / 914400)) {
          d.nodes.push({ kind: "shape", id: this.nextId(sid), rect: { x: r[0] * IN_PT, y: r[1] * IN_PT, w: r[2] * IN_PT, h: r[3] * IN_PT }, shapeType: "RECTANGLE", fill: { hex: SPOTLIGHT[0], alpha: SPOTLIGHT[1] } });
        }
        for (const el of els) {
          this.at = el.loc;
          this.currentOrigin = getOrigin(el);
          draw(this, sid, el);
        }
        this.at = null;
        this.currentOrigin = undefined;
        d.overlayNodes.push(...d.nodes.splice(before));
      }

      const fit = (ns: SceneNode<"estimated">[]): SceneNode<"estimated">[] => ns.map((n) =>
        n.kind === "text" ? { ...n, rect: { ...n.rect, w: googleSize(n.rect.w), h: googleSize(n.rect.h) } } : n.kind === "group" ? { ...n, children: fit([...n.children]) } : n);
      d.nodes = fit(d.nodes);
      d.overlayNodes = fit(d.overlayNodes);
      pages.push({
        id: d.id,
        ...(nameBySid[sid] ? { pageName: nameBySid[sid] } : {}),
        pageLayout: d.pageLayout,
        ...(d.background ? { background: d.background } : {}),
        ...(d.backgroundNodes.length ? { backgroundNodes: d.backgroundNodes } : {}),
        ...(d.lowerGroups.length ? { lowerGroups: d.lowerGroups } : {}),
        footer: d.footer,
        dark: d.dark,
        ...(d.footColor ? { footColor: d.footColor } : {}),
        notes: d.notes,
        ...(d.origin ? { origin: d.origin } : {}),
        nodes: d.nodes,
        ...(d.overlayNodes.length ? { overlayNodes: d.overlayNodes } : {}),
      });
    }

    const validateLinks = (nodes: readonly SceneNode<"estimated">[], parentOrigin?: SourceOrigin): void => {
      for (const n of nodes) {
        const origin = n.origin ?? parentOrigin;
        const check = (link: TextLink | undefined): void => {
          if (!link || "url" in link) return;
          try { pageLinkIndex(link, pages); }
          catch (e) { if (e instanceof KumuError) throw new KumuError(e.message, origin); throw e; }
        };
        if (n.kind === "group") validateLinks(n.children, origin);
        if (n.kind === "shape") check(n.link);
        const paragraphs = n.kind === "text" ? n.paragraphs : n.kind === "table" ? n.cells.flatMap((c) => c.paragraphs) : [];
        for (const p of paragraphs) {
          for (const r of p.runs) check(r.link);
          check(p.end?.link);
        }
      }
    };
    for (const p of pages) for (const ns of [p.backgroundNodes, p.nodes, p.overlayNodes]) validateLinks(ns ?? [], p.origin);

    const diagnostics: SceneDiagnostic[] = this.warningSources.map((w) => ({
      rule: "build/warning",
      layer: "json",
      severity: "warn",
      page: w.page,
      message: w.message,
      ...(w.where ? { where: w.where } : {}),
      ...(w.origin ? { origin: w.origin } : {}),
    }));

    const foot = footerFrames(this.layoutDefs.footer);
    const toPt = ([x, y, w, h]: [number, number, number, number]): RectPt => ({ x: x * IN_PT, y: y * IN_PT, w: googleSize(w * IN_PT), h: googleSize(h * IN_PT) });
    return {
      format: SCENE_FORMAT,
      title: this.name,
      pageSize: { w: PAGE_W_PT, h: PAGE_H_PT },
      themeName,
      font: this.theme.font,
      mono: this.theme.mono,
      cornerRadius: this.radius * IN_PT,
      copyright: this.theme.copyright,
      footerCopyright: toPt(foot.copyright),
      footerPageNumber: toPt(foot.pageNumber),
      composer: this.composer,
      textLayout: "estimated",
      pages,
      diagnostics,
    };
  }
}
