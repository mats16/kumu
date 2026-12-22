// arrow（矢印）: id か点の両端を結ぶ線、折れ線、U 字、番号の丸と札。
import { KumuError } from "@kumu/core/errors";
import { childOrigin, cloneWithOrigins, getOrigin, setOrigin } from "@kumu/core/origin";
import { ACCENT_TEXT, type RoleColor } from "@kumu/elements/palette";
import { ARROW_PAD, EMPH_PT, HEAD_IN, minArrowSpan, LABEL_GAP, MARK_CLEAR, NUM, NUM_END, OUTLINE, SITE, U_GAP } from "../../layout/constants.ts";
import { specTextW } from "../../measure.ts";
import { dist, partly, rectCross, rectDist, rectIn, segCross, segDist, segHits, type Pt, type Rect } from "../geometry.ts";
import { specColor, specMd } from "@kumu/elements/spec/md";
import { has } from "@kumu/elements/spec/schema";
import type { R, ElementLayout } from "../element-layout.ts";
import type { ElementOf } from "@kumu/elements/spec/types";
import { fixed, minBy, pairs, show, showText, TB } from "@kumu/elements/spec/util";

const LR: readonly unknown[] = ["left", "right"];
/** 箱の辺 */
type Side = NonNullable<ElementOf<"arrow">["labelSide"]>;
const maxBy = <T,>(xs: T[], key: (x: T) => number): T => xs.reduce((a, b) => (key(b) > key(a) ? b : a));
const cmpTuple = (a: (number | boolean)[], b: (number | boolean)[]): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return Number(a[i]) < Number(b[i]) ? -1 : 1;
  return 0;
};
const sameRect = (a: Rect, b: Rect): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];

export function connectArrows(sp: ElementLayout): void {
  // U 字は狭いものから引き、広いものがその外を回る（ほかの矢印は書いた順のまま先に）
  const order = sp.arrows.map((a) => [a, Boolean(uEnds(sp, a[0])), uSpan(sp, a[0])] as const);
  order.sort((x, y) => Number(x[1]) - Number(y[1]) || x[2] - y[2]);
  // 置き終えてから引くので、矢印ごとにその JSON の場所で引く（止める文・警告・線の図形）
  for (const [[e, l, origin, bounds]] of order) sp.within(getOrigin(e), () => link(sp, e, l, origin, bounds));
  arrowMarks(sp);
}

/** ID か [x, y] の両端から矢印を引く。 */
export function link(sp: ElementLayout, e: ElementOf<"arrow">, loc: string, origin: Pt, bounds: [number, number] | null = null): void {
  const split = (v: unknown, k: string): [unknown, string | null] => { // "<id>.<辺>" を id と辺に分ける
    if (e._ends) return e._ends[k === "from" ? 0 : 1];
    if (typeof v !== "string" || sp.ids.has(v) || !v.includes(".")) return [v, null];
    const at = v.lastIndexOf(".");
    const i = v.slice(0, at), side = v.slice(at + 1);
    if (!has(SITE, side))
      throw new KumuError(sp.ids.has(i) ? `${loc} (arrow).${k}: invalid side "${side}" on "${v}". Choose top, bottom, left or right.`
        : `${loc} (arrow).${k}: no element with id "${v}". Available IDs on this page: ${[...sp.ids.keys()].join(", ") || "none"}`);
    return [i, side];
  };
  const end = (v: unknown, k: string): R => {
    if (Array.isArray(v)) {
      if (bounds && !(0 <= v[0] && v[0] <= bounds[0] + 0.01 && 0 <= v[1] && v[1] <= bounds[1] + 0.01))
        throw new KumuError(`${loc} (arrow).${k}: ${show(v)} is outside the frame. From the top left of the page, the point is at (${fixed(origin[0] + v[0])}, ${fixed(origin[1] + v[1])}) in. `
          + `Frame bounds in inches: left ${fixed(origin[0])}, top ${fixed(origin[1])}, right ${fixed(origin[0] + bounds[0])}, bottom ${fixed(origin[1] + bounds[1])}.`);
      return [origin[0] + v[0], origin[1] + v[1], 0, 0];
    }
    if (!sp.ids.has(v as string)) throw new KumuError(`${loc} (arrow).${k}: no element with id "${showText(v)}". Available IDs on this page: ${[...sp.ids.keys()].join(", ") || "none"}`);
    return sp.ids.get(v as string)!;
  };
  const [fa, sa] = split(e.from, "from"), [fb, sb] = split(e.to, "to");
  const [ax, ay, aw, ah] = end(fa, "from"), [bx, by, bw, bh] = end(fb, "to");
  if (e._path) {
    arrowPath(sp, e, loc, e._path.map(([px, py]: Pt) => [origin[0] + px, origin[1] + py]), fa, fb);
    return;
  }
  const [a, b] = [fa, fb].map((v) => (typeof v === "string" ? (sp.anchors.get(v) ?? null) : null)) as [string | null, string | null];
  const route = e.route ?? "straight", off = e.offset ?? 0, sided = Boolean(sa || sb);
  let bent = route === "bent", elbow = false;
  const strs = typeof fa === "string" && typeof fb === "string";
  if (sided && !strs) throw new KumuError(`${loc} (arrow): specifying sides requires IDs at both ends. Omit sides to use [x, y] points.`);
  if (sided && !(sa && sb)) throw new KumuError(`${loc} (arrow): specify a side at both ends (from "${showText(e.from)}", to "${showText(e.to)}"). A single side leaves the other end ambiguous.`);
  if (sided && has(e, "route")) throw new KumuError(`${loc} (arrow).route: omit route when both sides are specified. Perpendicular sides produce one bend and facing sides produce two.`);
  if (off && (route !== "straight" || sided || !strs)) throw new KumuError(`${loc} (arrow).offset: use offset only on straight arrows between IDs without explicit sides or [x, y] points`);
  if (has(e, "depth") && !(sided && sa === sb)) throw new KumuError(`${loc} (arrow).depth: only U-shaped arrows support depth. Specify the same side at both ends, e.g. "a.bottom" to "b.bottom".`);
  const boxed = Boolean(a && b);
  const shifted = has(e, "fromOffset") || has(e, "toOffset");
  if (shifted && (has(e, "offset") || !strs))
    throw new KumuError(`${loc} (arrow): fromOffset and toOffset require IDs at both ends. Omit offset and use a separate shift for each end.`);
  const startShift = e.fromOffset ?? off, endShift = e.toOffset ?? off;
  const horizontal = bx >= ax + aw || ax >= bx + bw;
  const checkShift = (key: "fromOffset" | "toOffset", side: string | null, w: number, h: number) => {
    const length = (side ? LR.includes(side) : horizontal) ? h : w;
    if (e[key] !== undefined && Math.abs(e[key]) >= length / 2)
      throw new KumuError(`${loc} (arrow).${key}: use an absolute shift smaller than half the edge length (${fixed(length / 2)} in).`);
  };
  checkShift("fromOffset", sa, aw, ah);
  checkShift("toOffset", sb, bw, bh);
  if ((bent || sided) && !(a && b))
    throw new KumuError(`${loc} (arrow)${sided ? "" : ".route"}: ${sided ? "Arrows with explicit sides" : "Bent arrows"} require `
      + "IDs at both ends that refer to a card, code, box, tag, stat or filled or bordered text. Use rectangular or rounded rectangular shapes.");
  const pa = (aw || ah) && !boxed ? ARROW_PAD : 0, pb = (bw || bh) && !boxed ? ARROW_PAD : 0;
  let sites: [string, string] | null = null;
  let x1: number, y1: number, x2: number, y2: number;
  if (sided && sa === sb) return uTurn(sp, e, loc, fa as string, fb as string, sa!, origin, bounds);
  if (sided) { // 指した辺の中央を基準に結ぶ
    const mid = (x: number, y: number, w: number, h: number, side: string, shift: number): Pt =>
      (({ top: [x + w / 2 + shift, y], bottom: [x + w / 2 + shift, y + h], left: [x, y + h / 2 + shift], right: [x + w, y + h / 2 + shift] }) as Record<string, Pt>)[side]!;
    const around = (px: number, py: number, x: number, y: number, w: number, h: number): string =>
      ([["left", px < x], ["right", px > x + w], ["above", py < y], ["below", py > y + h]] as [string, boolean][]).filter(([, c]) => c).map(([n]) => n).join(" and ") || "inside";
    [[x1, y1], [x2, y2]] = [mid(ax, ay, aw, ah, sa!, startShift), mid(bx, by, bw, bh, sb!, endShift)];
    sites = [sa!, sb!];
    const toward: Record<string, Pt> = { right: [1, 0], left: [-1, 0], bottom: [0, 1], top: [0, -1] };
    if (toward[sa!]![0] * (x2 - x1) + toward[sa!]![1] * (y2 - y1) < 0.01)
      throw new KumuError(`${loc} (arrow).from: side ${sa} faces away from the target. Target point relative to the source box: ${around(x2, y2, ax, ay, aw, ah)}. `
        + "Choose a side facing that point or separate the boxes by more than 0.01 in.");
    if (toward[sb!]![0] * (x1 - x2) + toward[sb!]![1] * (y1 - y2) < 0.01)
      throw new KumuError(`${loc} (arrow).to: side ${sb} faces away from the source. Source point relative to the target box: ${around(x1, y1, bx, by, bw, bh)}. `
        + "Choose a side facing that point or separate the boxes by more than 0.01 in.");
    elbow = LR.includes(sa!) !== LR.includes(sb!);
    bent = !elbow;
  } else if (!(aw || ah || bw || bh)) [x1, y1, x2, y2] = [ax, ay, bx, by];
  else if (horizontal) { // 左右に離れている
    [y1, y2] = [ay + ah / 2 + startShift, by + bh / 2 + endShift];
    [x1, x2] = bx >= ax + aw ? [ax + aw + pa, bx - pb] : [ax - pa, bx + bw + pb];
    if (off && !(ay < y1 && y1 < ay + ah && by < y2 && y2 < by + bh)) throw new KumuError(`${loc} (arrow).offset: ${show(e.offset)} in puts an endpoint outside its box vertically. Use less than half the box height.`);
    sites = bx >= ax + aw ? ["right", "left"] : ["left", "right"];
  } else if (by >= ay + ah || ay >= by + bh) {
    [x1, x2] = [ax + aw / 2 + startShift, bx + bw / 2 + endShift];
    [y1, y2] = by >= ay + ah ? [ay + ah + pa, by - pb] : [ay - pa, by + bh + pb];
    if (off && !(ax < x1 && x1 < ax + aw && bx < x2 && x2 < bx + bw)) throw new KumuError(`${loc} (arrow).offset: ${show(e.offset)} in puts an endpoint outside its box horizontally. Use less than half the box width.`);
    sites = by >= ay + ah ? ["bottom", "top"] : ["top", "bottom"];
  } else throw new KumuError(`${loc} (arrow): cannot connect overlapping elements`);
  if (bent) { // Google は幅か高さが 0 の折れ線を作れない
    const [along, across] = LR.includes(sites![0]) ? [Math.abs(x1 - x2), Math.abs(y1 - y2)] : [Math.abs(y1 - y2), Math.abs(x1 - x2)];
    if (along < 0.01) throw new KumuError(`${loc} (arrow).route: a bent segment would be shorter than 0.01 in. Move the boxes apart or use a straight arrow.`);
    if (across < 0.01) bent = false; // 中央がそろった箱の折れ線は、まっすぐ引く
  }
  if (bent && route === "bent") {
    const eid = (v: string): string => (sp.ids.has(v) || !v.includes(".") ? v : v.slice(0, v.lastIndexOf(".")));
    let nFrom = 0, nTo = 0;
    for (const [a2] of sp.arrows) {
      if (typeof a2.from === "string" && eid(a2.from) === fa) nFrom++;
      if (typeof a2.to === "string" && eid(a2.to) === fb) nTo++;
    }
    if (nFrom === 1 && nTo === 1 && !sp.flowEdges.has(loc))
      sp.warn(`${loc}: a bent arrow connects two boxes without branching or merging. Place the boxes in the same row or column and use a straight arrow (slides-visual-043, deck-design).`);
  }
  if (boxed && route === "straight" && !sided && Math.abs(x1 - x2) > 0.01 && Math.abs(y1 - y2) > 0.01)
    sp.warn(`${loc}: arrow will be diagonal. For branches, use "route": "bent" on all branches (aligned branches stay straight) or align both boxes at the same height.`);
  const span = Math.hypot(x2 - x1, y2 - y1);
  if (strs && !bent && !elbow && (e.arrowhead ?? true) && span < minArrowSpan(e.lineWidth))
    sp.warn(`${loc}: arrow is too short to show a clear shaft. Move the elements farther apart${span >= minArrowSpan(0) ? " or reduce lineWidth" : ""}.`);
  const color = e.color ?? "MUTED";
  const pts: Pt[] = [[x1, y1], [x2, y2]];
  if (elbow) pts.splice(1, 0, LR.includes(sites![0]) ? [x2, y1] : [x1, y2]);
  if (bent) { // Google は横・縦・横（縦・横・縦）の真ん中で折る（見込み）
    const m = LR.includes(sites![0]) ? (x1 + x2) / 2 : (y1 + y2) / 2;
    pts.splice(1, 0, ...((LR.includes(sites![0]) ? [[m, y1], [m, y2]] : [[x1, m], [x2, m]]) as Pt[]));
  }
  // 辺の中央以外は Google の接続点に吸着させず、折れ線も同じ座標で描く。
  if (off || shifted) return arrowPath(sp, e, loc, pts, fa, fb);
  sp.emit("arrow", loc, e, { x1, y1, x2, y2, color: specColor(color), head: e.arrowhead ?? true, dash: e.dash ?? false, weight: e.lineWidth ?? 1.25,
    ...(a && b ? { link: [a, sites![0], b, sites![1]], bent: bent || elbow } : {}) });
  lineMarks(sp, e, loc, pts, fa, fb, color);
}

export function arrowPath(sp: ElementLayout, e: ElementOf<"arrow">, loc: string, pts: Pt[], fa: unknown, fb: unknown): void {
  const color = e.color ?? "MUTED";
  pairs(pts).forEach(([p, q], n) => sp.emit("arrow", loc, e, { x1: p[0], y1: p[1], x2: q[0], y2: q[1], color: specColor(color), head: (e.arrowhead ?? true) && n === pts.length - 2,
    dash: e.dash ?? false, weight: e.lineWidth ?? 1.25 }));
  lineMarks(sp, e, loc, pts, fa, fb, color);
}

/** 引いた矢印の折れ点 pts を tangles に渡し、札を置く。 */
export function lineMarks(sp: ElementLayout, e: ElementOf<"arrow">, loc: string, pts: Pt[], fa: unknown, fb: unknown, color: RoleColor): void {
  if (has(e, "labelSide") && !has(e, "label")) throw new KumuError(`${loc} (arrow).labelSide: missing label`);
  const lab = has(e, "label") ? `${loc}.label` : null, nm = has(e, "num") ? `${loc}.num` : null;
  sp.lines.push([loc, pts, e.arrowhead ?? true, new Set([fa, fb].filter((v): v is string => typeof v === "string").map((v) => sp.idLoc.get(v)!)), lab, nm, getOrigin(e) ?? sp.activeOrigin]);
  const half = Math.floor(pts.length / 2);
  if (has(e, "num")) { // 番号の丸と札は、ほかの矢印をすべて引いてから置く
    if (e.num! > 99) throw new KumuError(`${loc} (arrow).num: ${show(e.num)} does not fit in the circle. Use at most two digits.`);
    sp.numbered.push([e, loc, pts, color]);
    const [[px, py], [qx, qy]] = [pts.at(half - 1)!, pts[half]!];
    const mx = (px + qx) / 2, my = (py + qy) / 2, rad = NUM.xsmall![0] / 2, flat = Math.abs(qx - px) >= Math.abs(qy - py);
    sp.numMarks.push([mx - rad, my - rad, 2 * rad, 2 * rad]);
    if (has(e, "label") && (!has(e, "labelSide") || TB.includes(e.labelSide) === flat)) sp.numMarks.push(arrowLabel(sp, e, loc, mx, my, flat, rad, false));
  } else if (has(e, "label")) { // 札は線の真ん中の区間に付ける
    const [[px, py], [qx, qy]] = [pts.at(half - 1)!, pts[half]!];
    arrowLabel(sp, e, loc, (px + qx) / 2, (py + qy) / 2, Math.abs(qx - px) >= Math.abs(qy - py));
  }
}

/** "<id>.<辺>" なら (id, 辺)、ほかは null。 */
export function uEnd(sp: ElementLayout, v: unknown): [string, string] | null {
  if (typeof v !== "string" || sp.ids.has(v) || !v.includes(".")) return null;
  const at = v.lastIndexOf(".");
  const i = v.slice(0, at), side = v.slice(at + 1);
  return sp.ids.has(i) && has(SITE, side) ? [i, side] : null;
}

/** U 字の矢印なら、両端の (id, 辺, 辺に沿った座標)。ほかは null。 */
export function uEnds(sp: ElementLayout, e: ElementOf<"arrow">): [string, string, number][] | null {
  const ends = e._ends ?? [uEnd(sp, e.from), uEnd(sp, e.to)];
  if (!ends[0]?.[1] || !ends[1]?.[1] || ends[0][1] !== ends[1][1]) return null;
  return (ends as [string, string][]).map(([i, side], j) => {
    const [x, y, w, h] = sp.ids.get(i)!;
    return [i, side, (TB.includes(side) ? x + w / 2 : y + h / 2) + ((j ? e.toOffset : e.fromOffset) ?? 0)];
  });
}

/** U 字の矢印の両端の間（辺に沿った長さ）。ほかの矢印は 0。 */
export function uSpan(sp: ElementLayout, e: ElementOf<"arrow">): number {
  const ends = uEnds(sp, e);
  return ends ? Math.abs(ends[0]![2] - ends[1]![2]) : 0;
}

/** U 字の矢印の端の、辺の上の位置（辺の左か上の端から 0〜1）。 */
export function uSlots(sp: ElementLayout): Map<ElementOf<"arrow">, Record<string, number>> {
  if (sp.slots === null) {
    type G = [[boolean, number, number], ElementOf<"arrow">, string];
    const groups = new Map<string, [string, string, G[]]>();
    sp.arrows.forEach(([e], n) => {
      const ends = uEnds(sp, e);
      if (!ends) return;
      ["from", "to"].forEach((k, j) => {
        const d = ends[1 - j]![2] - ends[j]![2];
        const key = `${ends[j]![0]}\0${ends[j]![1]}`;
        if (!groups.has(key)) groups.set(key, [ends[j]![0], ends[j]![1], []]);
        groups.get(key)![2].push([[d > 0, -d, d > 0 ? -n : n], e, k]);
      });
    });
    const slots = new Map<ElementOf<"arrow">, Record<string, number>>();
    const set = (e: ElementOf<"arrow">, k: string, v: number): void => {
      if (!slots.has(e)) slots.set(e, {});
      slots.get(e)![k] = v;
    };
    for (const [i, side, g] of groups.values()) {
      const [x, y, w, h] = sp.ids.get(i)!;
      const c: Pt = (({ top: [x + w / 2, y], bottom: [x + w / 2, y + h], left: [x, y + h / 2], right: [x + w, y + h / 2] }) as Record<string, Pt>)[side]!;
      g.sort((p, q) => cmpTuple(p[0], q[0]));
      const split = sp.lines.some(([, ps]) => [ps[0]!, ps.at(-1)!].some((pt) => dist(c, pt) <= ARROW_PAD + 0.01));
      // 中央が埋まった辺は左右（上下）を独立に扱う。指定端は実際の位置、自動端は行き先で振り分ける。
      const lanes = Array.from({ length: split ? 2 : 1 }, () => ({ fixed: [] as number[], automatic: [] as G[] }));
      for (const entry of g) {
        const [[positive], e, k] = entry;
        const shift = k === "from" ? e.fromOffset : e.toOffset;
        if (shift === undefined) {
          lanes[split && positive ? 1 : 0]!.automatic.push(entry);
        } else {
          const t = 0.5 + shift / (TB.includes(side) ? w : h);
          set(e, k, t);
          if (!split || shift !== 0) lanes[split && shift > 0 ? 1 : 0]!.fixed.push(t);
        }
      }
      lanes.forEach(({ fixed, automatic }, lane) => {
        if (!automatic.length) return;
        const count = fixed.length + automatic.length;
        const available = Array.from({ length: count }, (_, n) => (lane + (n + 1) / (count + 1)) / lanes.length);
        for (const t of fixed) available.splice(available.indexOf(minBy(available, v => Math.abs(v - t))), 1);
        automatic.forEach(([, e, k], n) => set(e, k, available[n]!));
      });
    }
    sp.slots = slots;
  }
  return sp.slots;
}

/** 両端が同じ向きの辺の矢印（U 字）を、辺から外へ出て、底を渡り、戻って入る 3 本の線で引く。 */
export function uTurn(sp: ElementLayout, e: ElementOf<"arrow">, loc: string, fa: string, fb: string, side: string, origin: Pt, bounds: [number, number] | null): void {
  const flat = TB.includes(side), sign = side === "bottom" || side === "right" ? 1 : -1;
  const out = (p: readonly number[]): number => sign * (flat ? p[1]! : p[0]!);
  const at = (p: Pt, depth: number): Pt => (flat ? [p[0], sign * depth] : [sign * depth, p[1]]);
  const far = (r: Rect): number => Math.max(out([r[0], r[1]]), out([r[0] + r[2], r[1] + r[3]]));
  const near = (r: Rect): number => Math.min(out([r[0], r[1]]), out([r[0] + r[2], r[1] + r[3]]));
  const point = (i: string, k: string): Pt => {
    const [x, y, w, h] = sp.ids.get(i)!;
    const t = uSlots(sp).get(e)![k]!;
    return (({ top: [x + w * t, y], bottom: [x + w * t, y + h], left: [x, y + h * t], right: [x + w, y + h * t] }) as Record<string, Pt>)[side]!;
  };
  const p1 = point(fa, "from"), p2 = point(fb, "to");
  const span = (flat ? [p1[0], p2[0]] : [p1[1], p2[1]]).sort((a, b) => a - b) as [number, number];
  const across = (r: Rect): boolean => { // 四角が、底の線の渡る範囲にかかるか
    const [a0, a1] = flat ? [r[0], r[0] + r[2]] : [r[1], r[1] + r[3]];
    return a1 > span[0] + 0.01 && a0 < span[1] - 0.01;
  };
  if (Math.abs(flat ? p1[0] - p2[0] : p1[1] - p2[1]) < 0.01)
    throw new KumuError(`${loc} (arrow): aligned endpoints cannot form a U-turn. Shift the boxes along the edge or use facing sides.`);
  if (has(e, "label")) e = Object.assign(cloneWithOrigins(e), { labelSide: e.labelSide ?? (side as Side) }); // 札は既定で U 字の外
  const ends = new Set([sp.idLoc.get(fa), sp.idLoc.get(fb)]);
  const grow = (r: Rect, m: number): Rect => [r[0] - m, r[1] - m, r[2] + 2 * m, r[3] + 2 * m];
  const solids = sp.solids().filter(([l]) => !ends.has(l)).map(([l, , r]) => [l, r] as [string, Rect]);
  const holders = solids.filter(([, r]) => rectIn(sp.ids.get(fa)!, r) && rectIn(sp.ids.get(fb)!, r)); // 両端の箱を収める囲み
  let rects: Rect[] = [...solids.filter(([l, r]) => !holders.some(([hl, hr]) => hl === l && sameRect(hr, r))).map(([, r]) => r),
    ...sp.lines.flatMap(([, ps]) => pairs(ps).map(([p, q]) => grow([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1])], 0.06))),
    ...sp.numMarks]; // 線は太さのある四角として見る
  const rad = has(e, "num") ? NUM.xsmall![0] / 2 : 0;
  if (holders.length) { // 囲みの中の U 字は、その囲みの中のものだけをよける
    const inner = minBy(holders.map(([, r]) => r), (r) => r[2] * r[3]);
    rects = rects.filter((r) => rectIn(r, inner));
  }
  const shape = (depth: number): [Pt, Pt, Rect | null] => {
    const q1 = at(p1, depth), q2 = at(p2, depth);
    return [q1, q2, has(e, "label") ? arrowLabel(sp, e, loc, (q1[0] + q2[0]) / 2, (q1[1] + q2[1]) / 2, flat, rad, false) : null];
  };
  const base = Math.max(out(p1), out(p2));
  const room = holders.length ? Math.min(...holders.map(([, r]) => far(r) - base)) : 9e9;
  const gap = room > 0 ? Math.min(U_GAP, room / 2) : U_GAP;
  let depth = base + (e.depth ?? gap);
  while (!has(e, "depth")) {
    const [, , lab] = shape(depth);
    let hit = [...rects.filter((r) => across(r) && near(r) < depth + gap && far(r) > depth - gap).map((r) => far(r) + gap),
      ...(lab ? [...rects, sp.ids.get(fa)!, sp.ids.get(fb)!].filter((r) => rectCross(grow(lab, gap / 4), r)).map((r) => depth + far(r) - near(lab) + gap / 4) : [])];
    hit = hit.filter((v) => v > depth + 1e-6);
    if (!hit.length) break;
    depth = Math.max(...hit);
  }
  const [q1, q2, lab] = shape(depth);
  for (const [[p, q], z] of [[[p1, q1], fb], [[p2, q2], fa]] as [[Pt, Pt], string][])
    if (segHits(p, q, sp.ids.get(z)!))
      throw new KumuError(`${loc} (arrow): the ${flat ? "vertical" : "horizontal"} segment of the U-turn crosses "${z}" because the boxes overlap in the ${side} direction. Change the source or target side.`);
  const reach = Math.max(depth, lab ? far(lab) : depth);
  for (const [l, r] of [...holders, ...(bounds ? [["frame", [origin[0], origin[1], bounds[0], bounds[1]]] as [string, Rect]] : [])]) {
    const over = reach - far(r);
    if (over > 0.01)
      sp.warn(`${loc}: the U-turn ${lab ? "base and label extend" : "base extends"} ${fixed(over)} in beyond ${l === "frame" ? "frame" : `container ${l}`}. `
        + `${l === "frame" ? "Enlarge the frame and move the diagram inward" : "Enlarge the container, move the elements inward"} or `
        + (has(e, "depth") ? "reduce depth" : lab ? "place the label inside the U-turn with labelSide" : "move both boxes away from the edge"));
  }
  const pts: Pt[] = [p1, q1, q2, p2];
  for (const [l, ps] of sp.lines)
    if (pairs(pts).some(([p, q]) => pairs(ps).some(([a, b]) => segCross(p, q, a, b))))
      sp.warn(`${loc}: U-turn crosses or overlaps the line of ${l}. Change the endpoint sides or box positions. For two U-turns, nest the endpoints of one inside the other.`);
  arrowPath(sp, e, loc, pts, fa, fb);
}

/** 矢印の札を、区間の (mx, my) の横に置き、札の四角 (x, y, w, h) を返す。put=false は置かずに四角だけを返す。 */
export function arrowLabel(sp: ElementLayout, e: ElementOf<"arrow">, loc: string, mx: number, my: number, flat: boolean, r = 0, put = true): R {
  const side: string = e.labelSide ?? (flat ? "top" : "right");
  if (TB.includes(side) !== flat)
    throw new KumuError(`${loc} (arrow).labelSide: ${side} requires a ${flat ? "vertical" : "horizontal"} segment. The label segment is ${flat ? "horizontal" : "vertical"}. `
      + `Use ${flat ? "top or bottom" : "left or right"}.`);
  const t: ElementOf<"text"> = { type: "text", text: e.label!, color: "MUTED", align: ({ top: "center", bottom: "center", left: "right", right: "left" } as const)[side as Side] };
  if (getOrigin(e)) setOrigin(t, childOrigin(getOrigin(e)!, "label"));
  const lw = specTextW(specMd(e.label!, ACCENT_TEXT, loc), 11, false, false, sp.metrics) + 0.06;
  const lh = sp.measure(t, lw, `${loc}.label`);
  const lx = side === "left" ? mx - r - lw - 2 * LABEL_GAP : side === "right" ? mx + r + 2 * LABEL_GAP : mx - lw / 2;
  const ly = side === "top" ? my - r - lh - LABEL_GAP : side === "bottom" ? my + r + LABEL_GAP : my - lh / 2;
  if (put) sp.place(t, lx, ly, lw, lh, `${loc}.label`);
  return [lx, ly, lw, lh];
}

/** 矢印の番号の丸（num。線の色の xsmall の正円）と、その矢印の札を置く。 */
export function arrowMarks(sp: ElementLayout): void {
  if (!sp.numbered.length) return;
  const r = NUM.xsmall![0] / 2;
  const end = r + NUM_END, step = 0.01, g = MARK_CLEAR;
  // 囲みの内外は使えるが、線幅を含む縁には丸を重ねない。partly の微小な重なりの許容はここでは使わない。
  const borders = sp.placed.flatMap(([kind, , rect, , , box]) => {
    if (kind !== "box" || !box.borderColor || box.shape === "ellipse") return [];
    const stroke = box.borderWidth ?? (box.borderColor === "ACCENT" ? EMPH_PT : 0.75);
    const [x, y, w, h] = rect;
    const rounded = box.shape === "round-rectangle" || (!box.shape && box.backgroundColor);
    const radius = Math.min(w / 2, h / 2, box.shape === "pill" ? Infinity : rounded ? sp.env.theme.radius : 0);
    return [{ x, y, w, h, radius, clearance: r + g + stroke / 72 / 2 }];
  });
  const nearBorder = ([cx, cy]: Pt) => borders.some(({ x, y, w, h, radius, clearance }) => {
    // 角丸の中心を結ぶ矩形への符号付き距離から半径を引く。
    const dx = Math.max(x - cx, cx - x - w) + radius, dy = Math.max(y - cy, cy - y - h) + radius;
    const d = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
    return Math.abs(d - radius) < clearance;
  });
  for (const [e, loc, pts, color] of sp.numbered) sp.within(getOrigin(e), () => {
    const segs = pairs(pts);
    const tip = (e.arrowhead ?? true) ? HEAD_IN * (e.lineWidth ?? 1.25) : 0;
    const tips = segs.map((_, i) => (i === segs.length - 1 ? tip : 0)); // 区間の終わりの矢じりの長さ
    const len = (i: number): number => dist(segs[i]![0], segs[i]![1]);
    const at = (i: number, d: number): Pt => {
      const [p, q] = segs[i]!, n = len(i);
      return [p[0] + ((q[0] - p[0]) * d) / n, p[1] + ((q[1] - p[1]) * d) / n];
    };
    const room = (i: number): number => len(i) - tips[i]!; // 矢じりを除いた長さ
    const center = (i: number): Pt => at(i, room(i) > 0 ? room(i) / 2 : len(i) / 2);
    const flat = segs.map(([p, q]) => Math.abs(q[0] - p[0]) >= Math.abs(q[1] - p[1]));
    const mid = Math.floor(pts.length / 2) - 1; // 札を置く区間
    const rest = segs.map((_, i) => i).filter((i) => i !== mid).sort((p, q) => -len(p) - -len(q));
    let order = [mid, ...rest].filter((i) => len(i) >= 0.01); // 長さ 0 の区間（中央のそろった折れ線）は向きがない
    if (has(e, "labelSide")) {
      const want = TB.includes(e.labelSide);
      if (order.length && !(order = order.filter((i) => flat[i] === want)).length)
        throw new KumuError(`${loc} (arrow).labelSide: ${e.labelSide} requires a ${want ? "horizontal" : "vertical"} segment. This arrow has no ${want ? "horizontal" : "vertical"} segment. `
          + `Use ${want ? "left or right" : "top or bottom"}.`);
    }
    if (!order.length) throw new KumuError(`${loc} (arrow).num: a zero-length line has no room for a number. Separate the endpoints.`);
    const lines = sp.lines.filter(([l]) => l !== loc).flatMap(([, ps]) => pairs(ps));
    const rings = sp.placed.filter(([kind, , , , , el]) => kind === "num" && (el.shape ?? "ellipse") === "ellipse").map(([, , rc]) => [[rc[0] + rc[2] / 2, rc[1] + rc[3] / 2], rc[3] / 2] as [Pt, number]);
    const names = new Set(sp.lines.map((ln) => ln[4]).filter((lab): lab is string => !!lab)); // 矢印の札の場所
    const labels = sp.placed.filter(([, l]) => names.has(l)).map(([, , rc]) => rc);
    const ringed = new Set(sp.placed.filter(([kind, , , , , el]) => (OUTLINE as readonly string[]).includes(kind) && el.shape === "ellipse").map(([, l]) => l));
    const solids = sp.solids().filter(([l]) => !ringed.has(l)).map(([, kind, rc]) => [kind, rc] as [string, Rect]);
    const hit = (rect: Rect): boolean => solids.some(([kind, rc]) => (kind === "box" ? partly(rect, rc) : rectCross(rect, rc)));
    const rel = new Map<boolean, R>();
    if (has(e, "label")) for (const f of [false, true]) if (order.some((i) => flat[i] === f)) rel.set(f, arrowLabel(sp, e, loc, 0, 0, f, r, false)); // 丸の中心から見た札の四角
    const nearL = [...lines, ...segs]; // 札がよける線
    const clear = (c: Pt, i: number): boolean => {
      if (lines.some(([a, b]) => segDist(c, a, b) < r + g) || rings.some(([o, ro]) => dist(c, o) < r + ro + g) || labels.some((rc) => rectDist(c, rc) < r + g)
        || hit([c[0] - r, c[1] - r, 2 * r, 2 * r])) return false;
      if (!has(e, "label")) return true;
      const [x, y, w, h] = rel.get(flat[i]!)!;
      const lr: Rect = [c[0] + x, c[1] + y, w, h], wide: Rect = [c[0] + x - g, c[1] + y - g, w + 2 * g, h + 2 * g];
      return !nearL.some(([a, b]) => segHits(a, b, wide, 0)) && !rings.some(([o, ro]) => rectDist(o, wide) < ro) && !labels.some((rc) => rectCross(wide, rc)) && !hit(lr);
    };
    const free = (i: number, margin: number, avoidBorder: boolean): Pt[][] => { // 区間 i の空いた範囲の並び
      const n = Math.trunc((room(i) - 2 * margin) / step + 1e-9);
      const runs: Pt[][] = [];
      let cur: Pt[] = [];
      for (let k = 0; k <= n; k++) {
        const c = at(i, margin + k * step);
        if (clear(c, i) && (!avoidBorder || !nearBorder(c))) cur.push(c);
        else if (cur.length) {
          runs.push(cur);
          cur = [];
        }
      }
      return cur.length ? [...runs, cur] : runs;
    };
    const roomy = order.filter((i) => room(i) >= 2 * end);
    let i = (roomy.length ? roomy : order)[0]!;
    let c = center(i);
    if (!roomy.length) {
      const side = has(e, "labelSide") && segs.some((_, j) => room(j) >= 2 * end) ? ` compatible with labelSide ${e.labelSide}` : "";
      const cut = tip ? ` excluding the arrowhead (${fixed(tip)} in)` : "";
      sp.warn(`${loc} (arrow).num: no segment${side} fits the number circle. The longest usable span${cut} is ${fixed(Math.max(...order.map(room)))} in. The circle may be too close to an endpoint or arrowhead. `
        + `Move the boxes apart along a segment${side} to leave at least ${fixed(2 * end)} in${cut}` + (side ? " or change labelSide" : ""));
    }
    if (nearBorder(c) || (roomy.length && !clear(c, i))) {
      let found = false;
      // 従来の位置が安全なら維持する。枠を避けきれないときだけ、矢じりを除く両端の余白を縮める。
      const passes = [[end, false], [end, true], [r + g, true]] as const;
      search: for (const [margin, avoidBorder] of passes) {
        for (const j of order) {
          if (room(j) < 2 * margin) continue;
          const runs = free(j, margin, avoidBorder);
          if (!runs.length) continue;
          const run = maxBy(runs, (x) => x.length);
          const middle = run[Math.floor(run.length / 2)]!;
          if (nearBorder(middle)) break;
          [i, c] = [j, middle];
          found = true;
          break search;
        }
        if (!borders.length) break;
      }
      if (!found && nearBorder(c))
        sp.warn(`${loc} (arrow).num: no space for the number circle clear of the box border. Move the border or separate the endpoints to leave ${g} in clearance.`);
      else if (!found)
        sp.warn(`${loc} (arrow).num: no space for the number circle${has(e, "label") ? " and label" : ""} with ${g} in clearance from other lines, numbers and labels while avoiding partial overlaps with elements`
          + `${has(e, "label") ? " and keeping the label clear of adjacent segments." : "."} Placed at the midpoint. Move the boxes apart to lengthen the segment`
          + (has(e, "label") ? " or shorten the label" : "") + (has(e, "labelSide") ? " or remove labelSide" : ""));
    }
    const mark: ElementOf<"num"> = { type: "num", num: e.num!, size: "xsmall", backgroundColor: color };
    if (getOrigin(e)) setOrigin(mark, childOrigin(getOrigin(e)!, "num"));
    sp.place(mark, c[0] - r, c[1] - r, 2 * r, 2 * r, `${loc}.num`);
    if (has(e, "label")) arrowLabel(sp, e, loc, c[0], c[1], flat[i]!, r);
  });
}
