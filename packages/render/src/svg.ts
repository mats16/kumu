import type { ResolvedColor } from "@kumu/core/scene";

export function esc(s: string): string {
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
export const num = (v: number): string => String(Math.round(v * 100) / 100);
export const hexCss = (c: ResolvedColor): string => `#${c.hex.toLowerCase()}`;

/** 画像の参照（パスまたは URL）→ SVG の href（data: URL や https URL）。解けなければ null/undefined */
export type ResolveImage = (ref: string) => string | null | undefined;
export type ResolveIcon = (name: string, color: string) => string | null | undefined;

export type RendererOptions = {
  resolveImage?: ResolveImage;
  resolveIcon?: ResolveIcon;
  webFonts?: boolean | string;
};
