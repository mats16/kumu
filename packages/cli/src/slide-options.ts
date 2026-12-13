import { LINT_HOOK_HELP } from "./runtime.ts";
import { applySettings, resolveSettings } from "./config.ts";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { loadComposer } from "./composer-input.ts";
import { KumuError } from "@kumu/core/errors";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { readJson } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import type { Composer } from "@kumu/elements/composer";
import { SIZES, type Size } from "@kumu/render/raster";
import { checkThemeSelection, nearKey } from "@kumu/elements/spec/schema";
import { deckTheme, resolveDeckTheme } from "@kumu/slides-core/theme";
import { loadTheme, themeSelection, type Dict } from "@kumu/elements/theme";
import { BOOLS, parseArgs, one, type Args } from "./args.ts";

export const USAGE = `usage: kumu <command> [arguments]
  kumu --version                        Print the release version.
  kumu --help or kumu <command> --help  Show all commands or one command and its build settings.

  Setup and maintenance
    skills [--agent <name>] [--scope user|project] [--out <dir>] [--dry-run]
      Install skills for claude, codex, cursor, copilot, gemini, agents or all. By default, detect installed agents.
      Scope defaults to user. Project scope installs under the current directory.
      Use --out instead of --agent and --scope for a custom directory. Preview changes with --dry-run.
    doctor [--brief] [--online] [--execute-composer] [--composer <name|path>] [--theme-dir <dir>]
      Check the runtime, skills, font cache, Google credentials, composer, themes, npx, Poppler and Chrome.
      Prints offline JSON by default. Use --brief for one line per check or --online to check versions and token refresh.
      Only --execute-composer runs custom code. Otherwise check its path and dependencies. Exit 1 on errors.
    update    Update to the latest stable release using the original installation method. Standalone downloads use GitHub
      Releases and SHA256SUMS. npm, Bun, uv, pipx and virtualenv pip run their own updater. Temporary runners
      and project dependencies get instructions instead.

  Local commands
    schema [--brief] [--composer <name|path>]
      Print the slide JSON Schema or a compact reference, including the composer's components and extra fields.
    pages <deck.json> [--brief]
      Expand nested decks and list page number, type, file, kicker, num, title, lead and takeaway. Paths are relative
      to the real deck directory when possible. Use --brief for a table with one row per page.
    lint <deck.json> [--presentation <presentation>] [--pages 3,5] [--brief] [--external] [--no-suppress] [--hook]
      Check source and layout, including build warnings. Add Google checks with --presentation.
      Check the entire deck. Use --pages to report only selected pages and deck-wide findings.
      Use --brief for one line per finding. Exit 1 for reported errors. Use --external for an external audience
      and --no-suppress to ignore suppressions. A refs/v1 ledger alone checks all facts, including unused ones.
      ${LINT_HOOK_HELP}
    refs-dump <deck.json|doc.json|ledger> [--pages 3,5]
      Print Markdown for reviewing facts, evidence, sources and page JSON (including notes) or document sections.
      Includes ledger-only ref/* checks. It does not judge whether sources support claims. No Google requests,
      fonts or diagrams. Docs checks local images. A ledger alone omits pages. For slides, --pages limits the
      output to selected pages and the facts and sources they reference.
    refs-merge <ledger>... --out <refs.json>
      Merge refs/v1 ledgers. Deduplicate identical IDs and values, warn about multiple IDs for a document and
      stop on conflicting IDs. Rebase relative locations. The atomic output may replace an input after validation.
    refs-search <query> <dir|ledger>...
      Search ledgers recursively for all whitespace-separated terms, ignoring case and character width.
      Group identical URLs, Google file IDs and local files. Print Markdown by newest checkedAt with ledger paths
      and IDs. Skip hidden directories and node_modules. Report unreadable ledgers last. No matches exits 0.
    requests <deck.json>
      Print Google Slides batchUpdate requests.
    render <deck.json> [--size large|medium|small] [--pages 3,5] (--out <dir> [--changed] | --base64)
      Write images and return absolute paths in {rendered, unchanged, removed}. Use --changed to render only
      changed pages and remove obsolete kumu images tracked in <dir>/.kumu-render.json.
      For MCP or SDK image responses, --base64 returns [{page, mimeType, data}] without writing files.
    html <deck.json> --out <dir>
      Write a standalone index.html with embedded JSON, JavaScript and fonts.
    variants <deck.json> ([--target <file#pointer>] [--candidates <JSON|->] --out <dir> | --apply <manifest.json> --variant <ID>)
      Write a comparison HTML file and manifest.json. Supply candidates as JSON or use - for stdin.
      Without candidates, generate up to three alternatives. Apply a variant by ID or restore the original with ID original.
    live [deck.json|canvas.json|doc.json | --live-root <dir>] [--port 8080] [--no-open] [--claude | --feedback]
      Open the slide editor with live reload, page navigation, variant comparison, undo and windowed or full-screen
      slideshows. Pass canvas.json for a board. Omit the file to browse folders and open or create files at /.
      The browser starts in the working directory. Override it with --live-root ~/Documents or KUMU_LIVE_ROOT.
      The flag takes precedence over the environment variable.
      doc.json opens a read-only, scrolling preview at /docs with an outline. Use --no-open to print the URL
      without launching a browser. Only /slides and /canvas support --claude and --feedback.
      By default, --claude uses the Claude Agent SDK to edit files directly and run tools with your permissions.
      With --feedback, run in the background and follow the next command in stdout JSON to receive instructions,
      comments and drawings via live-poll. The UI saves ui.language (en or ja), ui.model and ui.reasoning_effort
      in $KUMU_HOME/config.json. The browser language sets the initial language.
    live-poll <URL> (--out <dir> | --ack <instruction-id> [--out <dir>])
      Wait up to 50 seconds for feedback. Save images and JSON (kind slides or canvas). Acknowledge completion
      with --ack. Use --out to receive the next instruction. Follow next in the result.

  Google commands (GOOGLE_OAUTH_ACCESS_TOKEN or ADC via GOOGLE_APPLICATION_CREDENTIALS or gcloud)
    new <Drive-folder> <YYYYMMDD_name> <deck.json>
      Create a presentation from the deck and its theme. Save its ID in remote.google.fileId. Stop if remote.google exists.
    plan <deck.json> [--pages 3,5]
      Preview changes without writing to Google. Include the presentation title and URL and any selected files and titles.
    apply <deck.json> [--pages 3,5] [--force]
      Apply the current diff to remote.google.fileId. Use page numbers from kumu pages. Dependent spotlights or
      links may also change. Stop on manual edits or open comments. --force skips these checks and replaces
      every page on a full build.
    thumbnails <presentation> [--size large|medium|small] [--pages 3,5] [--lossless] (--out <dir> | --base64)
      Save thumbnails and return absolute paths, or return base64 data.
    compare <deck.json> (--presentation <presentation> [--size large|medium|small] | --google <dir>) [--pages 3,5] [--tolerance 0.0025] [--browser <Chrome>] [--text] --out <dir>
      Compare at Google's image dimensions. Cache Google images and geometry by revision under <dir>/google/<size>
      or read p-NN.png or .webp and presentation.json offline with --google. Use --text at large size for line
      breaks, positions, glyph proportions and non-text pixels. pixels.gslides compares Google with resvg.
      --browser adds Chrome vs resvg (pixels.browser) and Chrome vs engine width drift in points.
    inspect <presentation> --out <dir>
      Download presentation.json, images and thumbnails for theme development. Keep the folder private.

  Build settings
    Flags override environment variables, then $KUMU_HOME/config.json (default ~/.kumu/config.json), then defaults.
    Only flags and environment variables add search directories. Repeat a directory flag for each path.
    In environment variables, separate search directories with ":" on macOS/Linux or ";" on Windows.
    --copyright <text>      Copyright notice at bottom left on all pages (KUMU_COPYRIGHT).
    --company <name>        Company name at bottom left on the cover (KUMU_COMPANY).
    --theme-dir <dir>       Repeatable, relative to cwd. Search flags, KUMU_THEME_DIR, $KUMU_HOME/theme, then built-ins.
    --assets <dir>          Repeatable, relative to deck.json. Search flags, KUMU_ASSETS, then $KUMU_HOME/assets.
    --composer <name|path>  Built-in default or sharp, or a .ts, .mjs or .js module exporting a composer as default
                            (KUMU_COMPOSER). Changing a saved presentation's composer requires a forced full build.
  Docs: pass a docs/v1 manifest. See kumu schema docs and kumu-docs --help.
  Ledgers: use kumu schema refs for refs/v1. Supported by lint, refs-dump, refs-merge and refs-search.
  Canvas: pass a canvas/v1 manifest. See kumu live canvas.json --help.
  Exit codes: 0 success, 1 check failed (lint, doctor or check), 2 argument, file, font, environment or Google error.`;

export type SlideArgs = Args & { composer?: string | Composer };
const VALUES = new Set(["--presentation", "--size", "--pages", "--out", "--port", "--live-root", "--google", "--tolerance", "--browser",
  "--target", "--candidates", "--apply", "--variant", "--ack",
  "--copyright", "--company", "--theme-dir", "--assets", "--composer", "--agent", "--scope"]);
const COMPILE = ["--copyright", "--company", "--theme-dir", "--assets", "--composer"];
/** コマンドごとに受け取るオプション（USAGE のコマンドの行と、組むときの値の節。cli-args.test.ts で照らす）。 */
export const COMMANDS: Readonly<Record<string, readonly string[]>> = {
  skills: ["--agent", "--scope", "--out", "--dry-run"],
  doctor: ["--brief", "--online", "--execute-composer", "--composer", "--theme-dir"],
  schema: ["--brief", "--composer"],
  pages: ["--brief"],
  lint: ["--presentation", "--pages", "--brief", "--external", "--no-suppress", "--hook", ...COMPILE],
  "refs-dump": ["--pages"],
  "refs-merge": ["--out"],
  "refs-search": [],
  requests: COMPILE,
  render: ["--size", "--pages", "--out", "--changed", "--base64", ...COMPILE],
  html: ["--out", ...COMPILE],
  variants: ["--target", "--candidates", "--out", "--apply", "--variant", ...COMPILE],
  live: ["--live-root", "--port", "--no-open", "--feedback", "--claude", ...COMPILE],
  "live-poll": ["--out", "--ack"],
  new: COMPILE,
  plan: ["--pages", ...COMPILE],
  apply: ["--pages", "--force", ...COMPILE],
  thumbnails: ["--size", "--pages", "--lossless", "--out", "--base64"],
  compare: ["--presentation", "--google", "--size", "--pages", "--tolerance", "--browser", "--text", "--out", ...COMPILE],
  inspect: ["--out"],
  update: [],
};
/** USAGE からコマンドの行（と続く説明の行）だけを抜く。 */
export function usageOf(cmd: string): string {
  const lines = USAGE.split("\n"), i = lines.findIndex((l) => l.startsWith(`    ${cmd} `));
  let j = i + 1;
  while (j < lines.length && /^ {5,}/.test(lines[j]!)) j++;
  return lines.slice(i, j).join("\n");
}

/** kumu <コマンド> --help。組むときの値を受けるコマンドには、その節も付ける。 */
export function helpOf(cmd: string): string {
  const compile = USAGE.slice(USAGE.indexOf("  Build settings"), USAGE.indexOf("  Docs:"))
    .split(/\n(?=    --)/).filter((block, i) => i === 0 || COMMANDS[cmd]!.includes(block.match(/^    (--[a-z-]+)/)![1]!)).join("\n");
  return `usage: kumu ${usageOf(cmd).trimStart()}${COMMANDS[cmd]!.some((k) => COMPILE.includes(k)) ? `\n${compile.trimEnd()}` : ""}`;
}

function unknownCommand(cmd: string): KumuError {
  if (cmd === "build") return new KumuError("kumu build は kumu apply に変わった。引数はそのままで、コマンド名だけを apply に変える");
  if (cmd === "check" || cmd === "init") return new KumuError(`${cmd} は文書のコマンド。頭に apiVersion: docs/v1 と書いた doc.json を渡す（kumu ${cmd === "check" ? "check <文書> doc.json" : "init <テンプレートの doc.json>"}）`);
  const near = cmd === "serve" ? "live" : nearKey(cmd, Object.keys(COMMANDS));
  return new KumuError(`知らないコマンド: ${cmd}${near ? `（${near} のことなら、そう書く）` : ""}。使えるもの: ${Object.keys(COMMANDS).join("・")}（kumu --help）`);
}

/** コマンドが受け取らないオプションで止める（書き損じや、別のコマンドのオプションを渡したつもりのまま組まないように）。docs に渡した後は呼ばない（文書のオプションは docs が確かめる）。 */
export const OPTIONS: readonly string[] = [...BOOLS, ...VALUES];
function checkFlags(a: Args, cmd: string): void {
  const mine = COMMANDS[cmd]!;
  for (const k of [...a.flags.keys(), ...a.bools]) {
    // shortcut: 文書の CLI が --theme-file のままのため専用案内を出している. kumu-docs を --theme-dir にそろえたときに外す
    if (k === "--theme-file") throw new KumuError("スライドは --theme-dir にフォルダを渡す。1 ファイルだけなら deck.json の theme_file にパスを書く（--theme-file は文書 kumu-docs のオプション）");
    if (mine.includes(k)) continue;
    const owners = Object.keys(COMMANDS).filter((c) => COMMANDS[c]!.includes(k));
    if (owners.length) throw new KumuError(`${k} は ${owners.join("・")} のオプション（${cmd} では使えない）。${cmd} で使えるものは kumu ${cmd} --help で出る`);
    const near = nearKey(k, [...mine]) ?? nearKey(k, [...OPTIONS]);
    throw new KumuError(`知らないオプション: ${k}${near ? `（${near} のことなら、そう書く）` : ""}。${cmd} で使えるものは kumu ${cmd} --help で出る`);
  }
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

export function slideLoadOptions(a: SlideArgs): LoadOptions {
  return { copyright: one(a, "--copyright") ?? "", company: one(a, "--company") ?? "", themeDirs: (a.flags.get("--theme-dir") ?? []).map((dir) => resolve(dir)), assetsDirs: a.flags.get("--assets") ?? [],
    ...(a.composer === undefined ? {} : { composer: a.composer }) };
}

export const need = (a: Args, n: number): void => {
  if (a.pos.length < n) throw new KumuError(`${a.pos[0]} の引数が足りない:\n${usageOf(a.pos[0]!)}`);
};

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
  const cmd = a.pos[0];
  if (cmd === undefined) throw new KumuError(USAGE);
  if (!Object.hasOwn(COMMANDS, cmd)) throw unknownCommand(cmd);
  checkFlags(a, cmd); // 読むのは、知らないオプションで止めた後（書き損じたまま、モジュールの誤りで止めない）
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
