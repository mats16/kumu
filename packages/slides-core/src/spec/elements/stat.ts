// stat（数字の強調）。
import { inlineTokens } from "@kumu/core/inline";
import { KumuError } from "@kumu/core/errors";
import { roundHalfEven } from "@kumu/core/py";
import { type Part } from "@kumu/core/text";
import { ALIGN, deckShape, INSET, ON_FILL, SHAPES, STAT_PAD } from "../../consts.ts";
import { specTextH } from "../../measure.ts";
import { checkNoEmphasis, specColor } from "../md.ts";
import { has } from "../schema.ts";
import type { SpecPage, ElementOf } from "../page.ts";
import { showText } from "../util.ts";

export function checkStat(e: ElementOf<"stat">, loc: string): void {
  for (const k of ["value", "unit", "caption", "subtitle"] as const) checkNoEmphasis(showText(e[k] ?? ""), `${loc}（stat）.${k}`);
  const bad = (["value", "unit", "caption", "subtitle"] as const).find((k) => inlineTokens(showText(e[k] ?? ""), "slides").some((t) => t.kind !== "text"));
  if (bad) throw new KumuError(`${loc}（stat）.${bad}: 記法（{48:…}・**・<mark>・リンク・<br>・\`）は書けない。数字の大きさは fontSize で決める`);
}

/** 数字の強調の parts と、塗り・線・文字の色。 */
export function statParts(e: ElementOf<"stat">): [Part[], { fill: string; line: string | null; color: string }] {
  const fill: string = e.backgroundColor ?? "CARD";
  const dark = has(ON_FILL, fill);
  const num = specColor(e.color ?? (dark ? ON_FILL[fill]![1] : "ACCENT_TEXT"));
  const vs = e.fontSize ?? 32;
  const parts: Part[] = [[String(e.value), { size: vs, bold: true, color: num }], ...(e.unit ? [[" " + e.unit, { size: roundHalfEven(vs / 2), bold: true, color: num }] as Part] : [])];
  if (e.caption) parts.push(["\n" + e.caption, { size: 12, bold: true, color: specColor(dark ? "ON_INVERSE" : "HEADING") }]);
  if (e.subtitle) parts.push(["\n" + e.subtitle, { color: specColor(dark ? "ON_INVERSE_MUTED" : "MUTED") }]);
  return [parts, { fill: specColor(fill), line: specColor(e.borderColor ?? (fill === "CARD" ? "RULE" : null)), color: specColor(dark ? ON_FILL[fill]![0] : "TEXT") }];
}

export function measureStat(sp: SpecPage, e: ElementOf<"stat">, w: number, least: boolean): number {
  const [parts] = statParts(e);
  const inner = e.align === "center" ? 0 : STAT_PAD - INSET;
  return specTextH(parts, w - 2 * INSET - 2 * inner, 11, 110, 2, false, false, false, sp.metrics) + (least ? 2 * INSET : 2 * STAT_PAD + 0.1);
}

export function placeStat(sp: SpecPage, e: ElementOf<"stat">, x: number, y: number, w: number, h: number, loc: string): void {
  const [parts, kw] = statParts(e);
  return sp.emit("text", loc, e, { x, y, w, h, parts, size: 11, valign: "MIDDLE", spacing: 110, gap: 2, pad: STAT_PAD, align: ALIGN[e.align ?? "left"], ...kw, ...(has(e, "shape") ? { kind: SHAPES[deckShape(e.shape!)] } : {}) });
}
