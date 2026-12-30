// ノード内の座標は pt。明示幅がなければ、カードは一度組んだ行の幅に合わせる。
import type { CanvasGraphic, CanvasItem, CanvasText } from "@kumu/core/canvas";
import { KumuError } from "@kumu/core/errors";
import type { VirtualFS } from "@kumu/core/fs";
import { imageSize } from "@kumu/core/image";
import { getOrigin, setOrigin } from "@kumu/core/origin";
import type { SceneDiagnostic } from "@kumu/core/scene";
import { expandBody, resolveComposer, type BuiltinElement } from "@kumu/elements/composer";
import type { ElementOptions } from "@kumu/elements/options";
import { BOX_SHAPES, NO_H, NO_SIZE } from "@kumu/elements/spec/vocabulary";
import { onGround } from "@kumu/elements/palette";
import { rejectReactIcon } from "@kumu/elements/icons";
import { checkNoEmphasis } from "@kumu/elements/spec/md";
import { has, isDict, SPEC_EL, specCheck, type FieldMap, type Obj } from "@kumu/elements/spec/schema";
import type { ElementOf, SpecElement } from "@kumu/elements/spec/types";
import { barsItems, cardItems, cardMark, checkElementBadge, checkStat, resolveCodeSource } from "@kumu/elements/spec/validate";
import type { ElementTheme } from "@kumu/elements/theme";
import { CANVAS_ELEMENTS } from "./schema.ts";
import { barsBlock, ganttBlock, tableBlock, type Block } from "./data-nodes.ts";
import { canvasText, textWidth } from "./text.ts";

type NodeOptions = Pick<ElementOptions, "assetsDirs" | "composer" | "onReference"> & { theme: ElementTheme; fs: VirtualFS; base: string };
const PT = 72;

function position(block: Block, x: number, y: number): CanvasGraphic {
  return { kind: "group", transform: [1, 0, 0, 1, x, y], children: block.nodes };
}

function rowWidths(row: ElementOf<"row">, free: number, loc: string): number[] {
  if (row.itemRatios) {
    if (row.itemRatios.length !== row.items.length) throw new KumuError(`${loc}: provide one itemRatios value per item in items`);
    const sum = row.itemRatios.reduce((a, b) => a + b, 0);
    return row.itemRatios.map((ratio) => free * ratio / sum);
  }
  const widths = row.items.map((item) => isDict(item) && "w" in item && typeof item.w === "number" ? item.w * PT : 0);
  const flexible = widths.filter((w) => !w).length;
  const rest = free - widths.reduce((a, b) => a + b, 0);
  if (rest < -1e-6 || (flexible && rest <= 0)) throw new KumuError(`${loc}: elements do not fit in the row. Increase the row's w or reduce gap`);
  return widths.map((w) => w || rest / flexible);
}

export function createNodeCompiler(options: NodeOptions, diagnostics: SceneDiagnostic[]) {
  const { theme, fs, base } = options, composer = resolveComposer(options.composer);
  const typography = canvasText(theme, diagnostics);
  const { color, text } = typography;
  const radius = (shape?: string) => shape === "rectangle" ? 0 : theme.radius * PT;
  const boxRadius = (shape: string | undefined, w: number, h: number) => shape === "pill" ? Math.min(w, h) / 2 : radius(shape);

  function source(src: string): string {
    options.onReference?.("image", base, src);
    if (/^https?:\/\//.test(src)) return src;
    const paths = src.startsWith("asset:") ? (options.assetsDirs ?? []).map((dir) => fs.resolve(base, dir, src.slice(6))) : [fs.resolve(base, src)];
    const file = paths.find((p) => fs.exists(p));
    if (!file) throw new KumuError(`Image not found: ${src}. Check the src path or assetsDirs`);
    return file;
  }

  function card(e: ElementOf<"card">, width: number, loc: string): Block {
    checkNoEmphasis(e.title ?? "", loc);
    if (e.numShape && e.num === undefined) throw new KumuError(`${loc}: numShape requires a card with num`);
    const mark = cardMark(e), pad = 12, side = mark ? 26 : 0;
    const fill = e.backgroundColor ?? "CARD";
    if (mark && width < 2 * pad + side) throw new KumuError(`${loc}: marker does not fit. Increase w`);
    const number = e.num === undefined ? undefined : text(e, String(e.num), width - 2 * pad - 4,
      { size: 12, plain: true, bold: true, color: "ON_INVERSE", align: "center" });
    if (number && number.lines.length > 1) throw new KumuError(`${loc}: num does not fit in the marker. Shorten the number or increase w`);
    const markWidth = number ? Math.max(side, textWidth(number) + 4) : side;
    const stacked = !!mark && e.align === "center";
    const offset = mark && !stacked ? markWidth + 9 : 0;
    const rows: CanvasText[] = [], available = width - 2 * pad - offset;
    const line = (value: string, bold = false, plain = false) => {
      rows.push(text(e, value, available, { size: bold ? e.titleFontSize ?? 16 : e.fontSize ?? 14, bold, plain, ground: fill, align: e.align }));
    };
    if (e.title) line(e.title, true, true);
    if (e.text) line(e.text);
    for (const [title, body] of e.items ?? []) { line(title, true, true); line(body); }
    if (!rows.length && !mark && !e.h) throw new KumuError(`${loc}: set title, text, items, a marker or h on the card`);
    const w = e.w || e.image || e.badge ? width : Math.min(width, 2 * pad + Math.max(markWidth, offset + Math.max(0, ...rows.map(textWidth)) + 1));
    const gap = 4, itemStart = Number(!!e.title) + Number(!!e.text);
    let bottom = stacked && rows.length ? side + 9 : 0;
    rows.forEach((row, i) => {
      row.rect.x = pad + offset;
      row.rect.w = Math.max(1, w - 2 * pad - offset);
      row.rect.y = bottom;
      bottom += row.rect.h + gap;
      if (e.itemPitch && (i - itemStart) % 2 === 1)
        bottom = Math.max(bottom, rows[i - 1]!.rect.y + e.itemPitch * PT);
    });
    const content = Math.max(side, bottom - gap), h = Math.max(content + 2 * pad, (e.h ?? 0) * PT);
    const top = e.valign === "middle" ? (h - content) / 2 : pad;
    for (const row of rows) row.rect.y += top;
    const stroke = e.borderColor ?? (fill === "CARD" ? "RULE" : undefined);
    const cornerRadius = boxRadius(e.shape ?? (e.accentBar ? "rectangle" : undefined), w, h);
    const accentBar = e.accentBar && e.shape === "round-rectangle" && cornerRadius > 0
      ? { left: e.accentBar.side === "left", width: 4, color: { hex: color(e.accentBar.color) } } : undefined;
    const nodes: CanvasGraphic[] = [{ kind: "shape", rect: { x: 0, y: 0, w, h }, fill: color(fill), stroke: stroke && color(stroke),
      cornerRadius: accentBar ? Math.min(cornerRadius, w / 2, h / 2) : cornerRadius, accentBar }, ...rows];
    if (e.accentBar && e.shape === "pill") {
      diagnostics.push({ rule: "build/warning", layer: "json", severity: "warn", page: 0, origin: getOrigin(e), message: `${loc}: accentBar cannot be drawn with shape: pill. Use rectangle or round-rectangle` });
    } else if (e.accentBar && !accentBar) {
      const left = e.accentBar.side === "left";
      nodes.push({ kind: "shape", rect: { x: 0, y: 0, w: left ? Math.min(4, w) : w, h: left ? h : Math.min(4, h) }, fill: color(e.accentBar.color) });
    }
    const rect = { x: stacked ? (w - markWidth) / 2 : pad, y: top, w: markWidth, h: side };
    if (e.icon) {
      if (!e.icon.includes(":")) rejectReactIcon(e.icon);
      nodes.push({ kind: "icon", name: e.icon, color: { hex: color(onGround(fill)[1]) }, rect });
    } else if (e.image) nodes.push({ kind: "image", ref: source(e.image), rect });
    else if (number) {
      number.rect = { ...rect, y: top + (side - number.rect.h) / 2, h: number.rect.h };
      nodes.push({ kind: "shape", rect, fill: color("INVERSE"), cornerRadius: e.numShape === "round-rectangle" ? 5 : side / 2 }, number);
    }
    return { w, h, nodes };
  }

  function withBadge(e: ElementOf<"card" | "image">, block: Block, loc: string): Block {
    if (e.badge === undefined) return block;
    checkElementBadge(e, loc);
    const badge = typeof e.badge === "string" ? { text: e.badge } : e.badge;
    const fill = badge.backgroundColor ?? "INVERSE";
    const t = text(e, badge.text, block.w - 12, { plain: true, size: 11, bold: true, color: onGround(fill)[0], align: "center" });
    if (t.lines.length > 1 || textWidth(t) + 12 > block.w) throw new KumuError(`${loc}: badge does not fit. Shorten its text or increase w`);
    const w = textWidth(t) + 12, h = t.rect.h + 6, x = Math.max(0, block.w - w - 8);
    t.rect = { x, y: 3, w, h: t.rect.h };
    return { w: block.w, h: block.h + h / 2, nodes: [position(block, 0, h / 2), { kind: "shape", rect: { x, y: 0, w, h }, fill: color(fill), cornerRadius: 4 }, t] };
  }

  function draw(value: unknown, available: number, loc: string): Block {
    if (!isDict(value) || !has(SPEC_EL, value.type)) throw new KumuError(`${loc}: unknown element. Use one of ${CANVAS_ELEMENTS.join(", ")} or a composer component`);
    const geo: FieldMap = { id: "string" };
    if (!NO_SIZE.some((k) => k === value.type)) geo.w = "positiveNumber";
    if (value.type === "tag") geo.w = "width";
    if (geo.w && !NO_H.some((k) => k === value.type)) geo.h = "positiveNumber";
    specCheck(value, SPEC_EL[value.type]!, loc, geo);
    const w = typeof value.w === "number" ? value.w * PT : available;
    if (value.type === "card" && value.items) cardItems(value as BuiltinElement<"card">, loc);
    if (value.type === "bars") barsItems(value as BuiltinElement<"bars">, loc);
    const e = value as SpecElement;
    switch (e.type) {
      case "card": return withBadge(e, card(e, w, loc), loc);
      case "table": return tableBlock(e, w, typography, loc);
      case "gantt": return ganttBlock(e, w, typography, loc, radius(e.shape));
      case "bars": return barsBlock(e, w, typography, loc);
      case "image": {
        const ref = source(e.src);
        const size = !e.h && !/^https?:/.test(ref) ? imageSize(fs.readBytes(ref), { allow: ["png", "jpeg", "gif", "svg", "webp"] }) : null;
        if (!e.h && !size) throw new KumuError(`${loc}: cannot determine the image aspect ratio. Specify h`);
        const h = e.h ? e.h * PT : w * size!.h / size!.w;
        const rect = { x: 0, y: 0, w, h };
        const nodes: CanvasGraphic[] = [{ kind: "image", rect, ref, alt: e.alt, fit: e.fit }];
        if (e.borderColor) nodes.push({ kind: "shape", rect, stroke: color(e.borderColor) });
        return withBadge(e, { w, h, nodes }, loc);
      }
      case "stat": {
        checkStat(e, loc);
        const fill = e.backgroundColor ?? "CARD", [ink, accent] = onGround(fill), width = Math.max(1, w - 24);
        const children = [text(e, [e.value, e.unit].filter((v) => v !== undefined).join(" "), width,
          { size: e.fontSize ?? 32, bold: true, plain: true, color: e.color ?? accent, align: e.align })];
        for (const s of [e.caption, e.subtitle]) if (s) children.push(text(e, s, width, { plain: true, size: 12, bold: s === e.caption, color: ink, align: e.align }));
        let y = 12;
        for (const row of children) { row.rect.x = 12; row.rect.y = y; y += row.rect.h + 4; }
        const h = Math.max(y + 8, (e.h ?? 0) * PT);
        return { w, h, nodes: [{ kind: "shape", rect: { x: 0, y: 0, w, h }, fill: color(fill), stroke: color(e.borderColor ?? "RULE"), cornerRadius: radius(e.shape) }, ...children] };
      }
      case "code": {
        if (e.src !== undefined) options.onReference?.("code", base, e.src);
        resolveCodeSource(e, loc, base, fs);
        const nodes: CanvasGraphic[] = [];
        let y = 12;
        const lines = e.code.split(/\r\n?|\n/);
        if (e.title) lines.unshift(e.title);
        for (const [i, s] of lines.entries()) {
          const title = !!e.title && i === 0;
          const t = text(e, s, Math.max(1, w - 24), { plain: true, mono: !title, size: e.fontSize ?? 12, bold: title, color: "ON_INVERSE" });
          t.rect.x = 12; t.rect.y = y;
          if (e.highlightLines?.includes(i + (e.title ? 0 : 1))) nodes.push({ kind: "shape", rect: { x: 0, y, w, h: t.rect.h }, fill: color("INVERSE_BLOCK") });
          nodes.push(t); y += t.rect.h + (title ? 8 : 0);
        }
        const h = Math.max(y + 12, (e.h ?? 0) * PT);
        nodes.unshift({ kind: "shape", rect: { x: 0, y: 0, w, h }, fill: color("INVERSE"), cornerRadius: radius(e.shape) });
        return { w, h, nodes };
      }
      case "tag": case "text": {
        const tag = e.type === "tag", pad = (e.padding ?? (tag ? .1 : 0)) * PT;
        const fill = e.backgroundColor ?? (tag ? "PANEL" : undefined);
        if (e.backgroundColor && e.color) throw new KumuError(`${loc}: backgroundColor determines the text color. Remove color and use <mark>…</mark> for emphasis`);
        const style = e.type === "text" ? e : undefined;
        if (e.shape && !BOX_SHAPES.some((k) => k === e.shape)) throw new KumuError(`${loc}: choose a Canvas shape from ${BOX_SHAPES.join(", ")}`);
        const t = text(e, e.text, w - 2 * pad, { size: e.fontSize, color: e.color, ground: fill, bold: e.bold ?? tag,
          align: e.align, mono: e.mono, lineSpacing: style?.lineSpacing, paragraphSpacing: style?.paragraphSpacing });
        const width = e.w === "fit" ? textWidth(t) + 2 * pad : w;
        const h = Math.max(t.rect.h + 2 * pad, (e.h ?? 0) * PT), nodes: CanvasGraphic[] = [t];
        const align = style?.valign ?? (fill || style?.borderColor ? "middle" : "top");
        t.rect.x = pad; t.rect.w = width - 2 * pad;
        t.rect.y = align === "bottom" ? h - pad - t.rect.h : align === "middle" ? (h - t.rect.h) / 2 : pad;
        if (fill || style?.borderColor) nodes.unshift({ kind: "shape", rect: { x: 0, y: 0, w: width, h },
          fill: fill && color(fill), stroke: style?.borderColor && color(style.borderColor), strokeWidth: style?.borderWidth,
          dashed: style?.dash, cornerRadius: boxRadius(e.shape, width, h) });
        return { w: width, h, nodes };
      }
      case "row": case "stack": case "grid": {
        if (e.type === "row" && e.valign === "middle") throw new KumuError("Remove row.valign. Canvas has no page boundary to align to");
        const cols = e.type === "grid" ? e.columns : e.type === "row" ? e.items.length : 1;
        const arrows = e.type === "row" && e.arrows;
        const gap = (e.gap ?? (arrows ? .3 : .18)) * PT;
        const free = w - (cols - 1) * gap;
        const widths = e.type === "row" ? rowWidths(e, free, loc) : Array<number>(e.items.length).fill(free / cols);
        if (free <= 0 || (arrows && cols > 1 && gap < 8)) throw new KumuError(`${loc}: insufficient box width or arrow spacing. Increase w or adjust gap`);
        const nodes: CanvasGraphic[] = [];
        let bottom = 0, x = 0, y = 0, lastHeight = 0;
        for (const [i, child] of e.items.entries()) {
          if (i && !(i % cols)) { y = bottom + gap; x = 0; }
          const column = widths[i]!, path = `${loc}.items[${i}]`;
          const block = draw(child, column, path);
          if (block.w > column + 1e-6) throw new KumuError(`${path}: element exceeds the column width. Reduce its w`);
          if (arrows && i) {
            const mid = Math.min(lastHeight, block.h) / 2, end = x - 2, ink = color("MUTED");
            for (const [x1, y1] of [[x - gap + 2, mid], [end - 4, mid - 3], [end - 4, mid + 3]] as const)
              nodes.push({ kind: "line", x1, y1, x2: end, y2: mid, color: ink });
          }
          nodes.push(position(block, x, y));
          x += column + gap;
          lastHeight = block.h;
          bottom = Math.max(bottom, y + block.h);
        }
        return { w, h: bottom, nodes };
      }
      default: throw new KumuError(`${loc}: Canvas cannot draw ${e.type} returned by the composer. Expand it into one of ${CANVAS_ELEMENTS.join(", ")}, text, tag, row, stack or grid`);
    }
  }

  function item(n: Obj & { id: string }): CanvasItem {
    if ((has(SPEC_EL, n.type) || ["kicker", "takeaway", "spotlight"].includes(n.type)) && !CANVAS_ELEMENTS.some((k) => k === n.type))
      throw new KumuError(`${n.id}: ${n.type} is not a Canvas node type. Choose one of ${CANVAS_ELEMENTS.join(", ")}. Use card for short labels and icons`, getOrigin(n));
    const { group, ...element } = n;
    const origin = getOrigin(n);
    if (origin) setOrigin(element, origin);
    try {
      const { body, origins } = expandBody({ body: [element] }, "canvas", false, composer, null, theme);
      for (const warning of origins.warns) diagnostics.push({ rule: "build/warning", layer: "json", severity: "warn", page: 0, ...warning });
      const width = (n.w ?? (["table", "gantt", "code"].includes(n.type) ? 6 : 3)) * PT;
      const block = draw(body.body[0], width, `canvas.nodes (${n.id})`);
      return { id: n.id, ...(group ? { group } : {}), rect: { x: 0, y: 0, w: block.w, h: block.h }, nodes: block.nodes };
    } catch (error) {
      if (error instanceof KumuError && !error.origin && origin) throw new KumuError(error.message, origin);
      throw error;
    }
  }
  return { item, text };
}
