// arrow（矢印）: id か点の両端を結ぶ線、折れ線、U 字、番号の丸と札。
import { KumuError } from "@kumu/core/errors";
import { childOrigin, cloneWithOrigins, getOrigin, setOrigin } from "@kumu/core/origin";
import { ACCENT_TEXT, type RoleColor } from "@kumu/elements/palette";
import { ARROW_PAD, HEAD_IN, LABEL_GAP, MARK_CLEAR, NUM, NUM_END, OUTLINE, SITE, U_GAP } from "../../layout/constants.ts";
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
      throw new KumuError(sp.ids.has(i) ? `${loc}（arrow）.${k}: 「${v}」の辺「${side}」はない（top・bottom・left・right）`
        : `${loc}（arrow）.${k}: id「${v}」の部品がない（このページにあるもの: ${[...sp.ids.keys()].join("・") || "なし"}）`);
    return [i, side];
  };
  const end = (v: unknown, k: string): R => {
    if (Array.isArray(v)) {
      if (bounds && !(0 <= v[0] && v[0] <= bounds[0] + 0.01 && 0 <= v[1] && v[1] <= bounds[1] + 0.01))
        throw new KumuError(`${loc}（arrow）.${k}: ${show(v)} は frame の外（ページの左上から、点は ${fixed(origin[0] + v[0])}, ${fixed(origin[1] + v[1])} in、`
          + `frame は左端 ${fixed(origin[0])} in・上端 ${fixed(origin[1])} in・右端 ${fixed(origin[0] + bounds[0])} in・下端 ${fixed(origin[1] + bounds[1])} in）`);
      return [origin[0] + v[0], origin[1] + v[1], 0, 0];
    }
    if (!sp.ids.has(v as string)) throw new KumuError(`${loc}（arrow）.${k}: id「${showText(v)}」の部品がない（このページにあるもの: ${[...sp.ids.keys()].join("・") || "なし"}）`);
    return sp.ids.get(v as string)!;
  };
  const [fa, sa] = split(e.from, "from"), [fb, sb] = split(e.to, "to");
  const [ax, ay, aw, ah] = end(fa, "from"), [bx, by, bw, bh] = end(fb, "to");
  if (e._path) {
    arrowPath(sp, e, loc, e._path.map(([px, py]: Pt) => [origin[0] + px, origin[1] + py]), fa, fb);
    return;
  }
  let [a, b] = [fa, fb].map((v) => (typeof v === "string" ? (sp.anchors.get(v) ?? null) : null)) as [string | null, string | null];
  const route = e.route ?? "straight", off = e.offset ?? 0, sided = Boolean(sa || sb);
  let bent = route === "bent", elbow = false;
  const strs = typeof fa === "string" && typeof fb === "string";
  if (sided && !strs) throw new KumuError(`${loc}（arrow）: 辺を書いた矢印は、両端を id にする（[x, y] の点には辺がない。点まで引くなら、辺を書かない）`);
  if (sided && !(sa && sb)) throw new KumuError(`${loc}（arrow）: 辺は両端に書く（from は「${showText(e.from)}」、to は「${showText(e.to)}」。片方だけでは、もう片方の辺が決まらない）`);
  if (sided && has(e, "route")) throw new KumuError(`${loc}（arrow）.route: 両端に辺を書いたら route は書かない（線の形は辺から決まる。直交する辺は 1 回、向き合う辺は 2 回折れる）`);
  if (off && (route !== "straight" || sided || !strs)) throw new KumuError(`${loc}（arrow）.offset: 線をずらすのは、両端を id で指したまっすぐの矢印だけ（折れ線、辺を書いた端、[x, y] の端には書けない）`);
  if (has(e, "depth") && !(sided && sa === sb)) throw new KumuError(`${loc}（arrow）.depth: 深さは U 字の矢印（両端に同じ向きの辺を書いたもの。"a.bottom" から "b.bottom" など）だけに書ける`);
  const boxed = Boolean(a && b);
  if (off) a = b = null; // ずらした線は図形につながない
  if ((bent || sided) && !(a && b))
    throw new KumuError(`${loc}（arrow）${sided ? "" : ".route"}: ${sided ? "辺を書いた矢印" : "折れ線（bent）"}は、`
      + "両端を id でつなげる部品（card・code・box・tag・stat と、塗りか枠線のある text。shape は四角か角丸）に引く");
  const pa = (aw || ah) && !boxed ? ARROW_PAD : 0, pb = (bw || bh) && !boxed ? ARROW_PAD : 0;
  let sites: [string, string] | null = null;
  let x1: number, y1: number, x2: number, y2: number;
  if (sided && sa === sb) return uTurn(sp, e, loc, fa as string, fb as string, sa!, origin, bounds);
  if (sided) { // 指した辺の中央どうしを結ぶ
    const mid = (x: number, y: number, w: number, h: number, side: string): Pt =>
      (({ top: [x + w / 2, y], bottom: [x + w / 2, y + h], left: [x, y + h / 2], right: [x + w, y + h / 2] }) as Record<string, Pt>)[side]!;
    const around = (px: number, py: number, x: number, y: number, w: number, h: number): string =>
      ([["左", px < x], ["右", px > x + w], ["上", py < y], ["下", py > y + h]] as [string, boolean][]).filter(([, c]) => c).map(([n]) => n).join("") || "中";
    [[x1, y1], [x2, y2]] = [mid(ax, ay, aw, ah, sa!), mid(bx, by, bw, bh, sb!)];
    sites = [sa!, sb!];
    const toward: Record<string, Pt> = { right: [1, 0], left: [-1, 0], bottom: [0, 1], top: [0, -1] };
    if (toward[sa!]![0] * (x2 - x1) + toward[sa!]![1] * (y2 - y1) < 0.01)
      throw new KumuError(`${loc}（arrow）.from: 出る辺 ${sa} が相手を向いていない（相手の入る点は、始めの箱の${around(x2, y2, ax, ay, aw, ah)}にある。`
        + "その向きの辺にするか、0.01 in より離す）");
    if (toward[sb!]![0] * (x1 - x2) + toward[sb!]![1] * (y1 - y2) < 0.01)
      throw new KumuError(`${loc}（arrow）.to: 入る辺 ${sb} が始めの箱を向いていない（始めの出る点は、相手の箱の${around(x1, y1, bx, by, bw, bh)}にある。`
        + "その向きの辺にするか、0.01 in より離す）");
    elbow = LR.includes(sa!) !== LR.includes(sb!);
    bent = !elbow;
  } else if (!(aw || ah || bw || bh)) [x1, y1, x2, y2] = [ax, ay, bx, by];
  else if (bx >= ax + aw || ax >= bx + bw) { // 左右に離れている
    [y1, y2] = [ay + ah / 2 + off, by + bh / 2 + off];
    [x1, x2] = bx >= ax + aw ? [ax + aw + pa, bx - pb] : [ax - pa, bx + bw + pb];
    if (off && !(ay < y1 && y1 < ay + ah && by < y2 && y2 < by + bh)) throw new KumuError(`${loc}（arrow）.offset: ${show(e.offset)} in ずらすと、線の端が箱の上下の外に出る（箱の高さの半分より小さくする）`);
    sites = bx >= ax + aw ? ["right", "left"] : ["left", "right"];
  } else if (by >= ay + ah || ay >= by + bh) {
    [x1, x2] = [ax + aw / 2 + off, bx + bw / 2 + off];
    [y1, y2] = by >= ay + ah ? [ay + ah + pa, by - pb] : [ay - pa, by + bh + pb];
    if (off && !(ax < x1 && x1 < ax + aw && bx < x2 && x2 < bx + bw)) throw new KumuError(`${loc}（arrow）.offset: ${show(e.offset)} in ずらすと、線の端が箱の左右の外に出る（箱の幅の半分より小さくする）`);
    sites = by >= ay + ah ? ["bottom", "top"] : ["top", "bottom"];
  } else throw new KumuError(`${loc}（arrow）: 両端の部品が重なっているので引けない`);
  if (bent) { // Google は幅か高さが 0 の折れ線を作れない
    const [along, across] = LR.includes(sites![0]) ? [Math.abs(x1 - x2), Math.abs(y1 - y2)] : [Math.abs(y1 - y2), Math.abs(x1 - x2)];
    if (along < 0.01) throw new KumuError(`${loc}（arrow）.route: 折れ線（bent）の線に 0.01 in より短い区間ができる（箱の間が狭い）。箱を離すか、まっすぐの矢印にする`);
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
      sp.warn(`${loc}: 枝分かれでも合流でもない 1 本の流れを折れ線（bent）にした。つなぐ 2 つの箱を同じ行か同じ列に置き直し、まっすぐ引く（slides-visual-043、deck-design）`);
  }
  if (boxed && route === "straight" && !sided && Math.abs(x1 - x2) > 0.01 && Math.abs(y1 - y2) > 0.01)
    sp.warn(`${loc}: 矢印が斜めになる。枝分かれなら、どの枝も "route": "bent" にする（中央が同じ高さの枝はまっすぐ引かれる）か、両端の箱の高さをそろえる`);
  const color = e.color ?? "MUTED";
  sp.emit("arrow", loc, e, { x1, y1, x2, y2, color: specColor(color), head: e.arrowhead ?? true, dash: e.dash ?? false, weight: e.lineWidth ?? 1.25,
    ...(a && b ? { link: [a, sites![0], b, sites![1]], bent: bent || elbow } : {}) });
  const pts: Pt[] = [[x1, y1], [x2, y2]];
  if (elbow) pts.splice(1, 0, LR.includes(sites![0]) ? [x2, y1] : [x1, y2]);
  if (bent) { // Google は横・縦・横（縦・横・縦）の真ん中で折る（見込み）
    const m = LR.includes(sites![0]) ? (x1 + x2) / 2 : (y1 + y2) / 2;
    pts.splice(1, 0, ...((LR.includes(sites![0]) ? [[m, y1], [m, y2]] : [[x1, m], [x2, m]]) as Pt[]));
  }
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
  if (has(e, "labelSide") && !has(e, "label")) throw new KumuError(`${loc}（arrow）.labelSide: label がない`);
  const lab = has(e, "label") ? `${loc}.label` : null, nm = has(e, "num") ? `${loc}.num` : null;
  sp.lines.push([loc, pts, e.arrowhead ?? true, new Set([fa, fb].filter((v): v is string => typeof v === "string").map((v) => sp.idLoc.get(v)!)), lab, nm, getOrigin(e) ?? sp.activeOrigin]);
  const half = Math.floor(pts.length / 2);
  if (has(e, "num")) { // 番号の丸と札は、ほかの矢印をすべて引いてから置く
    if (e.num! > 99) throw new KumuError(`${loc}（arrow）.num: ${show(e.num)} は丸に収まらない（2 桁まで）`);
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

/** U 字の矢印なら、両端の (id, 辺, 辺の中央の辺に沿った座標)。ほかは null。 */
export function uEnds(sp: ElementLayout, e: ElementOf<"arrow">): [string, string, number][] | null {
  const ends = e._ends ?? [uEnd(sp, e.from), uEnd(sp, e.to)];
  if (!ends[0]?.[1] || !ends[1]?.[1] || ends[0][1] !== ends[1][1]) return null;
  return (ends as [string, string][]).map(([i, side]) => {
    const [x, y, w, h] = sp.ids.get(i)!;
    return [i, side, TB.includes(side) ? x + w / 2 : y + h / 2];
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
      if (sp.lines.some(([, ps]) => [ps[0]!, ps.at(-1)!].some((pt) => dist(c, pt) <= ARROW_PAD + 0.01))) { // 中央はほかの線の端
        for (const [halfB, lo] of [[false, 0], [true, 0.5]] as [boolean, number][]) {
          const part = g.filter((t) => t[0][0] === halfB);
          part.forEach((t, n) => set(t[1], t[2], lo + (0.5 * (n + 1)) / (part.length + 1)));
        }
      } else g.forEach((t, n) => set(t[1], t[2], (n + 1) / (g.length + 1)));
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
    throw new KumuError(`${loc}（arrow）: 両端の点が辺に沿って同じ位置なので、U 字にならない（両端の箱を辺に沿ってずらすか、向き合う辺にする）`);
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
      throw new KumuError(`${loc}（arrow）: U 字の${flat ? "縦" : "横"}の区間が「${z}」の上を通る（両端の箱が ${side} の向きに重なっている）。出る辺か入る辺を変える`);
  const reach = Math.max(depth, lab ? far(lab) : depth);
  for (const [l, r] of [...holders, ...(bounds ? [["frame", [origin[0], origin[1], bounds[0], bounds[1]]] as [string, Rect]] : [])]) {
    const over = reach - far(r);
    if (over > 0.01)
      sp.warn(`${loc}: U 字の矢印の${lab ? "底と札" : "底"}が${l === "frame" ? " frame " : `囲みの ${l} `}の外に ${fixed(over)} in 出る。`
        + `${l === "frame" ? "frame を広げて図を内に寄せる" : "囲みを広げるか、中の部品を辺から離す"}か、`
        + (has(e, "depth") ? "depth を小さくする" : lab ? "札を U 字の内に置く（labelSide）" : "両端の箱を縁から離す"));
  }
  const pts: Pt[] = [p1, q1, q2, p2];
  for (const [l, ps] of sp.lines)
    if (pairs(pts).some(([p, q]) => pairs(ps).some(([a, b]) => segCross(p, q, a, b))))
      sp.warn(`${loc}: U 字の矢印の線が ${l} の線と交わるか重なる。U 字の両端の辺か箱の位置を変える（U 字どうしなら、一方の両端の間にもう一方を収める）`);
  arrowPath(sp, e, loc, pts, fa, fb);
}

/** 矢印の札を、区間の (mx, my) の横に置き、札の四角 (x, y, w, h) を返す。put=false は置かずに四角だけを返す。 */
export function arrowLabel(sp: ElementLayout, e: ElementOf<"arrow">, loc: string, mx: number, my: number, flat: boolean, r = 0, put = true): R {
  const side: string = e.labelSide ?? (flat ? "top" : "right");
  if (TB.includes(side) !== flat)
    throw new KumuError(`${loc}（arrow）.labelSide: ${side} は${flat ? "縦" : "横"}の線の置き場所。札を置く区間は${flat ? "横" : "縦"}の線なので、`
      + `${flat ? "top か bottom" : "left か right"}にする`);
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
  const r = NUM.xsmall![0] / 2;
  const end = r + NUM_END, step = 0.01, g = MARK_CLEAR;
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
        throw new KumuError(`${loc}（arrow）.labelSide: ${e.labelSide} は${want ? "横" : "縦"}の線の置き場所だが、この矢印に${want ? "横" : "縦"}の区間がない。`
          + `${want ? "left か right" : "top か bottom"}にする`);
    }
    if (!order.length) throw new KumuError(`${loc}（arrow）.num: 線の長さが 0 なので番号を置けない（両端を離す）`);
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
    const free = (i: number): Pt[][] => { // 区間 i の空いた範囲の並び
      const n = Math.trunc((room(i) - 2 * end) / step + 1e-9);
      const runs: Pt[][] = [];
      let cur: Pt[] = [];
      for (let k = 0; k <= n; k++) {
        const c = at(i, end + k * step);
        if (clear(c, i)) cur.push(c);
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
      const side = has(e, "labelSide") && segs.some((_, j) => room(j) >= 2 * end) ? `labelSide（${e.labelSide}）の向きの` : "";
      const cut = tip ? `矢じり（${fixed(tip)} in）を除いた` : "";
      sp.warn(`${loc}（arrow）.num: 番号の丸を置ける長さの${side}区間がない（${cut}長さが、いちばん長いもので ${fixed(Math.max(...order.map(room)))} in）。丸が線の端か矢じりに近づく見込み。`
        + `${side}区間のどれかの${cut}長さが ${fixed(2 * end)} in 以上になるよう、箱をその区間の向きに離す` + (side ? "か、labelSide を変える" : ""));
    } else if (!clear(c, i)) {
      let found = false;
      for (const j of roomy) {
        const runs = free(j);
        if (runs.length) {
          const run = maxBy(runs, (x) => x.length);
          [i, c] = [j, run[Math.floor(run.length / 2)]!];
          found = true;
          break;
        }
      }
      if (!found)
        sp.warn(`${loc}（arrow）.num: 番号の丸${has(e, "label") ? "と札" : ""}を置ける空いた点がない（ほかの線・番号・札から ${g} in 離し、部品と一部だけ重ならず、`
          + `${has(e, "label") ? "札がその矢印の折れた先の区間にもかからない点。" : "点。"}線の真ん中に置いた）。箱を離して区間を長くする`
          + (has(e, "label") ? "か、札を短くする" : "") + (has(e, "labelSide") ? "か、labelSide を外す" : ""));
    }
    const mark: ElementOf<"num"> = { type: "num", num: e.num!, size: "xsmall", backgroundColor: color };
    if (getOrigin(e)) setOrigin(mark, childOrigin(getOrigin(e)!, "num"));
    sp.place(mark, c[0] - r, c[1] - r, 2 * r, 2 * r, `${loc}.num`);
    if (has(e, "label")) arrowLabel(sp, e, loc, c[0], c[1], flat[i]!, r);
  });
}
