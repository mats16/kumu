// image・icon・num と、画像の src の解き方。
import { getOrigin } from "@kumu/core/origin";
import { KumuError } from "@kumu/core/errors";
import { specColor } from "@kumu/elements/spec/md";
import { has } from "@kumu/elements/spec/schema";
import { imageRatio } from "../image-meta.ts";
import type { ElementLayout, R } from "../element-layout.ts";
import type { ElementOf } from "@kumu/elements/spec/types";

export function imageSrc(sp: ElementLayout, e: { src: string }, loc: string): string {
  const s: string = e.src;
  sp.env.onReference?.("image", sp.base, s);
  if (s.startsWith("asset:")) return sp.env.asset(s.slice(6), sp.assetPaths);
  if (/^https?:\/\//.test(s)) return /\.svg($|[?#])/i.test(s) ? sp.env.png(s) : s;
  if (sp.base === null) throw new KumuError(`${loc}（image）: 手元の画像 ${s} を読むテーマのファイルがない（デッキの目印からテーマを読んだ）。テーマのファイル（deck.json の theme_file にパスを書くか --theme-dir のフォルダから選ぶ）と画像を置いて組み直す`);
  const path = sp.env.fs.resolve(sp.base, s); // 手元の画像は、JSON のファイルのあるフォルダから
  if (!sp.env.fs.exists(path)) throw new KumuError(`${loc}（image）: 画像がない: ${path}`, getOrigin(e) ?? sp.activeOrigin);
  return path;
}

export function measureImage(sp: ElementLayout, e: ElementOf<"image">, w: number, loc: string): number {
  const src = imageSrc(sp, e, loc);
  const r = src.startsWith("http") ? null : imageRatio(src, sp.env.fs);
  if (!r) throw new KumuError(`${loc}（image）: 画像の縦横の比が分からないので h を書く（URL の画像と、読めない形式の手元の画像）`);
  return w / r;
}

export function placeImage(sp: ElementLayout, e: ElementOf<"image">, x: number, y: number, w: number, h: number, loc: string): void {
  const src = imageSrc(sp, e, loc);
  sp.emit("image", loc, e, { src, x, y, w, h, alt: e.alt ?? null, ...(e.fit ? { fit: e.fit } : {}) });
  if (e.borderColor) {
    const [bx, by, bw, bh] = imageBounds(sp, src, e.fit, [x, y, w, h]);
    sp.emit("box", `${loc}.border`, e, { x: bx, y: by, w: bw, h: bh, line: specColor(e.borderColor), kind: "RECTANGLE" });
  }
}

/** 枠線と札は、contain の余白を除いた画像の辺にそろえる。 */
export function imageBounds(sp: ElementLayout, src: string, fit: ElementOf<"image">["fit"], rect: R): R {
  // shortcut: URL・読めない画像形式は縦横比が分からず配置枠を使う。コンパイルへ画像寸法を渡せるようになったら追従する。
  const ratio = fit !== "cover" && !/^https?:/.test(src) ? imageRatio(src, sp.env.fs) : null;
  if (!ratio) return rect;
  const [x, y, w, h] = rect, iw = Math.min(w, h * ratio), ih = Math.min(h, w / ratio);
  return [x + (w - iw) / 2, y + (h - ih) / 2, iw, ih];
}

export function placeIcon(sp: ElementLayout, e: ElementOf<"icon">, x: number, y: number, w: number, loc: string): void {
  return sp.emit("icon", loc, e, { name: e.icon, x, y, size: w, color: sp.env.hexOf(specColor(e.color ?? "TEXT")) });
}

export function placeNum(sp: ElementLayout, e: ElementOf<"num">, x: number, y: number, w: number, h: number, loc: string): void {
  return sp.emit("num", loc, e, { n: e.num, cx: x + w / 2, cy: y + h / 2, size: e.size ?? "medium", fill: specColor(e.backgroundColor ?? "ACCENT"), ...(has(e, "shape") ? { shape: e.shape! } : {}) });
}
