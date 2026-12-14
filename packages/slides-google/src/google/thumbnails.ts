// Google が描いたページの画像を取る（getThumbnail）。大きさは LARGE・MEDIUM・SMALL。既定は WebP の品質 80、lossless なら Google の PNG をそのまま書く。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { SLIDES, type GoogleClient } from "@kumu/google";
import { pngToWebp, type Size } from "@kumu/render/raster";

export const slideIds = async (pid: string, client: GoogleClient): Promise<string[]> =>
  ((await client.request("GET", `${SLIDES}/${pid}?fields=slides(objectId)`)).slides ?? []).map((s: { objectId: string }) => s.objectId);

export type Thumb = { page: number; mimeType: "image/webp" | "image/png"; data: string };

/** pid のページの画像。out を渡すとファイル（p-NN.webp か p-NN.png）に書いてパスを返し、なければ base64 の並びを返す。上限を見越して待つ（pace）。 */
export async function thumbnails(pid: string, o: { size?: Size; pages?: number[]; lossless?: boolean; out?: string; client: GoogleClient }): Promise<string[] | Thumb[]> {
  const client = o.client;
  const ids = await slideIds(pid, client);
  const pages = o.pages ?? ids.map((_, i) => i + 1);
  const bad = pages.filter((p) => !Number.isInteger(p) || p < 1 || p > ids.length);
  if (bad.length) throw new KumuError(`Page number out of range: ${bad.join(", ")} (page count: ${ids.length})`);
  const size = (o.size ?? "medium").toUpperCase();
  const got = await Promise.all(pages.map(async (p) => {
    const t = await client.request("GET", `${SLIDES}/${pid}/pages/${ids[p - 1]}/thumbnail?thumbnailProperties.thumbnailSize=${size}&thumbnailProperties.mimeType=PNG`, undefined, { paced: true });
    const r = await client.fetch(t.contentUrl, {}); // contentUrl は 30 分で切れ、知っていれば誰でも開ける（人に見せない）
    if (!r.ok) throw new KumuError(`Could not download the image for page ${p} (HTTP ${r.status})`);
    const png = new Uint8Array(await r.arrayBuffer());
    return o.lossless ? { page: p, mimeType: "image/png" as const, data: png } : { page: p, mimeType: "image/webp" as const, data: (await pngToWebp(png)).data };
  }));
  if (o.out === undefined) return got.map((g) => ({ ...g, data: Buffer.from(g.data).toString("base64") }));
  mkdirSync(o.out, { recursive: true });
  const width = String(Math.max(ids.length, 10)).length;
  return got.map((g) => {
    const f = join(o.out!, `p-${String(g.page).padStart(width, "0")}.${g.mimeType === "image/png" ? "png" : "webp"}`);
    writeFileSync(f, g.data);
    return f;
  });
}
