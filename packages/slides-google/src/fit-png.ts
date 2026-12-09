// fit: cover の仮の画像（灰色 1 色の PNG）を、キャッシュフォルダに大きさの名前で 1 回だけ書く（Node だけ）。
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { fitCacheDir, writeFileAtomic } from "@kumu/core/home";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { fitName } from "@kumu/slides-core/layouts";

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Uint8Array): number => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

export function fitImage(w: number, h: number): string {
  const [pw, ph, name] = fitName(w, h);
  const f = join(fitCacheDir(), name);
  if (existsSync(f)) return f;
  const chunk = (type: string, data: Buffer) => {
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(4 + td.length + 4); // 長さ、種類と中身、CRC
    out.writeUInt32BE(data.length, 0);
    td.copy(out, 4);
    out.writeUInt32BE(crc32(td), 4 + td.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(pw, 0);
  ihdr.writeUInt32BE(ph, 4);
  ihdr.set([8, 0, 0, 0, 0], 8); // 8 bit のグレー
  const raw = Buffer.alloc((pw + 1) * ph, 0xc0);
  for (let y = 0; y < ph; y++) raw[y * (pw + 1)] = 0; // 行ごとのフィルターなし
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  try {
    writeFileAtomic(f, png);
    return f;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === undefined) throw e;
    // HTML を作るだけでも使う仮画像なので、任意のキャッシュ先が書けなくても組めるようにする。
    const fallback = join(tmpdir(), "kumu-slides-fit", name);
    if (!existsSync(fallback)) writeFileAtomic(fallback, png);
    return fallback;
  }
}
