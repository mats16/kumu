import type { Pixels } from "@kumu/render/raster";

export const CHANNEL_TOLERANCE = 24; // 色の差がどれも 24 以下なら同じ色（JPEG の揺れと縁のぼかし）

// ---- 画素 ----
export const sameColor = (p: Uint8Array, i: number, q: Uint8Array, j: number) =>
  Math.abs(p[i]! - q[j]!) <= CHANNEL_TOLERANCE && Math.abs(p[i + 1]! - q[j + 1]!) <= CHANNEL_TOLERANCE && Math.abs(p[i + 2]! - q[j + 2]!) <= CHANNEL_TOLERANCE;

/** a と b の違う画素の印。どちらの画素も、相手の rx × ry の近さに同じ色があれば同じとみなす（縁の 1 画素のずれを数えない） */
export function mismatch(a: Pixels, b: Pixels, rx: number, ry: number): Uint8Array {
  const { width: w, height: h } = a, A = a.rgba, B = b.rgba, mask = new Uint8Array(w * h);
  const near = (P: Uint8Array, Q: Uint8Array, x: number, y: number) => {
    for (let yy = Math.max(0, y - ry); yy <= Math.min(h - 1, y + ry); yy++)
      for (let xx = Math.max(0, x - rx); xx <= Math.min(w - 1, x + rx); xx++) if (sameColor(P, (y * w + x) * 4, Q, (yy * w + xx) * 4)) return true;
    return false;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (!sameColor(A, i, B, i) && (!near(A, B, x, y) || !near(B, A, x, y))) mask[y * w + x] = 1;
    }
  return mask;
}
