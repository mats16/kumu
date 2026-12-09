import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../..");
const CLI = join(ROOT, "packages/cli/src/cli.ts");

test("CLI の社外指定・環境変数と HTML の新規診断が届く", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-references-cli-"));
  const file = join(dir, "deck.json");
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "参照", references: { S1: { title: "内部", category: "article" } }, facts: { F1: { claim: "3倍", category: "number", sources: ["S1"] } }, pages: ["p.json"] }));
  writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "約3倍", source: ["S1"], factIds: ["F1"], body: [] }));
  const run = async (args: string[], external = "") => {
    const p = Bun.spawn([process.execPath, CLI, ...args, "--fonts", join(ROOT, "tmp/fonts")], { cwd: ROOT, env: { ...process.env, KUMU_EXTERNAL: external }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
  try {
    const normal = await run(["lint", file]);
    expect(normal.code, normal.stderr).toBe(0);
    expect(normal.stdout).not.toContain('"json/internal-source"');
    for (const [args, env] of [[["--external"], ""], [[], "true"]] as const) {
      const result = await run(["lint", file, ...args], env);
      expect(result.code, result.stderr).toBe(1);
      expect(result.stdout).toContain('"json/internal-source"');
    }
    const out = join(dir, "html"), html = await run(["html", file, "--out", out]);
    expect(html.code, html.stderr).toBe(0);
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain("json/weak-source");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);
