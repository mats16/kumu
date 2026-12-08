#!/usr/bin/env node
// kumu 統合 CLI。doc.md（先頭に apiVersion: docs/v1）は @kumu/docs へ、それ以外は ./slides.ts（Slides の CLI）へ振り分ける。
import { existsSync } from "node:fs";
import { KumuError } from "@kumu/core/errors";
import { isDoc, main as docsMain } from "@kumu/docs/cli";
import { ApiError, GoogleClient } from "@kumu/google";
import { askedHelp, main as slidesMain, parse } from "./slides.ts";

export async function main(argv = process.argv.slice(2), client: GoogleClient = new GoogleClient()): Promise<void> {
  if (argv[0] !== "--version" && askedHelp(argv) === null) {
    const a = parse(argv);
    const cmd = a.pos[0];
    let md: string | undefined;
    if (cmd === "new" && a.pos.length === 4) md = a.pos[3];
    if ((cmd === "build" || cmd === "check") && a.pos.length === 3) md = a.pos[2];
    if (cmd === "init" && a.pos.length === 2) md = a.pos[1];
    if (md?.endsWith(".md") && existsSync(md)) {
      if (!isDoc(md)) throw new KumuError(`${md} の頭に apiVersion: docs/v1 がない（文書として組むなら --- で挟んだ頭に書く）`);
      process.exitCode = await docsMain(argv, client);
      return;
    }
  }
  await slidesMain(argv, client);
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname)
  main().catch((e) => {
    console.error(e instanceof KumuError || e instanceof ApiError ? e.message : e); // API のエラーは状態コード・URL・本文だけ
    process.exit(2); // 1 は点検で要修正が出たとき（lint）だけ。動かせなかったものと分ける
  });
