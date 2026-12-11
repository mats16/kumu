import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test.each(["initial", "external", "symlink"])("serve は描画待ち中に保存された依存ファイルを取り直す（%s）", async (mode) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-serve-inflight-")), root = join(dir, "project"), external = join(dir, "external");
  mkdirSync(root); mkdirSync(external);
  const file = join(root, "doc.json"), body = join(root, "body.md"), target = join(external, "new.md"), link = join(root, "link.md");
  writeFileSync(file, JSON.stringify({ body })); writeFileSync(body, "initial body"); writeFileSync(target, "external body");
  if (mode === "symlink") symlinkSync(target, link);
  const script = `
    import { servePreview } from ${JSON.stringify(join(import.meta.dir, "../src/serve.ts"))};
    import { trackingFs } from "@kumu/core/fs";
    import { nodeFs } from "@kumu/core/fs-node";
    let builds = 0;
    await servePreview({ file: ${JSON.stringify(file)}, port: 0, open: false, build: async (read) => {
      const fs = trackingFs(nodeFs(), read), manifest = JSON.parse(fs.readText(${JSON.stringify(file)})), text = fs.readText(manifest.body);
      if (++builds === ${mode === "initial" ? 1 : 2}) {
        console.error("build paused");
        await new Promise((resolve) => process.stdin.once("data", resolve));
      }
      return "<body>" + text + "<!-- build " + builds + " --></body>";
    } });
  `;
  const child = Bun.spawn([process.execPath, "-e", script], { env: process.env, cwd: join(import.meta.dir, "../../.."), stdin: "pipe", stdout: "ignore", stderr: "pipe" });
  let stderr = "";
  const log = (async () => {
    const reader = child.stderr.getReader();
    for (;;) { const { value, done } = await reader.read(); if (done) break; stderr += new TextDecoder().decode(value); }
  })();
  const until = async (condition: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 200; i++) { if (await condition()) return; await Bun.sleep(25); }
    throw new Error("serve の更新待ち: " + stderr);
  };
  try {
    if (mode !== "initial") {
      await until(() => /http:\/\/127\.0\.0\.1:\d+\//.test(stderr));
      writeFileSync(file, JSON.stringify({ body: mode === "symlink" ? link : target }));
    }
    await until(() => stderr.includes("build paused"));
    writeFileSync(mode === "initial" ? body : target, "saved during build");
    // 最初の描画が必ず保存後まで待機し、監視の debounce もその間に通る。
    await Bun.sleep(300);
    child.stdin.write("resume\n"); child.stdin.flush();
    await until(() => /http:\/\/127\.0\.0\.1:\d+\//.test(stderr));
    const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(stderr)![0];
    await until(async () => (await (await fetch(url)).text()).includes("saved during build"));
    const before = await (await fetch(url)).text();
    mkdirSync(join(root, "received"));
    writeFileSync(join(root, "received", "feedback.json"), "{}");
    await Bun.sleep(350);
    expect(await (await fetch(url)).text()).toBe(before);
    expect(stderr).toContain("を見張る");
  } finally { child.kill(); await child.exited; await log; rmSync(dir, { recursive: true, force: true }); }
}, 20_000);

test("serve は references_file の編集だけで台帳を読み直す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-serve-references-")), deck = join(dir, "deck.json"), refs = join(dir, "refs.json");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "参照", references_file: "refs.json", pages: ["page.json"] }));
  writeFileSync(join(dir, "page.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "出典", source: "資料", body: [] }));
  const ledger = (title: string) => JSON.stringify({ apiVersion: "references/v1", kind: "references", references: { S1: { title } } });
  writeFileSync(refs, ledger("変更前"));
  const script = `
    import { servePreview } from ${JSON.stringify(join(import.meta.dir, "../src/serve.ts"))};
    import { prepareDeck } from "@kumu/slides-google/engine";
    await servePreview({ file: ${JSON.stringify(deck)}, port: 0, open: false, build: async (read) => {
      const l = prepareDeck(${JSON.stringify(deck)}, { copyright: "", logWarnings: false }, read);
      return JSON.stringify(l.meta.referenceMeta);
    } });`;
  const child = Bun.spawn([process.execPath, "-e", script], { env: process.env, cwd: join(import.meta.dir, "../../.."), stdout: "ignore", stderr: "pipe" });
  let stderr = "";
  const log = (async () => { const reader = child.stderr.getReader(); for (;;) { const { value, done } = await reader.read(); if (done) break; stderr += new TextDecoder().decode(value); } })();
  const until = async (check: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 120; i++) { if (await check()) return; await Bun.sleep(25); }
    throw new Error("参照ファイルの監視待ち: " + stderr);
  };
  try {
    await until(() => /http:\/\/127\.0\.0\.1:\d+\//.test(stderr));
    const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(stderr)![0];
    expect(await (await fetch(url)).text()).toContain("変更前");
    writeFileSync(refs, ledger("出典だけを変更"));
    await until(async () => (await (await fetch(url)).text()).includes("出典だけを変更"));
  } finally { child.kill(); await child.exited; await log; rmSync(dir, { recursive: true, force: true }); }
}, 10_000);


test.each(["初回描画失敗", ""])("初回描画の失敗はメッセージが空でも拒否し、監視とタイマーを残さず終了する（%s）", (message) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-serve-rejected-")), file = join(dir, "deck.json");
  writeFileSync(file, "{}");
  const script = `
    import { servePreview } from ${JSON.stringify(join(import.meta.dir, "../src/serve.ts"))};
    import { writeFileSync } from "node:fs";
    let builds = 0;
    await servePreview({ file: ${JSON.stringify(file)}, port: 0, open: false, rejectInitialBuildError: true, build: async (read) => {
      if (++builds > 1) console.log("終了後に再描画された");
      read.add(${JSON.stringify(file)});
      writeFileSync(${JSON.stringify(file)}, "changed");
      await new Promise((resolve) => setTimeout(resolve, 50));
      throw new Error(${JSON.stringify(message)});
    } }).catch((e) => console.log(e.message));
  `;
  try {
    expect(execFileSync(process.execPath, ["-e", script], { cwd: join(import.meta.dir, "../../.."), encoding: "utf8", timeout: 5000 }).trim()).toBe(message || "描画に失敗した。原稿と設定を確認して保存し直す");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
