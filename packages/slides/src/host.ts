// 組む部品（engine・theme・spec・deck）が使う Node の部品。node: を直接読まずにここ（#host）から読む。
// ブラウザー向けにまとめると host-browser.ts に替わる（package.json の imports の browser）。ファイルを読むのは read.ts を通す。
export { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
export { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
export { AsyncLocalStorage } from "node:async_hooks";
export { isDeepStrictEqual } from "node:util";
export const cwd = (): string => process.cwd();
export const readFilePath = (p: string): string => p;
export { fitImage } from "./fit-png.ts";
