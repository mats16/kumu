// 保存した Google の画像を、テストと比較ツールで同じ設定から組む。
import { join } from "node:path";
import { nodeFs } from "@kumu/core/fs-node";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { loadTheme, themePages } from "@kumu/slides-core/theme";

const ROOT = join(import.meta.dir, "..");
// element-badges の保存画像は半径 0.05 in で組んだので、製品の既定値（0.1 in）と別に撮影時の半径で比べる。
const referenceTheme = (name: string, cornerRadius: number) => ({ themeFromDeck: themePages(name, { ...loadTheme(name, [], nodeFs()), cornerRadius }) });
// badges 以外の保存画像は、前の版がデッキ名の末尾もフッターに付けたもの。画像を撮り直したら © Example に戻す。
export const COMPARE_OPTIONS = { copyright: "© Example｜Internal Only", company: "Example", assetsDirs: [join(ROOT, "fixtures/assets")] } satisfies LoadOptions;
export const COMPARE_SOURCES: Readonly<Record<string, readonly [string, Partial<LoadOptions>]>> = {
  parity: ["parity/deck.json", {}],
  samples: ["samples/deck.json", {}],
  "parity-white": ["parity/deck_themes.json", { themeName: "white" }],
  "parity-blue": ["parity/deck_themes.json", { themeName: "blue" }],
  "parity-layouts": ["parity/deck_layouts.json", { themeDirs: [join(ROOT, "fixtures/parity/themes")] }],
  "element-badges": ["parity/deck_element_badges.json", { copyright: "© Example", ...referenceTheme("navy", 0.05) }],
  "element-badges-sharp": ["parity/deck_element_badges.json", { copyright: "© Example", ...referenceTheme("navy", 0.05), composer: "sharp" }],
};
