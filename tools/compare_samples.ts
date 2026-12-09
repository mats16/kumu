// 保存した Google の画像を、テストと比較ツールで同じ設定から組む。
import { join } from "node:path";
import { nodeFs } from "@kumu/core/fs-node";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { loadTheme, themePages } from "@kumu/slides-core/theme";

const ROOT = join(import.meta.dir, "..");
// 保存画像は半径 0.1 in で組んだので、製品の既定値を替えても同じ条件で比べる。
const referenceTheme = (name: string, themeDirs: string[] = []) => ({ themeFromDeck: themePages(name, { ...loadTheme(name, themeDirs, nodeFs()), cornerRadius: 0.1 }) });
// badges 以外の保存画像は、前の版がデッキ名の末尾もフッターに付けたもの。画像を撮り直したら © Example に戻す。
export const COMPARE_OPTIONS = { copyright: "© Example｜Internal Only", company: "Example", assetsDirs: [join(ROOT, "fixtures/assets")], ...referenceTheme("navy") } satisfies LoadOptions;
export const COMPARE_SOURCES: Readonly<Record<string, readonly [string, Partial<LoadOptions>]>> = {
  parity: ["parity/deck.json", {}],
  samples: ["samples/deck.json", {}],
  "parity-white": ["parity/deck_themes.json", { themeName: "white", ...referenceTheme("white") }],
  "parity-blue": ["parity/deck_themes.json", { themeName: "blue", ...referenceTheme("blue") }],
  "parity-layouts": ["parity/deck_layouts.json", { themeDirs: [join(ROOT, "fixtures/parity/themes")], ...referenceTheme("layouts", [join(ROOT, "fixtures/parity/themes")]) }],
  "element-badges": ["parity/deck_element_badges.json", { copyright: "© Example", themeFromDeck: undefined }],
  "element-badges-sharp": ["parity/deck_element_badges.json", { copyright: "© Example", themeFromDeck: undefined, composer: "sharp" }],
};
