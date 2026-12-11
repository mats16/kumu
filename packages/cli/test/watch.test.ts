// 原稿の見張り（watchBuild）：組む間の保存、外のファイル・リンク、references_file、最初の失敗。
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trackingFs } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import { prepareDeck } from "@kumu/slides-google/engine";
import { watchBuild } from "../src/live/server/watch.ts";

const until = async (check: () => boolean, why: string) => {
  for (let i = 0; i < 200; i++) { if (check()) return; await Bun.sleep(25); }
  throw new Error(why);
};

test.each(["initial", "external", "symlink"])("組む間に保存された依存ファイルを取り直す（%s）", async (mode) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-watch-inflight-")), root = join(dir, "project"), external = join(dir, "external");
  mkdirSync(root); mkdirSync(external);
  const file = join(root, "doc.json"), body = join(root, "body.md"), target = join(external, "new.md"), link = join(root, "link.md");
  writeFileSync(file, JSON.stringify({ body })); writeFileSync(body, "initial body"); writeFileSync(target, "external body");
  if (mode === "symlink") symlinkSync(target, link);
  let builds = 0, paused = false, resume = () => {}, shown = "";
  const pauseAt = mode === "initial" ? 1 : 2;
  const starting = watchBuild({
    file,
    build: async (read) => {
      const fs = trackingFs(nodeFs(), read), manifest = JSON.parse(fs.readText(file)), text = fs.readText(manifest.body);
      if (++builds === pauseAt) { paused = true; await new Promise<void>((r) => { resume = r; }); }
      return `${text} (build ${builds})`;
    },
    onBuild: (r) => { shown = r.value ?? r.error; },
  });
  let watcher: Awaited<typeof starting> | undefined;
  try {
    if (mode !== "initial") {
      watcher = await starting;
      writeFileSync(file, JSON.stringify({ body: mode === "symlink" ? link : target }));
    }
    await until(() => paused, "組み始めない");
    writeFileSync(mode === "initial" ? body : target, "saved during build");
    // 組む間に保存し、見張りの間引き（150 ms）もその間に通る
    await Bun.sleep(300);
    resume();
    watcher ??= await starting;
    await until(() => shown.includes("saved during build"), `保存が届かない: ${shown}`);
    const before = shown;
    mkdirSync(join(root, "received"));
    writeFileSync(join(root, "received", "feedback.json"), "{}");
    await Bun.sleep(350);
    expect(shown).toBe(before);
  } finally { watcher?.close(); rmSync(dir, { recursive: true, force: true }); }
}, 20_000);

test("references_file の編集だけで台帳を読み直す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-watch-references-")), deck = join(dir, "deck.json"), refs = join(dir, "refs.json");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "参照", references_file: "refs.json", pages: ["page.json"] }));
  writeFileSync(join(dir, "page.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "出典", source: "資料", body: [] }));
  const ledger = (title: string) => JSON.stringify({ apiVersion: "references/v1", kind: "references", references: { S1: { title } } });
  writeFileSync(refs, ledger("変更前"));
  let shown = "";
  const watcher = await watchBuild({
    file: deck,
    build: async (read) => JSON.stringify(prepareDeck(deck, { copyright: "", logWarnings: false }, read).meta.referenceMeta),
    onBuild: (r) => { shown = r.value ?? r.error; },
  });
  try {
    expect(shown).toContain("変更前");
    writeFileSync(refs, ledger("出典だけを変更"));
    await until(() => shown.includes("出典だけを変更"), "参照ファイルの見張りが効かない");
  } finally { watcher.close(); rmSync(dir, { recursive: true, force: true }); }
}, 10_000);

test.each(["初回描画失敗", ""])("最初の失敗はメッセージが空でも投げ、見張りとタイマーを残さず終わる（%s）", (message) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-watch-rejected-")), file = join(dir, "deck.json");
  writeFileSync(file, "{}");
  const script = `
    import { watchBuild } from ${JSON.stringify(join(import.meta.dir, "../src/live/server/watch.ts"))};
    import { writeFileSync } from "node:fs";
    let builds = 0;
    await watchBuild({ file: ${JSON.stringify(file)}, rejectInitialBuildError: true, onBuild() {}, build: async (read) => {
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
