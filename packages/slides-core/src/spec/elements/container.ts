// row・stack・grid・frame と、部品を上から積む自動の配置（placeItems）。
import { KumuError } from "@kumu/core/errors";
import { getOrigin } from "@kumu/core/origin";
import { roundHalfEven, sum } from "@kumu/core/py";
import { ARROW_PAD, G_GROW, GAP, GAP_ARROW, MARK_IMG, STRETCH, VALIGN_LAST } from "../../consts.ts";
import { firstPt } from "../../measure.ts";
import type { Pt } from "../geometry.ts";
import { specBullets, specMd } from "../md.ts";
import { has, isDict } from "../schema.ts";
import type { AnyElement, ElementOf, Merged, Placed, R, SpecElement, SpecPage } from "../page.ts";
import { fixed, minBy, truth } from "../util.ts";

/** row と grid（grid にない arrows・itemRatios・valign と、row にない columns は undefined） */
export type RowLike = Merged<ElementOf<"row" | "grid">>;
import { uEnds } from "./arrow.ts";

export function widths(sp: SpecPage, e: RowLike, w: number, loc: string): [number[], number] {
  const items = e.items!.filter((c) => c.type !== "arrow");
  const gap: number = e.gap ?? (truth(e.arrows) ? GAP_ARROW : GAP);
  if (e.type === "grid") return [Array(items.length).fill((w - gap * (e.columns! - 1)) / e.columns!), gap];
  const free = w - gap * (items.length - 1);
  const r = e.itemRatios;
  if (r && truth(r)) {
    if (r.length !== items.length) throw new KumuError(`${loc}: itemRatios の数（${r.length}）が items の数（${items.length}）と違う`);
    return [r.map((x) => (free * x) / sum(r)), gap];
  }
  const fx = items.map((c) => sp.fixedW(c));
  const flex = fx.filter((f) => f === null).length, used = sum(fx.filter((f): f is number => !!f)), rest = free - used;
  if (rest < 0 || (flex && rest <= 0.3)) throw new KumuError(`${loc}: 幅が足りない（${fixed(w)} in に、決まった幅の部品が ${fixed(used)} in と間が ${fixed(gap * (items.length - 1))} in）`);
  return [fx.map((f) => (f !== null ? f : rest / flex)), gap];
}

export function rowsOf(e: RowLike): SpecElement[][] {
  const items = e.items!.filter((c) => c.type !== "arrow");
  const n = e.type === "grid" ? e.columns! : items.length;
  const out: SpecElement[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

// ---- 置く ----
/** items を上から順に gap を空けて並べ、下端を返す。frame を渡すと、部品の x・y を (x, y) からの位置にする。 */
export function placeItems(sp: SpecPage, items: unknown[], x: number, y: number, w: number, gap: number, loc: string, frame: number | null = null): number {
  const origin: Pt = [x, y], spans: [number, number][] = [], first = sp.placed.length;
  let bottom = y, arrows = false;
  items.forEach((item, i) => sp.within(getOrigin(item), () => {
    const l = `${loc}[${i}]`;
    sp.check(item, l, frame !== null);
    const e = item as SpecElement, v: AnyElement = e; // check が確かめ、中の形に直した
    if (e.type === "arrow") {
      sp.arrows.push([e, l, origin, frame ? [w, frame] : null]);
      arrows = true;
      return;
    }
    const ew = frame ? sp.fixedW(e)! : sp.slotW(e, w);
    let eh = sp.measure(e, ew, l);
    const last = loc === sp.body && items.slice(i + 1).every((c) => isDict(c) && c.type === "arrow"); // 本文の最後の部品
    if (e.type === "gantt" && last && sp.room) eh += Math.min(G_GROW * e.rows.length, Math.max(sp.room - y - eh, 0));
    // 幅から求めた画像の高さが本文からはみ出す場合は、残りの高さに収める。
    if (e.type === "image" && !has(e, "h") && last && sp.room && sp.room - y > 0) eh = Math.min(eh, sp.room - y);
    if (e.type === "row" && e.valign === "middle") {
      if (!last) throw new KumuError(`${l}（row）: ${VALIGN_LAST}`);
      y += Math.max(sp.room! - y - eh, 0) / 2;
    }
    if (frame && (v.x! + ew > w + 0.01 || v.y! + eh > frame + 0.01))
      throw new KumuError(`${l}（${e.type}）: frame の外に出る（ページの左上から、部品は右端 ${fixed(x + v.x! + ew)} in・下端 ${fixed(y + v.y! + eh)} in、`
        + `frame は右端 ${fixed(x + w)} in・下端 ${fixed(y + frame)} in）`);
    sp.place(e, frame ? x + v.x! : x, frame ? y + v.y! : y, ew, eh, l);
    if (frame) spans.push([v.y!, v.y! + eh]);
    else {
      bottom = y + eh;
      y = bottom + gap;
    }
  }));
  if (frame && arrows && spans.length >= 3 && Math.max(...spans.map((s) => s[0])) < Math.min(...spans.map((s) => s[1]))
    && !(items as SpecElement[]).some((c) => c.type === "arrow" && uEnds(sp, c)))
    sp.warn(`${loc}: 横 1 列に並べて矢印でつないだ図は、row の "arrows": true に印のあるカードか tag を並べて書ける（幅を本文いっぱいに使い、`
      + "高さと矢印の位置がそろう）");
  if (frame) {
    const mine = new Set(items.map((_, i) => `${loc}[${i}]`));
    besideMark(sp, sp.placed.slice(first).filter((p) => mine.has(p[1])));
  }
  return bottom;
}

/** frame に x・y で置いた印と、その右の塗りのない文字の、中心のずれを知らせる。 */
export function besideMark(sp: SpecPage, placed: Placed[]): void {
  const marks = placed.filter(([k, , r]) => ["icon", "num", "image"].includes(k) && r[3] <= MARK_IMG + 0.01).map(([, l, r, , , e]) => [l, r, e] as const);
  const words = placed.filter(([k]) => k === "text" || k === "tag").map(([, l, r, , plain, e]) => [l, r, plain && (e.valign ?? "top") === "top", e] as const);
  const pairsM = new Map<string, [string, R, AnyElement, R, AnyElement]>();
  for (const [ml, [mx, my, mw, mh], me] of marks) {
    const beside = words.filter((t) => mx + mw / 2 < t[1][0] && t[1][0] <= mx + mw + 0.5 && t[1][1] < my + mh && my < t[1][1] + t[1][3]);
    if (!beside.length) continue;
    const [l, r, checkable, e] = minBy(beside, (t) => t[1][1]);
    if (checkable && (!pairsM.has(l) || mx > pairsM.get(l)![1][0])) pairsM.set(l, [ml, [mx, my, mw, mh], me, r, e]);
  }
  for (const [l, [ml, [, my, , mh], me, [, y, w], e]] of pairsM) {
    const [s, bul] = specBullets(e.text!);
    const size = e.fontSize ?? 11;
    const line = (firstPt(specMd(s, undefined, l), size, w - (bul ? (size * 1.3) / 72 : 0), sp.metrics) * 1.2) / 72;
    const d = my + mh / 2 - (y + line / 2);
    if (my >= y + line || roundHalfEven(Math.abs(d), 2) <= 0.02) continue;
    const fix = ([["text の", e.y! + d], ["印の", me.y! - d]] as [string, number][]).filter(([, v]) => v >= 0).map(([k, v]) => `${k} y を ${fixed(v)}`).join(" にするか、");
    sp.warn(`${l}（text）: 左の ${ml}（${me.type}）と中心が ${fixed(Math.abs(d))} in ずれる（印が${d > 0 ? "下" : "上"}）。`
      + `${fix} にする（印と文字を list の項目にすれば、印の中心が 1 行目にそろう）`, getOrigin(e));
  }
}

/** row・grid: 列の幅を決め、行ごとに高さをそろえる */
export function placeRow(sp: SpecPage, e: RowLike, x: number, y: number, w: number, loc: string): void {
  const kind: string = e.type;
  if (rowsOf(e).some((r) => r.some((c) => c.type === "num" || c.type === "icon") && r.some((c) => c.type === "text" && !(truth(c.backgroundColor) || truth(c.borderColor)))))
    sp.warn(`${loc}（${kind}）: 番号かアイコンと文字を同じ行に並べた（${kind} は上端をそろえるので、文字が印の中心より上に出る）。印と文字の並びは list にする`);
  const [ws, gap] = widths(sp, e, w, loc);
  if (kind === "row" && !truth(e.arrows) && Math.max(...ws) - Math.min(...ws) < 0.01 && !sp.quiet.has("slides-visual-024")) { // 同じ形の列（slides-visual-024）
    const cols = e.items!.filter((c) => c.type === "stack").map((c) => c.items.filter((t) => t.type !== "arrow"));
    const shapes = cols.map((c) => c.map((t) => t.type as string));
    if (cols.length === ws.length && ws.length > 1 && shapes[0]!.length > 1 && shapes.every((s) => s.join("\0") === shapes[0]!.join("\0"))) {
      const hs = cols.map((c, ci) => c.map((t) => sp.measure(t, sp.slotW(t, ws[ci]!), loc)));
      if (Array.from({ length: shapes[0]!.length - 1 }, (_, i) => i).some((i) => Math.max(...hs.map((hh) => hh[i]!)) - Math.min(...hs.map((hh) => hh[i]!)) > 0.03))
        sp.warn(`${loc}（row）: 同じ形の stack を並べたが、段の高さがそろわず、下の段の上端がずれる。段の順に grid（columns: ${cols.length}）に並べる`
          + "（grid は行ごとに高さをそろえる。slides-visual-024、deck-design）");
    }
  }
  let wi = 0, cy = y, k = 0;
  for (const row of rowsOf(e)) {
    const cw = row.map(() => ws[wi++]!);
    const hs = row.map((c, j) => sp.measure(c, cw[j]!, `${loc}.items[${k + j}]`));
    const rh = Math.max(...hs);
    const grow = row.map((c) => !has(c, "h") && ((STRETCH as readonly string[]).includes(c.type) || (c.type === "text" && (truth(c.backgroundColor) || truth(c.borderColor)))));
    let cx = x;
    row.forEach((c, j) => {
      const l = `${loc}.items[${k + j}]`;
      sp.place(c, cx, cy, cw[j]!, grow[j] ? rh : hs[j]!, l);
      if (truth(e.arrows) && j < row.length - 1)
        sp.emit("arrow", `${loc}.arrows[${k + j}]`, null, { x1: cx + cw[j]! + ARROW_PAD, y1: cy + rh / 2, x2: cx + cw[j]! + gap - ARROW_PAD, y2: cy + rh / 2 });
      cx += cw[j]! + gap;
    });
    k += row.length;
    cy += rh + gap;
  }
}

export function measureStack(sp: SpecPage, e: ElementOf<"stack">, w: number, loc: string): number {
  const hs = e.items.map((c, i) => [c, i] as const).filter(([c]) => c.type !== "arrow").map(([c, i]) => sp.measure(c, sp.slotW(c, w), `${loc}.items[${i}]`));
  return sum(hs) + (e.gap ?? GAP) * Math.max(hs.length - 1, 0);
}

export function measureRow(sp: SpecPage, e: RowLike, w: number, loc: string): number {
  const [ws, gap] = widths(sp, e, w, loc);
  let k = 0;
  const rows = rowsOf(e);
  return sum(rows.map((row) => Math.max(...row.map((c) => sp.measure(c, ws[k++]!, loc))))) + gap * (rows.length - 1);
}
