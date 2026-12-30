import { FONT, TEXT, WHITE } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import { type SourceOrigin } from "@kumu/core/origin";
import { sum } from "@kumu/core/py";
import { type GroupNode, type IconNode, type ImageNode, type LineNode, type RectPt, type ResolvedColor, type SceneDiagnostic, type SceneNode, type ShapeNode, type TableBorder, type TableCellNode, type TableNode, type TextLink, type TextNode, type TextParagraph, type TextRun } from "@kumu/core/scene";
import { emWidth, estLines, phraseParts, wrapLines, type Part } from "@kumu/core/text";
import { ALIGN, CARD_EDGE_W, CARD_EDGES, CORNERS, EMPH_PT, INSET, NUM, SHAPES, SITE, TERM_BAR, TERM_GAP, TERM_LIGHTS, VALIGN } from "./constants.ts";
import { CARD, HEADING, NAMED, INVERSE, PANEL, ACCENT, INVERSE_ACCENT, RULE, SLOTS, MUTED, ON_INVERSE_MUTED } from "@kumu/elements/palette";
import { NUM_SHAPES } from "@kumu/elements/spec/vocabulary";
import { rejectReactIcon } from "@kumu/elements/icons";
import { allBold, cardH, cardTextFrames, cellParts, numW, specPlain, tableH, textEnvelope, textFrame } from "../measure.ts";
import { tableGrid, type Cell } from "@kumu/elements/spec/table";
import { defaultFs, type VirtualFS } from "@kumu/core/fs";
import { type ArrowOptions, type BoxOptions, type CardOptions, type CodeOptions, type IconOptions, type ImageOptions, type LabelOptions, type NumOptions, type TableOptions, type TextOptions } from "../spec/draw.ts";
import { type Rect } from "../spec/geometry.ts";
import { imageRatio } from "../spec/image-meta.ts";
import { fixed, hexOf, markInk, type Dict } from "@kumu/elements/theme";


const IN_PT = 72;

const truthy = (v: unknown): boolean => !(v === null || v === undefined || v === false || v === 0 || v === "" || (Array.isArray(v) && v.length === 0));
const runText = (p: Part): string => (typeof p === "string" ? p : p[0]);
const runSt = (p: Part): Dict => (typeof p === "string" ? {} : (p[1] as Dict));

/** コンパイル後に点検・Google エンコードが読む情報（ID は論理 ID のまま）。 */
export type TextSource = {
  readonly text?: readonly TextParagraph[];
  readonly cells?: readonly Pick<TableCellNode<"estimated">, "row" | "col" | "paragraphs">[];
};

import type { PageDraft } from "./scene-builder.ts";
import { createThemeContext, type ThemeContext } from "../theme.ts";

export type ElementBuilderOptions = { theme?: ThemeContext; fs?: VirtualFS; radius?: number; logWarnings?: boolean };

/** 描画命令をレイヤーごとに SceneNode に変換する。ページ・ノードの配置は呼び出し側で決める。 */
export class ElementBuilder {
  readonly theme: ThemeContext;
  readonly fs: VirtualFS;
  readonly radius: number;
  textBounds: Record<string, Rect[]> = {};
  at: string | null = null;
  currentOrigin?: SourceOrigin;
  anchor: string | null = null;

  warnings: string[] = [];
  warningSources: { page: number; message: string; where: string | null; origin?: SourceOrigin }[] = [];
  private logWarnings: boolean;
  private seq = new Map<string, number>();
  private tableIds = new Set<string>();

  protected readonly layers = new Map<string, PageDraft>();

  constructor(o: ElementBuilderOptions = {}) {
    this.theme = o.theme ?? createThemeContext();
    this.fs = o.fs ?? defaultFs;
    this.radius = o.radius ?? this.theme.radius;
    this.logWarnings = o.logWarnings ?? true;
  }

  /** 論理ノードの ID → 組んだ部品の場所（lint の locate が引く） */
  readonly nodeLocs = new Map<string, string>();
  readonly textSources = new Map<string, TextSource>();
  /** code の文字の枠の論理ノード ID */
  readonly codeIds: string[] = [];

  protected nextId(sid: string): string {
    const n = (this.seq.get(sid) ?? 0) + 1;
    this.seq.set(sid, n);
    return `${sid}_${n}`;
  }

  protected resolveColor(c: string, alpha?: number): ResolvedColor {
    const k = c in this.theme.named ? this.theme.named[c]! : fixed(NAMED[c] ?? c, this.theme);
    const hex = hexOf(c, this.theme).toUpperCase();
    return {
      ...((SLOTS as readonly string[]).includes(k) ? { role: k } : {}),
      hex,
      ...(alpha !== undefined && alpha < 1 ? { alpha } : {}),
    };
  }

  protected draft(sid: string): PageDraft {
    const d = this.layers.get(sid);
    if (!d) throw new KumuError(`Unknown drawing target ID: ${sid}`);
    return d;
  }

  warn(msg: string, where: string | null = this.at, page = this.layers.size, origin: SourceOrigin | undefined = this.currentOrigin): void {
    this.warningSources.push({ page, message: msg, where, ...(origin ? { origin } : {}) });
    const full = `[p${page}] ${msg}`;
    this.warnings.push(full);
    if (this.logWarnings) console.error("Warning:", full);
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
    if (kids.some((k) => this.tableIds.has(k.id))) throw new KumuError("Tables cannot be grouped");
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

  private makeBgShape(sid: string, o: BoxOptions): { node: ShapeNode; singleId: string | null } {
    const { x, y, w, h, fill = null, line = null, radius = this.radius, dash = false, alt = null, title = null } = o;
    const weight = o.weight || (line === ACCENT ? EMPH_PT : 0.75);
    const kind = o.kind || (fill ? "ROUND_RECTANGLE" : "RECTANGLE");
    const rect: RectPt = { x: x * IN_PT, y: y * IN_PT, w: w * IN_PT, h: h * IN_PT };
    const fillCol = fill ? this.resolveColor(fill) : undefined;
    const stroke = line ? { color: this.resolveColor(line), width: weight, ...(dash ? { dash: "DASH" as const } : {}) } : undefined;
    const custom = kind === "ROUND_RECTANGLE" && radius !== null; // 半径を決めた角丸（Google 規定の角丸でない）
    if (custom && (!Number.isFinite(radius) || radius < 0 || w <= 0 || h <= 0)) throw new KumuError("Use a finite nonnegative corner radius and positive width and height.");
    const synthRound = custom && Math.min(radius, w / 2, h / 2) > 0 && !!(fill || line);
    if (synthRound && (alt || title)) throw new KumuError("alt and title require a single shape (a rectangle or the default Google rounded rectangle)");
    const id = this.nextId(sid);
    const node: ShapeNode = {
      kind: "shape",
      id,
      rect,
      shapeType: custom && !synthRound ? "RECTANGLE" : kind,
      ...(synthRound ? { cornerRadius: Math.min(radius, w / 2, h / 2) * IN_PT } : {}),
      ...(synthRound && o.accentBar ? { accentBar: o.accentBar } : {}),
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
    if (inset && (o.alt || o.title)) throw new KumuError("alt and title require a single shape (a rectangle or the default Google rounded rectangle)");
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
            this.warn(`Manually broken line may overflow: "${ln}" (${((emWidth(ln, mono, b, undefined, metrics) * sz) / 72).toFixed(2)} in > ${avail.toFixed(2)} in)`, this.at, [...this.layers.keys()].indexOf(sid) + 1);
          }
      }
      for (const ln of full.split(/[\n\v]/)) {
        const [n, last] = wrapLines(ln, avail, size, mono, allBold(parts, bold), true, metrics);
        if (n > 1 && last <= 2 && !over.has(ln)) this.warn(`Last wrapped line may contain only one or two characters: "${ln}" (${n} lines. Rephrase or use <br> to set line breaks.)`, this.at, [...this.layers.keys()].indexOf(sid) + 1);
      }
    }
    if (spacing === null) spacing = estLines(full.replace(/^\n+|\n+$/g, ""), avail, size, mono, allBold(parts, bold), metrics) > 1 ? 125 : 100;
    const authoredParts = parts;
    if (!o.fitHeader) parts = phraseParts(parts, avail, size, bold, mono, metrics) as Part[];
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
      ...(o.fitHeader ? { fitHeader: true } : {}),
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
    if (!(size in NUM)) throw new KumuError(`Invalid number size '${size}'. Choose from ${Object.keys(NUM).join(", ")}.`);
    if (!(NUM_SHAPES as readonly string[]).includes(shape)) throw new KumuError(`Invalid number shape '${shape}'. Choose from ${NUM_SHAPES.join(", ")}.`);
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
    if (!(CORNERS as readonly string[]).includes(corner)) throw new KumuError(`Invalid card corner '${corner}'. Choose from ${CORNERS.join(", ")}.`);
    if (edge !== null && !(CARD_EDGES as readonly string[]).includes(edge)) throw new KumuError(`Invalid card edge '${edge}'. Choose from ${CARD_EDGES.join(", ")}.`);
    if (edge !== null && corner === "pill") throw new KumuError("Cards with an edge require square or round corners.");
    if (h === null) {
      if (!(truthy(head) || truthy(body) || truthy(items))) throw new KumuError("Specify h for cards with custom content.");
      h = cardH(w, { head, body, items, step, bullets, size, hs: head_size }, this.theme.metrics);
    }
    const m = this.mark(sid);
    const radius = corner === "pill" ? Math.min(w, h) / 2 : o.radius ?? this.radius;
    const accentBar = edge && corner === "round" && radius > 0
      ? { left: edge === "left", width: CARD_EDGE_W * IN_PT, color: this.resolveColor(edge_color) } : undefined;
    const a = this.box(sid, { x, y, w, h, fill, line, kind: ({ square: "RECTANGLE", pill: "ROUND_RECTANGLE" } as Record<string, string>)[corner] ?? null, radius, accentBar });
    if (edge !== null && !accentBar) this.box(sid, { x, y, w: edge === "left" ? Math.min(CARD_EDGE_W, w) : w, h: edge === "top" ? Math.min(CARD_EDGE_W, h) : h, fill: edge_color, kind: "RECTANGLE" });
    for (const frame of cardTextFrames({ x, y, w, h, head, body, items, step, bullets, size, hs: head_size }, this.theme.metrics))
      this.text(sid, o.ink ? { ...frame, color: o.ink } as TextOptions : frame as TextOptions);
    this.groupSince(sid, m, "card");
    this.anchor = a;
    return y + h;
  }

  table(sid: string, o: TableOptions): number {
    const { x, y, widths, rows, size = 11, row_h = 0.36, header = true, first_col = true, zebra = true, align = null, mono_cols = [], fills = [], vlines = null, valign = "middle", borders = "rows" } = o;
    const nr = rows.length, nc = widths.length, nh = Number(header);
    const grid = tableGrid(rows, nc, true);
    const hs: number[] = Array.isArray(row_h) ? [...row_h] : rows.map(() => row_h);
    if (hs.length !== nr) throw new KumuError(`Got ${hs.length} row_h values for ${nr} rows`);
    if (!["rows", "grid", "none"].includes(borders)) throw new KumuError(`Invalid table border '${borders}'. Choose rows, grid or none.`);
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
        if (ln && estLines(ln, avail, size, mono, head || first, metrics) > 1) this.warn(`Table cell text may wrap: "${ln}" (column width ${(avail + 2 * INSET).toFixed(2)} in)`);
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
    if (bent && !link) throw new KumuError("Bent arrows require both ends to connect to shapes");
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
    if (src.startsWith("http") && /\.svg($|[?#])/i.test(src)) throw new KumuError(`The Slides API cannot read SVG URLs: ${src}`);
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
    const colorHex = (o.color && /^[0-9A-Fa-f]{6}$/.test(o.color) ? o.color : hexOf(o.color ?? TEXT, this.theme)).toUpperCase();
    if (!/^[0-9A-Fa-f]{6}$/.test(colorHex)) throw new KumuError(`Use a color role or a six-digit hex color for icons. Got '${colorHex}' for ${name}.`);
    if (!name.includes(":")) rejectReactIcon(name);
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


  diagnostics(): SceneDiagnostic[] {
    return this.warningSources.map((w) => ({
      rule: "build/warning",
      layer: "json",
      severity: "warn",
      page: w.page,
      message: w.message,
      ...(w.where ? { where: w.where } : {}),
      ...(w.origin ? { origin: w.origin } : {}),
    }));

  }
}
