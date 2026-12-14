// list（印と文字の並び）。
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin } from "@kumu/core/origin";
import { strip, sum } from "@kumu/core/py";
import { type Part, type Parts, type TextMetrics } from "@kumu/core/text";
import { HEAD_GAP, HEAD_PT, LIST_GAP, MARK_GAP, NUM } from "../../layout/constants.ts";
import { ON_FILL } from "@kumu/elements/palette";
import { firstPt, numW, specTextH } from "../../measure.ts";
import { checkNoEmphasis, specBullets, specColor, specMd, specPlain } from "@kumu/elements/spec/md";
import { has, isDict, LIST_ITEM, MARK_KEYS, specCheck, type Obj } from "@kumu/elements/spec/schema";
import type { ElementLayout } from "../element-layout.ts";
import type { ElementOf } from "@kumu/elements/spec/types";
import { fixed, nonEmpty } from "@kumu/elements/spec/util";

type ListItem = Exclude<ElementOf<"list">["items"][number], string>;
/** 項目の印の (種類, 印)。num は書いた数か桁をそろえた文字 */
export type ListMark = ["num", string | number] | ["icon" | "image", string];
import { imageSrc } from "./image.ts";

export function checkList(e: ElementOf<"list">, loc: string): void {
  (e.items as unknown[]).forEach((it0, i) => {
    const l = `${loc} (list).items[${i}]`;
    if (isDict(it0)) {
      specCheck(it0, LIST_ITEM, l);
      const ms = MARK_KEYS.filter((k) => has(it0, k));
      if (ms.length > 1) throw new KumuError(`${l}: choose only one item marker from icon, num and image: ${ms.join(", ")}`);
    }
    const it: Obj = typeof it0 === "string" ? { text: it0 } : (it0 as Obj);
    const origin = getOrigin(it0);
    checkNoEmphasis(it.title ?? "", `${l}.title`, origin && childOrigin(origin, "title"));
    if (typeof it.num === "string") checkNoEmphasis(it.num, `${l}.num`, origin && childOrigin(origin, "num"));
    if (!(strip(specPlain(specMd(it.text ?? "", undefined, l))) || strip(it.title ?? ""))) throw new KumuError(`${l}: supply text or title to avoid an item with only a marker`);
    if (specBullets(it.text ?? "", l)[1]) throw new KumuError(`${l}: list items cannot contain bullets ("- "). Split the item or use a card.`);
  });
}

/** list の項目ごとの (場所, 印の種類, 印, 見出しの parts, 本文の parts, 見出しの高さ, 本文の高さ, 文字の上端, 印の上端, 項目の高さ)。 */
export function listRows(sp: ElementLayout, e: ElementOf<"list">, w: number, loc: string): [string, ...ListMark, Part[], Parts, number, number, number, number, number][] {
  const d = NUM[e.size ?? "medium"]![0], emph = specColor((has(ON_FILL, sp.bg) ? ON_FILL[sp.bg!]! : ["TEXT", "ACCENT_TEXT"])[1]!);
  const marks = listMarks(e);
  const mw = listMarkW(e, marks, sp.metrics);
  const tw = w - mw - MARK_GAP;
  if (tw <= 0.3) throw new KumuError(`${loc} (list): insufficient width (${fixed(w)} in available for a ${fixed(mw)} in marker and ${MARK_GAP} in gap)`);
  return e.items.map((it0, i) => {
    const mark = marks[i]!;
    const it: ListItem = typeof it0 === "string" ? { text: it0 } : it0, l = `${loc}.items[${i}]`;
    const head: Part[] = strip(it.title ?? "") ? [[it.title!, { bold: true, size: HEAD_PT }]] : []; // 空白だけの見出しは置かない
    let body: Parts = specMd(it.text ?? "", emph, l);
    body = strip(specPlain(body)) ? body : []; // 記法を外して空白だけの本文は置かない
    const hh = head.length ? specTextH(head, tw, HEAD_PT, 100, 0, false, false, false, sp.metrics) : 0;
    const bh = nonEmpty(body) ? specTextH(body, tw, 11, null, 0, false, false, false, sp.metrics) : 0;
    const first = ((head.length ? HEAD_PT : firstPt(body, 11, tw, sp.metrics)) * 1.2) / 72; // 1 行目の高さ
    const ty = Math.max((d - first) / 2, 0), my = Math.max((first - d) / 2, 0);
    return [l, ...mark, head, body, hh, bh, ty, my, Math.max(my + d, ty + hh + (head.length && nonEmpty(body) ? HEAD_GAP : 0) + bh)];
  });
}

/** list の項目ごとの (印の種類, 印)。 */
export function listMarks(e: ElementOf<"list">): ListMark[] {
  return e.items.map((it0, i) => {
    const it: ListItem = isDict(it0) ? it0 : {};
    const m = MARK_KEYS.find((k) => has(it, k));
    // 書いた印のキーと値の組（icon・image は文字、num は文字か数）は schema が確かめた
    const [kind, v] = (m ? [m, it[m]] : has(e, "icon") ? ["icon", e.icon] : ["num", (e.start ?? 1) + i]) as ListMark;
    return (kind === "num" && Number.isInteger(v) && has(e, "digits") ? [kind, (v as number) < 0 ? "-" + String(-v).padStart(e.digits! - 1, "0") : String(v).padStart(e.digits!, "0")] : [kind, v]) as ListMark;
  });
}

/** list の印の列の幅。いちばん広い印に合わせる。 */
export function listMarkW(e: ElementOf<"list">, marks: ListMark[], metrics?: TextMetrics): number {
  const size = e.size ?? "medium", shape = e.shape ?? "ellipse";
  return Math.max(...marks.map(([kind, v]) => (kind === "num" ? numW(v, size, shape, metrics) : NUM[size]![0])));
}

export function placeList(sp: ElementLayout, e: ElementOf<"list">, x: number, y: number, w: number, loc: string): void {
  const dark = has(ON_FILL, sp.bg);
  const on = specColor(dark ? ON_FILL[sp.bg!]![0] : "TEXT");
  const size = e.size ?? "medium";
  const d = NUM[size]![0], mw = listMarkW(e, listMarks(e), sp.metrics);
  const tx = x + mw + MARK_GAP, tw = w - mw - MARK_GAP, mx = x + (mw - d) / 2; // mx はアイコン・画像の左端
  listRows(sp, e, w, loc).forEach(([l, kind, v, head, body, hh, bh, ty, my, ih], i) => sp.within(sp.originAt("items", i), () => {
    if (kind === "num") sp.emit("num", `${l}.num`, null, { n: v, cx: x + mw / 2, cy: y + my + d / 2, size, fill: specColor(e.markColor ?? "ACCENT"), ...(has(e, "shape") ? { shape: e.shape! } : {}) });
    else if (kind === "icon") sp.emit("icon", `${l}.icon`, null, { name: v as string, x: mx, y: y + my, size: d, color: sp.env.hexOf(has(e, "markColor") ? specColor(e.markColor!) : on) });
    else sp.emit("image", `${l}.image`, null, { src: imageSrc(sp, { src: v as string }, l), x: mx, y: y + my, w: d, h: d, alt: specPlain(head.length ? head : body) });
    if (head.length) sp.emit("text", `${l}.head`, null, { x: tx, y: y + ty, w: tw, h: Math.max(hh, 0.2), parts: head, size: HEAD_PT, color: dark ? on : specColor("HEADING"), spacing: 100, edge: true });
    if (nonEmpty(body)) // 見出しがあれば、本文は灰色の補足
      sp.emit("text", `${l}.text`, null, { x: tx, y: y + ty + hh + (head.length ? HEAD_GAP : 0), w: tw, h: Math.max(bh, 0.2), parts: body, size: 11,
        color: specColor(head.length ? (dark ? "ON_INVERSE_MUTED" : "MUTED") : on), edge: true });
    y += ih + (e.gap ?? LIST_GAP);
  }));
}

export function measureList(sp: ElementLayout, e: ElementOf<"list">, w: number, loc: string): number {
  const rows = listRows(sp, e, w, loc);
  return sum(rows.map((r) => r[9])) + (e.gap ?? LIST_GAP) * (rows.length - 1);
}
