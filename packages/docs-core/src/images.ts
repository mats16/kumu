// 組版前に寸法を解く。URL の取得に失敗しても、原稿のローカル点検は続ける。
import type { VirtualFS } from "@kumu/core/fs";
import type { DocumentIR, DocumentWarning } from "./doc.ts";
export type ImageSize = { w: number; h: number };
export type ImageSizes = ReadonlyMap<string, ImageSize>;

/** PNG・JPEG・WebP・GIF のヘッダだけを読む。ブラウザーの画像復号器に依存しない。 */
export function imageSize(b: Uint8Array): ImageSize {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), text = (a: number, n: number) => String.fromCharCode(...b.slice(a, a + n));
  let w = 0, h = 0;
  if (b.length >= 24 && text(1, 3) === "PNG") { w = v.getUint32(16); h = v.getUint32(20); }
  else if (b.length >= 10 && /^GIF8[79]a$/.test(text(0, 6))) { w = v.getUint16(6, true); h = v.getUint16(8, true); }
  else if (b.length >= 30 && text(0, 4) === "RIFF" && text(8, 4) === "WEBP") {
    const kind = text(12, 4);
    if (kind === "VP8X") { w = 1 + (v.getUint32(24, true) & 0xffffff); h = 1 + b[27]! + (b[28]! << 8) + (b[29]! << 16); }
    else if (kind === "VP8 ") { w = v.getUint16(26, true) & 0x3fff; h = v.getUint16(28, true) & 0x3fff; }
    else if (kind === "VP8L") { const bits = v.getUint32(21, true); w = (bits & 0x3fff) + 1; h = ((bits >>> 14) & 0x3fff) + 1; }
  } else if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 8 < b.length;) {
      if (b[i++] !== 0xff) continue;
      const marker = b[i++]!;
      if (marker === 0xff) { i--; continue; }
      if (marker === 0xd9 || marker === 0xda) break;
      const n = v.getUint16(i);
      if (n < 2) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) { h = v.getUint16(i + 3); w = v.getUint16(i + 5); break; }
      i += n;
    }
  }
  if (!w || !h) throw new Error("PNG・JPEG・WebP・GIF の寸法を読めない");
  return { w, h };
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
      warn({ rule: "doc/image-unavailable", message: `画像 ${src} の寸法を読めない（${(e as Error).message}）。16:9 の仮枠で続行する。改ページが実物とずれる可能性がある`, origin: b.origin });
    }
  }));
  return sizes;
}
