// card（見出しと本文の箱。印のあるカード、濃い地のカード）。
import type { BuiltinElement } from "../../composer.ts";
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin } from "@kumu/core/origin";
import { strip } from "@kumu/core/py";
import { type Part, type Parts } from "@kumu/core/text";
import { ACCENT, ACCENT_TEXT, deckShape, HEAD_GAP, MARK, MARK_END, MARK_GAP, MARK_IMG, MARK_IN, MARK_TOP, ON_FILL, PILL_MAX } from "../../consts.ts";
import { cardGrow, cardH, firstPt, numW, specTextH } from "../../measure.ts";
import { checkNoEmphasis, specBullets, specColor, specMd } from "../md.ts";
import { CARD_ITEM, has, specCheck } from "../schema.ts";
import type { CardOptions } from "../draw.ts";
import type { SpecPage, ElementOf } from "../page.ts";
import { fixed, nonEmpty, truth } from "../util.ts";
import { imageSrc } from "./image.ts";

/** card の items（書く形はオブジェクトの並び）を、中の形（Python から写した [見出し, 説明]）に直す。 */
export function cardItems(e: BuiltinElement<"card">, loc: string): void {
  Object.assign(e, { items: e.items!.map((it, i) => {
    const at = `${loc}（card）.items[${i}]`, origin = getOrigin(it);
    specCheck(it, CARD_ITEM, at);
    checkNoEmphasis(it.title, `${at}.title`, origin && childOrigin(origin, "title"));
    if (has(e, "itemPitch")) checkNoEmphasis(it.text, `${at}.text`, origin && childOrigin(origin, "text"));
    return [it.title, it.text];
  }) });
}

export function checkCard(sp: SpecPage, e: ElementOf<"card">, loc: string): void {
  checkNoEmphasis(e.title ?? "", `${loc}（card）.title`, sp.originAt("title"));
  if (has(e, "numShape") && !has(e, "num")) throw new KumuError(`${loc}（card）.numShape: 番号（num）の形なので、num を書いたカードで使う`);
  if (cardBorder(e) && e.shape !== undefined && e.shape !== "rectangle")
    sp.warn(`${loc}（card）: 帯（${cardBorder(e)}）は四角のカードにだけ描くので、shape: ${e.shape} のカードには描かない。帯を描くなら shape を外す`);
  if (has(e, "num") && e.shape === "round-rectangle" && !has(e, "numShape"))
    sp.warn(`${loc}（card）.shape: カードの輪郭の形になった（round-rectangle は既定の角丸）。番号の形なら numShape に書く`);
}

/** カードの印（icon・num・image のどれか）。2 つ以上なら止める。 */
export function cardMark(e: ElementOf<"card">): string | null {
  const ms = ["icon", "num", "image"].filter((k) => has(e, k));
  if (ms.length > 1) throw new KumuError(`カードの印は icon・num・image のどれか 1 つ: ${ms.join("・")}`);
  return ms[0] ?? null;
}

/** カードに書いた装飾帯のキー。 */
export function cardBorder(e: ElementOf<"card">): string | undefined {
  return has(e, "accentBar") ? "accentBar" : undefined;
}

/** カードの角と帯の、書いたときだけ渡す Deck の引数。帯は四角のカードにだけ描く（角丸に沿う帯は Slides で描けない）。 */
export function cardEdge(e: ElementOf<"card">): Pick<CardOptions, "corner" | "edge" | "edge_color"> {
  const s: string | undefined = e.shape, b = cardBorder(e);
  const corner = s === undefined ? {} : { corner: ({ rectangle: "square", "round-rectangle": "round" } as Record<string, string>)[s] ?? s };
  return b && (s === undefined || s === "rectangle") ? { ...corner, edge: e.accentBar!.side, edge_color: specColor(e.accentBar!.color) } : corner;
}

/** 濃い地の印のないカード。 */
export function darkCard(e: ElementOf<"card">, loc: string): boolean {
  if (!has(ON_FILL, e.backgroundColor)) return false;
  if (has(e, "itemPitch")) throw new KumuError(`${loc}（card）: 濃い地（${e.backgroundColor}）のカードに itemPitch は使えない（文字の色を地に合わせられない）。地を CARD・PANEL にするか、itemPitch を外す`);
  return true;
}

/** 印のあるカード。h が null なら置かずに高さ（と最小の高さ least）を返す。 */
export function marked(sp: SpecPage, e: ElementOf<"card">, x: number, y: number, w: number, h: number | null, loc: string): { h: number; least: number } | undefined {
  const m = cardMark(e), fill: string = e.backgroundColor ?? "CARD";
  const [on, emph] = (ON_FILL[fill] ?? ["TEXT", "ACCENT_TEXT"]).map((c) => specColor(c)) as [string, string];
  const size = m === null ? 0 : m === "image" ? MARK_IMG : MARK;
  const mw = m === "num" ? numW(e.num!, "medium", deckShape(e.numShape ?? "ellipse"), sp.metrics) : size;
  const center = e.align === "center", valign = e.valign ?? null;
  if (center && valign === "middle") throw new KumuError(`${loc}（card）: 印を上に置く align center と、valign middle は一緒に使えない`);
  const [body, bul] = cardBody(e, loc, emph);
  const bs = e.fontSize ?? 11;
  const hs = e.titleFontSize || bs;
  const head: Part[] = e.title ? [[e.title, { bold: true, size: hs, color: specColor(has(ON_FILL, fill) ? "ON_INVERSE" : "HEADING") }]] : [];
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
    sp.warn(`${loc}（card）: 中身の高さ ${fixed(hi - lo)} in がカードの高さ ${fixed(h)} in の半分までで、上寄せのため下が上より ${fixed(h - need)} in 広く空く。`
      + '"valign": "middle" にするか、h を外して中身に合わせる（隣のカードと見出しの高さをそろえるなら "valign": "top" を書く）');
  sp.emit("card", loc, e, { x, y, w, h, fill: specColor(fill), line: specColor(e.borderColor ?? (fill === "CARD" ? "RULE" : null)), ...cardEdge(e) });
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
  else if (m === "num") sp.emit("num", `${loc}.num`, null, { n: e.num!, cx: mx + mw / 2, cy: my + size / 2, size: "medium", fill: ACCENT, ...(has(e, "numShape") ? { shape: deckShape(e.numShape!) } : {}) });
  else if (m === "image") sp.emit("image", `${loc}.image`, null, { src: imageSrc(sp, { src: e.image! }, loc), x: mx, y: my, w: size, h: size, alt: e.title ?? null });
  const tx = center || m === null ? x + mi : mx + mw + MARK_GAP;
  const align = center ? "CENTER" : "START";
  if (head.length) sp.emit("text", `${loc}.head`, null, { x: tx, y: ty, w: tw, h: Math.max(hh, 0.2), parts: head, size: hs, color: on, spacing: 100, edge: true, align });
  if (nonEmpty(body))
    sp.emit("text", `${loc}.text`, null, { x: tx, y: ty + hh + (head.length ? HEAD_GAP : 0), w: tw, h: Math.max(bh, 0.2), parts: body!, size: bs, color: on, spacing: 125, edge: true, bullets: bul, align });
  return undefined;
}

export function cardBody(e: ElementOf<"card">, loc: string, emph: string = ACCENT_TEXT): [Parts | null, boolean] {
  if (e.text && truth(e.items)) throw new KumuError(`${loc}（card）: text と items はどちらか 1 つ`);
  if ((e.items ?? []).some(([, b]: string[]) => !strip(b!))) throw new KumuError(`${loc}（card）: items に説明のない項目がある。見出しと説明の組でないなら、text の箇条書き（- ）にする`);
  if (truth(e.items)) {
    const parts: Part[] = [];
    (e.items as string[][]).forEach(([h2, b0], i) => {
      const b = specMd(b0!, ACCENT_TEXT, loc);
      parts.push([h2 + "\n", { bold: true }], ...(typeof b === "string" ? [b] : b), ...(i < e.items!.length - 1 ? ["\n\n"] : []));
    });
    return [parts, false];
  }
  const [s, bul] = specBullets(e.text ?? "", `${loc}（card）`);
  return [s ? specMd(s, emph, loc) : null, bul];
}

export function measureCard(sp: SpecPage, e: ElementOf<"card">, w: number, loc: string, least: boolean): number {
  const size = e.fontSize ?? 11;
  if (cardMark(e) || darkCard(e, loc)) return marked(sp, e, 0, 0, w, null, loc)![least ? "least" : "h"];
  if (has(e, "itemPitch")) return cardH(w, { head: e.title ?? null, items: (e.items ?? []).map((x) => [...x] as [string, string]), step: e.itemPitch, size, least, hs: e.titleFontSize ?? null }, sp.metrics);
  const [body, bul] = cardBody(e, loc);
  return cardH(w, { head: e.title ?? null, body, bullets: bul, size, least, hs: e.titleFontSize ?? null }, sp.metrics);
}

export function placeCard(sp: SpecPage, e: ElementOf<"card">, x: number, y: number, w: number, h: number, loc: string): void {
  if (e.shape !== "rectangle" && !(e.shape === undefined && cardBorder(e))) {
    const bs = e.fontSize ?? 11;
    const pill = PILL_MAX * (1 + cardGrow(e.title ? Math.max(e.titleFontSize || bs, bs) : bs) / 0.18);
    const diameter = e.shape === "pill" ? Math.min(w, h) : Math.min(sp.env.theme.radius * 2, w, h);
    if (diameter > pill)
      sp.warn(e.shape === "pill" ? `${loc}（card）: ピルの短い辺が ${fixed(Math.min(w, h))} in で ${fixed(pill)} in より大きく、半円が文字にかかる見込み。`
        + "背の高いカードと同じ行に置かない、文字を減らす、shape を外すのどれかにする"
        : `${loc}（card）: 角丸の丸み（テーマの cornerRadius ${fixed(diameter / 2)} in）が文字領域にかかる見込み。cornerRadius を小さくして、文字が輪郭の内側に収まるか確認する`);
  }
  if (cardMark(e) || darkCard(e, loc)) {
    marked(sp, e, x, y, w, h, loc);
    return;
  }
  if ((e.align || e.valign) && !cardMark(e)) throw new KumuError(`${loc}（card）: align・valign は、印（icon・num・image）のあるカードで使う`);
  const colors = { fill: specColor(e.backgroundColor ?? "CARD"), line: specColor(e.borderColor ?? ((e.backgroundColor ?? "CARD") === "CARD" ? "RULE" : null)), ...cardEdge(e) };
  const sizes = Object.fromEntries(([["fontSize", "size"], ["titleFontSize", "head_size"]] as const).filter(([k]) => has(e, k)).map(([k, k2]) => [k2, e[k]])); // 書いたときだけ渡す
  if (has(e, "itemPitch")) {
    if (!truth(e.items) || (e.items as string[][]).some(([, b]) => /\*\*|\]\(|<br>|\{\p{Nd}/u.test(b!))) throw new KumuError(`${loc}（card）: itemPitch は items と使い、items に記法を書かない`);
    return sp.emit("card", loc, e, { x, y, w, h, head: e.title ?? null, items: (e.items as [string, string][]).map((t) => [...t]), step: e.itemPitch, ...colors, ...sizes });
  }
  const [body, bul] = cardBody(e, loc);
  return sp.emit("card", loc, e, { x, y, w, h, head: e.title ?? null, body, bullets: bul, ...colors, ...sizes });
}
