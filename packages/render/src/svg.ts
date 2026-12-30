import { barGeometry, type AccentBar } from "@kumu/core/accent-bar";
import type { RectPt, ResolvedColor } from "@kumu/core/scene";

export function esc(s: string): string {
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
export const num = (v: number): string => String(Math.round(v * 100) / 100);
export const hexCss = (c: ResolvedColor): string => `#${c.hex.toLowerCase()}`;

// 上辺を基準に一筆で描き、左辺では座標軸を入れ替える。
export function accentBarSvg(rect: RectPt, radius: number, bar: AccentBar): string {
  const { r, width, depth, inset, length } = barGeometry(rect, radius, bar);
  const transform = bar.left ? " matrix(0 1 1 0 0 0)" : "";
  const arc = `A${num(r)} ${num(r)} 0 0 1`;
  const d = `M${num(inset)} ${num(width)}V${num(depth)}${arc} ${num(r)} 0H${num(length - r)}${arc} ${num(length - inset)} ${num(depth)}V${num(width)}Z`;
  return `<path transform="translate(${num(rect.x)} ${num(rect.y)})${transform}" d="${d}" fill="${esc(hexCss(bar.color))}"/>`;
}

/** 画像の参照（パスまたは URL）→ SVG の href（data: URL や https URL）。解けなければ null/undefined */
export type ResolveImage = (ref: string) => string | null | undefined;
export type ResolveIcon = (name: string, color: string) => string | null | undefined;

export type RendererOptions = {
  resolveImage?: ResolveImage;
  resolveIcon?: ResolveIcon;
  webFonts?: boolean | string;
};
