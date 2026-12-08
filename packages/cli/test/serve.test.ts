import { expect, test } from "bun:test";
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
      return "<body>" + text + "</body>";
    } });
  `;
  const child = Bun.spawn([process.execPath, "-e", script], { cwd: join(import.meta.dir, "../../.."), stdin: "pipe", stdout: "ignore", stderr: "pipe" });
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
    expect(stderr).toContain("を見張る");
  } finally { child.kill(); await child.exited; await log; rmSync(dir, { recursive: true, force: true }); }
}, 20_000);
