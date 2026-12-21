// stat（数字の強調）。
import type { ElementStyle } from "../../css/style.ts";
import { roundHalfEven } from "@kumu/core/py";
import { type Part } from "@kumu/core/text";
import { ALIGN, INSET, SHAPES, STAT_PAD } from "../../layout/constants.ts";
import { ON_FILL } from "@kumu/elements/palette";
import { specTextH } from "../../measure.ts";
import { specColor } from "@kumu/elements/spec/md";
import { has } from "@kumu/elements/spec/schema";
import type { ElementLayout } from "../element-layout.ts";
import type { ElementOf } from "@kumu/elements/spec/types";

/** 数字の強調の parts と、塗り・線・文字の色。 */
export function statParts(e: ElementOf<"stat">, style?: ElementStyle): [Part[], { fill: string; line: string | null; color: string }] {
  const fill: string = e.backgroundColor ?? "CARD";
  const dark = has(ON_FILL, fill);
  const num = specColor(e.color ?? (dark ? ON_FILL[fill]![1] : "ACCENT_TEXT"));
  const vs = e.fontSize ?? 32;
  const parts: Part[] = [[String(e.value), { size: vs, bold: style?.valueBold ?? true, color: num }], ...(e.unit ? [[" " + e.unit, { size: roundHalfEven(vs / 2), bold: style?.valueBold ?? true, color: num }] as Part] : [])];
  if (e.caption) parts.push(["\n" + e.caption, { size: 12, bold: true, color: specColor(dark ? "ON_INVERSE" : "HEADING"), ...style?.caption }]);
  if (e.subtitle) parts.push(["\n" + e.subtitle, { color: specColor(dark ? "ON_INVERSE_MUTED" : "MUTED") }]);
  return [parts, { fill: specColor(fill), line: specColor(e.borderColor ?? (fill === "CARD" ? "RULE" : null)), color: specColor(dark ? ON_FILL[fill]![0] : "TEXT") }];
}

export function measureStat(sp: ElementLayout, e: ElementOf<"stat">, w: number, least: boolean): number {
  const style = sp.styles?.elements.get(e), pad = style?.padding ?? STAT_PAD;
  const [parts] = statParts(e, style);
  const inner = e.align === "center" ? 0 : Math.max(0, pad - INSET);
  return specTextH(parts, w - 2 * INSET - 2 * inner, 11, 110, 2, false, false, false, sp.metrics) + (least ? 2 * INSET : 2 * pad + 0.1);
}

export function placeStat(sp: ElementLayout, e: ElementOf<"stat">, x: number, y: number, w: number, h: number, loc: string): void {
  const style = sp.styles?.elements.get(e);
  const [parts, kw] = statParts(e, style);
  return sp.emit("text", loc, e, { x, y, w, h, parts, size: 11, valign: "MIDDLE", spacing: 110, gap: 2, pad: style?.padding ?? STAT_PAD, align: ALIGN[e.align ?? "left"], ...kw, ...(has(e, "shape") ? { kind: SHAPES[e.shape!] } : {}) });
}
