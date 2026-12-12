import { codePoints, strip } from "@kumu/core/py";
import { EMU } from "@kumu/slides-core/layout/constants";
import { readParagraphs, paragraphText } from "../presentation/elements.ts";
import type { Dict } from "@kumu/elements/theme";

export const cut = (s: string, n: number): string => codePoints(s).slice(0, n).join("");
export const f2 = (v: number): string => v.toFixed(2);
export const size = (st: Dict): number | undefined => st.fontSize?.magnitude;
export type Box = number[];
export const shapeText = (e: Dict): string => strip(readParagraphs(e.shape?.text).map(paragraphText).join(""));
export const hasText = (e: Dict): boolean => !!e.shape && shapeText(e) !== "";
export const isMono = (sh: Dict, mono: string): boolean => {
  const rs = readParagraphs(sh.text).flatMap((x) => x[1]).filter(([c]) => strip(c));
  return rs.length > 0 && rs.every(([, st]) => st.fontFamily === mono);
};
export const centerIn = (b: Box, box: Box): boolean => {
  const cx = b[0]! + b[2]! / 2, cy = b[1]! + b[3]! / 2;
  return box[0]! <= cx && cx <= box[0]! + box[2]! && box[1]! <= cy && cy <= box[1]! + box[3]!;
};
export const SOURCE_HEAD = /^(出典|Sources?)[：:]/iu;
export const THIN = 0.05 * EMU, MIN_PT = 11, COL_TOL = 0.03 * EMU;
