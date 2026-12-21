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
import { checkSavedCss, deckTheme, resolveDeckTheme, scheme } from "@kumu/slides-core/theme";
import { findSlideTheme } from "@kumu/slides-core/css/theme";
import { themeSelection, type Dict } from "@kumu/elements/theme";
import { COMMANDS, checkCommand } from "./commands.ts";
import { parseArgs, one, type Args } from "./args.ts";

export type SlideArgs = Args & { composer?: string | Composer };

function checkSlideFlags(a: Args, cmd: string) {
  if (cmd === "compare" && a.flags.has("--google") && a.flags.has("--size")) throw new KumuError("Cannot combine --google and --size. Pass a directory of images at the desired dimensions to --google. Use --size with --presentation.");
  if (cmd === "variants") {
    const hasOut = a.flags.has("--out"), hasApply = a.flags.has("--apply"), hasVar = a.flags.has("--variant");
    if (hasOut && one(a, "--out") === "") throw new KumuError("--out cannot be empty. Specify --out <dir>");
    if (hasOut && hasApply) throw new KumuError("Choose either --out to generate comparison HTML or --apply to apply a variant");
    if (!hasOut && !hasApply) throw new KumuError("For variants, use --out <dir> to generate comparison HTML or --apply <manifest.json> --variant <ID> to apply a variant");
    if (hasApply && !hasVar) throw new KumuError("Specify --variant <ID> with --apply. Use --variant original to restore the original.");
    if (hasApply && (a.flags.has("--target") || a.flags.has("--candidates"))) throw new KumuError("Omit --target and --candidates with --apply. Pass the generated manifest.json and --variant <ID>.");
    if (hasOut && hasVar) throw new KumuError("Use --variant only with --apply. Omit it when generating comparison HTML.");
  }
}

const OUT_EXAMPLE: Record<string, string> = {
  render: "e.g. --out render or --out render --changed for changed pages only. For MCP or SDK image responses use --base64 instead of --out",
  thumbnails: "e.g. --out google. For MCP or SDK image responses use --base64 instead of --out",
  html: "e.g. --out view to write view/index.html",
  compare: "e.g. --out compare to save Google images and side-by-side comparisons",
  inspect: "e.g. --out src. Use a private directory because it includes page text and images",
};

/** 書き出すコマンドの出力先。既定の名前で cwd に書くと、別のデッキの画像や利用者の index.html を上書きするので、必ず渡させる。
 * composer・デッキ・書体を読む前と Google を呼ぶ前に止める（読めない環境でも、この案内に届くように）。 */
function checkOut(a: Args, cmd: string): void {
  const example = OUT_EXAMPLE[cmd];
  if (!example) return;
  const dir = a.flags.has("--out"), b64 = a.bools.has("--base64");
  if (dir && one(a, "--out") === "") throw new KumuError("--out cannot be empty. Specify --out <dir>");
  if (dir && b64) throw new KumuError(`For ${cmd} choose either --out to save images and return paths or --base64 to return JSON with encoded images without writing files`);
  if (!dir && !b64) throw new KumuError(`Specify the output directory for ${cmd} with --out <dir> (${example})`);
  if (b64 && a.bools.has("--changed")) throw new KumuError("--changed requires a directory for previous images and tracking data. Replace --base64 with --out <dir> or omit --changed.");
}
export const outDir = (a: Args) => resolve(one(a, "--out")!); // エージェントがそのまま Read に渡せるように、返すパスを絶対にする

export const pages = (a: Args): number[] | undefined => {
  const v = one(a, "--pages");
  if (v === undefined) return undefined;
  const ns = v.split(",").map((s) => Number(s.trim()));
  if (ns.some((n) => !Number.isInteger(n) || n < 1)) throw new KumuError(`--pages requires comma-separated page numbers starting at 1 (e.g. 3,5). Received: ${v}`);
  return ns;
};
export const size = (a: Args): Size => {
  const s = one(a, "--size") ?? "medium";
  if (!(s in SIZES)) throw new KumuError(`Choose --size large, medium or small. Received: ${s}`);
  return s as Size;
};

function slideBrand(a: Args) {
  return {
    copyright: one(a, "--copyright") ?? "",
    author: { name: one(a, "--author-name"), role: one(a, "--author-role"), company: one(a, "--company") },
  };
}

export function liveBrand(explicit: Args, env?: NodeJS.ProcessEnv) {
  const a = { ...explicit, flags: new Map(explicit.flags) };
  applySettings(a, resolveSettings(explicit, BRAND_FLAGS, env));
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
  const lookup = named && (!explicit || name === mark) && typeof name === "string" && name !== "inline" && /^[A-Za-z0-9_-]+$/.test(name);
  const found = lookup ? findSlideTheme(name, options.themeDirs, fs) : undefined;
  const fallback = explicit ? lookup && !found : !found || (!found.file && Object.keys(scheme(p)).length > 0);
  if (fallback) options.themeFromDeck = { masters: p.masters, layouts: p.layouts };
  const resolved = resolveDeckTheme(input, { ...options, deckFile, fs, origin });
  checkSavedCss(p, want, resolved.file);
  if (resolved.file) options.themeFile = resolved.file;
  else if (!explicit && typeof name === "string") options.themeName = name;
  return { resolved, options, localTheme: fallback ? null : [resolved.name, resolved.table] as [string, Dict] };
}

export async function slideArgs(argv: string[], env?: NodeJS.ProcessEnv): Promise<SlideArgs> {
  const a: SlideArgs = parseArgs(argv);
  const cmd = a.pos[0]!;
  // shortcut: 文書の CLI が --theme-file のままのため専用案内を出している. kumu-docs を --theme-dir にそろえたときに外す
  if (a.flags.has("--theme-file") && Object.hasOwn(COMMANDS, cmd) && COMMANDS[cmd]!.includes("--theme-dir")) throw new KumuError("Pass a directory to --theme-dir for slides. For one theme file set theme_file in deck.json. --theme-file is a kumu-docs option.");
  checkCommand(a);
  const source = a.pos[cmd === "new" ? 3 : 1];
  if (source && /\.html?$/i.test(source) && ["pages", "lint", "refs-dump", "requests", "render", "html", "variants", "live", "new", "plan", "apply", "compare"].includes(cmd)) {
    throw new KumuError(`${source}: HTML slide input is no longer supported. Use slides/v1 JSON. Run kumu schema slides and list page files in deck.json.`);
  }
  checkSlideFlags(a, cmd);
  checkOut(a, cmd);
  if (cmd === "doctor") return a;
  for (const dir of a.flags.get("--theme-dir") ?? []) {
    let directory: boolean;
    try { directory = statSync(resolve(dir)).isDirectory(); }
    catch { throw new KumuError(`--theme-dir ${dir}: Missing or unreadable directory. Pass an existing search directory.`); }
    if (!directory) throw new KumuError(`--theme-dir ${dir}: Expected a directory, received a file. Pass a search directory or set theme_file in deck.json.`);
  }
  applySettings(a, resolveSettings(a, COMMANDS[cmd]!, env));
  // 組まないコマンドでは、別のフォルダで設定したモジュールのパスが壊れていても止めない。doctor は診断項目として報告する。
  if (COMMANDS[cmd]!.includes("--composer")) {
    const dv = one(a, "--composer");
    if (dv !== undefined) a.composer = await loadComposer(dv);
  }
  return a;
}
