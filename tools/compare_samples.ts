// 保存した Google の画像を、テストと比較ツールで同じ設定から組む。
import { join } from "node:path";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";

const ROOT = join(import.meta.dir, "..");
// badges 以外の保存画像は、前の版がデッキ名の末尾もフッターに付けたもの。画像を撮り直したら © Example に戻す。
export const COMPARE_OPTIONS = { copyright: "© Example｜Internal Only", company: "Example", assetsDirs: [join(ROOT, "fixtures/assets")] } satisfies LoadOptions;
export const COMPARE_SOURCES: Readonly<Record<string, readonly [string, Partial<LoadOptions>]>> = {
  parity: ["parity/deck.json", {}],
  samples: ["samples/deck.json", {}],
  "parity-white": ["parity/deck_themes.json", { theme: "white" }],
  "parity-blue": ["parity/deck_themes.json", { theme: "blue" }],
  "parity-layouts": ["parity/deck_layouts.json", { themeFiles: [join(ROOT, "fixtures/parity/themes/layouts.json")] }],
};
