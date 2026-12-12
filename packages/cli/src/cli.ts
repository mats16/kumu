#!/usr/bin/env node
// kumu 統合 CLI。JSON の apiVersion とコマンドで Docs / Slides へ振り分ける。
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { PreviewStartOptions } from "./live/server/preview.ts";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";
import { COMMANDS as CANVAS_COMMANDS, isCanvas, main as canvasMain } from "./canvas.ts";
import { isDoc, main as docsMain } from "./docs.ts";
import { ApiError, GoogleClient } from "@kumu/google";
import { listen } from "./live/server/listen.ts";
import { canOpenLive, liveInputs, pickInPage } from "./live/server/pick.ts";
import { COMMANDS } from "./slide-options.ts";
import { askedHelp, parseArgs } from "./args.ts";
import { main as slidesMain } from "./slides.ts";

export async function main(argv = process.argv.slice(2), client: GoogleClient = new GoogleClient(), start: PreviewStartOptions = {}): Promise<void> {
  const live = argv[0] === "live" && askedHelp(argv) === null ? parseArgs(argv) : undefined;
  if (live?.pos.length === 1) {
    const a = live, allowed = [...COMMANDS.live!, ...CANVAS_COMMANDS.live!];
    for (const key of [...a.flags.keys(), ...a.bools]) {
      if (allowed.includes(key)) continue;
      const near = nearKey(key, allowed);
      throw new KumuError(`live に ${key} は使えない。${near ? `${near} のことなら、そう書く` : "使えるものは kumu live --help"}`);
    }
    const found = liveInputs(process.cwd()).map((candidate) => {
      if (candidate.kind === "docs") return candidate;
      const supported = candidate.kind === "slides" ? COMMANDS.live! : CANVAS_COMMANDS.live!;
      const incompatible = [...a.flags.keys(), ...a.bools].filter((key) => !supported.includes(key));
      return incompatible.length ? { ...candidate, disabledReason: `${incompatible.join("・")} はこの形式では使えません` } : candidate;
    }), openable = found.filter((c) => c.kind !== "docs");
    if (!found.some(canOpenLive)) throw new KumuError("指定したオプションで開けるファイルがない。形式ごとのオプションを kumu live <ファイル> --help で確認して指定し直す");
    if (openable.length === 1) argv = ["live", resolve(openable[0]!.file), ...argv.slice(1)];
    else {
      // 選んだら、同じサーバーのアプリを本来の live に差し替える。ブラウザーは選択画面のタブがそのまま読み直す。
      const server = await listen(Number(a.flags.get("--port")?.at(-1) ?? 8080));
      let open = !a.bools.has("--no-open"), error = "";
      for (;;) {
        const picked = await pickInPage(server, found, process.cwd(), open, error);
        open = false;
        try { return await main(["live", resolve(picked.file), ...argv.slice(1)], client, { rejectInitialBuildError: true, server }); }
        catch (e) {
          // 起動前の設定エラーも同じタブへ返す。別の形式なら開ける場合があるので選び直せる。
          error = (e as Error).message;
          console.error(error);
        }
      }
    }
  }
  if ((argv[0] === "schema" && argv[1] === "canvas") || argv.some((x) => /\.json$/i.test(x) && existsSync(resolve(x)) && isCanvas(resolve(x)))) return canvasMain(argv, start);
  if (argv[0] === "--version") return slidesMain(argv, client);
  if (askedHelp(argv) !== null) {
    const input = argv.find((x) => /\.json$/i.test(x) && existsSync(resolve(x)));
    if (["themes", "export", "check"].includes(argv[0] ?? "") || (argv[0] === "schema" && argv[1] === "docs") || (input && isDoc(resolve(input)))) {
      process.exitCode = await docsMain(argv.filter((x) => !(argv[0] === "schema" && x === "docs")), client);
      return;
    }
    return slidesMain(argv, client);
  }
  const a = parseArgs(argv), cmd = a.pos[0];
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
  if ((cmd === "variants" || cmd === "live") && input && existsSync(input) && isDoc(input)) {
    throw new KumuError(`${cmd} はスライド（slides/v1）のコマンド。文書（docs/v1）のプレビューは kumu serve ${input} を使う`);
  }
  if (["themes", "export", "check"].includes(cmd ?? "") || (input && existsSync(input) && isDoc(input))) {
    process.exitCode = await docsMain(argv, client); return;
  }
  await slidesMain(argv, client, start);
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname)
  main().catch((e) => {
    console.error(e instanceof KumuError || e instanceof ApiError ? e.message : e); // API のエラーは状態コード・URL・本文だけ
    process.exit(2); // 1 は点検で要修正が出たとき（lint）だけ。動かせなかったものと分ける
  });
