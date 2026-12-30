// 1 行を SVG の text 1 つにまとめ、同じ書式が続く間はブラウザーに字送りを任せる。
import { canvasGraphics, type CanvasGraphic, type CanvasScene } from "@kumu/core/canvas";
import { fontUsage } from "./webfonts.ts";
import { iconify } from "@kumu/core/icons";
import { accentBarSvg, esc, num, type ResolveIcon, type ResolveImage } from "./svg.ts";

export type CanvasSvgOptions = { resolveImage?: ResolveImage; resolveIcon?: ResolveIcon; warnings?: string[]; crop?: string };
const paint = (hex?: string) => hex && /^[a-f0-9]{6}$/i.test(hex) ? "#" + hex : "none";
const dash = (d?: boolean) => d ? ' stroke-dasharray="6 4"' : "";

export function drawGraphic(n: CanvasGraphic, opts: CanvasSvgOptions): string {
  if (n.kind === "group") return `<g transform="matrix(${n.transform.map(num).join(" ")})">${n.children.map((c) => drawGraphic(c, opts)).join("")}</g>`;
  if (n.kind === "table") return n.children.map((c) => drawGraphic(c, opts)).join("");
  if (n.kind === "line")
    return `<line x1="${num(n.x1)}" y1="${num(n.y1)}" x2="${num(n.x2)}" y2="${num(n.y2)}" stroke="${paint(n.color)}"${dash(n.dashed)}/>`;
  const { x, y, w, h } = n.rect;
  if (n.kind === "text") {
    const anchor = n.align === "center" ? "middle" : n.align === "right" ? "end" : "start";
    const left = x + (anchor === "middle" ? w / 2 : anchor === "end" ? w : 0);
    return n.lines.map((line) => {
      const spans = line.pieces.map((p) => {
        const span = `<tspan font-size="${num(p.fontSize)}"${p.bold ? ' font-weight="700"' : ""} fill="${paint(p.color)}">${esc(p.text)}</tspan>`;
        return p.href && /^https?:\/\//i.test(p.href) ? `<a href="${esc(p.href)}" target="_blank" rel="noopener noreferrer" text-decoration="underline">${span}</a>` : span;
      }).join("");
      return spans ? `<text x="${num(left)}" y="${num(y + line.baseline)}" font-family="${esc(n.font)}" text-anchor="${anchor}" xml:space="preserve">${spans}</text>` : "";
    }).join("");
  }
  const rect = `x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"`;
  if (n.kind === "shape")
    return `<rect ${rect} rx="${num(n.cornerRadius ?? 0)}" fill="${paint(n.fill)}" stroke="${paint(n.stroke)}"${n.strokeWidth ? ` stroke-width="${num(n.strokeWidth)}"` : ""}${dash(n.dashed)}/>`
      + (n.accentBar ? accentBarSvg(n.rect, n.cornerRadius ?? 0, n.accentBar) : "");
  const url = n.kind === "icon"
    ? opts.resolveIcon?.(n.name, n.color.hex) || opts.resolveImage?.(iconify(n.name, n.color.hex))
    : opts.resolveImage?.(n.ref);
  if (!url) {
    opts.warnings?.push(n.kind === "icon" ? `Could not draw icon: ${n.name}` : `Could not draw image: ${n.ref}`);
    return `<rect ${rect} fill="#eeeeee" stroke="#cccccc"/>`;
  }
  const fit = n.kind === "image" && n.fit === "cover" ? "slice" : "meet";
  const alt = n.kind === "image" && n.alt ? `<title>${esc(n.alt)}</title>` : "";
  return `<image ${rect} href="${esc(url)}" preserveAspectRatio="xMidYMid ${fit}">${alt}</image>`;
}

export function canvasFontNeeds(scene: CanvasScene): Map<string, Set<string>> {
  const { out, add } = fontUsage();
  for (const n of canvasGraphics(scene)) if (n.kind === "text")
    for (const line of n.lines) for (const piece of line.pieces) add(n.font, piece.bold ? 700 : 400, piece.text);
  return out;
}
