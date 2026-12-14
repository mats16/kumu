// 書体・字幅・色の既定。書体の字幅は fonts.gen.ts（gen_fonts.ts が書体のファイルから作る）。
import { KumuError } from "./errors.ts";
import type { SourceOrigin } from "./origin.ts";
import { MONO_FONTS, TEXT_FONTS } from "./fonts.gen.ts";

export const FONT = "Noto Sans JP";
export const MONO_DEFAULT = "Cascadia Mono";
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
const table = (ws: number[]): Record<string, number> => Object.fromEntries(ASCII.map((c, i) => [c, ws[i]! / 100]));
/** 和文を描ける書体 */
export const JP_FONTS = new Set(Object.keys(TEXT_FONTS).filter((f) => TEXT_FONTS[f]![0]));
/** 本文の書体 → [通常, 太字] の ASCII の字幅（em） */
export const FONT_EM: Record<string, [Record<string, number>, Record<string, number>]> = Object.assign(Object.create(null), Object.fromEntries(Object.entries(TEXT_FONTS).map(([f, [, r, b]]) => [f, [table(r), table(b)]])));
/** 等幅の書体 → 英数字の字幅（em） */
export const MONO_EM: Record<string, number> = Object.assign(Object.create(null), Object.fromEntries(Object.entries(MONO_FONTS).map(([f, w]) => [f, w / 1000])));
export const WHITE = "FFFFFF", TEXT = "303F47", RULE = "DCE0E2";

/** テーマの本文の書体。字幅を測った書体（fonts.gen.ts）でなければ止める。 */
export function themeFont(t: { font?: unknown }, origin?: SourceOrigin): string {
  const f = t.font ?? FONT;
  if (typeof f !== "string" || !(f in FONT_EM))
    throw new KumuError(`Unsupported theme font ${JSON.stringify(f)}. Choose from ${Object.keys(FONT_EM).join(", ")}. To add a font, use packages/render/tools/gen_fonts.ts.`, origin);
  return f;
}

/** テーマの等幅の書体。字幅を測った等幅の書体（リガチャの出る書体は入れていない）でなければ止める。 */
export function themeMono(t: { mono?: unknown }, origin?: SourceOrigin): string {
  const m = typeof t.mono === "string" ? t.mono.trim() : t.mono ?? MONO_DEFAULT;
  if (typeof m !== "string" || !(m in MONO_EM))
    throw new KumuError(`Unsupported theme mono font ${JSON.stringify(t.mono)}. Choose from ${Object.keys(MONO_EM).join(", ")}. Cascadia Code, Fira Code and JetBrains Mono use unsupported ligatures. To add a font, use packages/render/tools/gen_fonts.ts.`, origin);
  return m;
}

/** かなと漢字（中黒と全角の記号は含めない）。 */
export const JA = "぀-ゟァ-ヺー-ヿ㐀-鿿";
