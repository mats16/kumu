import { LINT_HOOK_HELP } from "./runtime.ts";
import { applySettings, resolveSettings } from "./config.ts";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";
import { parseArgs, type Args } from "./args.ts";

const COMPILE = ["--copyright", "--company", "--theme-file", "--default-theme", "--assets", "--logo", "--lang"];
export const DOCS_COMMANDS: Readonly<Record<string, readonly string[]>> = {
  schema: ["--brief"], themes: ["--theme-file", "--default-theme"],
  lint: ["--document", "--template", "--brief", "--external", "--no-suppress", "--hook", ...COMPILE],
  "refs-dump": COMPILE,
  render: ["--out", "--size", "--pages", "--changed", "--base64", ...COMPILE],
  html: ["--out", ...COMPILE], live: ["--port", "--no-open", "--claude", ...COMPILE],
  new: COMPILE, apply: ["--force", ...COMPILE], check: ["--template", "--out", ...COMPILE], export: [],
};
export const COPY_TEMPLATE_FLAGS = ["--out", ...COMPILE];
export const DOC_BUILD_SETTINGS = `  Build settings
    Flags override environment variables, then $KUMU_HOME/config.json (default ~/.kumu/config.json), then defaults.
    Asset directories are additive. For example, use --assets a --assets b.
    --company <name>         Company from author.company for the default copyright (KUMU_COMPANY).
    --copyright <text>       Copyright notice (KUMU_COPYRIGHT).
    --theme-file <path>      Repeat for each theme JSON. KUMU_DOCS_THEME_FILE uses ":" on macOS/Linux or ";" on Windows.
    --default-theme <name>   Fallback theme (KUMU_DOCS_DEFAULT_THEME).
    --assets <dir>           Repeat for each directory. Search flags, KUMU_ASSETS (":" on macOS/Linux, ";" on Windows), then $KUMU_HOME/assets.
    --logo <URL|path>        Default cover.logo (KUMU_DOCS_LOGO).
    --lang <language>        Language for captions and sources (KUMU_DOCS_LANG).`;
export const USAGE = `usage: kumu-docs <command> [arguments]
  kumu-docs --version
  kumu-docs --help or kumu-docs <command> --help
  Local commands
    schema [--brief]                           Print the doc.json schema or compact reference (kumu schema docs).
    themes                                     List standard and custom themes.
    lint <doc.json> [--document <document>] [--template <doc.json>] [--brief] [--external] [--no-suppress] [--hook]
      Check structure, writing, layout and section facts. Add Google checks with --document.
      Use --external to flag links to sources in the refs ledger unless marked public: true.
      Use --no-suppress to include suppressed findings.
      ${LINT_HOOK_HELP}
    refs-dump <doc.json>                       Print facts, sources and linked sections in Markdown. No theme resolution.
    render <doc.json> [--size large|medium|small] [--pages 1,3] (--out <dir> [--changed] | --base64)
      Return absolute WebP paths in {rendered, unchanged, removed} or base64 data.
    html <doc.json> --out <dir>                Write index.html with fonts, images and viewer embedded.
    live <doc.json> [--port <number>] [--no-open] [--claude]  Open a scrolling preview with editable file details at /docs. Print the URL as JSON.
      Reuse the Live port for this KUMU_HOME. --port selects the port on first launch.
      Browse the outline and see changes on save. Chat (default --claude) uses Claude Code to edit the manifest and Markdown files directly.
      Settings saves display_language, author and copyright in $KUMU_HOME/config.json.
  Google commands
    new <Drive-folder> <YYYYMMDD_name> [doc.json]
      Create and populate a Google Doc. Save its ID in remote.google.fileId. Stop if remote.google exists.
    apply [doc.json] [--force]
      Replace the body of remote.google.fileId. Stop on manual edits or open comments. --force skips these checks.
    check <document> [doc.json] [--template <doc.json>] [--out <dir>]
      Check the saved document and export document.json, text.md, doc.pdf and page images.
    export <document> <output.docx|output.pdf> Export as Word or PDF.
${DOC_BUILD_SETTINGS}
  Exit codes: 0 success, 1 check failed, 2 invalid arguments, input or environment.`;

const BOOLS = new Set(["--hook", "--force", "--version", "--brief", "--external", "--no-suppress", "--changed", "--base64", "--no-open", "--claude"]);
const VALUES = new Set(["--copyright", "--company", "--theme-file", "--default-theme", "--assets", "--logo", "--lang", "--template", "--out", "--document", "--size", "--pages", "--port"]);
export const OPTIONS: readonly string[] = [...BOOLS, ...VALUES];
export function parseDocArgs(argv: string[], env?: NodeJS.ProcessEnv): Args {
  const a = parseArgs(argv, BOOLS, (x) => {
    if (argv[0] === "live" && x === "--feedback") throw new KumuError("--feedback supports slides and canvas. Use kumu live <doc.json> to edit a document in chat.");
    // 書き損じを黙って捨てると、渡したつもりの値なしで組むため止める
    if (["--composer", "--presentation", "--lossless"].includes(x)) throw new KumuError(`${x} applies only to slides. Remove it for documents.`);
    if (!VALUES.has(x)) {
      const near = nearKey(x, [...VALUES, ...BOOLS]);
      throw new KumuError(`Unknown option: ${x}${near ? ` (did you mean ${near}?)` : ""}. Document options: ${[...VALUES, ...BOOLS].join(", ")}`);
    }
  });
  const cmd = a.pos[0] ?? "";
  if (cmd && !Object.hasOwn(DOCS_COMMANDS, cmd)) {
    if (cmd === "build") throw new KumuError("Replace kumu-docs build with kumu-docs apply and keep the same arguments.");
    const near = cmd === "serve" ? "live" : nearKey(cmd, Object.keys(DOCS_COMMANDS));
    throw new KumuError(`Unknown command: ${cmd}${near ? ` (did you mean ${near}?)` : ""}`);
  }
  for (const key of [...a.flags.keys(), ...a.bools]) {
    if (key === "--version") continue;
    if (!DOCS_COMMANDS[cmd]?.includes(key)) {
      const owners = Object.keys(DOCS_COMMANDS).filter((c) => DOCS_COMMANDS[c]!.includes(key));
      throw new KumuError(`${key} applies to ${owners.join(", ")}. ${cmd} does not accept it.`);
    }
  }
  applySettings(a, resolveSettings(a, DOCS_COMMANDS[cmd] ?? [], env));
  return a;
}
