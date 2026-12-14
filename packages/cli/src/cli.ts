#!/usr/bin/env node
// kumu 統合 CLI。JSON の apiVersion とコマンドで各形式の処理へ振り分ける。
import { existsSync } from "node:fs";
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
import { dictCommand } from "./dict-command.ts";
import { indexCommand } from "./index-command.ts";
import { configureCommand } from "./configure-command.ts";
import { resolveRootDir } from "./root-dir.ts";
import { out, runCli } from "./runtime.ts";
import { searchCommand } from "./search-command.ts";
import { createCatalog } from "./search/catalog.ts";
import { askedHelp, one, parseArgs } from "./args.ts";
import { main as slidesMain } from "./slides.ts";

export async function main(argv = process.argv.slice(2), client?: GoogleClient, start: PreviewStartOptions & { web?: LiveWeb } = {}): Promise<void> {
  if (argv[0] === "--version") return slidesMain(argv, client);
  const help = askedHelp(argv), a = help === null ? parseArgs(argv) : undefined;
  const cmd = a?.pos[0] ?? help;
  if (cmd === "copy-template") {
    if (!a) return out(`usage: kumu ${usageOf(cmd).trimStart()}\n${DOC_BUILD_SETTINGS}`);
    checkCommand(a);
    const dir = one(a, "--out");
    if (a.pos.length !== 2 || !dir) throw new KumuError("文書テンプレートと複製先を指定する（kumu copy-template <doc.json> --out <フォルダ>）");
    applySettings(a, resolveSettings(a, COPY_TEMPLATE_FLAGS));
    return copyTemplate(a.pos[1]!, resolve(dir), a);
  }
  if (cmd === "configure" || cmd === "search" || cmd === "index" || cmd === "dict") {
    if (!a) return out(helpOf(cmd));
    checkCommand(a);
    if (cmd === "configure") {
      if (a.pos.length !== 1) throw new KumuError("ユーザー共通の設定を変更するには引数なしで kumu configure を実行する");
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
      throw new KumuError(`live に ${key} は使えない。${near ? `${near} のことなら、そう書く` : "使えるものは kumu live --help"}`);
    }
    const dir = resolveRootDir(live), catalog = createCatalog();
    const flags = [...live.bools, ...[...live.flags].flatMap(([key, values]) =>
      key === "--root-dir" ? [] : values.flatMap((value) => [key, value]))];
    const docFlags = flags.filter((v) => v !== "--feedback");
    const candidates = (dir: string, query = "") => [...liveInputs(dir, query, catalog), ...newInputs(dir)].map((candidate) => {
      const docs = candidate.kind === "docs";
      const supported = docs ? DOCS_COMMANDS.live! : candidate.kind === "slides" ? COMMANDS.live! : CANVAS_COMMANDS.live!;
      const incompatible = keys.filter((key) => key !== "--root-dir" && (!docs || docFlags.includes(key)) && !supported.includes(key));
      return incompatible.length ? { ...candidate, incompatible } : candidate;
    });
    const server = await listen(one(live, "--port"), start.web);
    return pickInPage(server, candidates, dir, !live.bools.has("--no-open"), async ({ kind }, file, pickerUrl) => {
      const preview = { rejectInitialBuildError: true, server, pickerUrl };
      if (kind === "docs") await docsMain(["live", file, ...docFlags], client, { ...preview, previewOnly: live.bools.has("--feedback") });
      else await main(["live", file, ...flags], client, preview);
    });
  }
  if (live?.flags.has("--root-dir")) throw new KumuError("--root-dir はファイルを指定しない kumu live のオプション。原稿を直接開く場合は外す");
  if ((argv[0] === "schema" && argv[1] === "canvas") || argv.some((x) => /\.json$/i.test(x) && existsSync(resolve(x)) && isCanvas(resolve(x)))) return canvasMain(argv, start);
  if (!a) {
    const input = argv.find((x) => /\.json$/i.test(x) && existsSync(resolve(x)));
    if ((help && Object.hasOwn(DOCS_COMMANDS, help) && !Object.hasOwn(COMMANDS, help)) || (help === "schema" && argv.includes("docs")) || (input && isDoc(resolve(input)))) {
      process.exitCode = await docsMain(argv.filter((x) => !(argv[0] === "schema" && x === "docs")), client);
      return;
    }
    return slidesMain(argv, client);
  }
  if (cmd === "schema" && ["docs", "slides"].includes(a.pos[1] ?? "")) {
    const kind = a.pos[1], i = argv.indexOf(kind!);
    const args = argv.filter((_, index) => index !== i);
    if (kind === "docs") { process.exitCode = await docsMain(args, client); return; }
    await slidesMain(args, client); return;
  }
  let input: string | undefined;
  if (["lint", "render", "html", "variants", "live", "refs-dump"].includes(cmd ?? "")) input = a.pos[1];
  else if (cmd === "new") input = a.pos[3];
  else if (cmd === "apply" || cmd === "plan") input = a.pos.slice(1).find((x) => /\.(?:json|md)$/i.test(x)); // 旧形（ID・URL が先）でも、渡した JSON の種類で振り分けて止め方を出す
  else if (cmd === "check") input = a.pos[2];
  if (input && ["new", "plan", "apply"].includes(cmd ?? "")) input = resolve(input);
  if (input?.endsWith(".md")) throw new KumuError(`${input}: 旧 doc.md は使えない。apiVersion: docs/v1 の doc.json と body の Markdown に分ける`);
  if (["themes", "export", "check"].includes(cmd ?? "") || (input && existsSync(input) && isDoc(input))) {
    if (cmd === "variants") throw new KumuError(`variants はスライド（slides/v1）のコマンド。文書（docs/v1）のプレビューは kumu live ${input} を使う`);
    process.exitCode = await docsMain(argv, client, start); return;
  }
  await slidesMain(argv, client, start);
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname) runCli(main);
