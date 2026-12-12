// 表とグラフは計測したラベルの高さを含めて箱を作る。座標は箱の左上からの pt。
import type { CanvasGraphic, CanvasText } from "@kumu/core/canvas";
import { B_SERIES, GANTT_STATUS } from "@kumu/elements/palette";
import type { ElementOf } from "@kumu/elements/spec/types";
import { tableGrid } from "@kumu/elements/spec/table";
import { checkBars, checkGantt, checkTable, tableCols } from "@kumu/elements/spec/validate";
import type { CanvasTypography } from "./text.ts";

export type Block = { w: number; h: number; nodes: CanvasGraphic[] };
const total = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

export function tableBlock(e: ElementOf<"table">, w: number, { color, text }: CanvasTypography, loc: string): Block {
  checkTable(e, loc);
  const n = tableCols(e), ratios = e.columnRatios ?? Array<number>(n).fill(1), sum = total(ratios);
  const widths = ratios.map((v) => w * v / sum);
  const heights = e.rows.map((_, r) => 72 * (Array.isArray(e.rowHeight) ? e.rowHeight[r]! : e.rowHeight ?? 0));
  const fills = [...e.backgroundColors ?? []].reverse();
  const cells = tableGrid(e.rows, n).map(([r, c, cell]) => {
    const header = r < (e.headerRows ?? 1), first = c === 0 && e.headerColumn;
    const span = cell.rowspan ?? 1, width = total(widths.slice(c, c + (cell.colspan ?? 1)));
    const fill = String(cell.backgroundColor ?? fills.find(([row, col]) => (row === "all" || row === r + 1) && (col === "all" || col === c + 1))?.[2]
      ?? (header ? "INVERSE" : first || (e.zebra && r % 2 === 0) ? "PANEL" : "CARD"));
    const align = cell.align ?? e.columnAlign?.[c];
    const label = text(e, String(cell.text), Math.max(1, width - 16), {
      size: e.fontSize ?? 13, bold: header || first, color: cell.color, ground: fill,
      align: align === "center" || align === "right" ? align : "left", mono: e.monoColumns?.includes(c + 1),
    });
    return { r, c, span, width, fill, label, valign: cell.valign ?? e.valign };
  });
  for (const { r, span, label } of [...cells].sort((a, b) => a.span - b.span)) {
    const extra = Math.max(0, label.rect.h + 12 - total(heights.slice(r, r + span))) / span;
    for (let i = r; i < r + span; i++) heights[i]! += extra;
  }
  const surplus = (e.h ?? 0) * 72 - total(heights);
  if (surplus > 0) for (let i = 0; i < heights.length; i++) heights[i]! += surplus / heights.length;
  const children: CanvasGraphic[] = [], borders = e.borders ?? "rows";
  for (const { r, c, span, width, fill, label, valign } of cells) {
    const x = total(widths.slice(0, c)), y = total(heights.slice(0, r)), h = total(heights.slice(r, r + span));
    children.push({ kind: "shape", rect: { x, y, w: width, h }, fill: color(fill), stroke: borders === "grid" ? color("RULE") : undefined });
    if (borders === "rows") children.push({ kind: "line", x1: x, y1: y + h, x2: x + width, y2: y + h, color: color("RULE") });
    label.rect.x = x + 8;
    label.rect.y = y + (valign === "top" ? 6 : valign === "bottom" ? h - label.rect.h - 6 : (h - label.rect.h) / 2);
    children.push(label);
  }
  const h = total(heights);
  return { w, h, nodes: [{ kind: "table", rect: { x: 0, y: 0, w, h }, rowHeights: heights, children }] };
}

export function ganttBlock(e: ElementOf<"gantt">, w: number, { color, text }: CanvasTypography, loc: string, radius: number): Block {
  checkGantt(e, loc);
  const nodes: CanvasGraphic[] = [];
  const left = w * 0.24, col = (w - left) / e.periods.length;
  const caption = (s: string, x: number, width: number, ground?: string): CanvasText => {
    const t = text(e, s, Math.max(1, width - 8), { size: 11, ground, align: "center", plain: ground === undefined });
    t.rect.x = x + 4;
    return t;
  };
  const headings = e.periods.map((s, i) => caption(s, left + col * i, col));
  let y = Math.max(...headings.map((t) => t.rect.h)) + 8;
  for (const t of headings) { t.rect.y = 4; nodes.push(t); }
  for (const row of e.rows) {
    const title = caption([row.name, row.note].filter(Boolean).join("\n"), 0, left);
    title.rect.y = y + 6;
    nodes.push({ kind: "line", x1: 0, y1: y, x2: w, y2: y, color: color("RULE") }, title);
    let bottom = y + 4;
    for (const bar of row.bars ?? []) {
      const x = left + (bar.from - 1) * col + 2, width = Math.max(1, (bar.to - bar.from + 1) * col - 4);
      const fill = GANTT_STATUS[bar.status ?? "plan"]!;
      const t = caption(bar.text ?? "", x, width, fill);
      t.rect.y = bottom + 4;
      nodes.push({ kind: "shape", rect: { x, y: bottom, w: width, h: t.rect.h + 8 }, fill: color(fill),
        cornerRadius: Math.min(radius, width / 2, (t.rect.h + 8) / 2), ...(bar.status === "tbd" ? { dashed: true, stroke: color("MUTED") } : {}) }, t);
      bottom += t.rect.h + 12;
    }
    for (const mark of row.marks ?? []) {
      const x = left + (mark.at - 1) * col, width = Math.min(96, w - left);
      const t = caption(mark.text, Math.max(left, Math.min(x - width / 2, w - width)), width);
      t.rect.y = bottom + 6;
      nodes.push({ kind: "shape", rect: { x: Math.min(w - 6, x - 3), y: bottom, w: 6, h: 6 }, fill: color("ACCENT"), cornerRadius: 3 }, t);
      bottom += t.rect.h + 10;
    }
    y = Math.max(bottom, title.rect.y + title.rect.h + 6);
  }
  if (e.today) {
    const x = left + (e.today - 1) * col;
    nodes.push({ kind: "line", x1: x, y1: 0, x2: x, y2: y, color: color("ACCENT"), dashed: true });
  }
  nodes.unshift({ kind: "shape", rect: { x: 0, y: 0, w, h: y }, fill: color("CARD") });
  return { w, h: y, nodes };
}

export function barsBlock(e: ElementOf<"bars">, w: number, { color, text }: CanvasTypography, loc: string): Block {
  checkBars(e, loc);
  const nodes: CanvasGraphic[] = [];
  const labels = e.items.map(([name, value]) => ({ name, values: Array.isArray(value) ? value : [value] }));
  const peak = e.max ?? Math.max(1, e.threshold?.value ?? 0, ...labels.map(({ values }) => e.stacked ? total(values) : Math.max(...values)));
  const horizontal = !!e.horizontal, count = labels.length;
  const head = [e.caption, e.unit, e.lineChart?.caption, e.lineChart?.unit].filter(Boolean).join("  ");
  let top = 0;
  if (head) {
    const t = text(e, head, w, { plain: true, bold: true, size: 12 });
    nodes.push(t); top += t.rect.h + 6;
  }
  for (const [i, s] of (e.series ?? []).entries()) {
    const t = text(e, s, Math.max(1, w - 16), { size: 11, plain: true });
    t.rect.x = 16; t.rect.y = top;
    nodes.push({ kind: "shape", rect: { x: 0, y: top + 2, w: 10, h: 10 }, fill: color(B_SERIES[i]![0]) }, t);
    top += t.rect.h + 4;
  }
  const pitch = horizontal ? w * 0.32 : w / count;
  const names = labels.map(({ name, values }, i) => {
    const amounts = [...values, ...e.lineChart ? [e.lineChart.values[i]!] : []];
    return text(e, `${name}\n${amounts.join(" / ")}`, Math.max(1, pitch - 4), { plain: true, size: 11, align: horizontal ? "right" : "center" });
  });
  const nameH = Math.max(...names.map((n) => n.rect.h));
  const legend = [e.ticks === false ? "" : `0 – ${peak}`, e.threshold && `${e.threshold.label ?? ""} ${e.threshold.value}`].filter(Boolean).join("  ");
  const footer = legend ? text(e, legend, w, { size: 11, plain: true, color: "MUTED" }) : undefined;
  const plot = (e.h ?? (horizontal ? 0 : 2.5)) * 72 - top - (footer?.rect.h ?? 0);
  const rowH = Math.max(nameH + 10, plot / count);
  const length = horizontal ? w - pitch : Math.max(80, plot - nameH - 6);
  const pos = (v: number) => v / peak * length;
  const lineMax = Math.max(1, ...(e.lineChart?.values ?? []));
  let previous: { x: number; y: number } | undefined;
  labels.forEach(({ values }, i) => {
    const label = names[i]!;
    label.rect.x = horizontal ? 0 : i * pitch + 2;
    label.rect.y = horizontal ? top + i * rowH + (rowH - label.rect.h) / 2 : top + length + 5;
    nodes.push(label);
    const unit = (horizontal ? rowH : pitch) * .75 / (e.stacked ? 1 : values.length);
    let base = 0;
    values.forEach((v, j) => {
      const dim = e.tentative?.some((t) => Array.isArray(t) ? t[0] === i + 1 && t[1] === j + 1 : t === i + 1);
      const fill = dim ? "PANEL" : e.series ? B_SERIES[j]![0] : e.highlight ? (e.highlight.includes(i + 1) ? "ACCENT" : "MUTED") : "INVERSE";
      const rect = horizontal
        ? { x: pitch, y: top + (i + .125) * rowH, w: pos(v), h: unit }
        : { x: (i + .125) * pitch + (e.stacked ? 0 : j * unit), y: top + length - pos(base + v), w: unit, h: pos(v) };
      if (v) nodes.push({ kind: "shape", rect, fill: color(fill), ...(dim ? { stroke: color("MUTED"), dashed: true } : {}) });
      if (e.stacked) base += v;
    });
    if (e.lineChart) {
      const x = (i + .5) * pitch, y = top + 3 + (length - 6) * (1 - e.lineChart.values[i]! / lineMax);
      if (previous) nodes.push({ kind: "line", x1: previous.x, y1: previous.y, x2: x, y2: y, color: color("ACCENT") });
      nodes.push({ kind: "shape", rect: { x: x - 3, y: y - 3, w: 6, h: 6 }, fill: color("ACCENT"), cornerRadius: 3 });
      previous = { x, y };
    }
  });
  let h = top + (horizontal ? rowH * count : length + nameH + 6);
  if (e.threshold) {
    const v = pos(e.threshold.value);
    const line = horizontal ? { x1: pitch + v, y1: top, x2: pitch + v, y2: h } : { x1: 0, y1: top + length - v, x2: w, y2: top + length - v };
    nodes.push({ kind: "line", ...line, color: color("ACCENT"), dashed: true });
  }
  if (footer) {
    footer.rect.y = h; nodes.push(footer); h += footer.rect.h;
  }
  return { w, h, nodes };
}
