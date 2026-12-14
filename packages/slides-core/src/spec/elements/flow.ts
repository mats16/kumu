// flow（ノードを段に並べ、矢印でつなぐ図）。
import { KumuError } from "@kumu/core/errors";
import { cloneWithOrigins, getOrigin } from "@kumu/core/origin";
import { sum } from "@kumu/core/py";
import { ACCENT_TEXT } from "@kumu/elements/palette";
import { ARROW_PAD, GAP, GAP_ARROW, HEAD_IN, INSET, LABEL_GAP, MARK_CLEAR, NUM, NUM_END, SITE, U_GAP } from "../../layout/constants.ts";
import { boxTextPad, specTextW } from "../../measure.ts";
import type { Pt } from "../geometry.ts";
import { specMd, specPlain } from "@kumu/elements/spec/md";
import { FLOW_EDGE, FLOW_NODE, has, specCheck, type Obj } from "@kumu/elements/spec/schema";

type FlowEdge = ElementOf<"flow">["edges"][number];
/** 置くノードの (tag, x, y, w, h)（flow の左上から） */
type FlowNode = [ElementOf<"tag">, number, number, number, number];
import type { ElementOf } from "@kumu/elements/spec/types";
import type { ElementLayout } from "../element-layout.ts";
import { fixed, TB } from "@kumu/elements/spec/util";
import { arrowLabel, connectArrows, uEnds } from "./arrow.ts";

/** flow のノードと矢印を確かめる。矢印の両端は、同じ flow のノード。 */
export function checkFlow(e: ElementOf<"flow">, loc: string): void {
  const ids = new Map<string, number>();
  (e.nodes as Obj[]).forEach((n, i) => {
    const l = `${loc} (flow).nodes[${i}]`;
    specCheck(n, FLOW_NODE, l);
    if (ids.has(n.id)) throw new KumuError(`${l}.id: "${n.id}" duplicates nodes[${ids.get(n.id)}]. Give each node a unique id.`, getOrigin(n));
    ids.set(n.id, i);
  });
  const names = [...ids.keys()].join(", ");
  (e.edges as Obj[]).forEach((g, i) => {
    const l = `${loc} (flow).edges[${i}]`;
    specCheck(g, FLOW_EDGE, l);
    const [a, b] = (["from", "to"] as const).map((k) => {
      const v: string = g[k], at = v.lastIndexOf(".");
      const [id, side] = ids.has(v) || at < 0 ? [v, null] : [v.slice(0, at), v.slice(at + 1)];
      if (!ids.has(id)) throw new KumuError(`${l}.${k}: unknown node id "${v}". Available IDs: ${names}. To connect external elements, place an arrow outside the flow.`, getOrigin(g));
      if (side !== null && !has(SITE, side)) throw new KumuError(`${l}.${k}: invalid side "${side}" on "${v}". Choose top, bottom, left or right.`, getOrigin(g));
      return id;
    });
    if (a === b) throw new KumuError(`${l}: from and to both point to "${a}". Self-loops are unsupported.`, getOrigin(g));
  });
}

/** flow の段: ノードを左から順の段に分け、ノードの (tag, x, y, w, h) を flow の左上から、矢印を arrow の形で、全体の高さを返す。
 * 戻る矢印（書いた順に辿って、辿っている途中のノードへ戻るもの）は段の計算から外す。戻り・飛び越しは、同じ段のノードをよけて外を回る。 */
export function flowLayout(sp: ElementLayout, e: ElementOf<"flow">, w: number, loc: string): { h: number; nodes: FlowNode[]; edges: ElementOf<"arrow">[] } {
  const nodes = e.nodes, edges = e.edges, at = new Map(nodes.map((n, i) => [n.id, i]));
  const end = (v: string): [number, string | null] => (at.has(v) ? [at.get(v)!, null] : [at.get(v.slice(0, v.lastIndexOf(".")))!, v.slice(v.lastIndexOf(".") + 1)]);
  const ends = edges.map((g) => [end(g.from), end(g.to)] as const);
  const outs = nodes.map((_, i) => ends.flatMap(([[a], [b]], k) => (a === i ? [[k, b] as const] : [])));
  const seen = nodes.map(() => 0), back = new Set<number>();
  const visit = (u: number): void => {
    seen[u] = 1;
    for (const [k, v] of outs[u]!) if (seen[v] === 1) back.add(k); else if (!seen[v]) visit(v);
    seen[u] = 2;
  };
  nodes.forEach((_, u) => { if (!seen[u]) visit(u); });
  const rank = nodes.map(() => 0); // 戻る矢印を除けば循環はないので、ノードの数だけ回せば最長の道の段に決まる
  for (let n = 0; n < nodes.length; n++) ends.forEach(([[a], [b]], k) => { if (!back.has(k)) rank[b] = Math.max(rank[b]!, rank[a]! + 1); });
  const nr = Math.max(...rank) + 1;
  const cols = Array.from({ length: nr }, (_, r) => nodes.flatMap((_, i) => (rank[i] === r ? [i] : [])));
  const labelW = (g: FlowEdge): number => sp.within(getOrigin(g), () => specTextW(specMd(g.label!, ACCENT_TEXT, loc), 11, false, false, sp.metrics) + 0.06);
  const route = ends.map(([[a, sa], [b, sb]], k): string => {
    if (sa || sb) return sa === sb ? sa! : "sided";
    const horizontalLabel = has(edges[k]!, "label") && TB.includes(edges[k]!.labelSide);
    if (!back.has(k) && rank[b]! - rank[a]! === 1) return "next";
    const side = back.has(k) ? "bottom" : "top", other = side === "bottom" ? "top" : "bottom";
    const clear = (s: string): boolean => [a, b].every((i) => cols[rank[i]!]!.at(s === "top" ? 0 : -1) === i);
    if (clear(side)) return side;
    if (clear(other)) return other;
    return Math.abs(rank[b]! - rank[a]!) === 1 && !horizontalLabel ? "next" : `around-${side}`;
  });
  const gaps = Array.from({ length: nr - 1 }, (_, r) => Math.max(GAP_ARROW, ...edges.flatMap((g, k) => {
    const [[a, sa], [b, sb]] = ends[k]!;
    const facing = rank[a]! < rank[b]! ? sa === "right" && sb === "left" : sa === "left" && sb === "right";
    const around = route[k]!.startsWith("around-") || (route[k] === "next" && has(g, "label") && TB.includes(g.labelSide) && [a, b].some((i) => cols[rank[i]!]!.length > 1));
    if (Math.abs(rank[b]! - rank[a]!) !== 1 || Math.min(rank[a]!, rank[b]!) !== r || !(route[k] === "next" || facing || around)) return [];
    const straight = cols[r]!.length === 1 && cols[r + 1]!.length === 1; // 1 つだけの段どうしは中央がそろう
    const tip = (g.arrowhead ?? true) ? HEAD_IN * (g.lineWidth ?? 1.25) : 0;
    return [...(has(g, "label") ? [straight ? labelW(g) + 2 * ARROW_PAD + 0.1 : 2 * (labelW(g) + 2 * LABEL_GAP + (has(g, "num") ? NUM.xsmall![0] / 2 : 0)) + 0.1] : []),
      ...(has(g, "num") ? [(around ? 2 : 1) * (2 * (NUM.xsmall![0] / 2 + NUM_END) + tip + 0.05)] : [])];
  })));
  const rad = NUM.xsmall![0] / 2;
  const room = (side: string): number => sum(edges.map((g, k) => (route[k] === side ? U_GAP + (has(g, "num") ? rad : 0)
    + (has(g, "label") ? labelW(g) + 2 * LABEL_GAP : 0) : 0)));
  const cw = (w - sum(gaps) - room("left") - room("right")) / nr;
  const tags: ElementOf<"tag">[] = nodes.map((n) => Object.assign(cloneWithOrigins(n), { type: "tag" as const }));
  tags.forEach((t, i) => sp.within(getOrigin(t), () => {
    const size = t.fontSize ?? 11, parts = specMd(t.text, ACCENT_TEXT, `${loc}.nodes[${i}]`);
    const center = (t.align ?? "center") === "center", shape: string | undefined = t.shape;
    const pad = center || shape === "ellipse" ? INSET : boxTextPad(parts, size, t.padding ?? null);
    // 見積もりと描画が、run の文字サイズから決まる同じ余白を使う。
    if (!center && shape !== "ellipse") t.padding = pad;
    const need = specTextW(parts, size, t.mono ?? false, t.bold ?? true, sp.metrics) + 2 * pad;
    if (need > cw + 0.01)
      throw new KumuError(`${loc} (flow).nodes[${i}]: a line in "${specPlain(parts)}" exceeds the stage width of ${fixed(cw)} in (${nr} stages, line needs ${fixed(need)} in). `
        + "Shorten the text, insert <br> or split the flow in two.");
  }));
  const rh = cols.map((c) => Math.max(...c.map((i) => sp.measure(tags[i]!, cw, `${loc}.nodes[${i}]`))));
  const ch = cols.map((c, r) => c.length * rh[r]! + GAP * (c.length - 1));
  const body = Math.max(...ch);
  const out: FlowNode[] = [];
  let x = 0;
  cols.forEach((c, r) => {
    c.forEach((i, j) => out[i] = [tags[i]!, x, (body - ch[r]!) / 2 + j * (rh[r]! + GAP), cw, rh[r]!]);
    x += cw + (gaps[r] ?? 0);
  });
  ends.forEach(([[a], [b]], k) => {
    // 横の区間が既にあれば直線を保ち、実際に折れる辺だけ外側へ回す。
    if (route[k] === "next" && has(edges[k]!, "label") && TB.includes(edges[k]!.labelSide)
      && Math.abs(out[a]![2] + out[a]![4] / 2 - out[b]![2] - out[b]![4] / 2) > 0.01) route[k] = "around-top";
  });
  const arrows = edges.map((g, k) => {
    const [[ai, sa], [bi, sb]] = ends[k]!;
    // flow の外の id で辺の意味が変わらないよう、解いた両端をそのまま渡す。
    const a: ElementOf<"arrow"> = Object.assign(cloneWithOrigins(g), { type: "arrow" as const });
    a._ends = [[nodes[ai]!.id, sa], [nodes[bi]!.id, sb]];
    if (!sa && !sb && (route[k] === "bottom" || route[k] === "top")) a._ends!.forEach((p) => p[1] = route[k]!);
    else if (route[k] === "next") a.route = "bent"; // 中央がそろえば link がまっすぐ引く
    else if (route[k]!.startsWith("around-")) {
      // 外側の横区間へは列間から出て、同じ列のノードをよける。
      const [, ax, ay, aw, ah] = out[ai]!, [, bx, by, bw, bh] = out[bi]!;
      const forward = rank[ai]! < rank[bi]!, sx = forward ? ax + aw : ax, tx = forward ? bx : bx + bw;
      // 隣り合う列でも外側に横の区間を残し、上下の札を置けるようにする。
      const lane = Math.abs(rank[bi]! - rank[ai]!) === 1 ? 4 : 2;
      const gx = sx + (forward ? gaps[rank[ai]!]! / lane : -gaps[rank[ai]! - 1]! / lane);
      const hx = tx + (forward ? -gaps[rank[bi]! - 1]! / lane : gaps[rank[bi]!]! / lane);
      const side = route[k] === "around-bottom" ? "bottom" : "top";
      if (has(g, "label")) a.labelSide = g.labelSide ?? side;
      const y = side === "bottom" ? body + U_GAP : -U_GAP;
      a._path = [[sx, ay + ah / 2], [gx, ay + ah / 2], [gx, y], [hx, y], [hx, by + bh / 2], [tx, by + bh / 2]];
    }
    return a;
  });
  // 札・番号・U 字の範囲は、実際に引く処理で測る。後続の部品をよけて U 字が伸びないよう、深さもここで確定する。
  const probeArrows = (outside: boolean): ElementLayout => {
    const p = sp.probe();
    out.forEach(([t, nx, ny, nw, nh], i) => p.place(t, nx, ny, nw, nh, `${loc}.nodes[${i}]`));
    arrows.forEach((a, i) => { if (outside || !a._path) p.arrows.push([a, `${loc}.edges[${i}]`, [0, 0], null]); });
    connectArrows(p);
    return p;
  };
  if (arrows.some((a) => a._path)) {
    // 横に重なる経路と札だけをよけ、別の列間では同じ高さの帯を使う。
    const natural = probeArrows(false);
    const occupied = natural.placed.map(([, , r]) => r);
    arrows.forEach((a, k) => {
      if (!a._path) return;
      const path = a._path, down = path[2]![1] > body, radius = has(a, "num") ? rad : 0;
      const lab = has(a, "label") ? arrowLabel(sp, a, `${loc}.edges[${k}]`, 0, 0, TB.includes(a.labelSide), radius, false) : null;
      const low = Math.min(-radius, lab?.[1] ?? 0), high = Math.max(radius, lab ? lab[1] + lab[3] : 0);
      const verticalRoom = lab && has(a, "num") && !TB.includes(a.labelSide) ? 2 * (radius + NUM_END) + lab[3] + 2 * MARK_CLEAR : 0;
      const xs = path.map(([px]) => px), mids = has(a, "num") ? [path[2]![0], path[3]![0]] : [(path[2]![0] + path[3]![0]) / 2];
      const left = Math.min(...xs, ...(lab ? mids.map((mx) => mx + lab[0]) : []));
      const right = Math.max(...xs, ...(lab ? mids.map((mx) => mx + lab[0] + lab[2]) : []));
      const hits = occupied.filter(([x, , w]) => x < right && left < x + w);
      let y = down ? body + U_GAP + Math.max(-low, verticalRoom) : -U_GAP - Math.max(high, verticalRoom);
      for (;;) {
        const clashes = hits.filter(([, ry, , rh]) => y + low < ry + rh + U_GAP - 1e-9 && ry < y + high + U_GAP - 1e-9);
        if (!clashes.length) break;
        y = down ? Math.max(...clashes.map(([, ry, , rh]) => ry + rh)) + U_GAP + Math.max(-low, verticalRoom)
          : Math.min(...clashes.map(([, ry]) => ry)) - U_GAP - Math.max(high, verticalRoom);
      }
      for (const i of [2, 3]) path[i] = [path[i]![0], y];
      occupied.push([left, y + low, right - left, high - low]);
    });
  }
  const probe = probeArrows(true);
  arrows.forEach((a, i) => {
    const u = uEnds(probe, a);
    if (!u) return;
    const side = u[0]![1], flat = TB.includes(side), sign = side === "bottom" || side === "right" ? 1 : -1;
    const base = Math.max(...u.map(([id]) => {
      const [nx, ny, nw, nh] = probe.ids.get(id)!;
      return sign * (flat ? ny + (sign > 0 ? nh : 0) : nx + (sign > 0 ? nw : 0));
    }));
    const pts = probe.lines.find(([l]) => l === `${loc}.edges[${i}]`)![1];
    a.depth = sign * pts[1]![flat ? 1 : 0] - base;
  });
  const rects = probe.placed.map(([, , r]) => r);
  const points = probe.lines.flatMap(([, ps]) => ps);
  const left = Math.min(0, ...rects.map(([rx]) => rx), ...points.map(([px]) => px));
  const right = Math.max(...rects.map(([rx, , rw]) => rx + rw), ...points.map(([px]) => px));
  const top = Math.min(0, ...rects.map(([, ry]) => ry), ...points.map(([, py]) => py));
  const bottom = Math.max(...rects.map(([, ry, , rh]) => ry + rh), ...points.map(([, py]) => py));
  if (right - left > w + 0.01) throw new KumuError(`${loc} (flow): arrows and labels raise the width to ${fixed(right - left)} in, exceeding ${fixed(w)} in. Shorten labels, change sides or split the flow in two.`);
  out.forEach((n) => { n[1] -= left; n[2] -= top; });
  arrows.forEach((a) => { if (a._path) a._path = a._path.map(([px, py]): Pt => [px - left, py - top]); });
  return { h: bottom - top, nodes: out, edges: arrows };
}

export function measureFlow(sp: ElementLayout, e: ElementOf<"flow">, w: number, loc: string): number {
  return flowLayout(sp, e, w, loc).h;
}

export function placeFlow(sp: ElementLayout, e: ElementOf<"flow">, x: number, y: number, w: number, loc: string): void {
  const { nodes, edges } = flowLayout(sp, e, w, loc);
  nodes.forEach(([t, nx, ny, nw, nh], i) => sp.place(t, x + nx, y + ny, nw, nh, `${loc}.nodes[${i}]`));
  edges.forEach((a, i) => {
    sp.flowEdges.add(`${loc}.edges[${i}]`);
    sp.arrows.push([a, `${loc}.edges[${i}]`, [x, y], null]);
  });
}
