import type { RectPt, ResolvedColor } from "./scene.ts";

export type AccentBar = { left: boolean; width: number; color: ResolvedColor };

// 帯の内側の直線と、角の円弧との交点を求める。
export function barGeometry({ w, h }: RectPt, radius: number, bar: AccentBar) {
  const r = Math.min(radius, w / 2, h / 2);
  const width = Math.min(bar.width, (bar.left ? w : h) - r);
  const depth = Math.min(r, width);
  const inset = r - Math.sqrt(depth * (2 * r - depth));
  return { r, width, depth, inset, length: bar.left ? h : w };
}
