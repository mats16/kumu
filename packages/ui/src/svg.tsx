import type { Ref, SVGAttributes } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** SVG の文字列を XML として読んで入れる（innerHTML を使わない）。中は Preact に比べさせない。
 * highlight を渡すと、その場所（とその中）の図形を囲む点線の枠を足す */
export function SvgView({ svg, highlight, class: cls = "" }: { svg: string; highlight?: { file: string; pointer: string } | null; class?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = parseSvg(svg);
    ref.current!.replaceChildren(node);
    if (highlight?.pointer) addHighlight(node, highlight.pointer, highlight.file);
  }, [svg, highlight?.file, highlight?.pointer]);
  return <div ref={ref} class={`kumu-svg ${cls}`} />;
}

export function parseSvg(text: string): SVGSVGElement {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.classList.add("kumu-svg-page");
  return svg;
}

/** pointer（とその中）を指す図形 */
export function nodesAt(svg: SVGSVGElement, pointer: string, file: string): SVGGraphicsElement[] {
  const rootFile = svg.getAttribute("data-kumu-file") ?? "";
  return Array.from(svg.querySelectorAll<SVGGraphicsElement>("[data-kumu-path]")).filter((n) => {
    const p = n.getAttribute("data-kumu-path") ?? "", f = n.getAttribute("data-kumu-file") ?? rootFile;
    if (file && f && f !== file) return false;
    return pointer === "" || p === pointer || p.startsWith(`${pointer}/`);
  });
}

function addHighlight(svg: SVGSVGElement, pointer: string, file: string): void {
  const nodes = nodesAt(svg, pointer, file);
  if (!nodes.length) return;
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.setAttribute("class", "kumu-highlight");
  svg.append(rect);
  // getBBox は描いたあとに決まる
  requestAnimationFrame(() => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) {
      try {
        const b = n.getBBox();
        if (b.width <= 0 && b.height <= 0) continue;
        x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
      } catch { /* 描かない図形は除く */ }
    }
    if (!Number.isFinite(x0)) { rect.remove(); return; }
    const pad = 4;
    for (const [k, v] of Object.entries({ x: x0 - pad, y: y0 - pad, width: x1 - x0 + pad * 2, height: y1 - y0 + pad * 2, rx: 4 })) rect.setAttribute(k, String(v));
  });
}

export type PenPoint = { x: number; y: number };
export type PenStroke = { points: PenPoint[]; color?: string };

/** ページの上に線を描く層（viewer のペン、比較の注釈）。点はページの幅・高さに対する 0〜1 の比で持ち、viewBox（width × height）に描くので、表示の大きさが変わっても線がずれない。
 * 線は最初の子の g に入れ、children（レーザーの点、コメントの印）はその後ろに描く。色と太さを省いた線は CSS で決める */
export function PenLayer({ width, height, strokes, strokeWidth, svgRef, class: cls = "", children, ...rest }: Omit<SVGAttributes<SVGSVGElement>, "class" | "width" | "height"> & {
  width: number; height: number; strokes: PenStroke[]; strokeWidth?: number; svgRef?: Ref<SVGSVGElement>; class?: string;
}) {
  return (
    <svg ref={svgRef} class={`kumu-pen ${cls}`} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" {...rest}>
      <g>{strokes.map((s, i) => <polyline key={i} points={s.points.map((p) => `${(p.x * width).toFixed(1)},${(p.y * height).toFixed(1)}`).join(" ")} stroke={s.color} stroke-width={strokeWidth} />)}</g>
      {children}
    </svg>
  );
}
