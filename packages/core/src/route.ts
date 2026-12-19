import type { RectPt } from "./scene.ts";

type Point = { x: number; y: number };
/** 箱から離す距離。線どうしの間と、箱の縁から曲がるまでの長さを兼ねる。 */
const MARGIN = 12;
/** 曲がり 1 回を、この長さの遠回りと同じに数える。 */
const BEND = 24;
/** 出入り口を箱の角からこれだけ内側に置く。隣の箱の縁の線で入れるよう、MARGIN より小さくする。 */
const CORNER = 6;
/** 矢印の先を、曲がり角からこれだけ離す。 */
const ARRIVE = 24;
/** 辺の中央から外れた出入り口は、ずれの長さにこれを掛けて遠回りと数える（曲がるよりは安い）。 */
const OFF_CENTER = 0.5;

/** a から b へ、obstacles の内側を通らない直角の道。見つからなければ null。
 * borders（両端を含むグループ）の枠線は横切ってよいが、枠線に重ねて沿わせない。 */
export function routeAround(a: RectPt, b: RectPt, obstacles: readonly RectPt[], borders: readonly RectPt[] = [], centersOnly = false): Point[] | null {
  const all = [a, b, ...obstacles, ...borders];
  const extent = { l: Math.min(...all.map((r) => r.x)) - ARRIVE, r: Math.max(...all.map((r) => r.x + r.w)) + ARRIVE, t: Math.min(...all.map((r) => r.y)) - ARRIVE, b: Math.max(...all.map((r) => r.y + r.h)) + ARRIVE };
  // 近い箱の接続に遠くの箱の座標を混ぜない。道がなければ探索範囲を広げ、壁の外を回れるまで試す。
  for (let padding = ARRIVE * 2; ; padding *= 2) {
    const window = { l: Math.min(a.x, b.x) - padding, r: Math.max(a.x + a.w, b.x + b.w) + padding, t: Math.min(a.y, b.y) - padding, b: Math.max(a.y + a.h, b.y + b.h) + padding };
    const intersects = (r: RectPt, margin: number) => r.x - margin <= window.r && r.x + r.w + margin >= window.l && r.y - margin <= window.b && r.y + r.h + margin >= window.t;
    const path = routeWithin(a, b, obstacles.filter((r) => intersects(r, MARGIN)), borders.filter((r) => intersects(r, MARGIN * 2)), window, centersOnly);
    if (path) return path;
    if (window.l <= extent.l && window.r >= extent.r && window.t <= extent.t && window.b >= extent.b) return null;
  }
}

export function routeWithin(a: RectPt, b: RectPt, obstacles: readonly RectPt[], borders: readonly RectPt[], window: { l: number; r: number; t: number; b: number }, centersOnly = false): Point[] | null {
  const grown = [...obstacles, a, b].map((r) => ({ l: r.x - MARGIN, r: r.x + r.w + MARGIN, t: r.y - MARGIN, b: r.y + r.h + MARGIN }));
  // 重なる範囲があれば、その中央でも出入りできるようにして、横並びの箱を曲がらずにつなぐ。
  const lo = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) }, hi = { x: Math.min(a.x + a.w, b.x + b.w), y: Math.min(a.y + a.h, b.y + b.h) };
  const align = { ...(lo.x < hi.x ? { x: (lo.x + hi.x) / 2 } : {}), ...(lo.y < hi.y ? { y: (lo.y + hi.y) / 2 } : {}) };
  const axis = (values: number[]) => {
    const sorted = [...new Set(values)].sort((p, q) => p - q);
    return [...new Set([...sorted, ...sorted.slice(1).map((v, i) => (v + sorted[i]!) / 2)])].sort((p, q) => p - q);
  };
  // 箱の縁と、その間の通り道の中央を格子にする。
  const lanes = {
    x: axis([window.l, window.r, ...grown.flatMap((o) => [o.l, o.r]), ...borders.flatMap((g) => [g.x - MARGIN, g.x + MARGIN, g.x + g.w - MARGIN, g.x + g.w + MARGIN])].filter((v) => v >= window.l && v <= window.r)),
    y: axis([window.t, window.b, ...grown.flatMap((o) => [o.t, o.b]), ...borders.flatMap((g) => [g.y - MARGIN, g.y + MARGIN, g.y + g.h - MARGIN, g.y + g.h + MARGIN])].filter((v) => v >= window.t && v <= window.b)),
  };
  // 出入り口は辺の中央、重なりの中央、辺に当たる格子の線（角から CORNER 以上内側）。通ってきた線のまま入れるようにする。
  const ports = (r: RectPt, out: number) => {
    const along = (lo: number, hi: number, extra: number | undefined, values: number[]) =>
      centersOnly ? [(lo + hi) / 2] : [...new Set([(lo + hi) / 2, ...(extra === undefined ? [] : [extra]), ...values.filter((v) => v >= lo + CORNER && v <= hi - CORNER)])];
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    return [
      ...along(r.y, r.y + r.h, align.y, lanes.y).flatMap((y) => [
        { side: { x: r.x, y }, stub: { x: r.x - out, y }, axis: 0, off: Math.abs(y - cy) * OFF_CENTER },
        { side: { x: r.x + r.w, y }, stub: { x: r.x + r.w + out, y }, axis: 0, off: Math.abs(y - cy) * OFF_CENTER },
      ]),
      ...along(r.x, r.x + r.w, align.x, lanes.x).flatMap((x) => [
        { side: { x, y: r.y }, stub: { x, y: r.y - out }, axis: 1, off: Math.abs(x - cx) * OFF_CENTER },
        { side: { x, y: r.y + r.h }, stub: { x, y: r.y + r.h + out }, axis: 1, off: Math.abs(x - cx) * OFF_CENTER },
      ]),
    ].filter(({ side, stub }) =>
      stub.x >= window.l && stub.x <= window.r && stub.y >= window.t && stub.y <= window.b &&
      // 格子の外にある、箱の辺から最初の格子点までの区間も検査する。
      !grown.some((o, i) => i < obstacles.length &&
        Math.min(side.x, stub.x) < o.r && Math.max(side.x, stub.x) > o.l &&
        Math.min(side.y, stub.y) < o.b && Math.max(side.y, stub.y) > o.t));
  };
  const from = ports(a, MARGIN), to = ports(b, ARRIVE);
  const xs = [...new Set([...lanes.x, ...[...from, ...to].map((p) => p.stub.x)])].sort((p, q) => p - q);
  const ys = [...new Set([...lanes.y, ...[...from, ...to].map((p) => p.stub.y)])].sort((p, q) => p - q);
  const X = xs.length, Y = ys.length, cell = (i: number, j: number) => j * X + i;
  // 点が箱の内側にあるか、隣の格子点へ進む線が箱の内側を通るかを、先に表へまとめる。
  const point = new Uint8Array(X * Y), right = new Uint8Array(X * Y), down = new Uint8Array(X * Y);
  for (const o of grown) {
    for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) {
      const x = xs[i]!, y = ys[j]!, inX = x > o.l && x < o.r, inY = y > o.t && y < o.b;
      if (inX && inY) point[cell(i, j)] = 1;
      if (inY && i + 1 < X && Math.max(x, o.l) < Math.min(xs[i + 1]!, o.r)) right[cell(i, j)] = 1;
      if (inX && j + 1 < Y && Math.max(y, o.t) < Math.min(ys[j + 1]!, o.b)) down[cell(i, j)] = 1;
    }
  }
  // 枠線の近くでは、枠線と平行に進まない（横切るのはよい）。角の先でも、枠線の続きに見えないよう MARGIN の 2 倍まで避ける。
  const near = (v: number, edge: number) => v > edge - MARGIN && v < edge + MARGIN, reach = MARGIN * 2;
  for (const g of borders) {
    for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) {
      const x = xs[i]!, y = ys[j]!;
      if ((near(x, g.x) || near(x, g.x + g.w)) && j + 1 < Y && Math.max(y, g.y - reach) < Math.min(ys[j + 1]!, g.y + g.h + reach)) down[cell(i, j)] = 1;
      if ((near(y, g.y) || near(y, g.y + g.h)) && i + 1 < X && Math.max(x, g.x - reach) < Math.min(xs[i + 1]!, g.x + g.w + reach)) right[cell(i, j)] = 1;
    }
  }
  const at = (p: Point) => cell(xs.indexOf(p.x), ys.indexOf(p.y));
  // 状態は格子点と、そこへ着いた向き（0 横・1 縦）。
  const cost = new Float64Array(X * Y * 2).fill(Infinity), prev = new Int32Array(X * Y * 2).fill(-1), start = new Int32Array(X * Y * 2).fill(-1);
  const heap: [number, number][] = [];
  const push = (c: number, s: number) => {
    heap.push([c, s]);
    for (let k = heap.length - 1; k > 0;) { const up = (k - 1) >> 1; if (heap[up]![0] <= heap[k]![0]) break; [heap[up], heap[k]] = [heap[k]!, heap[up]!]; k = up; }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!, last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ;) {
        const l = 2 * k + 1, r = l + 1; let m = k;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === k) break; [heap[m], heap[k]] = [heap[k]!, heap[m]!]; k = m;
      }
    }
    return top;
  };
  from.forEach((p, n) => {
    const c = at(p.stub);
    if (point[c]) return;
    const s = c * 2 + p.axis;
    if (p.off < cost[s]!) { cost[s] = p.off; start[s] = n; push(p.off, s); }
  });
  const goals = new Map<number, number[]>();
  to.forEach((p, n) => { const c = at(p.stub); if (!point[c]) goals.set(c, [...goals.get(c) ?? [], n]); });
  let best = Infinity, end = -1, endPort = -1;
  while (heap.length) {
    const [c, s] = pop();
    if (c > cost[s]! || c >= best) continue;
    const node = s >> 1, dir = s & 1, i = node % X, j = (node - i) / X;
    for (const n of goals.get(node) ?? []) {
      const total = c + to[n]!.off + (dir === to[n]!.axis ? 0 : BEND);
      if (total < best) { best = total; end = s; endPort = n; }
    }
    const step = (ni: number, nj: number, d: number, blocked: number) => {
      if (blocked || point[cell(ni, nj)]) return;
      const next = cell(ni, nj) * 2 + d, total = c + Math.abs(xs[ni]! - xs[i]!) + Math.abs(ys[nj]! - ys[j]!) + (d === dir ? 0 : BEND);
      if (total < cost[next]!) { cost[next] = total; prev[next] = s; start[next] = start[s]!; push(total, next); }
    };
    if (i + 1 < X) step(i + 1, j, 0, right[cell(i, j)]!);
    if (i > 0) step(i - 1, j, 0, right[cell(i - 1, j)]!);
    if (j + 1 < Y) step(i, j + 1, 1, down[cell(i, j)]!);
    if (j > 0) step(i, j - 1, 1, down[cell(i, j - 1)]!);
  }
  if (end < 0) return null;
  const path: Point[] = [];
  for (let s = end; s >= 0; s = prev[s]!) { const node = s >> 1, i = node % X; path.unshift({ x: xs[i]!, y: ys[(node - i) / X]! }); }
  const points = [from[start[end]!]!.side, ...path, to[endPort]!.side];
  // 向きの変わらない途中の点を除く。
  return points.filter((p, k) => {
    const q = points[k - 1], r = points[k + 1];
    if (!q || !r) return true;
    return !((q.x === p.x && p.x === r.x) || (q.y === p.y && p.y === r.y));
  });
}
