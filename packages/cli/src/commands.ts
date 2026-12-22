import { LINT_HOOK_HELP } from "./runtime.ts";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";
import { BOOLS, type Args } from "./args.ts";
import { COPY_TEMPLATE_FLAGS } from "./doc-options.ts";
import { BRAND_FLAGS } from "./config.ts";

export const USAGE = `usage: kumu <command> [arguments] [options]

Create slides, documents and canvas boards from local files.
The apiVersion in JSON or Markdown front matter selects the format: slides/v1, docs/v1, canvas/v1 or refs/v1.
Run kumu <command> --help for options. Shared commands default to slide help.
Include an existing source file for its format, e.g. kumu render doc.md --help.

Author and preview
  schema       Print the JSON schema for slides (default), docs, canvas or refs.
  copy-template  Copy a document template into a new directory.
  themes       List document themes.
  pages        List slide numbers, titles and source files.
  lint         Check source and layout. Add Google checks with a remote ID.
  live         Preview a file or browse a folder. Use --feedback for an external agent.
  mcp          Serve skills and local tools over stdio; open Live previews on request.
  live-poll    Receive or acknowledge instructions from live --feedback.
  variants     Compare slide alternatives in HTML or apply one to the source.
  render       Save local preview images or return image data.
  html         Export a self-contained HTML viewer.

Find sources and review evidence
  search       Find local files by text. Use --kind refs to search ledgers.
  index        Sync, inspect, rebuild or remove the local search index.
  dict         Run kumu dict download for Japanese base-form search.
  refs-dump    Print claims, evidence and linked content as Markdown.
  refs-merge   Combine reference ledgers and check for conflicting IDs.

Inspect Google files and preview changes
  requests     Print Slides API requests locally.
  plan         Preview changes to a linked presentation without writing.
  thumbnails   Download slide images.
  compare      Compare local slides with Google output or saved images.
  comments     Read Google Slides comment threads and locate their targets.
  inspect      Download presentation JSON, images and thumbnails.
  check        Check a Google Doc and save the document and page images.
  export       Download a Google Doc as DOCX or PDF.

Write to Google
  new          Create a presentation or document and save its ID in the source.
  apply        Update the Google file linked by remote.google.fileId.

Setup
  configure    Edit author, copyright and Live language settings interactively.
  feedback     Record recipe outcomes, compare revisions and review proposed edits.
  recipes      List recipe frontmatter, read one recipe or lint the catalog.
  skills       Install authoring skills for AI agents.
  doctor       Check the local setup. Add --online for network checks.
  update       Update kumu using its original installation method.
  --version    Print the installed version.

Examples
  kumu schema slides --brief
  kumu lint deck.json --brief
  kumu render deck.json --pages 1,3 --out preview
  kumu live canvas.json --no-open --feedback
  kumu html doc.md --out preview

Read results and lint findings on stdout. Check stderr for warnings, errors and lint summaries even on exit 0.
Exit codes: 0 success, 1 check failed, 2 command could not run.`;

const DETAILS = `    configure    Edit user settings interactively in $KUMU_HOME/config.json (default ~/.kumu/config.json).
      The author, copyright and Live language apply across projects. Print the settings path after saving.
      Enter keeps the current value. Type - to clear a field. Ctrl+C cancels without saving.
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

    copy-template <template-doc.md> --out <dir>
      Copy a document template, Markdown and local images without the Google destination. Never overwrite files.
    schema [slides|docs|canvas|refs] [--brief] [--composer <name|path>]
      Print JSON Schema for the selected format. Slides (default) and docs support --brief.
      For slides, --composer includes the selected composer’s components and extra fields.
    pages <deck.json> [--brief]
      Expand nested decks and list page number, type, file, kicker, num, title, lead and takeaway. Paths are relative
      to the real deck directory when possible. Use --brief for a table with one row per page.
    lint <deck.json> [--presentation <presentation>] [--pages 3,5] [--brief] [--external] [--no-suppress] [--hook]
      Check source and layout, including build warnings. Add Google checks with --presentation.
      Check the entire deck. Use --pages to report only selected pages and deck-wide findings.
      Use --brief for one line per finding. Exit 1 for reported errors. Use --external for an external audience
      and --no-suppress to ignore suppressions. A refs/v1 ledger alone checks all facts, including unused ones.
      ${LINT_HOOK_HELP}
    refs-dump <deck.json|doc.md|ledger> [--pages 3,5]
      Print Markdown for reviewing facts, evidence, sources and page JSON (including notes) or document sections.
      Includes ledger-only ref/* checks. It does not judge whether sources support claims. No Google requests,
      fonts or diagrams. Docs checks local images. A ledger alone omits pages. For slides, --pages limits the
      output to selected pages and the facts and sources they reference.
    refs-merge <ledger>... --out <refs.json> [--facts <F1,F2>] [--rename-conflicts]
      Merge refs/v1 ledgers. Deduplicate identical IDs and values, warn about multiple IDs for a document and
      stop on conflicting IDs. Rebase relative locations. The atomic output may replace an input after validation.
      --facts selects facts and their sources from one ledger, optionally preceded by a complete base ledger.
      --rename-conflicts keeps earlier IDs and reports renamed later IDs in JSON. Neither option edits materials.
      With either option, write to a new path or the real path of the first unfiltered input.
    search <query> [--root-dir <dir>] [--kind slides|canvas|docs|refs]
      Search local sources recursively. Match all whitespace-separated terms, ignoring case and character width.
      If the query starts with a dash, put options first and insert -- before the query.
      Print JSON with source paths and snippets. --kind refs prints grouped ledger Markdown and accepts one or
      more folders or ledgers after the query instead of --root-dir. Root defaults to KUMU_ROOT_DIR or cwd.
    index [--root-dir <dir>] [--status | --rebuild | --remove]
      Sync the search index incrementally and print JSON. Search also syncs automatically. Status reads counts,
      rebuild refreshes all entries and remove forgets entries under this root. Defaults to KUMU_ROOT_DIR or cwd.
      All roots share $KUMU_HOME/search-index.sqlite.
    feedback list|stats [--root-dir <project>]
      Read private records or compare review coverage by recipe revision and question.
      kumu feedback record|note|propose|decide <input.json> [--root-dir <project>]
      Use $KUMU_HOME/feedback or only <project>/.kumu/project-feedback. See kumu-recipes/references/feedback.md.
      Apply only an explicitly approved diff with its current digest.
    recipes list|lint|read <id> [--root-dir <project>]
      List or lint YAML headers in $KUMU_HOME/recipes (default ~/.kumu/recipes). Only read takes an ID.
      Add <project>/recipes with --root-dir. Use the exact user/... or project/... ID from list.
    dict download
      Download and verify Lindera IPADIC for Japanese base-form matching. Without it search uses substrings.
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
    live [deck.json|canvas.json|doc.md | --root-dir <dir>] [--port <number>] [--no-open] [--claude | --feedback]
      Open the slide editor with live reload, page navigation, variant comparison, undo and windowed or full-screen
      slideshows. Pass canvas.json for a board. Omit the file to browse folders, search or create files at /.
      Reuse the Live server under KUMU_HOME. Use --port on first launch or match its port.
      Only the picker uses --root-dir. It creates the specified folder if missing.
      Without the flag, it uses KUMU_ROOT_DIR or the current folder.
      Open picker links in separate tabs. Paths such as /slides/team/deck.json are relative to the picker root.
      Choose Document to create doc.md with an outline and chat.
      Use --no-open to print the URL without launching a browser. Only /slides and /canvas support --feedback.
      By default, --claude uses the Claude Agent SDK to edit files directly and run tools with your permissions.
      With --feedback, run in the background and follow the next command in stdout JSON to receive instructions,
      comments and drawings via live-poll. The UI saves author, copyright, display_language (en or ja), agent.model and agent.reasoning_effort
      in $KUMU_HOME/config.json. The display defaults to the browser language.
      Reply language, highest priority first: Claude Code managed policy, agent.reply_language (en or ja),
      Claude Code local settings, then user settings. If none sets a language, Claude chooses.
    mcp [--claude-channel]
      Serve local recipe and feedback tools over stdio without starting Live.
      Read bundled skills at skill://kumu/<name>/SKILL.md and their relative references with MCP resources/read.
      live_open starts or reuses Live under KUMU_HOME when a preview is requested.
      --claude-channel sends chat from live_open previews to this Claude Code connection.
      Open, list and close previews, receive feedback, and propose slide variants.
    live-poll <URL> (--out <dir> | --ack <instruction-id> [--out <dir>])
      Wait up to 50 seconds for feedback. Save images and JSON (kind slides or canvas). Acknowledge completion
      with --ack. Use --out to receive the next instruction. Follow next in the result.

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
    comments <deck.json|presentation>
      Read all open and resolved threads as JSON. Pass a linked deck for source files, or a Slides URL or ID.
      Locations use Google page numbers. Verify quote candidates and unknown locations before editing.
    inspect <presentation> --out <dir>
      Download presentation.json, images and thumbnails for theme development. Keep the folder private.`;

const BUILD_SETTINGS = `  Build settings
    Flags override environment variables, then $KUMU_HOME/config.json (default ~/.kumu/config.json), then defaults.
    Only flags and environment variables add search directories. Repeat a directory flag for each path.
    In environment variables, separate search directories with ":" on macOS/Linux or ";" on Windows.
    --copyright <text>      Copyright notice at bottom left on all pages (KUMU_COPYRIGHT).
    --author-name <name>    Cover name from author.name (KUMU_AUTHOR_NAME). A cover's speaker object replaces the entire author.
    --author-role <role>    Cover role from author.role (KUMU_AUTHOR_ROLE).
    --company <name>        Company from author.company for the default cover and copyright (KUMU_COMPANY).
    --theme-dir <dir>       Find <name>.css for Slides. Repeatable, relative to cwd. Search flags, KUMU_THEME_DIR, $KUMU_HOME/theme, then built-ins.
    --assets <dir>          Repeatable, relative to deck.json. Search flags, KUMU_ASSETS, then $KUMU_HOME/assets.
    --composer <name|path>  Built-in default or sharp, or a .ts, .mjs or .js module exporting a composer as default
                            (KUMU_COMPOSER). Changing a saved presentation's composer requires a forced full build.`;

const VALUES = new Set(["--facts", "--kind", "--root-dir", "--presentation", "--size", "--pages", "--out", "--port", "--google", "--tolerance", "--browser",
  "--target", "--candidates", "--apply", "--variant", "--ack",
  ...BRAND_FLAGS, "--theme-dir", "--assets", "--composer", "--agent", "--scope"]);
const COMPILE = [...BRAND_FLAGS, "--theme-dir", "--assets", "--composer"];
/** コマンドごとに受け取るオプション（DETAILS のコマンドの行と、組むときの値の節。cli-args.test.ts で照らす）。 */
export const COMMANDS: Readonly<Record<string, readonly string[]>> = {
  configure: [],
  skills: ["--agent", "--scope", "--out", "--dry-run"],
  doctor: ["--brief", "--online", "--execute-composer", "--composer", "--theme-dir"],
  schema: ["--brief", "--composer"],
  pages: ["--brief"],
  lint: ["--presentation", "--pages", "--brief", "--external", "--no-suppress", "--hook", ...COMPILE],
  "refs-dump": ["--pages"],
  "refs-merge": ["--out", "--facts", "--rename-conflicts"],
  search: ["--root-dir", "--kind"],
  index: ["--root-dir", "--status", "--rebuild", "--remove"],
  feedback: ["--root-dir"],
  recipes: ["--root-dir"],
  dict: [],
  requests: COMPILE,
  render: ["--size", "--pages", "--out", "--changed", "--base64", ...COMPILE],
  html: ["--out", ...COMPILE],
  variants: ["--target", "--candidates", "--out", "--apply", "--variant", ...COMPILE],
  live: ["--root-dir", "--port", "--no-open", "--feedback", "--claude", ...COMPILE],
  mcp: ["--claude-channel"],
  "live-poll": ["--out", "--ack"],
  new: COMPILE,
  plan: ["--pages", ...COMPILE],
  apply: ["--pages", "--force", ...COMPILE],
  thumbnails: ["--size", "--pages", "--lossless", "--out", "--base64"],
  compare: ["--presentation", "--google", "--size", "--pages", "--tolerance", "--browser", "--text", "--out", ...COMPILE],
  comments: [],
  inspect: ["--out"],
  update: [],
};
const UNIFIED_COMMANDS: Readonly<Record<string, readonly string[]>> = { ...COMMANDS, "copy-template": COPY_TEMPLATE_FLAGS };

/** DETAILS からコマンドの行（と続く説明の行）だけを抜く。 */
export function usageOf(cmd: string): string {
  const lines = DETAILS.split("\n"), i = lines.findIndex((l) => l.startsWith(`    ${cmd} `));
  let j = i + 1;
  while (j < lines.length && /^ {5,}/.test(lines[j]!)) j++;
  return lines.slice(i, j).join("\n");
}

/** kumu <コマンド> --help。組むときの値を受けるコマンドには、その節も付ける。 */
export function helpOf(cmd: string): string {
  const compile = BUILD_SETTINGS
    .split(/\n(?=    --)/).filter((block, i) => i === 0 || COMMANDS[cmd]!.includes(block.match(/^    (--[a-z-]+)/)![1]!)).join("\n");
  const auth = ["new", "plan", "apply", "thumbnails", "compare", "inspect", "comments", "lint"].includes(cmd)
    ? "\nGoogle access requires GOOGLE_OAUTH_ACCESS_TOKEN or Application Default Credentials (GOOGLE_APPLICATION_CREDENTIALS or gcloud)." : "";
  return `usage: kumu ${usageOf(cmd).trimStart()}${COMMANDS[cmd]!.some((k) => COMPILE.includes(k)) ? `\n${compile.trimEnd()}` : ""}${auth}`;
}

function unknownCommand(cmd: string): KumuError {
  if (cmd === "refs-search") return new KumuError("Use kumu search --kind refs <query> [dir|ledger]... instead of refs-search");
  if (cmd === "build") return new KumuError("Replace kumu build with kumu apply and keep the same arguments.");
  if (cmd === "init") return new KumuError("Use kumu configure for user settings or kumu copy-template <doc.md> --out <dir> to copy a document template.");
  if (cmd === "check") return new KumuError("check requires a doc.md with apiVersion: docs/v1. Run kumu check <document> doc.md");
  const names = Object.keys(UNIFIED_COMMANDS);
  const near = cmd === "serve" ? "live" : nearKey(cmd, names);
  return new KumuError(`Unknown command: ${cmd}${near ? ` (did you mean ${near}?)` : ""}. Available commands: ${names.join(", ")} (kumu --help)`);
}

/** コマンドが受け取らないオプションで止める（書き損じや、別のコマンドのオプションを渡したつもりのまま組まないように）。docs に渡した後は呼ばない（文書のオプションは docs が確かめる）。 */
export const OPTIONS: readonly string[] = [...BOOLS, ...VALUES];
export function checkCommand(a: Args): void {
  const cmd = a.pos[0];
  if (cmd === undefined) throw new KumuError(USAGE);
  const mine = Object.hasOwn(UNIFIED_COMMANDS, cmd) ? UNIFIED_COMMANDS[cmd] : undefined;
  if (!mine) throw unknownCommand(cmd);
  if (cmd === "schema") {
    const target = a.pos[1], formats = ["slides", "docs", "canvas", "refs"];
    if (a.pos.length > 2) throw new KumuError(`Specify only one schema target. ${usageOf(cmd).trim()}`);
    if (target !== undefined && target !== "slides" && target !== "refs") {
      const near = nearKey(target, formats);
      throw new KumuError(`Unknown schema target: ${target}${near ? ` (did you mean ${near}?)` : ""}. ${usageOf(cmd).trim()}`);
    }
  }
  for (const k of [...a.flags.keys(), ...a.bools]) {
    if (mine.includes(k)) continue;
    const owners = Object.keys(COMMANDS).filter((c) => COMMANDS[c]!.includes(k));
    if (owners.length) throw new KumuError(`${k} applies to ${owners.join(", ")}. ${cmd} does not accept it. See kumu ${cmd} --help`);
    const near = nearKey(k, [...mine]) ?? nearKey(k, [...OPTIONS]);
    throw new KumuError(`Unknown option: ${k}${near ? ` (did you mean ${near}?)` : ""}. See kumu ${cmd} --help`);
  }
}

export const need = (a: Args, n: number): void => {
  if (a.pos.length < n) throw new KumuError(`Missing arguments for ${a.pos[0]}:\n${usageOf(a.pos[0]!)}`);
};
