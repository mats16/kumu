// 組版前に寸法を解く。URL の取得に失敗しても、原稿のローカル点検は続ける。
import type { VirtualFS } from "@kumu/core/fs";
import type { DocumentIR, DocumentWarning } from "./doc.ts";
import { imageSize as readImageSize, type ImageSize } from "@kumu/core/image";
export type { ImageSize };
export type ImageSizes = ReadonlyMap<string, ImageSize>;

/** PNG・JPEG・WebP・GIF のヘッダだけを読む。ブラウザーの画像復号器に依存しない。 */
export function imageSize(b: Uint8Array): ImageSize {
  const size = readImageSize(b, { allow: ["png", "jpeg", "webp", "gif"] });
  if (!size) throw new Error("Could not read PNG, JPEG, WebP or GIF dimensions");
  return size;
}

export async function resolveImageSizes(doc: DocumentIR, fs: VirtualFS, warn: (warning: DocumentWarning) => void = () => {}, fetchImage: (url: string, init?: RequestInit) => Promise<Response> = fetch): Promise<ImageSizes> {
  const sizes = new Map<string, ImageSize>();
  await Promise.all(doc.blocks.map(async (b) => {
    const src = b.kind === "image" ? b.src : b.kind === "cover" ? b.logo : null;
    if (!src) return;
    try {
      let data: Uint8Array;
      if (/^https?:\/\//.test(src)) {
        const r = await fetchImage(src, { signal: AbortSignal.timeout(10_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        data = new Uint8Array(await r.arrayBuffer());
      } else data = fs.readBytes(fs.resolve(doc.base, src));
      sizes.set(src, imageSize(data));
    } catch (e) {
      warn({ rule: "layout/image-unavailable", message: `Could not read dimensions for ${src} (${(e as Error).message}). Using a 16:9 placeholder. Page breaks may differ.`, origin: b.origin });
    }
  }));
  return sizes;
}
