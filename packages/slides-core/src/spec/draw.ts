// 組む呼び出し（解いた形の els）: ElementLayout が emit で貯め、drawEls が SpecDeck の同じ名前のメソッドに渡す。長さは in、色は内部の名前。
import type { AccentBar } from "@kumu/core/accent-bar";
import type { Parts } from "@kumu/core/text";
import type { Cell } from "@kumu/elements/spec/table";
import type { TextFrameOptions } from "../measure.ts";

export type Align = "START" | "CENTER" | "END";
export type VAlign = "TOP" | "MIDDLE" | "BOTTOM";

/** 塗りと枠の箱。kind は Slides の図形の名前（既定は塗りがあれば角丸） */
export type BoxOptions = {
  x: number; y: number; w: number; h: number;
  fill?: string | null; line?: string | null; kind?: string | null; radius?: number | null; dash?: boolean; weight?: number | null;
  alt?: string | null; title?: string | null; inner?: number; accentBar?: AccentBar;
};
export type TextOptions = TextFrameOptions & {
  align?: Align; valign?: VAlign; color?: string; bold?: boolean; fit?: boolean; radius?: number | null; gap?: number; dash?: boolean; mono?: boolean; weight?: number | null;
  /** code の行ごとの段落の上の空き（pt） */
  _spaceAboveByPara?: number[];
  _codeBlock?: boolean;
  fitHeader?: boolean;
};
/** tag（塗りの札）。v は文字 */
export type LabelOptions = {
  x: number; y: number; w: number; h: number; v: Parts;
  fill?: string | null; color?: string; size?: number; bold?: boolean; align?: Align; kind?: string | null; radius?: number | null; pad?: number | null; mono?: boolean;
};
export type CardOptions = {
  radius?: number; ink?: string;
  x: number; y: number; w: number; h?: number | null;
  head?: string | null; body?: Parts | null; items?: [string, string][] | null; step?: number | null; bullets?: boolean;
  fill?: string; line?: string | null; corner?: string; edge?: string | null; edge_color?: string; size?: number; head_size?: number | null;
};
export type CodeOptions = { x: number; y: number; w: number; h: number; lines: string[]; hot?: number[]; size?: number; title?: string | null; kind?: string | null };
export type TableOptions = {
  x: number; y: number; widths: number[]; rows: (string | Cell)[][];
  size?: number; row_h?: number | number[]; header?: boolean | number; first_col?: boolean; zebra?: boolean; align?: (string | null)[] | null; valign?: string; borders?: "rows" | "grid" | "none";
  mono_cols?: number[]; fills?: [number | null, number | null, string][]; vlines?: [number, number] | null;
};
/** link は両端の (部品, 辺)。emit では部品の場所、drawEls のあとはつなぎ先の図形の ID */
export type ArrowOptions = { x1: number; y1: number; x2: number; y2: number; color?: string; head?: boolean; dash?: boolean; weight?: number; link?: [string, string, string, string] | null; bent?: boolean };
export type ImageOptions = { src: string; x: number; y: number; w: number; h: number; alt?: string | null; fit?: "contain" | "cover" | null };
export type IconOptions = { name: string; x: number; y: number; size: number; color?: string };
export type NumOptions = { n: string | number; cx: number; cy: number; size?: string; fill?: string; shape?: string };

export type DrawOptions = {
  text: TextOptions; label: LabelOptions; card: CardOptions; code: CodeOptions; table: TableOptions;
  arrow: ArrowOptions; image: ImageOptions; icon: IconOptions; num: NumOptions; box: BoxOptions;
};
export type DrawKind = keyof DrawOptions;
/** 解いた形の部品 1 つ。loc は書いた JSON の場所 */
export type DrawCall = { [K in DrawKind]: { call: K; loc: string } & DrawOptions[K] }[DrawKind];
/** 組む呼び出しを受けるメソッド（SpecDeck の一部） */
export type DrawTarget = { [K in DrawKind]: (sid: string, o: DrawOptions[K]) => unknown };

/** c を d の同じ名前のメソッドに渡す（call と loc は渡さない）。 */
export function draw(d: DrawTarget, sid: string, c: DrawCall): void {
  const { call, loc: _, ...o } = c;
  // call と o の組は DrawCall が保つが、TS は分けた後の対応を追えない
  (d[call] as (sid: string, o: unknown) => unknown).call(d, sid, o);
}
