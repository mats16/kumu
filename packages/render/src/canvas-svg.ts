import type { CanvasScene } from "@kumu/core/canvas";
import { KumuError } from "@kumu/core/errors";
import { drawGraphic, type CanvasSvgOptions } from "./canvas-graphics.ts";
import { esc, hexCss, num } from "./svg.ts";

export type { CanvasSvgOptions };

export function canvasViewport(canvas: CanvasScene, crop?: string) {
  const selected = crop && [...canvas.nodes, ...canvas.groups].find((n) => n.id === crop);
  if (crop && !selected) throw new KumuError(`Unknown crop id "${crop}". Set --crop to an id from nodes or groups`);
  return selected ? { x: selected.rect.x - 12, y: selected.rect.y - 12, w: selected.rect.w + 24, h: selected.rect.h + 24 } : { x: 0, y: 0, w: canvas.width, h: canvas.height };
}

function roundedCanvasPath(ps: readonly { x: number; y: number }[]): string {
  if (ps.length < 2) return "";
  let path = `M${num(ps[0]!.x)} ${num(ps[0]!.y)}`;
  for (let i = 1; i < ps.length - 1; i++) {
    const a = ps[i - 1]!, b = ps[i]!, c = ps[i + 1]!;
    const before = Math.hypot(b.x - a.x, b.y - a.y), after = Math.hypot(c.x - b.x, c.y - b.y);
    const radius = Math.min(12, before / 2, after / 2);
    if (Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) < 0.001) { path += `L${num(b.x)} ${num(b.y)}`; continue; }
    path += `L${num(b.x + (a.x - b.x) * radius / before)} ${num(b.y + (a.y - b.y) * radius / before)}`
      + `Q${num(b.x)} ${num(b.y)} ${num(b.x + (c.x - b.x) * radius / after)} ${num(b.y + (c.y - b.y) * radius / after)}`;
  }
  return path + `L${num(ps.at(-1)!.x)} ${num(ps.at(-1)!.y)}`;
}


// 書き出しとライブ更新で重なり順を揃え、移動だけのときは箱の中身を再利用する。
export function* canvasLayers(canvas: CanvasScene, opts: CanvasSvgOptions) {
  const translate = ({ x, y }: { x: number; y: number }) => `translate(${num(x)} ${num(y)})`;
  for (const { id, rect, nodes } of canvas.groups) {
    const frame = `<rect width="${num(rect.w)}" height="${num(rect.h)}" rx="12" fill="${esc(hexCss(canvas.background))}" fill-opacity="0.94" stroke="#dce1e5" stroke-width="1"/>`;
    yield { id, kind: "group", transform: translate(rect), content: frame + `<g transform="translate(24 12)">${nodes.map((n) => drawGraphic(n, opts)).join("")}</g>` };
  }
  for (const edge of canvas.edges) {
    const { points } = edge;
    if (points.length < 2) continue;
    // ベジェ曲線では重複した制御点も曲線の形を決めるため、描画には元の点列を使う。
    const p = points.filter((q, i) => i === 0 || q.x !== points[i - 1]!.x || q.y !== points[i - 1]!.y);
    const first = p[0]!, last = p.at(-1)!;
    const path = edge.curved && points.length === 4
      ? `M${num(first.x)} ${num(first.y)}C${points.slice(1).map((q) => `${num(q.x)} ${num(q.y)}`).join(" ")}`
      : roundedCanvasPath(p);
    const prev = p.at(-2) ?? last, angle = Math.atan2(last.y - prev.y, last.x - prev.x) * 180 / Math.PI;
    const halfWidth = Math.max(4, edge.width);
    const length = Math.min(2.5 * halfWidth, Math.hypot(last.x - prev.x, last.y - prev.y));
    const head = edge.arrowhead && length > 0 ? `<path d="M0 0L-${num(length)} -${num(halfWidth)}L-${num(length)} ${num(halfWidth)}Z" fill="${esc(hexCss(edge.color))}" transform="translate(${num(last.x)} ${num(last.y)}) rotate(${num(angle)})"/>` : "";
    const content = `<path d="${path}" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke="${esc(hexCss(edge.color))}" stroke-width="${num(edge.width)}"${edge.dash ? ' stroke-dasharray="8 6"' : ""}/>${head}${edge.label.map((n) => drawGraphic(n, opts)).join("")}`;
    yield { id: edge.id, kind: "edge", transform: "", content };
  }
  for (const { id, rect, nodes } of canvas.nodes) {
    yield { id, kind: "node", transform: translate(rect), content: nodes.map((n) => drawGraphic(n, opts)).join("") };
  }
}

/** 切り出しても全体の配置は変えない。 */
export function renderCanvasToSvg(canvas: CanvasScene, opts: CanvasSvgOptions = {}): string {
  const rect = canvasViewport(canvas, opts.crop);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${num(rect.x)} ${num(rect.y)} ${num(rect.w)} ${num(rect.h)}" width="${num(rect.w)}" height="${num(rect.h)}"><rect x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.w)}" height="${num(rect.h)}" fill="${esc(hexCss(canvas.background))}"/>`;
  for (const { id, kind, transform, content } of canvasLayers(canvas, opts)) {
    const attrs = kind === "edge" ? `data-canvas-edge="${esc(id)}"` : `data-canvas-item="${esc(id)}" transform="${transform}"`;
    svg += `<g ${attrs}>${content}</g>`;
  }
  return svg + "</svg>";
}
