// 点・線分・四角（x, y, w, h）の当たり判定。

export type Pt = readonly [number, number];
export type Rect = readonly [number, number, number, number];

export const dist = (p: Pt, q: Pt): number => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** 点 p が四角 r の中か縁から t の内にあるか。 */
export const pointIn = (p: readonly number[], r: Rect, t = 0.02): boolean =>
  r[0] - t <= p[0]! && p[0]! <= r[0] + r[2] + t && r[1] - t <= p[1]! && p[1]! <= r[1] + r[3] + t;

/** 四角 a が四角 b の中に収まるか（縁から t のはみ出しは収まると見る）。 */
export const rectIn = (a: Rect, b: Rect, t = 0.02): boolean => pointIn([a[0], a[1]], b, t) && pointIn([a[0] + a[2], a[1] + a[3]], b, t);

/** 点 c から線分 p–q までの距離。 */
export function segDist(c: Pt, p: Pt, q: Pt): number {
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const t = dx || dy ? Math.max(0.0, Math.min(1.0, ((c[0] - p[0]) * dx + (c[1] - p[1]) * dy) / (dx * dx + dy * dy))) : 0.0;
  return dist(c, [p[0] + t * dx, p[1] + t * dy]);
}

/** 点 c から四角 r までの距離（中なら 0）。 */
export const rectDist = (c: Pt, r: Rect): number => Math.hypot(Math.max(r[0] - c[0], 0, c[0] - r[0] - r[2]), Math.max(r[1] - c[1], 0, c[1] - r[1] - r[3]));

/** 四角 a と b が一部だけ重なるか（0.03 in より深く重なり、どちらももう一方に収まらない）。 */
export const partly = (a: Rect, b: Rect): boolean =>
  Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]) > 0.03 && Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]) > 0.03 && !rectIn(a, b) && !rectIn(b, a);

/** 四角 a と b が重なるか（接するだけは重ならない）。 */
export const rectCross = (a: Rect, b: Rect): boolean => Math.min(a[0] + a[2], b[0] + b[2]) > Math.max(a[0], b[0]) && Math.min(a[1] + a[3], b[1] + b[3]) > Math.max(a[1], b[1]);

/** 線分 p–q と a–b が交わるか、同じ直線の上で t in より長く重なるか。 */
export function segCross(p: Pt, q: Pt, a: Pt, b: Pt, t = 0.02): boolean {
  const turn = (o: Pt, u: Pt, v: Pt): number => (u[0] - o[0]) * (v[1] - o[1]) - (u[1] - o[1]) * (v[0] - o[0]);
  const d1 = turn(a, b, p), d2 = turn(a, b, q), d3 = turn(p, q, a), d4 = turn(p, q, b);
  const m = dist(a, b);
  if (m > 1e-9 && Math.abs(d1) / m < t && Math.abs(d2) / m < t) {
    const n = dist(p, q);
    if (n < 1e-9) return false;
    const along = (r: Pt): number => ((r[0] - p[0]) * (q[0] - p[0]) + (r[1] - p[1]) * (q[1] - p[1])) / n;
    const [lo, hi] = [along(a), along(b)].sort((x, y) => x - y) as [number, number];
    return Math.min(hi, n) - Math.max(lo, 0) > t;
  }
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** 線分 p–q が四角 r を m だけ内に縮めた中を通るか（Liang–Barsky）。 */
export function segHits(p: Pt, q: Pt, r: Rect, m = 0.03): boolean {
  const lo = [r[0] + m, r[1] + m], hi = [r[0] + r[2] - m, r[1] + r[3] - m];
  let t0 = 0.0, t1 = 1.0;
  if (lo[0]! >= hi[0]! || lo[1]! >= hi[1]!) return false;
  for (const k of [0, 1]) {
    const d = q[k]! - p[k]!;
    if (Math.abs(d) < 1e-9) {
      if (!(lo[k]! <= p[k]! && p[k]! <= hi[k]!)) return false;
      continue;
    }
    const [u, v] = [(lo[k]! - p[k]!) / d, (hi[k]! - p[k]!) / d].sort((x, y) => x - y) as [number, number];
    t0 = Math.max(t0, u);
    t1 = Math.min(t1, v);
  }
  return t0 < t1;
}
