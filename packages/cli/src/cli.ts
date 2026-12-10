#!/usr/bin/env node
// kumu 統合 CLI。JSON の apiVersion とコマンドで Docs / Slides へ振り分ける。
import { existsSync } from "node:fs";
import { KumuError } from "@kumu/core/errors";
import { isCanvas, main as canvasMain } from "./canvas.ts";
import { isDoc, main as docsMain } from "./docs.ts";
import { ApiError, GoogleClient } from "@kumu/google";
import { askedHelp, main as slidesMain, parse } from "./slides.ts";

export async function main(argv = process.argv.slice(2), client: GoogleClient = new GoogleClient()): Promise<void> {
  if ((argv[0] === "schema" && argv[1] === "canvas") || argv.some((x) => x.endsWith(".json") && existsSync(x) && isCanvas(x))) return canvasMain(argv);
  if (argv[0] === "--version") return slidesMain(argv, client);
  if (askedHelp(argv) !== null) {
    const input = argv.find((x) => x.endsWith(".json") && existsSync(x));
    if (["themes", "export", "check"].includes(argv[0] ?? "") || (argv[0] === "schema" && argv[1] === "docs") || (input && isDoc(input))) {
      process.exitCode = await docsMain(argv.filter((x) => !(argv[0] === "schema" && x === "docs")), client);
      return;
    }
    return slidesMain(argv, client);
  }
  const a = parse(argv), cmd = a.pos[0];
  if (cmd === "schema" && ["docs", "slides"].includes(a.pos[1] ?? "")) {
    const kind = a.pos[1], i = argv.indexOf(kind!);
    const args = argv.filter((_, index) => index !== i);
    if (kind === "docs") { process.exitCode = await docsMain(args, client); return; }
    await slidesMain(args, client); return;
  }
  let input: string | undefined;
  if (["lint", "render", "html", "serve", "init", "variants", "live"].includes(cmd ?? "")) input = a.pos[1];
  else if (cmd === "new") input = a.pos[3];
  else if (cmd === "build" || cmd === "check") input = a.pos[2];
  if (input?.endsWith(".md")) throw new KumuError(`${input}: 旧 doc.md は使えない。apiVersion: docs/v1 の doc.json と body の Markdown に分ける`);
  if ((cmd === "variants" || cmd === "live") && input && existsSync(input) && isDoc(input)) {
    throw new KumuError(`${cmd} はスライド（slides/v1）のコマンド。文書（docs/v1）のプレビューは kumu serve ${input} を使う`);
  }
  if (["themes", "export", "check"].includes(cmd ?? "") || (input && existsSync(input) && isDoc(input))) {
    process.exitCode = await docsMain(argv, client); return;
  }
  await slidesMain(argv, client);
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname)
  main().catch((e) => {
    console.error(e instanceof KumuError || e instanceof ApiError ? e.message : e); // API のエラーは状態コード・URL・本文だけ
    process.exit(2); // 1 は点検で要修正が出たとき（lint）だけ。動かせなかったものと分ける
  });
