// 画像ファイルのヘッダ（PNG・GIF・JPEG・SVG）から縦横比を読み取る。
import { defaultFs, type VirtualFS } from "@kumu/core/fs";

/** 手元の画像の幅 / 高さ（PNG・GIF・JPEG・SVG）。読めなければ null。 */
export function imageRatio(path: string, fs: VirtualFS = defaultFs): number | null {
  const b = fs.readBytes(path);
  const latin1 = (i: number, j: number): string => String.fromCharCode(...b.subarray(i, j));
  const be = (i: number, n: number): number => b.subarray(i, i + n).reduce((a, x) => a * 256 + x, 0);
  const le = (i: number, n: number): number => b.subarray(i, i + n).reduceRight((a, x) => a * 256 + x, 0);
  let w: number, h: number;
  if (latin1(0, 8) === "\x89PNG\r\n\x1a\n") [w, h] = [be(16, 4), be(20, 4)];
  else if (["GIF87a", "GIF89a"].includes(latin1(0, 6))) [w, h] = [le(6, 2), le(8, 2)];
  else if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    w = 0;
    h = 0;
    while (i + 9 < b.length && b[i] === 0xff) {
      if (b[i + 1] === 0xff) { // 印の前の詰めの FF
        i += 1;
        continue;
      }
      if (b[i + 1]! >= 0xc0 && b[i + 1]! <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[i + 1]!)) { // SOF の印に高さと幅がある
        [h, w] = [be(i + 5, 2), be(i + 7, 2)];
        break;
      }
      i += 2 + be(i + 2, 2);
    }
    if (!w) return null;
  } else {
    const head = latin1(0, 4096);
    const m = /viewBox="[\d.\-]+[ ,]+[\d.\-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/.exec(head);
    const mw = /<svg[^>]*\swidth="([\d.]+)(?:px)?"/.exec(head), mh = /<svg[^>]*\sheight="([\d.]+)(?:px)?"/.exec(head);
    if (m) [w, h] = [Number(m[1]), Number(m[2])];
    else if (mw && mh) [w, h] = [Number(mw[1]), Number(mh[1])]; // viewBox のない SVG
    else return null;
  }
  return h ? w / h : null;
}
