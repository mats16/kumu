import { readFileSync } from "node:fs";
import { slidesPlacedPath, writeFileAtomic } from "@kumu/core/home";
import type { Req } from "../presentation/deck.ts";

const IMG_SHA = /i([0-9a-f]{12})$/; // build が手元の画像の ID の末尾に付ける、画像の中身のハッシュ

export function readPlaced(pid: string): Record<string, string> {
  const file = slidesPlacedPath(pid);
  let d: any;
  try {
    d = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
  return d && typeof d === "object" && !Array.isArray(d) && d.pid === pid && d.images && typeof d.images === "object" && !Array.isArray(d.images) ? d.images : {};
}

export function writePlaced(pid: string, images: Record<string, string>): void {
  writeFileAtomic(slidesPlacedPath(pid), JSON.stringify({ pid, images }));
}

/** ページの要素（群の中は 1 段）。 */
function* deckElements(p: any): Generator<any> {
  for (const s of p.slides ?? []) {
    const els = s.pageElements ?? [];
    yield* els;
    for (const g of els) yield* g.elementGroup?.children ?? [];
  }
}

/** 前に組んだ手元の画像の中身のハッシュ → その画像の URL（contentUrl。30 分は Slides API が読める）。使うのは、この機械の build が入れたときの URL（placed）と、
 * 今の sourceUrl が同じ要素だけ。画面や API で画像を置き換えると、ID はそのままで sourceUrl が変わる（2026-11-17 に確かめた）ので、置き換えた画像・記録のないデッキは使わない。 */
export function deckImages(p: any, placed: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of deckElements(p)) {
    const m = IMG_SHA.exec(e.objectId ?? ""), img = e.image ?? {}, u = placed[e.objectId];
    if (m && img.contentUrl && u && u === img.sourceUrl) out[m[1]!] = img.contentUrl;
  }
  return out;
}

/** 削除した画像を除き、今回作成・置換した画像の URL を残す。記録がなくても次回は再送できる。 */
export function updatePlaced(pid: string, slides: any[], removed: Req[], sent: Req[], hasImages: boolean): void {
  const placed = readPlaced(pid);
  if (!hasImages && !Object.keys(placed).length) return;
  const goneIds = new Set(removed.map((r) => r.deleteObject.objectId));
  const now = new Set([...deckElements({ slides: slides.filter((sl: any) => !goneIds.has(sl.objectId)) })].map((e) => e.objectId));
  try {
    const keepRec = Object.fromEntries(Object.entries(placed).filter(([k]) => now.has(k)));
    for (const r of sent) { const v = r.createImage; if (v && IMG_SHA.test(v.objectId)) keepRec[v.objectId] = v.url; }
    for (const r of sent) { const v = r.replaceImage; if (v && IMG_SHA.test(v.imageObjectId)) keepRec[v.imageObjectId] = v.url; } // 置き換えたあとの sourceUrl と比べる
    writePlaced(pid, keepRec);
  } catch (e) {
    if ((e as { code?: unknown }).code === undefined) throw e; // ファイルのエラーだけを飲む
  }
}
