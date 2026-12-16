import { applySettings, BRAND_FLAGS, resolveSettings } from "./config.ts";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { type VirtualFS } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import { SIZES, type Size } from "@kumu/render/raster";
import { COMMANDS, checkCommand } from "./commands.ts";
import { parseArgs, one, type Args } from "./args.ts";

function checkSlideFlags(a: Args, cmd: string) {
  if (cmd === "compare" && a.flags.has("--google") && a.flags.has("--size")) throw new KumuError("Cannot combine --google and --size. Pass a directory of images at the desired dimensions to --google. Use --size with --presentation.");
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

export function slideLoadOptions(a: Args): LoadOptions {
  return { ...slideBrand(a), themeDirs: (a.flags.get("--theme-dir") ?? []).map((dir) => resolve(dir)), assetsDirs: a.flags.get("--assets") ?? [] };
}

export async function slideHeader(file: string, fs: VirtualFS = nodeFs()) {
  requireSlides(file);
  const { readHtmlHeader } = await import("@kumu/slides-html/source");
  return readHtmlHeader(file, fs);
}

export function requireSlides(file: string) {
  if (!/\.html$/i.test(file)) throw new KumuError(`Expected a .html slide deck. Pass slides.html with one <section data-slide id="..."> per page. Received input file: ${file}`);
}

export function slideArgs(argv: string[], env?: NodeJS.ProcessEnv): Args {
  const a: Args = parseArgs(argv);
  const cmd = a.pos[0]!;
  // shortcut: 文書の CLI が --theme-file のままのため専用案内を出している. kumu-docs を --theme-dir にそろえたときに外す
  if (a.flags.has("--theme-file") && Object.hasOwn(COMMANDS, cmd) && COMMANDS[cmd]!.includes("--theme-dir")) throw new KumuError("Pass a directory to --theme-dir for slides. --theme-file is a kumu-docs option.");
  checkCommand(a);
  checkSlideFlags(a, cmd);
  checkOut(a, cmd);
  if (["pages", "render", "html", "requests", "compare", "live", "new", "plan", "apply"].includes(cmd)) {
    const file = a.pos[cmd === "new" ? 3 : 1];
    if (file !== undefined) requireSlides(file);
  }
  if (cmd === "doctor") return a;
  for (const dir of a.flags.get("--theme-dir") ?? []) {
    let directory: boolean;
    try { directory = statSync(resolve(dir)).isDirectory(); }
    catch { throw new KumuError(`--theme-dir ${dir}: Missing or unreadable directory. Pass an existing search directory.`); }
    if (!directory) throw new KumuError(`--theme-dir ${dir}: Expected a directory, received a file. Pass a search directory.`);
  }
  applySettings(a, resolveSettings(a, COMMANDS[cmd]!, env));
  return a;
}
