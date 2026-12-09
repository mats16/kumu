// テーマの font・mono に書ける書体の表（packages/core/src/fonts.gen.ts）を、Google Fonts の TTF から作る。
// 書体を足すときは TEXT か MONO に名前を足して回す（bun packages/slides-render/tools/gen_fonts.ts）。
import { fontsCacheDir } from "@kumu/core/home";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { cmap, readFont, sfnt, type Metrics } from "@kumu/core/font";
import { roundHalfEven } from "@kumu/core/py";
import { fetchFonts } from "../src/raster.ts";

/** 本文の書体。和文を描けるかは書体のファイルから決める（描けない書体は、和文が Google の代わりのゴシックになる） */
const TEXT = ["BIZ UDGothic", "BIZ UDPGothic", "BIZ UDPMincho", "DM Sans", "IBM Plex Sans JP", "Klee One", "Kosugi Maru", "LINE Seed JP", "M PLUS 1p", "M PLUS 2", "M PLUS Rounded 1c", "Murecho", "Noto Sans JP", "Noto Serif JP", "Sawarabi Gothic", "Shippori Mincho", "Zen Kaku Gothic New", "Zen Maru Gothic", "Zen Old Mincho"];
/** 等幅の書体。Google が描くとリガチャが出る書体（Cascadia Code・Fira Code・JetBrains Mono）は入れない（-> が矢印 1 字になる。GSUB の feature の名前では見分けられない） */
const MONO = ["BIZ UDGothic", "Cascadia Mono", "IBM Plex Mono", "Inconsolata", "M PLUS 1 Code", "Noto Sans Mono", "Roboto Mono", "Source Code Pro"];

const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
const KANA = [[0x3041, 0x3093], [0x30a1, 0x30f6]];

// 700 のない書体は実在する太さで測る。取得失敗を「太字なし」と誤認しない。
const BOLD_WEIGHT: Record<string, number> = { "Klee One": 400, "Kosugi Maru": 400, "Sawarabi Gothic": 400 };
const metrics = async (f: string, w: number): Promise<[Metrics, Uint8Array]> => {
  const [file] = await fetchFonts(fontsCacheDir(), [f], [w]);
  return [readFont(file!.data, f, w), file!.data];
};
const widths = (m: Metrics, f: string) => ASCII.map((c) => {
  if (!(c in m.widths)) throw new Error(`${f} に「${c}」の字がない`);
  return Math.round(roundHalfEven(m.widths[c]! / m.upem, 2) * 100);
});
/** かなが全部あり、漢字が常用漢字の数（2,136）以上あれば、和文を描ける */
const japanese = (data: Uint8Array): boolean => {
  const cps = cmap(sfnt(data));
  const kanji = [...cps.keys()].filter((c) => c >= 0x4e00 && c <= 0x9fff).length;
  return KANA.every(([a, b]) => Array.from({ length: b! - a! + 1 }, (_, i) => a! + i).every((c) => cps.has(c))) && kanji >= 2136;
};

const text: Record<string, [boolean, number[], number[]]> = {};
const vertical: Record<string, [number, number]> = {};
const box = (m: Metrics, f: string) => { vertical[f] = [roundHalfEven(m.ascent / m.upem, 4), roundHalfEven(m.descent / m.upem, 4)]; };
for (const f of TEXT) {
  const [m, data] = (await metrics(f, 400))!;
  box(m, f);
  const [b] = await metrics(f, BOLD_WEIGHT[f] ?? 700);
  text[f] = [japanese(data), widths(m, f), widths(b, f)];
}
const mono: Record<string, number> = {};
for (const f of MONO) {
  const [m] = (await metrics(f, 400))!;
  box(m, f);
  const ws = new Set(ASCII.map((c) => m.widths[c]));
  if (ws.size !== 1) throw new Error(`${f} は英数字の幅がそろっていない（等幅でない）`);
  mono[f] = Math.round(roundHalfEven(m.widths["0"]! / m.upem, 3) * 1000);
}

const out = `// 生成: bun packages/slides-render/tools/gen_fonts.ts（手で直さない）。テーマの font・mono に書ける書体と、その字幅。

/** 本文の書体 → [和文を描けるか, 通常の字幅, 太字の字幅]。字幅は " " から "~" までの 95 字の送り幅（em の 100 倍） */
export const TEXT_FONTS: Record<string, [boolean, number[], number[]]> = ${JSON.stringify(text)};

/** 等幅の書体 → 英数字の送り幅（em の 1000 倍） */
export const MONO_FONTS: Record<string, number> = ${JSON.stringify(mono)};

/** 本文と等幅の書体 → [ascent, descent]（字の大きさに対する割合。hhea）。ブラウザーは書体のファイルを読まずに、行の高さをこれで決める */
export const FONT_VERTICAL: Record<string, [number, number]> = ${JSON.stringify(vertical)};

/** 太字（700）のない書体。ブラウザーは Google Fonts から 400 を取り、太字を合成して描く */
export const SINGLE_WEIGHT: string[] = ${JSON.stringify(Object.keys(BOLD_WEIGHT))};
`;
writeFileSync(join(import.meta.dir, "../../core/src/fonts.gen.ts"), out);
console.log(Object.entries(text).map(([f, [jp]]) => `${f}${jp ? "" : "（欧文）"}`).join("、"));
console.log(Object.entries(mono).map(([f, w]) => `${f} ${w / 1000}`).join("、"));
