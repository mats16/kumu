// card（見出しと本文の箱。印のあるカード、濃い地のカード）。
import { KumuError } from "@kumu/core/errors";
import { strip } from "@kumu/core/py";
import { type Part, type Parts } from "@kumu/core/text";
import { ACCENT, ACCENT_TEXT, ON_FILL } from "@kumu/elements/palette";
import { HEAD_GAP, MARK, MARK_END, MARK_GAP, MARK_IMG, MARK_IN, MARK_TOP, PILL_MAX } from "../../layout/constants.ts";
import { cardGrow, cardH, firstPt, numW, specTextH } from "../../measure.ts";
import { checkNoEmphasis, specBullets, specColor, specMd } from "@kumu/elements/spec/md";
import { has } from "@kumu/elements/spec/schema";
import { cardMark } from "@kumu/elements/spec/validate";
import { cardBodyMode } from "../card-body.ts";
import type { CardOptions } from "../draw.ts";
import type { ElementLayout } from "../element-layout.ts";
import type { ElementOf } from "@kumu/elements/spec/types";
import { fixed, nonEmpty, truth } from "@kumu/elements/spec/util";
import { imageSrc } from "./image.ts";

export function checkCard(sp: ElementLayout, e: ElementOf<"card">, loc: string): void {
  checkNoEmphasis(e.title ?? "", `${loc} (card).title`, sp.originAt("title"));
  if (has(e, "numShape") && !has(e, "num")) throw new KumuError(`${loc} (card).numShape: specify num to use a number shape`);
  if (cardBorder(e) && e.shape !== undefined && e.shape !== "rectangle")
    sp.warn(`${loc} (card): accent bar (${cardBorder(e)}) requires a rectangular card and cannot be drawn with shape: ${e.shape}. Omit shape to draw the bar.`);
  if (has(e, "num") && e.shape === "round-rectangle" && !has(e, "numShape"))
    sp.warn(`${loc} (card).shape: shape sets the card outline (round-rectangle for default rounded corners). Use numShape for the number.`);
}

export function cardBorder(e: ElementOf<"card">): string | undefined {
  return has(e, "accentBar") ? "accentBar" : undefined;
}

/** カードの角と帯の、書いたときだけ渡す Deck の引数。帯は四角のカードにだけ描く（角丸に沿う帯は Slides で描けない）。 */
export function cardEdge(e: ElementOf<"card">): Pick<CardOptions, "corner" | "edge" | "edge_color"> {
  const s: string | undefined = e.shape, b = cardBorder(e);
  const corner = s === undefined ? {} : { corner: ({ rectangle: "square", "round-rectangle": "round" } as Record<string, string>)[s] ?? s };
  return b && (s === undefined || s === "rectangle") ? { ...corner, edge: e.accentBar!.side, edge_color: specColor(e.accentBar!.color) } : corner;
}

/** 印のあるカード。h が null なら置かずに高さ（と最小の高さ least）を返す。 */
export function marked(sp: ElementLayout, e: ElementOf<"card">, x: number, y: number, w: number, h: number | null, loc: string): { h: number; least: number } | undefined {
  const m = cardMark(e), fill: string = e.backgroundColor ?? "CARD";
  if (m === null && has(e, "itemPitch")) throw new KumuError(`${loc} (card): itemPitch cannot adapt text color to the dark background (${e.backgroundColor}). Use CARD or PANEL, or omit itemPitch.`);
  const style = sp.styles?.elements.get(e);
  const [baseInk, emph] = (ON_FILL[fill] ?? ["TEXT", "ACCENT_TEXT"]).map((c) => specColor(c)) as [string, string];
  const on = style?.ink ?? baseInk;
  const size = m === null ? 0 : m === "image" ? MARK_IMG : MARK;
  const mw = m === "num" ? numW(e.num!, "medium", e.numShape ?? "ellipse", sp.metrics) : size;
  const center = e.align === "center", valign = e.valign ?? null;
  if (center && valign === "middle") throw new KumuError(`${loc} (card): align center places the marker above the text and cannot be combined with valign middle`);
  const [body, bul] = cardBody(e, loc, emph);
  const bs = e.fontSize ?? 11;
  const hs = e.titleFontSize || bs;
  const head: Part[] = e.title ? [[e.title, { bold: true, size: hs, color: style?.ink ?? specColor(has(ON_FILL, fill) ? "ON_INVERSE" : "HEADING") }]] : [];
  const g = cardGrow(e.title ? Math.max(hs, bs) : bs);
  const mi = MARK_IN + g;
  const tw = center || m === null ? w - 2 * mi : w - MARK_IN - mi - mw - MARK_GAP;
  const hh = head.length ? specTextH(head, tw, hs, 100, 0, false, false, false, sp.metrics) : 0;
  const bh = nonEmpty(body) ? specTextH(body!, tw - (bul ? (bs * 1.3) / 72 : 0), bs, 125, 0, false, false, false, sp.metrics) : 0;
  const th = hh + (head.length && nonEmpty(body) ? HEAD_GAP : 0) + bh;
  let start = MARK_TOP - (center ? 0.05 : 0) + g, end = MARK_END + (bh > (0.3 * Math.max(bs, 12)) / 12 ? 0.03 : 0) + g;
  const content = center ? size + (th ? MARK_GAP + th : 0) : th;
  const first = ((head.length || !nonEmpty(body) ? hs : firstPt(body!, bs, tw - (bul ? (bs * 1.3) / 72 : 0), sp.metrics)) * 1.2) / 72;
  const mark = center ? 0 : ((valign === "middle" ? th - (nonEmpty(body) ? MARK_TOP - MARK_END : 0) : first) - size) / 2;
  const lo = Math.min(mark, 0), hi = Math.max(content, mark + size);
  if (!th) start = end = MARK_IN - lo; // 文字のない、印だけのカード
  const need = center ? start + content + end : Math.max(start + th + end, size + 2 * (valign === "middle" ? MARK_IN : start + lo));
  const top = valign === "top" || (valign === null && h !== null && h > need - 0.01);
  if (h === null) return { h: need, least: valign === "top" ? start + hi : hi - lo };
  if (!center && valign === null && has(e, "h") && h - need >= 0.1 && hi - lo <= h / 2)
    sp.warn(`${loc} (card): content (${fixed(hi - lo)} in) fills at most half the card height (${fixed(h)} in). Top alignment leaves ${fixed(h - need)} in more space below than above. `
      + 'Set "valign": "middle" or omit h to fit the content. Set "valign": "top" explicitly to align headings across cards.');
  sp.emit("card", loc, e, { x, y, w, h, fill: specColor(fill), line: specColor(e.borderColor ?? (fill === "CARD" ? "RULE" : null)), ...cardEdge(e), ...(style?.radius !== undefined ? { radius: style.radius } : {}) });
  const mx = center ? x + (w - mw) / 2 : x + MARK_IN;
  let uy: number;
  if (top) uy = start + lo;
  else if (valign === "middle") uy = (h - hi + lo) / 2;
  else {
    const gapTop = start + lo, gapEnd = need - start - hi;
    uy = ((h - hi + lo) * gapTop) / (gapTop + gapEnd);
  }
  const cy = y + uy - lo; // 文字の上端
  const ty = center ? cy + size + MARK_GAP : cy;
  const my = cy + mark;
  if (m === "icon") sp.emit("icon", `${loc}.icon`, null, { name: e.icon!, x: mx, y: my, size, color: sp.env.hexOf(on) });
  else if (m === "num") sp.emit("num", `${loc}.num`, null, { n: e.num!, cx: mx + mw / 2, cy: my + size / 2, size: "medium", fill: ACCENT, ...(has(e, "numShape") ? { shape: e.numShape! } : {}) });
  else if (m === "image") sp.emit("image", `${loc}.image`, null, { src: imageSrc(sp, { src: e.image! }, loc), x: mx, y: my, w: size, h: size, alt: e.title ?? null });
  const tx = center || m === null ? x + mi : mx + mw + MARK_GAP;
  const align = center ? "CENTER" : "START";
  if (head.length) sp.emit("text", `${loc}.head`, null, { x: tx, y: ty, w: tw, h: Math.max(hh, 0.2), parts: head, size: hs, color: on, spacing: 100, edge: true, align });
  if (nonEmpty(body))
    sp.emit("text", `${loc}.text`, null, { x: tx, y: ty + hh + (head.length ? HEAD_GAP : 0), w: tw, h: Math.max(bh, 0.2), parts: body!, size: bs, color: on, spacing: 125, edge: true, bullets: bul, align });
  return undefined;
}

export function cardBody(e: ElementOf<"card">, loc: string, emph: string = ACCENT_TEXT): [Parts | null, boolean] {
  if (e.text && truth(e.items)) throw new KumuError(`${loc} (card): choose either text or items`);
  if ((e.items ?? []).some(([, b]: string[]) => !strip(b!))) throw new KumuError(`${loc} (card): an item lacks a description. For entries without heading-description pairs, use bullets ("- ") in text.`);
  if (truth(e.items)) {
    const parts: Part[] = [];
    (e.items as string[][]).forEach(([h2, b0], i) => {
      const b = specMd(b0!, ACCENT_TEXT, loc);
      parts.push([h2 + "\n", { bold: true }], ...(typeof b === "string" ? [b] : b), ...(i < e.items!.length - 1 ? ["\n\n"] : []));
    });
    return [parts, false];
  }
  const [s, bul] = specBullets(e.text ?? "", `${loc} (card)`);
  return [s ? specMd(s, emph, loc) : null, bul];
}

export function measureCard(sp: ElementLayout, e: ElementOf<"card">, w: number, loc: string, least: boolean): number {
  const size = e.fontSize ?? 11;
  const mode = cardBodyMode(e);
  if (mode === "marked") return marked(sp, e, 0, 0, w, null, loc)![least ? "least" : "h"];
  if (mode === "plainItems") return cardH(w, { head: e.title ?? null, items: (e.items ?? []).map((x) => [...x] as [string, string]), step: e.itemPitch, size, least, hs: e.titleFontSize ?? null }, sp.metrics);
  const [body, bul] = cardBody(e, loc);
  return cardH(w, { head: e.title ?? null, body, bullets: bul, size, least, hs: e.titleFontSize ?? null }, sp.metrics);
}

export function placeCard(sp: ElementLayout, e: ElementOf<"card">, x: number, y: number, w: number, h: number, loc: string): void {
  const style = sp.styles?.elements.get(e);
  if (e.shape !== "rectangle" && !(e.shape === undefined && cardBorder(e))) {
    const bs = e.fontSize ?? 11;
    const pill = PILL_MAX * (1 + cardGrow(e.title ? Math.max(e.titleFontSize || bs, bs) : bs) / 0.18);
    const diameter = e.shape === "pill" ? Math.min(w, h) : Math.min((style?.radius ?? sp.env.theme.radius) * 2, w, h);
    if (diameter > pill)
      sp.warn(e.shape === "pill" ? `${loc} (card): the shorter side of the pill (${fixed(Math.min(w, h))} in) exceeds ${fixed(pill)} in. Its rounded ends may overlap the text. `
        + "Move it out of the row with tall cards, shorten the text or omit shape."
        : `${loc} (card): rounded corners (theme cornerRadius ${fixed(diameter / 2)} in) may overlap text. Reduce cornerRadius and check that the text fits inside the outline.`);
  }
  const mode = cardBodyMode(e);
  if (mode === "marked") {
    marked(sp, e, x, y, w, h, loc);
    return;
  }
  if (e.align || e.valign) throw new KumuError(`${loc} (card): align and valign require a marker (icon, num or image)`);
  const colors = { fill: specColor(e.backgroundColor ?? "CARD"), line: specColor(e.borderColor ?? ((e.backgroundColor ?? "CARD") === "CARD" ? "RULE" : null)), ...cardEdge(e), ...(style?.radius !== undefined ? { radius: style.radius } : {}), ...(style?.ink ? { ink: style.ink } : {}) };
  const sizes = Object.fromEntries(([["fontSize", "size"], ["titleFontSize", "head_size"]] as const).filter(([k]) => has(e, k)).map(([k, k2]) => [k2, e[k]])); // 書いたときだけ渡す
  if (mode === "plainItems") {
    if (!truth(e.items) || (e.items as string[][]).some(([, b]) => /\*\*|\]\(|<br>|\{\p{Nd}/u.test(b!))) throw new KumuError(`${loc} (card): itemPitch requires items without markup`);
    return sp.emit("card", loc, e, { x, y, w, h, head: e.title ?? null, items: (e.items as [string, string][]).map((t) => [...t]), step: e.itemPitch, ...colors, ...sizes });
  }
  const [body, bul] = cardBody(e, loc);
  return sp.emit("card", loc, e, { x, y, w, h, head: e.title ?? null, body, bullets: bul, ...colors, ...sizes });
}
