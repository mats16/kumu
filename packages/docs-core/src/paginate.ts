// フロー文書を、行と改ページが確定した SceneDeck にする。描画と Google API は呼ばない。
import { footerText } from "./format.ts";
import { KumuError } from "@kumu/core/errors";
import { FONT_VERTICAL } from "@kumu/core/fonts.gen";
import { Faces, layoutParagraphs, SCENE_FORMAT, type Glyphs, type SceneDeck, type SceneNode, type ScenePage, type TableNode, type TextNode, type TextParagraph, type TextRun } from "@kumu/core/scene";
import { paragraphStyle, type DocBlock, type DocumentIR, type Run } from "./doc.ts";
import type { ImageSizes } from "./images.ts";
import { CODE_LS, CODE_PT, COVER_PT, SMALL_PT, TIGHT, type Style } from "./theme.ts";

const mm = (n: number) => n * 72 / 25.4;
const color = (hex: string) => ({ hex });
export const DOC_TEXT_LAYOUT = { lineHeight: ({ big, asc, desc, sp }: { big: number; asc: number; desc: number; sp: number }) => big * (asc + desc) * 1.3 * sp };
/** オフライン lint の見積もりにも、埋め込み済みの書体メトリクスを使う。 */
export function documentGlyphs(): Glyphs {
  const faces = new Faces([]);
  return { glyph: (c, f, w) => faces.glyph(c, f, w), kern: () => 0, vertical: (f) => FONT_VERTICAL[f] ?? [1.16, 0.288] };
}

type Node = SceneNode<"resolved">;
type Unit = { nodes: Node[]; height: number; above: number; below: number; keep?: boolean; text?: TextNode<"resolved">; decorate?: (text: TextNode<"resolved">) => Node[]; table?: TableNode<"resolved">; cover?: boolean; pageBreak?: boolean };
const move = (n: Node, x: number, y: number): Node => n.kind === "line" ? { ...n, x1: n.x1 + x, x2: n.x2 + x, y1: n.y1 + y, y2: n.y2 + y } : n.kind === "group" ? { ...n, children: n.children.map((c) => move(c, x, y)) } : { ...n, rect: { ...n.rect, x: n.rect.x + x, y: n.rect.y + y } };

export function paginateDocument(doc: DocumentIR, glyphs: Glyphs = documentGlyphs(), imageSizes: ImageSizes = new Map(), options: { copyright?: string } = {}): SceneDeck<"resolved"> {
  const t = doc.theme, w = mm(t.page[0]), h = mm(t.page[1]), x = mm(t.marginLr), top = mm(t.marginTb), width = w - x * 2, bottom = h - top, available = bottom - top;
  if (width <= 10 || available <= 10) throw new KumuError("Margins exceed page size. Check page and margins in the theme.");
  let serial = 0;
  const id = (kind: string) => `${kind}_${++serial}`;
  const styled = (rs: readonly Run[], style: Style): TextRun[] => rs.flatMap(([text, st]) => (st.code ? text.match(/[ -~]+|[^ -~]+/gu) ?? [] : [text]).map((s) => ({ text: s, fontFamily: st.code && /^[ -~]+$/.test(s) ? t.mono : t.font, fontSize: st.code && /^[ -~]+$/.test(s) ? Math.min(style[0], CODE_PT) : style[0], bold: st.bold || style[1], color: color(st.red ? t.red : style[2]), ...(st.link ? { link: st.link } : {}) })));
  const textUnit = (b: DocBlock, rs: readonly Run[], style: Style, extra: Partial<TextParagraph> = {}, inset = 0): Unit => {
    const p: TextParagraph = { runs: styled(rs, style), align: "START", lineSpacing: style[5], ...extra };
    const layout = layoutParagraphs(glyphs, [p], width - inset * 2, false, DOC_TEXT_LAYOUT);
    const text: TextNode<"resolved"> = { kind: "text", id: id(b.kind), rect: { x: inset, y: 0, w: width - inset * 2, h: layout.height }, insetX: 0, insetY: 0, valign: "TOP", paragraphs: [p], lines: layout.lines, textHeight: layout.height, origin: b.origin,
      ...(b.kind === "heading" ? { headingLevel: b.level } : {}) };
    return { nodes: [text], text, height: layout.height, above: style[3], below: style[4] };
  };
  const captionStyle: Style = [SMALL_PT, false, t.sub, 6, 6, TIGHT];
  const picture = (b: DocBlock, src: string, imageWidth: number): Node => {
    const size = imageSizes.get(src), height = imageWidth * (size ? size.h / size.w : 9 / 16), rect = { x: (width - imageWidth) / 2, y: 0, w: imageWidth, h: height };
    return size ? { kind: "image", id: id("image"), rect, ref: /^https?:\/\//.test(src) || /^(?:[\\/]|[A-Za-z]:[\\/])/.test(src) ? src : `${doc.base.replace(/[\\/]$/, "")}/${src}`, aspectRatio: size.w / size.h, fit: "contain", origin: b.origin } : { kind: "shape", id: id("missing_image"), rect, shapeType: "RECTANGLE", fill: color(t.panel), stroke: { width: 0.75, color: color(t.rule) }, alt: `Could not fetch image: ${src}`, origin: b.origin };
  };
  const units: Unit[] = [];
  let previousList: boolean | undefined, major = 0, minor = 0;
  for (const b of doc.blocks) {
    if (b.kind !== "list") previousList = undefined;
    if ("runs" in b) {
      const style: Style = b.kind === "citation" ? [SMALL_PT, false, t.sub, 0, 10, TIGHT] : b.kind === "quote" ? [t.styles.NORMAL_TEXT[0], false, t.sub, ...t.styles.NORMAL_TEXT.slice(3)] as Style : t.styles[paragraphStyle(b)];
      const u = textUnit(b, b.runs, style, b.kind === "quote" ? { indentStart: 11, indentFirstLine: 11 } : {});
      u.keep = ["heading", "title", "subtitle"].includes(b.kind) || (b.kind === "paragraph" && b.keepWithNext);
      if (b.kind === "quote") {
        u.decorate = (text) => [{ kind: "line", id: text.id + "_rule", x1: 1.5, x2: 1.5, y1: 0, y2: text.rect.h, category: "STRAIGHT", color: color(t.rule), width: 3, origin: b.origin }, text];
        u.nodes = u.decorate(u.text!);
      }
      units.push(u);
    } else if (b.kind === "list") {
      if (previousList !== b.ordered) { major = 0; minor = 0; }
      previousList = b.ordered;
      b.items.forEach((item, i) => {
        if (item.level === 1) { major++; minor = 0; } else minor++;
        const label = b.ordered ? item.level === 1 ? `${major}.` : `${String.fromCharCode(97 + (minor - 1) % 26)}.` : item.level === 1 ? "•" : "◦";
        const style: Style = [...t.styles.NORMAL_TEXT];
        if (i < b.items.length - 1) style[4] = 3;
        units.push(textUnit(b, item.runs, style, { bulletLabel: label, indentStart: item.level * 36, indentFirstLine: item.level * 36 - 9 }));
      });
    } else if (b.kind === "code") {
      const u = textUnit(b, [[b.text.replaceAll("\n", "\v"), { code: true }]], [CODE_PT, false, t.text, 10, 14, CODE_LS], {}, 6.75);
      u.decorate = (text) => [{ kind: "shape", id: text.id + "_panel", rect: { x: 0, y: 0, w: width, h: text.rect.h + 13.5 }, shapeType: "RECTANGLE", fill: color(t.panel), origin: b.origin }, { ...text, rect: { ...text.rect, y: 6.75 } }];
      u.nodes = u.decorate(u.text!); u.height += 13.5;
      units.push(u);
    } else if (b.kind === "image") {
      const node = picture(b, b.src, mm(b.widthMm));
      const u: Unit = { nodes: [node], height: "rect" in node ? node.rect.h : 0, above: 6, below: 6 };
      if (b.caption) {
        const caption = textUnit(b, [[b.caption, {}]], [SMALL_PT, false, t.sub, 0, 12, TIGHT], { align: "CENTER" });
        u.nodes.push(...caption.nodes.map((n) => move(n, 0, u.height + 6)));
        u.height += 6 + caption.height; u.below = 12;
      }
      units.push(u);
    } else if (b.kind === "table" && b.rows.length) {
      const cols = b.rows[0]!.length, colWidths = b.widths ? b.widths.map(mm) : Array.from({ length: cols }, () => width / cols);
      const rowHeights = b.rows.map(() => 0);
      const cells = b.rows.flatMap((row, r) => row.map((rs, c) => {
        const p: TextParagraph = { runs: styled(rs, [SMALL_PT, r === 0, r === 0 ? t.tableHead[1] : t.text, 0, 0, TIGHT]), align: "START", lineSpacing: TIGHT };
        const layout = layoutParagraphs(glyphs, [p], Math.max(1, colWidths[c]! - 10), false, DOC_TEXT_LAYOUT);
        rowHeights[r] = Math.max(rowHeights[r]!, layout.height + 10);
        return { row: r, col: c, rowSpan: 1, colSpan: 1, valign: "TOP" as const, paragraphs: [p], lines: layout.lines, textHeight: layout.height, ...(r === 0 ? { fill: color(t.tableHead[0]) } : {}) };
      }));
      const height = rowHeights.reduce((a, n) => a + n, 0);
      const table: TableNode<"resolved"> = { kind: "table", id: id("table"), rect: { x: 0, y: 0, w: width, h: height }, colWidths, rowHeights, minRowHeights: rowHeights, cellPadX: 5, cellPadY: 5, borderMode: "grid", borderColor: color(t.rule), headerRows: 1, cells, origin: b.origin };
      if (b.caption) { const cap = textUnit(b, [[b.caption, {}]], captionStyle, { align: "CENTER" }); cap.keep = true; units.push(cap); }
      units.push({ nodes: [table], table, height, above: 0, below: 6 });
    } else if (b.kind === "cover") {
      const nodes: Node[] = []; let cy = 120;
      for (const line of b.lines) { const u = textUnit(b, [[line, {}]], [COVER_PT, true, t.head, 0, 8, t.styles.TITLE[5]], { align: "CENTER" }); nodes.push(...u.nodes.map((n) => move(n, 0, cy))); cy += u.height + 8; }
      cy += 90;
      const logo = b.logo ? picture(b, b.logo, mm(70)) : null, logoHeight = logo && "rect" in logo ? logo.rect.h : 0;
      if (b.left) {
        const u = textUnit(b, [[b.left, {}]], [20, false, t.text, 0, 0, 100], { align: b.logo ? "START" : "CENTER" });
        if (logo) { const txt = u.text!; const laid = layoutParagraphs(glyphs, txt.paragraphs, Math.max(1, width - mm(70) - 16), false, DOC_TEXT_LAYOUT); u.nodes = [{ ...txt, rect: { ...txt.rect, w: Math.max(1, width - mm(70) - 16), h: laid.height }, lines: laid.lines, textHeight: laid.height }]; }
        nodes.push(...u.nodes.map((n) => move(n, 0, cy + Math.max(0, logoHeight - u.height))));
      }
      if (logo && "rect" in logo) nodes.push({ ...logo, rect: { ...logo.rect, x: b.left ? width - mm(70) : logo.rect.x, y: cy } });
      units.push({ nodes, height: cy + Math.max(logoHeight, 30), above: 0, below: 0, cover: true });
    } else if (b.kind === "pageBreak") units.push({ nodes: [], height: 0, above: 0, below: 0, pageBreak: true });
  }
  const pages: { nodes: Node[]; footer: boolean; explicitBreak?: boolean }[] = [{ nodes: [], footer: true }];
  let y = top, below = 0;
  const current = () => pages[pages.length - 1]!;
  const nextPage = () => { pages.push({ nodes: [], footer: true }); y = top; below = 0; };
  const gap = (above: number) => current().nodes.length ? Math.max(below, above) : 0;
  const minimum = (u: Unit) => u.table ? u.table.rowHeights.slice(0, 2).reduce((a, n) => a + n, 0) : Math.min(u.height, available);
  const put = (nodes: Node[], height: number, above: number, after: number) => { y += gap(above); current().nodes.push(...nodes.map((n) => move(n, x, y))); y += height; below = after; };
  for (const [index, u] of units.entries()) {
    if (u.pageBreak) { current().explicitBreak = true; nextPage(); continue; }
    if (u.cover) { if (current().nodes.length) nextPage(); current().footer = false; put(u.nodes, u.height, 0, 0); continue; }
    let need = minimum(u), last = u;
    for (let j = index + 1; last.keep && units[j] && !units[j]!.pageBreak; j++) { const n = units[j]!; need += Math.max(last.below, n.above) + minimum(n); last = n; }
    if (current().nodes.length && y + gap(u.above) + Math.min(need, available) > bottom + 0.01) nextPage();
    if (u.table) {
      const table = u.table; let row = table.rowHeights.length === 1 ? 0 : 1;
      do {
        const indices = row === 0 ? [row++] : [0, row++];
        let height = indices.reduce((a, r) => a + table.rowHeights[r]!, 0);
        while (row < table.rowHeights.length && y + gap(u.above) + height + table.rowHeights[row]! <= bottom + 0.01) { height += table.rowHeights[row]!; indices.push(row++); }
        const fragment: TableNode<"resolved"> = { ...table, id: table.id + `_r${indices[1] ?? 0}`, rect: { ...table.rect, h: height }, horizontalBorders: Array.from({ length: indices.length + 1 }, () => Array.from({ length: table.colWidths.length }, () => ({ color: color(t.rule), width: 0.75 }))), verticalBorders: indices.map(() => Array.from({ length: table.colWidths.length + 1 }, () => ({ color: color(t.rule), width: 0.75 }))), rowHeights: indices.map((r) => table.rowHeights[r]!), minRowHeights: indices.map((r) => table.rowHeights[r]!), cells: indices.flatMap((r, i) => table.cells.filter((c) => c.row === r).map((c) => ({ ...c, row: i }))) };
        put([fragment], height, u.above, u.below);
        if (row < table.rowHeights.length) nextPage();
      } while (row < table.rowHeights.length);
    } else if (u.text && u.height > available) {
      const text = u.text, pad = u.height - (text.textHeight ?? 0); let line = 0;
      while (line < text.lines.length) {
        const start = line, offset = text.lines[start]!.top; let height = 0;
        while (line < text.lines.length && (line === start || y + gap(start ? 0 : u.above) + height + text.lines[line]!.height + pad <= bottom + 0.01)) height += text.lines[line++]!.height;
        const part: TextNode<"resolved"> = { ...text, headingLevel: start ? undefined : text.headingLevel, id: text.id + `_l${start}`, rect: { ...text.rect, h: height }, textHeight: height, lines: text.lines.slice(start, line).map((l) => ({ ...l, top: l.top - offset, base: l.base - offset })) };
        put(u.decorate ? u.decorate(part) : [part], height + pad, start ? 0 : u.above, line === text.lines.length ? u.below : 0);
        if (line < text.lines.length) nextPage();
      }
    } else put(u.nodes, u.height, u.above, u.below);
  }
  return { format: SCENE_FORMAT, title: doc.name, pageSize: { w, h }, themeName: doc.themeName, font: t.font, mono: t.mono, cornerRadius: 0, copyright: options.copyright ? footerText(doc.name, options.copyright) : "", footerCopyright: { x: x - 6.79, y: h - top + 12, w: width + 13.58, h: 26 }, pageNumbers: false, composer: "", textLayout: "resolved", diagnostics: [], pages: pages.map(({ explicitBreak, ...p }, i): ScenePage<"resolved"> => ({ ...p, id: `p${i + 1}`, pageLayout: p.footer ? explicitBreak ? "document-break" : "document" : "cover", notes: "", footColor: color(t.sub) })) };
}
