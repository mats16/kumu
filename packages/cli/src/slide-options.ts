import { applySettings, BRAND_FLAGS, resolveSettings } from "./config.ts";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { loadComposer } from "./composer-input.ts";
import { KumuError } from "@kumu/core/errors";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { readJson } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import type { Composer } from "@kumu/elements/composer";
import { SIZES, type Size } from "@kumu/render/raster";
import { checkThemeSelection } from "@kumu/elements/spec/schema";
import { deckTheme, resolveDeckTheme } from "@kumu/slides-core/theme";
import { loadTheme, themeSelection, type Dict } from "@kumu/elements/theme";
import { COMMANDS, checkCommand } from "./commands.ts";
import { parseArgs, one, type Args } from "./args.ts";

export type SlideArgs = Args & { composer?: string | Composer };

function checkSlideFlags(a: Args, cmd: string) {
  if (cmd === "compare" && a.flags.has("--google") && a.flags.has("--size")) throw new KumuError("--google と --size は一緒に書けない。保存画像の幅・高さで比べるので、必要な大きさの画像があるフォルダを --google に渡す（--size は --presentation と使う）");
  if (cmd === "variants") {
    const hasOut = a.flags.has("--out"), hasApply = a.flags.has("--apply"), hasVar = a.flags.has("--variant");
    if (hasOut && one(a, "--out") === "") throw new KumuError("--out は空にできない。書き出すフォルダを --out <フォルダ> で渡す");
    if (hasOut && hasApply) throw new KumuError("variants には --out（比較 HTML の生成）と --apply（選択案の反映）のどちらか 1 つを渡す");
    if (!hasOut && !hasApply) throw new KumuError("variants は比較 HTML を書き出す --out <フォルダ> か、案を反映する --apply <manifest.json> --variant <ID> のどちらか 1 つを渡す");
    if (hasApply && !hasVar) throw new KumuError("--apply には反映する案を --variant <ID> で渡す（元に戻すなら --variant original）");
    if (hasApply && (a.flags.has("--target") || a.flags.has("--candidates"))) throw new KumuError("--apply と --target・--candidates は一緒に書けない（生成済みの manifest.json と --variant <ID> だけを渡す）");
    if (hasOut && hasVar) throw new KumuError("--variant は --apply と一緒に使う（比較 HTML の生成では書かない）");
  }
}

const OUT_EXAMPLE: Record<string, string> = {
  render: "例: --out render。前に描いたときから変わったページだけを描くなら --out render --changed。画像を MCP・SDK のツールで返すなら --out を外して --base64",
  thumbnails: "例: --out google。画像を MCP・SDK のツールで返すなら --out を外して --base64",
  html: "例: --out view。そのフォルダに index.html を 1 つ書く",
  compare: "例: --out compare。Google の画像と、並べた画像を書く",
  inspect: "例: --out src。ページの文や画像も書くので、共有しないフォルダにする",
};

/** 書き出すコマンドの出力先。既定の名前で cwd に書くと、別のデッキの画像や利用者の index.html を上書きするので、必ず渡させる。
 * composer・デッキ・書体を読む前と Google を呼ぶ前に止める（読めない環境でも、この案内に届くように）。 */
function checkOut(a: Args, cmd: string): void {
  const example = OUT_EXAMPLE[cmd];
  if (!example) return;
  const dir = a.flags.has("--out"), b64 = a.bools.has("--base64");
  if (dir && one(a, "--out") === "") throw new KumuError("--out は空にできない。書き出すフォルダを --out <フォルダ> で渡す");
  if (dir && b64) throw new KumuError(`${cmd} には --out と --base64 のどちらか 1 つを渡す（--out は画像をフォルダに書いてパスを返す。--base64 はファイルを書かず、画像を base64 の JSON で返す）`);
  if (!dir && !b64) throw new KumuError(`${cmd} は書き出すフォルダを --out <フォルダ> で渡す（${example}）`);
  if (b64 && a.bools.has("--changed")) throw new KumuError("--changed は --base64 と一緒に書けない（前に描いた画像と印を残すフォルダがない）。--changed --out <フォルダ> にするか、--changed を外す");
}
export const outDir = (a: Args) => resolve(one(a, "--out")!); // エージェントがそのまま Read に渡せるように、返すパスを絶対にする

export const pages = (a: Args): number[] | undefined => {
  const v = one(a, "--pages");
  if (v === undefined) return undefined;
  const ns = v.split(",").map((s) => Number(s.trim()));
  if (ns.some((n) => !Number.isInteger(n) || n < 1)) throw new KumuError(`--pages は 1 から始まる番号をカンマで並べる（3,5）: ${v}`);
  return ns;
};
export const size = (a: Args): Size => {
  const s = one(a, "--size") ?? "medium";
  if (!(s in SIZES)) throw new KumuError(`--size は large・medium・small のどれか: ${s}`);
  return s as Size;
};

function slideBrand(a: Args) {
  return {
    copyright: one(a, "--copyright") ?? "",
    author: { name: one(a, "--author-name"), role: one(a, "--author-role"), company: one(a, "--company") },
  };
}

export function liveBrand(explicit: Args) {
  const a = { ...explicit, flags: new Map(explicit.flags) };
  applySettings(a, resolveSettings(explicit, BRAND_FLAGS));
  return slideBrand(a);
}

export function slideLoadOptions(a: SlideArgs): LoadOptions {
  return { ...slideBrand(a), themeDirs: (a.flags.get("--theme-dir") ?? []).map((dir) => resolve(dir)), assetsDirs: a.flags.get("--assets") ?? [],
    ...(a.composer === undefined ? {} : { composer: a.composer }) };
}

export function targetThemeOptions(a: SlideArgs, p: Dict, file: string, data: Dict = readJson(resolve(file), nodeFs())) {
  const fs = nodeFs(), deckFile = resolve(file);
  const want = data?.kind === "deck" ? themeSelection(data) : {};
  const origin = { file: deckFile, pointer: "" };
  checkThemeSelection(want, deckFile, origin);
  const explicit = Object.keys(want).length > 0;
  const mark = deckTheme(p);
  const input = explicit ? want : mark ? { theme_name: mark } : {};
  const name = input.theme_name;
  const options = slideLoadOptions(a);
  // 指定省略か保存済みと同名なら、手元にない定義を Google の値から読む。
  const named = !Object.hasOwn(input, "theme") && !Object.hasOwn(input, "theme_file");
  const fallback = named && (!explicit || name === mark) && (name === undefined || typeof name === "string" && (
    name === "inline" && !explicit || name !== "inline" && /^[A-Za-z0-9_-]+$/.test(name) && !loadTheme(name, options.themeDirs, fs)));
  if (fallback) options.themeFromDeck = { masters: p.masters, layouts: p.layouts };
  const resolved = resolveDeckTheme(input, { ...options, deckFile, fs, origin });
  if (!explicit && typeof name === "string") options.themeName = name;
  return { resolved, options, localTheme: fallback ? null : [resolved.name, resolved.table] as [string, Dict] };
}

export async function slideArgs(argv: string[]): Promise<SlideArgs> {
  const a: SlideArgs = parseArgs(argv);
  const cmd = a.pos[0]!;
  // shortcut: 文書の CLI が --theme-file のままのため専用案内を出している. kumu-docs を --theme-dir にそろえたときに外す
  if (a.flags.has("--theme-file") && Object.hasOwn(COMMANDS, cmd) && COMMANDS[cmd]!.includes("--theme-dir")) throw new KumuError("スライドは --theme-dir にフォルダを渡す。1 ファイルだけなら deck.json の theme_file にパスを書く（--theme-file は文書 kumu-docs のオプション）");
  checkCommand(a);
  checkSlideFlags(a, cmd);
  checkOut(a, cmd);
  if (cmd === "doctor") return a;
  for (const dir of a.flags.get("--theme-dir") ?? []) {
    let directory: boolean;
    try { directory = statSync(resolve(dir)).isDirectory(); }
    catch { throw new KumuError(`--theme-dir ${dir}: フォルダがないか読めない。存在する探索フォルダを渡す`); }
    if (!directory) throw new KumuError(`--theme-dir ${dir}: フォルダでなくファイル。探索フォルダを渡すか、deck.json の theme_file にファイルのパスを書く`);
  }
  applySettings(a, resolveSettings(a, COMMANDS[cmd]!));
  // 組まないコマンドでは、別のフォルダで設定したモジュールのパスが壊れていても止めない。doctor は診断項目として報告する。
  if (COMMANDS[cmd]!.includes("--composer")) {
    const dv = one(a, "--composer");
    if (dv !== undefined) a.composer = await loadComposer(dv);
  }
  return a;
}
