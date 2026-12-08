// Slides が受け付ける画像の縦横比を読む。
import { defaultFs, type VirtualFS } from "@kumu/core/fs";
import { imageSize } from "@kumu/core/image";

/** 手元の画像の幅 / 高さ（PNG・GIF・JPEG・SVG）。読めなければ null。 */
export function imageRatio(path: string, fs: VirtualFS = defaultFs): number | null {
  const size = imageSize(fs.readBytes(path), { allow: ["png", "gif", "jpeg", "svg"] });
  return size ? size.w / size.h : null;
}
