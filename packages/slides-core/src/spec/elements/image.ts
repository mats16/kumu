// image・icon・num と、画像の src の解き方。
import { getOrigin } from "@kumu/core/origin";
import { KumuError } from "@kumu/core/errors";
import { deckShape } from "../../consts.ts";
import { specColor } from "../md.ts";
import { has } from "../schema.ts";
import { imageRatio } from "../image-meta.ts";
import type { SpecPage, ElementOf } from "../page.ts";

export function imageSrc(sp: SpecPage, e: { src: string }, loc: string): string {
  const s: string = e.src;
  if (s.startsWith("asset:")) return sp.env.asset(s.slice(6));
  if (/^https?:\/\//.test(s)) return /\.svg($|[?#])/i.test(s) ? sp.env.png(s) : s;
  if (sp.base === null) throw new KumuError(`${loc}（image）: 手元の画像 ${s} を読むテーマのファイルがない（デッキの目印からテーマを読んだ）。テーマのファイル（deck.json の theme_file にパスを書くか --theme-dir のフォルダから選ぶ）と画像を置いて組み直す`);
  const path = sp.env.fs.resolve(sp.base, s); // 手元の画像は、JSON のファイルのあるフォルダから
  if (!sp.env.fs.exists(path)) throw new KumuError(`${loc}（image）: 画像がない: ${path}`, getOrigin(e) ?? sp.activeOrigin);
  return path;
}

export function measureImage(sp: SpecPage, e: ElementOf<"image">, w: number, loc: string): number {
  const src = imageSrc(sp, e, loc);
  const r = src.startsWith("http") ? null : imageRatio(src, sp.env.fs);
  if (!r) throw new KumuError(`${loc}（image）: 画像の縦横の比が分からないので h を書く（URL の画像と、読めない形式の手元の画像）`);
  return w / r;
}

export function placeImage(sp: SpecPage, e: ElementOf<"image">, x: number, y: number, w: number, h: number, loc: string): void {
  return sp.emit("image", loc, e, { src: imageSrc(sp, e, loc), x, y, w, h, alt: e.alt ?? null, ...(e.fit ? { fit: e.fit } : {}) });
}

export function placeIcon(sp: SpecPage, e: ElementOf<"icon">, x: number, y: number, w: number, loc: string): void {
  return sp.emit("icon", loc, e, { name: e.icon, x, y, size: w, color: sp.env.hexOf(specColor(e.color ?? "TEXT")) });
}

export function placeNum(sp: SpecPage, e: ElementOf<"num">, x: number, y: number, w: number, h: number, loc: string): void {
  return sp.emit("num", loc, e, { n: e.num, cx: x + w / 2, cy: y + h / 2, size: e.size ?? "medium", fill: specColor(e.backgroundColor ?? "ACCENT"), ...(has(e, "shape") ? { shape: deckShape(e.shape!) } : {}) });
}
