// text・tag と、塗りと枠の箱（box）。
import { KumuError } from "@kumu/core/errors";
import { ACCENT_TEXT, onGround } from "@kumu/elements/palette";
import { ALIGN, INSET, SHAPES, VALIGN } from "../../layout/constants.ts";
import { boxTextPad, specTextH } from "../../measure.ts";
import { specBullets, specColor, specMd, specPlain } from "@kumu/elements/spec/md";
import { has } from "@kumu/elements/spec/schema";
import type { ElementOf } from "@kumu/elements/spec/types";
import type { Merged, ElementLayout } from "../element-layout.ts";
import { fixed, truth } from "@kumu/elements/spec/util";
import type { BoxOptions, TextOptions } from "../draw.ts";

/** text と tag（tag にないキーは undefined） */
export type TextLike = Merged<ElementOf<"text" | "tag">>;

/** text・tag・box の shape の、Deck の引数。pill は短い辺の半分の丸みの角丸。 */
export function outline(e: { shape?: string }, w: number, h: number): Pick<BoxOptions, "kind" | "radius"> {
  return e.shape === undefined ? {} : e.shape === "pill" ? { kind: "ROUND_RECTANGLE", radius: Math.min(w, h) / 2 } : { kind: SHAPES[e.shape] };
}

export function measureText(sp: ElementLayout, e: TextLike, w: number, loc: string, least: boolean): number {
  const kind: string = e.type, size = e.fontSize ?? 11;
  const [s, bul] = kind === "text" ? specBullets(e.text!, `${loc} (text)`) : [e.text!, false];
  const boxed = kind === "tag" || truth(e.backgroundColor) || truth(e.borderColor);
  const center = (e.align ?? (kind === "tag" ? "center" : "left")) === "center";
  const inner = boxed && !center && e.shape !== "ellipse" ? Math.max((e.padding === undefined || e.padding === null ? size / 72 : e.padding) - INSET, 0) : 0;
  const avail = (boxed ? w - 2 * INSET - 2 * inner : w) - (bul ? (size * 1.3) / 72 : 0);
  const body = specTextH(specMd(s, ACCENT_TEXT, loc), avail, size, e.lineSpacing ?? null, e.paragraphSpacing ?? 0, e.mono ?? false, e.bold ?? kind === "tag", false, sp.metrics);
  if (least) return body + 2 * INSET;
  if (kind === "tag") return Math.max(0.4, body + (2 * size) / 72);
  return body + (boxed ? (2 * size) / 72 + 0.1 : 0.02);
}

export function placeText(sp: ElementLayout, e: TextLike, x: number, y: number, w: number, h: number, loc: string): void {
  const kind: string = e.type, fill = e.backgroundColor ?? null;
  const defaults = sp.styles?.elements.get(e)?.values;
  if (fill && has(e, "color") && !defaults?.color && !defaults?.backgroundColor)
    throw new KumuError(`${loc} (${kind}).color: backgroundColor determines text color. Remove color. Highlight part of the text with <mark>…</mark>.`);
  const ground = fill || (kind === "text" ? sp.bg : null); // 文字の下の地
  const [on, emph] = onGround(ground).map((c) => specColor(c)) as [string, string];
  const [s, bul] = kind === "text" ? specBullets(e.text!, `${loc} (text)`) : [e.text!, false];
  const parts = specMd(s, emph, loc);
  const round = e.shape === "pill" || e.shape === "round-rectangle" || (e.shape === undefined && (kind === "tag" || truth(fill)));
  if (round && specPlain(parts).trim() && (kind === "tag" || truth(fill) || truth(e.borderColor))) {
    const radius = e.shape === "pill" ? Math.min(w, h) / 2 : Math.min(sp.env.theme.radius, w / 2, h / 2);
    const center = (e.align ?? (kind === "tag" ? "center" : "left")) === "center";
    const inset = center ? INSET : boxTextPad(parts, e.fontSize ?? 11, e.padding ?? null);
    // 文字の長さによらず、通常の余白の内側の四隅が丸みに入る配置を知らせる。
    if (Math.hypot(Math.max(radius - inset, 0), Math.max(radius - INSET, 0)) > radius)
      sp.warn(e.shape === "pill" ? `${loc} (${kind}): rounded pill ends may overlap the text. Reduce h or set shape to round-rectangle and check that the text fits inside the outline.`
        : `${loc} (${kind}): rounded corners (theme cornerRadius ${fixed(radius)} in) may overlap text. Reduce cornerRadius and check that the text fits inside the outline.`);
  }
  const kw = { size: e.fontSize ?? 11, color: specColor(e.color ?? (kind === "tag" && !fill ? "HEADING" : on)), align: ALIGN[e.align ?? (kind === "tag" ? "center" : "left")],
    mono: e.mono ?? false, fill: specColor(fill || (kind === "tag" ? "PANEL" : null)),
    ...Object.fromEntries(([["bold", "bold"], ["padding", "pad"], ["lineSpacing", "spacing"], ["paragraphSpacing", "gap"]] as const).filter(([k]) => has(e, k)).map(([k, k2]) => [k2, e[k]])) as Pick<TextOptions, "bold" | "pad" | "spacing" | "gap">, ...outline(e, w, h) };
  if (kind === "tag") return sp.emit("label", loc, e, { x, y, w, h, v: parts, ...kw });
  const boxed = truth(fill) || truth(e.borderColor);
  return sp.emit("text", loc, e, { x, y, w, h, parts, line: specColor(e.borderColor ?? null), bullets: bul, edge: !boxed, valign: VALIGN[e.valign ?? (boxed ? "middle" : "top")], dash: e.dash ?? false,
    weight: e.borderWidth ?? null, ...kw });
}

export function placeBox(sp: ElementLayout, e: ElementOf<"box">, x: number, y: number, w: number, h: number, loc: string): void {
  const fill = e.backgroundColor ?? null;
  if (h <= 0) throw new KumuError(`${loc} (box): missing h. Inside a row or grid, the box uses the row height.`);
  return sp.emit("box", loc, e, { x, y, w, h, fill: specColor(fill), line: specColor(e.borderColor ?? null), dash: e.dash ?? false, weight: e.borderWidth ?? null,
    ...outline(e, w, h) });
}
