// 部品にページの版面・背景・フッター・覆いを加え、デッキ全体のリンクを確かめる。
import type { PageStyle } from "../css/style.ts";
import type { Author } from "@kumu/core/author";
import type { DeckReferenceMeta } from "@kumu/core/references";
import { TEXT, WHITE } from "@kumu/core/brand";
import { contrast, lum } from "@kumu/core/color";
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { LINE, pageLinkIndex, SCENE_FORMAT, type ImageNode, type RectPt, type ResolvedColor, type SceneDeck, type SceneNode, type ScenePage, type TextLink } from "@kumu/core/scene";
import { emWidth, estLines, type Part, type Parts } from "@kumu/core/text";
import { BAND_PAD_X, INSET, SHAPES, W, X } from "./constants.ts";
import { BACKGROUND, HEADING, INVERSE, ON_ACCENT, ACCENT, ACCENT_TEXT, RULE, MUTED, ON_INVERSE_MUTED, TONES } from "@kumu/elements/palette";
import { googleSize, backgroundTone, SPOTLIGHT, veilRects, type Background, type Badge } from "./helpers.ts";
import { BUILTIN, footerFrames, PAGE_W, snap, type Block, type LayoutDefs, type PageLayout } from "@kumu/elements/layouts";
import {
  BADGE_CLEAR, BADGE_PT, COVER_TITLE_GAP, LEAD_AT, SECTION_SUB_GAP, SECTION_TITLE_GAP, TITLE_GAP, badgeBoxes, KICKER_TAB_PT, kickerCornerBoxes, pageLayoutOf, type BadgePlacement, type KickerSpec,
} from "./page-layout.ts";
import { bandH, specTextW } from "../measure.ts";
import type { DeckSuppressionItem } from "../spec/compose-deck.ts";
import type { ResolvedPage, SpecDeck } from "../spec/layout-page.ts";
import { draw, type DrawCall, type TextOptions } from "../spec/draw.ts";
import { rectCross, type Rect } from "../spec/geometry.ts";
import { imageRatio } from "../spec/image-meta.ts";
import { hexOf, badgeInk, numInk } from "@kumu/elements/theme";

import { ElementBuilder, type ElementBuilderOptions } from "./element-builder.ts";

const IN_PT = 72;
const PAGE_W_PT = (12192000 / 914400) * IN_PT;
const PAGE_H_PT = (6858000 / 914400) * IN_PT;

/** Google Slides と同じ幅で改行を決める。 */
function fitTextFrames(nodes: SceneNode<"estimated">[]): SceneNode<"estimated">[] {
  return nodes.map((n) =>
    n.kind === "text" ? { ...n, rect: { ...n.rect, w: googleSize(n.rect.w), h: googleSize(n.rect.h) } }
    : n.kind === "group" ? { ...n, children: fitTextFrames([...n.children]) } : n);
}

function blockWidth(b: Block, fallback: number, where: string, field: string): number {
  const w = b.w !== undefined ? b.w + 2 * INSET : Math.min(fallback, PAGE_W - (b.x - INSET));
  if (w <= 2 * INSET) throw new KumuError(`${where}: no room for text between ${field}.x and the right edge. Decrease ${field}.x or set ${field}.w.`);
  if (b.x - INSET + w > PAGE_W + 0.01) throw new KumuError(`${where}: the text box exceeds the right edge of the page. Reduce ${field}.x or ${field}.w.`);
  return w;
}

export type SceneMeta = Readonly<Pick<SceneBuilder,
  "name" | "fs" | "layoutDefs" | "pageFiles" | "pageBases" | "pageReads" | "pageLayouts" | "pageBackgrounds"
  | "textBounds" | "readFiles" | "resolved" | "warnings" | "warningSources" | "nodeLocs" | "codeIds" | "textSources" | "headerFits"
>> & { readonly description?: string; readonly referenceMeta?: DeckReferenceMeta; readonly suppressions?: readonly DeckSuppressionItem[] };

export function sceneMeta(b: SceneBuilder): SceneMeta {
  const { name, fs, layoutDefs, pageFiles, pageBases, pageLayouts, pageBackgrounds, textBounds, readFiles, resolved, warnings, warningSources, nodeLocs, codeIds, textSources } = b;
  return { name, fs, layoutDefs, pageFiles, pageBases, pageReads: b.pageReads, pageLayouts, pageBackgrounds, textBounds, readFiles, resolved, warnings, warningSources, nodeLocs, codeIds, textSources, headerFits: b.headerFits };
}

export type PageDraft = {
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
  footerStyles?: ScenePage["footerStyles"];
  notes: string;
  origin?: SourceOrigin;
  /** ページを組み始めたときの場所（警告の where から JSON の場所を引く） */
  loc: string | null;
  lay: PageLayout;
  tone?: "dark" | "light";
  veils?: [[number, number, number, number][], DrawCall[]];
};

export class SceneBuilder extends ElementBuilder implements SpecDeck {
  readonly headerFits = new Map<string, { requested: number; label: string; text: string; warningIndex?: number }>();
  readonly layoutDefs: LayoutDefs;
  readonly name: string;
  composer = "default";
  slides: string[] = [];
  pageBackgrounds: Record<string, string | null> = {};
  pageNames: Record<string, string> = {};
  pageFiles: Record<string, string> = {};
  pageBases: Record<string, string> = {};
  pageLayouts: Record<string, string> = {};
  readFiles: string[] = [];
  pageReads: Record<string, string[]> = {};
  resolved: ResolvedPage[] = [];

  constructor(name: string, o: ElementBuilderOptions = {}) {
    super(o);
    this.name = name;
    this.layoutDefs = this.theme.layouts;
    for (const w of this.theme.layoutWarns) this.warn(w);
  }

  /** 組んでいるページの JSON の中のキー・番号の場所 */
  private pageAt(...keys: (string | number)[]): SourceOrigin | undefined {
    return keys.reduce<SourceOrigin | undefined>((o, k) => o && childOrigin(o, k), this.layers.get(this.slides.at(-1) ?? "")?.origin);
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

  // ---- ページ種別 ----

  slide({ bg = BACKGROUND as string | null, css, foot = true, pageLayout = null, background = null, badges = null, badgePlacement = "slot" }: { bg?: string | null; css?: PageStyle; foot?: boolean; pageLayout?: string | null; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement } = {}): string {
    const sid = `p${this.slides.length + 1}`;
    this.slides.push(sid);
    const cssFill = bg !== null && css?.bg === bg;
    const dark = cssFill || bg === BACKGROUND ? lum(hexOf(bg, this.theme)) < 0.179 : bg === INVERSE;
    this.pageBackgrounds[sid] = dark ? INVERSE : cssFill ? BACKGROUND : bg;
    const layName = pageLayout ?? "page";
    this.pageLayouts[sid] = layName;
    const lay = this.layoutDefs.pageLayouts[layName] ?? BUILTIN.page!;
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
      ...(cssFill ? { tone: dark ? "dark" : "light" } : {}),
      footColor: this.resolveColor(dark ? ON_INVERSE_MUTED : MUTED),
      notes: "",
      ...(this.currentOrigin ? { origin: this.currentOrigin } : {}),
      loc: this.at,
      lay,
    };
    this.layers.set(sid, d);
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

  private variant(kind: "cover" | "section", n: number, background: Background | null = null, css?: PageStyle): [string, number, [string, string, string, string], PageLayout] {
    const vs = this.theme.variants[kind] ?? [];
    const v = vs.length ? vs[n - 1] : n === 1 ? { tone: "dark", pageLayout: null, bg: INVERSE } : undefined;
    const what = kind === "cover" ? "cover" : "divider";
    if (!v) {
      const have = vs.map((x, i) => `${i + 1} (background: ${x.tone})`).join(", ") || "1";
      throw new KumuError(`Unknown ${what} variant ${n}. Available variants in theme field ${what}: ${have}`);
    }
    const name = v.pageLayout ?? kind;
    const l = this.layoutDefs.pageLayouts[name] ?? BUILTIN[kind]!;
    const sid = this.slide({ bg: css?.bg ?? v.bg, pageLayout: name, background, css });
    const d = this.draft(sid);
    const tone = d.tone ?? v.tone;
    this.pageBackgrounds[sid] = tone === "dark" ? INVERSE : tone === "accent" ? ACCENT : BACKGROUND;
    if (vs.length && !d.tone) {
      d.footColor = this.resolveColor(TONES[tone]![3]);
      d.dark = tone === "dark";
    }
    const tw = blockWidth(l.title, Math.min(W + 2 * INSET, PAGE_W - (X - INSET)) - (l.title.x - X), `${what} title (title in layout ${name})`, "title");
    return [sid, tw, TONES[tone]!, l];
  }

  private fieldText(sid: string, field: string | undefined, kw: TextOptions): string | null {
    if (!field) return this.text(sid, kw);
    const at = this.at, prevOrigin = this.currentOrigin;
    const base = this.draft(sid).origin;
    this.at = at ? `${at}.${field}` : null;
    this.currentOrigin = base ? field.split(".").reduce((o, seg) => childOrigin(o, seg === "sub" ? "subtitle" : seg), base) : prevOrigin;
    try { return this.text(sid, kw); } finally { this.at = at; this.currentOrigin = prevOrigin; }
  }

  private headerText(sid: string, field: "title" | "lead", style: PageStyle["title"] | undefined, frame: TextOptions & { parts: string; size: number }, minDefaultSize?: number) {
    const { parts, w, h } = frame;
    const requested = style?.size ?? frame.size, bold = style?.bold ?? frame.bold ?? false;
    const metrics = this.theme.metrics, avail = w - 2 * INSET;
    let size = requested;
    if (style?.size !== undefined) {
      const lines = parts.split(/[\n\v]/).length;
      const spacing = frame.spacing ?? (lines > 1 ? 125 : 100);
      const heightLimit = h * IN_PT / (lines * LINE * spacing / 100);
      const widthLimit = avail / specTextW(parts, 1, false, bold, metrics);
      size = Math.min(requested, heightLimit, widthLimit);
      if (size >= 0.5 && size < requested) size = Math.floor(size * 2) / 2;
    } else if (minDefaultSize !== undefined) {
      const width = emWidth(parts, false, bold, undefined, metrics);
      if (width > 0) size = Math.min(requested, Math.max(minDefaultSize, Math.floor(avail * IN_PT / width * 2) / 2));
    }
    const where = this.at ? `${this.at}.${field}` : null;
    const label = field === "title" ? "heading" : "lead";
    const warningIndex = size < requested ? this.warningSources.length : undefined;
    if (size < requested) this.warn(`Reduced ${label} to ${style?.size !== undefined ? "at most " : ""}${size} pt: "${parts}"`, where, undefined, this.pageAt(field));
    if (field === "lead" && estLines(parts, avail, size, false, bold, metrics) > 1) this.warn(`Lead may wrap onto a second line: "${parts}"`, where, undefined, this.pageAt(field));
    const id = this.fieldText(sid, field, { ...frame, ...style, size, fitHeader: style?.size !== undefined });
    if (id && style?.size !== undefined) this.headerFits.set(id, { requested, label, text: parts, warningIndex });
  }

  page({ title, css, bg, lead = null, kicker = null, pageLayout = null, background = null, badges = null, badgePlacement = "slot" }: { title: string; css?: PageStyle; bg?: string; lead?: string | null; kicker?: string | KickerSpec | null; pageLayout?: string | null; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement }): string {
    const metrics = this.theme.metrics;
    const t = pageLayoutOf(this.layoutDefs, pageLayout, "page").title, tw = t.w!;
    const sid = this.slide({ pageLayout, background, bg, css });
    const dark = this.draft(sid).dark;
    const [head, accent, ink] = dark ? [TONES.dark![0], TONES.dark![1], WHITE] : [HEADING, ACCENT_TEXT, TEXT];
    const badgeRects = this.addBadges(sid, badges, badgePlacement);
    const titleBox: Rect = [t.x - INSET, snap(t.y + TITLE_GAP), tw + 2 * INSET, 0.5];
    if (badgePlacement === "corner") {
      const hit = badgeRects.findIndex((r) => rectCross(r, titleBox));
      if (hit >= 0) this.warn(`Top-right badges (${this.at ? `${this.at}.badges[${hit}]` : `badges[${hit}]`}) overlap the title. Increase title.y in the layout or remove the badges.`, this.at ? `${this.at}.badges[${hit}]` : null, undefined, this.pageAt("badges", hit));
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
      if (badgeHit >= 0) this.warn(`The top-left kicker tab overlaps the top-right badges (${this.at ? `${this.at}.badges[${badgeHit}]` : `badges[${badgeHit}]`}). Shorten the kicker or badges.`, this.at ? `${this.at}.kicker` : null, undefined, this.pageAt("kicker"));
      if (rectCross(boxes.all, titleBox)) this.warn("The top-left kicker tab overlaps the title. Increase title.y in the layout or set kicker.placement to title.", this.at ? `${this.at}.kicker` : null, undefined, this.pageAt("kicker"));
    } else if (kicker) {
      const obj = typeof kicker === "object";
      const text = obj ? (kicker.num ? `${kicker.num} ${kicker.text!}` : kicker.text!) : kicker;
      const field = obj ? "kicker.text" : "kicker";
      const left = badgeRects.find((r) => rectCross(r, [t.x - INSET, t.y, tw + 2 * INSET, 0.26]))?.[0] ?? null;
      const kw = left === null ? tw + 2 * INSET : Math.min(tw + 2 * INSET, left - BADGE_CLEAR - (t.x - INSET));
      if (left !== null && (kw <= 2 * INSET || estLines(text, kw - 2 * INSET, 11, false, true, metrics) > 1))
        this.warn(`Kicker "${text}" may wrap before the top-right badges (${Math.max(kw - 2 * INSET, 0).toFixed(2)} in available). Shorten it or use fewer badges.`, this.at ? `${this.at}.${field}` : null, undefined, obj ? this.pageAt("kicker", "text") : this.pageAt("kicker"));
      this.fieldText(sid, field, { x: t.x - INSET, y: t.y, w: Math.max(kw, 2 * INSET + 0.1), h: 0.26, parts: text, size: 11, color: accent, bold: true });
    }
    this.headerText(sid, "title", css?.title, { x: titleBox[0], y: titleBox[1], w: titleBox[2], h: titleBox[3], parts: title, size: 24, color: head, bold: true }, 18);
    if (lead) this.headerText(sid, "lead", css?.lead, { x: t.x - INSET, y: snap(t.y + LEAD_AT), w: tw + 2 * INSET, h: 0.34, parts: lead, size: 12, ...(dark ? { color: ink } : {}) });
    return sid;
  }

  // kicker を省いた表紙は "" と同じ（空の文字は枠を組まない）
  cover({ title, css, kicker = "", sub = null, speaker, variant = 1, background = null, badges = null, badgePlacement = "slot" }: { title: string; css?: PageStyle; kicker?: string; sub?: string | null; speaker?: Author; variant?: number; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement }): string {
    const [s, tw, [head, accent, , foot], l] = this.variant("cover", variant, background, css);
    this.addBadges(s, badges, badgePlacement);
    const t = l.title, ty = snap(t.y + COVER_TITLE_GAP);
    this.fieldText(s, "kicker", { x: t.x - INSET, y: t.y, w: tw, h: 0.3, parts: kicker, size: 11, color: accent, bold: true });
    const lines = title.split("\n").length;
    this.headerText(s, "title", css?.title, { x: t.x - INSET, y: ty, w: tw, h: 0.62 * lines, parts: title, size: 34, color: head, bold: true, spacing: 110 });
    if (sub) this.fieldText(s, "sub", { x: t.x - INSET, y: ty + 0.62 * lines + 0.23, w: tw, h: 0.4, parts: sub, size: 13, color: accent, bold: true });
    const at = (b: Block, field: "company" | "speaker") => ({ x: b.x - INSET, y: b.y, w: blockWidth(b, tw, `cover ${field}`, field) });
    const { name, role, company } = speaker ?? this.theme.author;
    if (name || role) {
      const parts: Parts = name && role ? [[name, { bold: true }], [`   ${role}`, { size: 11, color: foot }]] : name || role!;
      const field = name && role ? "speaker" : name ? "speaker.name" : "speaker.role";
      this.fieldText(s, speaker && field, { ...at(l.speaker!, "speaker"), h: 0.3, parts, size: 12, color: head });
    }
    if (company) this.fieldText(s, speaker && "speaker.company", { ...at(l.company!, "company"), h: 0.3, parts: company, size: 11, color: foot });
    return s;
  }

  divider({ num, title, css, sub = null, variant = 1, background = null, badges = null, badgePlacement = "slot" }: { num: string; title: string; css?: PageStyle; sub?: string | null; variant?: number; background?: Background | null; badges?: Badge[] | null; badgePlacement?: BadgePlacement }): string {
    const [s, tw, [head, accent, decor], l] = this.variant("section", variant, background, css);
    this.addBadges(s, badges, badgePlacement);
    const t = l.title;
    this.fieldText(s, "num", { x: t.x - INSET, y: t.y, w: tw, h: 1.4, parts: num, size: 88, color: decor, bold: true });
    this.headerText(s, "title", css?.title, { x: t.x - INSET, y: snap(t.y + SECTION_TITLE_GAP), w: tw, h: 0.6, parts: title, size: 30, color: head, bold: true });
    if (sub) this.fieldText(s, "sub", { x: t.x - INSET, y: snap(t.y + SECTION_SUB_GAP), w: tw, h: 0.4, parts: sub, size: 12.5, color: accent, bold: true });
    return s;
  }

  // ---- プリミティブ ----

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
    if (!/^(出典|Sources?)[：:]/.test((typeof ps[0] === "string" ? ps[0] : ps[0]![0]))) ps.unshift(this.theme.sourceHead);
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

      d.nodes = fitTextFrames(d.nodes);
      d.overlayNodes = fitTextFrames(d.overlayNodes);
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
        ...(d.footerStyles && { footerStyles: d.footerStyles }),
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

    const diagnostics = this.diagnostics();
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
