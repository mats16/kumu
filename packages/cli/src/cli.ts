#!/usr/bin/env node
// kumu 統合 CLI。JSON の apiVersion とコマンドで Docs / Slides へ振り分ける。
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { PreviewStartOptions } from "./live/server/preview.ts";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";
import { COMMANDS as CANVAS_COMMANDS, isCanvas, main as canvasMain } from "./canvas.ts";
import { DOCS_COMMANDS } from "./doc-options.ts";
import { isDoc, main as docsMain } from "./docs.ts";
import { ApiError, GoogleClient } from "@kumu/google";
import { listen } from "./live/server/listen.ts";
import { liveInputs, newInputs, pickInPage } from "./live/server/pick.ts";
import { COMMANDS } from "./slide-options.ts";
import { askedHelp, one, parseArgs } from "./args.ts";
import { main as slidesMain } from "./slides.ts";

export async function main(argv = process.argv.slice(2), client: GoogleClient = new GoogleClient(), start: PreviewStartOptions = {}): Promise<void> {
  const help = askedHelp(argv);
  const live = argv[0] === "live" && help === null ? parseArgs(argv) : undefined;
  if (live?.flags.has("--live-root") && live.pos.length !== 1) throw new KumuError("--live-root はファイルを指定せず kumu live --live-root <dir> で使う");
  if (live?.pos.length === 1) {
    const keys = [...live.flags.keys(), ...live.bools], allowed = [...COMMANDS.live!, ...CANVAS_COMMANDS.live!, ...DOCS_COMMANDS.live!];
    for (const key of keys) {
      if (allowed.includes(key)) continue;
      const near = nearKey(key, allowed);
      throw new KumuError(`live に ${key} は使えない。${near ? `${near} のことなら、そう書く` : "使えるものは kumu live --help"}`);
    }
    const root = one(live, "--live-root") ?? (process.env.KUMU_LIVE_ROOT || ".");
    const dir = root === "~" || root.startsWith("~/") ? join(homedir(), root.slice(1)) : resolve(root);
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new KumuError(`--live-root ${dir}: 存在するフォルダを指定する`);
    const flags = argv.slice(1).filter((value, i) => value !== "--live-root" && argv[i] !== "--live-root");
    const docFlags = flags.filter((v) => v !== "--claude" && v !== "--feedback");
    const candidates = (dir: string) => [...liveInputs(dir), ...newInputs(dir)].map((candidate) => {
      const docs = candidate.kind === "docs";
      const supported = docs ? DOCS_COMMANDS.live! : candidate.kind === "slides" ? COMMANDS.live! : CANVAS_COMMANDS.live!;
      const incompatible = keys.filter((key) => key !== "--live-root" && (!docs || docFlags.includes(key)) && !supported.includes(key));
      return incompatible.length ? { ...candidate, incompatible } : candidate;
    });
    const server = await listen(Number(one(live, "--port") ?? 8080));
    return pickInPage(server, candidates, dir, !live.bools.has("--no-open"), async ({ kind, file }, dir) => {
      const preview = { rejectInitialBuildError: true, server };
      if (kind === "docs") await docsMain(["live", resolve(dir, file), ...docFlags], client, preview);
      else await main(["live", resolve(dir, file), ...flags], client, preview);
    });
  }
  if ((argv[0] === "schema" && argv[1] === "canvas") || argv.some((x) => /\.json$/i.test(x) && existsSync(resolve(x)) && isCanvas(resolve(x)))) return canvasMain(argv, start);
  if (argv[0] === "--version") return slidesMain(argv, client);
  if (help !== null) {
    const input = argv.find((x) => /\.json$/i.test(x) && existsSync(resolve(x)));
    if ((help && Object.hasOwn(DOCS_COMMANDS, help) && !Object.hasOwn(COMMANDS, help)) || (help === "schema" && argv.includes("docs")) || (input && isDoc(resolve(input)))) {
      process.exitCode = await docsMain(argv.filter((x) => !(argv[0] === "schema" && x === "docs")), client);
      return;
    }
    return slidesMain(argv, client);
  }
  const a = live ?? parseArgs(argv), cmd = a.pos[0];
  if (cmd === "schema" && ["docs", "slides"].includes(a.pos[1] ?? "")) {
    const kind = a.pos[1], i = argv.indexOf(kind!);
    const args = argv.filter((_, index) => index !== i);
    if (kind === "docs") { process.exitCode = await docsMain(args, client); return; }
    await slidesMain(args, client); return;
  }
  let input: string | undefined;
  if (["lint", "render", "html", "serve", "init", "variants", "live", "refs-dump"].includes(cmd ?? "")) input = a.pos[1];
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

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname)
  main().catch((e) => {
    console.error(e instanceof KumuError || e instanceof ApiError ? e.message : e); // API のエラーは状態コード・URL・本文だけ
    process.exit(2); // 1 は点検で要修正が出たとき（lint）だけ。動かせなかったものと分ける
  });
