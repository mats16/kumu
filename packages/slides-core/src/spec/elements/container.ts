// row・stack・grid・frame と、部品を上から積む自動の配置（placeItems）。
import { onGround } from "@kumu/elements/palette";
import { KumuError } from "@kumu/core/errors";
import { getOrigin, setOrigin } from "@kumu/core/origin";
import { roundHalfEven, sum } from "@kumu/core/py";
import { ARROW_PAD, GAP, GAP_ARROW, minArrowSpan, MARK_IMG, STRETCH, VALIGN_LAST } from "../../layout/constants.ts";
import { firstPt } from "../../measure.ts";
import type { Pt } from "../geometry.ts";
import { specBullets, specMd } from "@kumu/elements/spec/md";
import { has, isDict } from "@kumu/elements/spec/schema";
import type { AnyElement, Merged, Placed, R, ElementLayout } from "../element-layout.ts";
import type { ElementOf, SpecElement } from "@kumu/elements/spec/types";
import { fixed, minBy, truth } from "@kumu/elements/spec/util";

/** row と grid（grid にない arrows・itemRatios・valign と、row にない columns は undefined） */
export type RowLike = Merged<ElementOf<"row" | "grid">>;
import { uEnds } from "./arrow.ts";

export function widths(sp: ElementLayout, e: RowLike, w: number, loc: string): [number[], number] {
  const items = e.items!.filter((c) => c.type !== "arrow");
  const gap: number = e.gap ?? (truth(e.arrows) ? GAP_ARROW : GAP);
  if (e.type === "grid") return [Array(items.length).fill((w - gap * (e.columns! - 1)) / e.columns!), gap];
  const free = w - gap * (items.length - 1);
  const r = e.itemRatios;
  if (r && truth(r)) {
    if (r.length !== items.length) throw new KumuError(`${loc}: got ${r.length} itemRatios for ${items.length} items`);
    return [r.map((x) => (free * x) / sum(r)), gap];
  }
  const fx = items.map((c) => sp.fixedW(c));
  const flex = fx.filter((f) => f === null).length, used = sum(fx.filter((f): f is number => !!f)), rest = free - used;
  if (rest < 0 || (flex && rest <= 0.3)) throw new KumuError(`${loc}: insufficient width (${fixed(w)} in available for ${fixed(used)} in of fixed-width elements and ${fixed(gap * (items.length - 1))} in of gaps)`);
  return [fx.map((f) => (f !== null ? f : rest / flex)), gap];
}

export function rowsOf(e: RowLike): SpecElement[][] {
  const items = e.items!.filter((c) => c.type !== "arrow");
  const n = e.type === "grid" ? e.columns! : items.length;
  const out: SpecElement[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

/** arrow は配置せず後で引くため、id を接続先として登録しない。 */
export function elementId(item: unknown): string | undefined {
  return isDict(item) && item.type !== "arrow" && typeof item.id === "string" ? item.id : undefined;
}

/** 並べた部品どうしを結ぶ矢印があれば、矢印のある row と同じ間隔を既定にする（縦の流れ）。 */
export function stackGap(sp: ElementLayout, items: unknown[], fallback: number): number {
  const ids = new Set(items.map(elementId).filter((id) => id !== undefined));
  const endpointId = (endpoint: unknown): string | undefined => typeof endpoint !== "string" ? undefined
    : sp.declaredIds.has(endpoint) || sp.ids.has(endpoint) || !endpoint.includes(".") ? endpoint : endpoint.slice(0, endpoint.lastIndexOf("."));
  return items.some((item) => {
    if (!isDict(item) || item.type !== "arrow") return false;
    const from = endpointId(item.from), to = endpointId(item.to);
    return from !== undefined && to !== undefined && from !== to && ids.has(from) && ids.has(to);
  }) ? GAP_ARROW : fallback;
}

// ---- 置く ----
/** 枠にはグループの ID を引き継ぎ、見出しと子は同じ左上を原点にする。 */
export function placeGroup(sp: ElementLayout, e: ElementOf<"group">, x: number, y: number, w: number, h: number, loc: string): void {
  const box: ElementOf<"box"> = { ...e, type: "box", shape: "round-rectangle", borderColor: e.borderColor ?? "RULE" };
  const origin = getOrigin(e);
  if (origin) setOrigin(box, origin);
  sp.place(box, x, y, w, h, loc);
  if (e.iconColor && !e.icon) throw new KumuError(`${loc} (group).iconColor: supply an icon or omit iconColor`);
  if (e.icon) {
    if (w < 0.64 || h < 0.5) throw new KumuError(`${loc} (group): enlarge the group to fit the icon or omit icon`);
    sp.place({ type: "icon", icon: e.icon, size: 0.34, color: e.iconColor ?? onGround(sp.bg)[0] }, x + 0.15, y + 0.08, 0.34, 0.34, `${loc}.icon`);
  }
  if (e.title) {
    const left = e.icon ? 0.61 : 0.15, width = w - left - 0.15;
    const title: ElementOf<"text"> = { type: "text", text: e.title, bold: true, valign: "middle" };
    if (width <= 0 || h < 0.5 || sp.measure(title, width, loc) > 0.5)
      throw new KumuError(`${loc} (group).title: shorten the heading or enlarge the group to fit the 0.5 in header`);
    sp.place(title, x + left, y, width, 0.5, `${loc}.title`);
  }
  placeItems(sp, e.items, x, y, w, 0, `${loc}.items`, { frame: h });
}

/** items を上から順に gap を空けて並べ、下端を返す。frame を渡すと、部品の x・y を (x, y) からの位置にする。 */
export function placeItems(sp: ElementLayout, items: unknown[], x: number, y: number, w: number, gap: number, loc: string, { frame = null, fitLast }: {
  frame?: number | null;
  fitLast?: (element: SpecElement, y: number, height: number) => [number, number];
} = {}): number {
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
    if (fitLast && items.slice(i + 1).every((c) => isDict(c) && c.type === "arrow")) [y, eh] = fitLast(e, y, eh);
    else if (e.type === "row" && e.valign === "middle") throw new KumuError(`${l} (row): ${VALIGN_LAST}`);
    if (frame && (v.x! + ew > w + 0.01 || v.y! + eh > frame + 0.01))
      throw new KumuError(`${l} (${e.type}): element exceeds the frame. From the top left of the page, the element ends at right ${fixed(x + v.x! + ew)} in, bottom ${fixed(y + v.y! + eh)} in. `
        + `Frame ends at right ${fixed(x + w)} in, bottom ${fixed(y + frame)} in.`);
    sp.place(e, frame ? x + v.x! : x, frame ? y + v.y! : y, ew, eh, l);
    if (frame) spans.push([v.y!, v.y! + eh]);
    else {
      bottom = y + eh;
      y = bottom + gap;
    }
  }));
  if (frame && arrows && spans.length >= 3 && Math.max(...spans.map((s) => s[0])) < Math.min(...spans.map((s) => s[1]))
    && !(items as SpecElement[]).some((c) => c.type === "group" || (c.type === "arrow" && uEnds(sp, c))))
    sp.warn(`${loc}: use a row with "arrows": true and cards with markers or tags for a horizontal flow. `
      + "This fills the body width and aligns heights and arrows.");
  if (frame) {
    const mine = new Set(items.map((_, i) => `${loc}[${i}]`));
    besideMark(sp, sp.placed.slice(first).filter((p) => mine.has(p[1])));
  }
  return bottom;
}

/** frame に x・y で置いた印と、その右の塗りのない文字の、中心のずれを知らせる。 */
export function besideMark(sp: ElementLayout, placed: Placed[]): void {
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
    const fix = ([["text", e.y! + d], ["marker", me.y! - d]] as [string, number][]).filter(([, v]) => v >= 0).map(([k, v]) => `set ${k} y to ${fixed(v)}`).join(" or ");
    sp.warn(`${l} (text): center differs from ${ml} (${me.type}) on the left by ${fixed(Math.abs(d))} in (marker is ${d > 0 ? "lower" : "higher"}). `
      + `To align them, ${fix}. A list item centers the marker on the first line.`, getOrigin(e));
  }
}

/** row・grid: 列の幅を決め、行ごとに高さをそろえる */
export function placeRow(sp: ElementLayout, e: RowLike, x: number, y: number, w: number, loc: string): void {
  const kind: string = e.type;
  if (rowsOf(e).some((r) => r.some((c) => c.type === "num" || c.type === "icon") && r.some((c) => c.type === "text" && !(truth(c.backgroundColor) || truth(c.borderColor)))))
    sp.warn(`${loc} (${kind}): placing a number or icon next to text in a ${kind} aligns their tops, leaving the text above the marker center. Use a list instead.`);
  const [ws, gap] = widths(sp, e, w, loc);
  if (truth(e.arrows) && ws.length > 1) {
    const span = gap - 2 * ARROW_PAD;
    const fix = `Omit gap for the default ${GAP_ARROW} in or set gap to ${GAP_ARROW} if the theme overrides it.`;
    if (span <= 0) throw new KumuError(`${loc} (row).gap: arrows would disappear or point backwards after padding. ${fix}`);
    if (span < minArrowSpan())
      sp.warn(`${loc} (row).gap: only ${fixed(span)} in remains for each arrow after padding. ${fix}`);
  }
  if (kind === "row" && !truth(e.arrows) && Math.max(...ws) - Math.min(...ws) < 0.01 && !sp.quiet.has("unaligned-row")) { // 同じ形の列（unaligned-row）
    const stacks = e.items!.filter((c) => c.type === "stack");
    const cols = stacks.map((stack) => stack.items.filter((item) => item.type !== "arrow"));
    const shapes = cols.map((c) => c.map((t) => t.type as string));
    if (cols.length === ws.length && ws.length > 1 && shapes[0]!.length > 1 && shapes.every((s) => s.join("\0") === shapes[0]!.join("\0"))) {
      const offsets = cols.map((items, column) => {
        const stack = stacks[column]!, gap = stack.gap ?? stackGap(sp, stack.items, GAP);
        let top = 0;
        return items.map((item) => {
          const offset = top;
          top += sp.measure(item, sp.slotW(item, ws[column]!), loc) + gap;
          return offset;
        });
      });
      if (offsets[0]!.some((_, row) => Math.max(...offsets.map((column) => column[row]!)) - Math.min(...offsets.map((column) => column[row]!)) > 0.03))
        sp.warn(`${loc} (row): adjacent stacks have the same structure but different item heights or gaps, misaligning later rows. Arrange items in row order in a grid (columns: ${cols.length})`
          + " to align heights within each row (unaligned-row).");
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

export function measureStack(sp: ElementLayout, e: ElementOf<"stack">, w: number, loc: string): number {
  const hs = e.items.map((c, i) => [c, i] as const).filter(([c]) => c.type !== "arrow").map(([c, i]) => sp.measure(c, sp.slotW(c, w), `${loc}.items[${i}]`));
  return sum(hs) + (e.gap ?? stackGap(sp, e.items, GAP)) * Math.max(hs.length - 1, 0);
}

export function measureRow(sp: ElementLayout, e: RowLike, w: number, loc: string): number {
  const [ws, gap] = widths(sp, e, w, loc);
  let k = 0;
  const rows = rowsOf(e);
  return sum(rows.map((row) => Math.max(...row.map((c) => sp.measure(c, ws[k++]!, loc))))) + gap * (rows.length - 1);
}
