// kumu 統合 CLI。原稿の apiVersion とコマンドで各形式の処理へ振り分ける。
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { LiveWeb } from "./live/server/app.ts";
import type { PreviewStartOptions } from "./live/server/preview.ts";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";
import { COMMANDS as CANVAS_COMMANDS, isCanvas, main as canvasMain } from "./canvas.ts";
import { applySettings, resolveSettings } from "./config.ts";
import { COPY_TEMPLATE_FLAGS, DOCS_COMMANDS, DOC_BUILD_SETTINGS } from "./doc-options.ts";
import { copyTemplate, isDoc, main as docsMain } from "./docs.ts";
import type { GoogleClient } from "@kumu/google";
import { listen } from "./live/server/listen.ts";
import { liveInputs, newInputs, pickInPage } from "./live/server/pick.ts";
import { COMMANDS, checkCommand, helpOf, usageOf } from "./commands.ts";
import { feedback, feedbackInputs } from "./feedback.ts";
import { decodeUtf8, recipes } from "./recipes.ts";
import { dictCommand } from "./dict-command.ts";
import { indexCommand } from "./index-command.ts";
import { configureCommand } from "./configure-command.ts";
import { resolveRootDir } from "./root-dir.ts";
import { out } from "./runtime.ts";
import { searchCommand } from "./search-command.ts";
import { createCatalog } from "./search/catalog.ts";
import { askedHelp, one, parseArgs } from "./args.ts";
import { main as slidesMain } from "./slides.ts";

export async function main(argv = process.argv.slice(2), client?: GoogleClient, start: PreviewStartOptions & { web?: LiveWeb; previewOnly?: boolean } = {}): Promise<void> {
  if (argv[0] === "--version") return slidesMain(argv, client);
  const help = askedHelp(argv), a = help === null ? parseArgs(argv) : undefined;
  const cmd = a?.pos[0] ?? help;
  if (cmd === "feedback") {
    if (!a) return out(helpOf(cmd));
    checkCommand(a);
    const [, action, file] = a.pos;
    if (!action || !Object.hasOwn(feedbackInputs, action) || a.pos.length !== (action === "list" || action === "stats" ? 2 : 3))
      throw new KumuError(helpOf(cmd));
    const root = a.flags.has("--root-dir") ? resolveRootDir(a, start.env, start.cwd) : undefined;
    const data = file ? JSON.parse(decodeUtf8(readFileSync(resolve(start.cwd ?? process.cwd(), file)))) : {};
    return out(feedback(action as keyof typeof feedbackInputs, data, root));
  }
  if (cmd === "recipes") {
    if (!a) return out(helpOf(cmd));
    checkCommand(a);
    const [, action, id] = a.pos;
    if ((action !== "list" && action !== "read" && action !== "lint") || a.pos.length !== (action === "read" ? 3 : 2)) {
      throw new KumuError(helpOf(cmd));
    }
    return out(recipes(action, id, a.flags.has("--root-dir") ? resolveRootDir(a, start.env, start.cwd) : undefined));
  }
  if (cmd === "mcp") {
    if (!a) return out(helpOf(cmd));
    checkCommand(a);
    throw new KumuError("Run kumu mcp or kumu mcp --claude-channel.");
  }
  if (cmd === "copy-template") {
    if (!a) return out(`usage: kumu ${usageOf(cmd).trimStart()}\n${DOC_BUILD_SETTINGS}`);
    checkCommand(a);
    const dir = one(a, "--out");
    if (a.pos.length !== 2 || !dir) throw new KumuError("Specify a template and destination: kumu copy-template <doc.md> --out <dir>");
    applySettings(a, resolveSettings(a, COPY_TEMPLATE_FLAGS));
    return copyTemplate(a.pos[1]!, resolve(dir), a);
  }
  if (cmd === "configure" || cmd === "search" || cmd === "index" || cmd === "dict") {
    if (!a) return out(helpOf(cmd));
    checkCommand(a);
    if (cmd === "configure") {
      if (a.pos.length !== 1) throw new KumuError("Run kumu configure without arguments to edit user settings.");
      return configureCommand();
    }
    if (cmd === "search") return searchCommand(a);
    if (cmd === "index") return indexCommand(a);
    return dictCommand(a);
  }
  const live = cmd === "live" ? a : undefined;
  if (live?.pos.length === 1) {
    const keys = [...live.flags.keys(), ...live.bools], allowed = [...COMMANDS.live!, ...CANVAS_COMMANDS.live!, ...DOCS_COMMANDS.live!];
    for (const key of keys) {
      if (allowed.includes(key)) continue;
      const near = nearKey(key, allowed);
      throw new KumuError(`live does not accept ${key}. ${near ? `Did you mean ${near}?` : "See kumu live --help"}`);
    }
    const dir = resolveRootDir(live, start.env, start.cwd), catalog = createCatalog();
    const flags = [...live.bools, ...[...live.flags].flatMap(([key, values]) =>
      key === "--root-dir" ? [] : values.flatMap((value) => [key, value]))];
    const docFlags = flags.filter((v) => v !== "--feedback");
    const candidates = (dir: string, query = "") => [...liveInputs(dir, query, catalog), ...newInputs(dir)].map((candidate) => {
      const docs = candidate.kind === "docs";
      const supported = docs ? DOCS_COMMANDS.live! : candidate.kind === "slides" ? COMMANDS.live! : CANVAS_COMMANDS.live!;
      const incompatible = keys.filter((key) => key !== "--root-dir" && (!docs || docFlags.includes(key)) && !supported.includes(key));
      return incompatible.length ? { ...candidate, incompatible } : candidate;
    });
    const server = start.server ?? await listen(one(live, "--port"), start.web);
    return pickInPage(server, candidates, dir, !live.bools.has("--no-open"), async ({ kind }, file, pickerUrl, previewPath) => {
      const preview = { ...start, rejectInitialBuildError: true, server, pickerUrl, previewPath };
      if (kind === "docs") await docsMain(["live", file, ...docFlags], client, { ...preview, previewOnly: live.bools.has("--feedback") });
      else await main(["live", file, ...flags], client, preview);
    });
  }
  if (live?.flags.has("--root-dir")) throw new KumuError("--root-dir is for kumu live without a file. Omit it when opening a file directly.");
  if ((cmd === "schema" && (a ? a.pos[1] === "canvas" : argv.includes("canvas"))) || (cmd !== "schema" && argv.some((x) => /\.json$/i.test(x) && existsSync(resolve(x)) && isCanvas(resolve(x))))) return canvasMain(argv, start);
  if (!a) {
    const input = argv.find((x) => /\.md$/i.test(x));
    if ((help && Object.hasOwn(DOCS_COMMANDS, help) && !Object.hasOwn(COMMANDS, help)) || (help === "schema" && argv.includes("docs")) || input) {
      process.exitCode = await docsMain(argv.filter((x) => !(argv[0] === "schema" && x === "docs")), client);
      return;
    }
    return slidesMain(argv, client);
  }
  if (cmd === "schema" && a.pos[1] === "docs") {
    const i = argv.indexOf("docs");
    const args = argv.filter((_, index) => index !== i);
    process.exitCode = await docsMain(args, client); return;
  }
  let input: string | undefined;
  if (["lint", "render", "html", "variants", "live", "refs-dump"].includes(cmd ?? "")) input = a.pos[1];
  else if (cmd === "new") input = a.pos[3];
  else if (cmd === "apply" || cmd === "plan") input = a.pos.slice(1).find((x) => /\.(?:json|md)$/i.test(x)); // 旧形（ID・URL が先）でも、渡した原稿の種類で振り分けて止め方を出す
  else if (cmd === "check") input = a.pos[2];
  if (input && ["new", "plan", "apply"].includes(cmd ?? "")) input = resolve(input);
  if (["themes", "export", "check"].includes(cmd ?? "") || (input && isDoc(input))) {
    if (cmd === "variants") throw new KumuError(`variants requires slides/v1. Preview this docs/v1 document with kumu live ${input}`);
    process.exitCode = await docsMain(argv, client, start); return;
  }
  await slidesMain(argv, client, start);
}
