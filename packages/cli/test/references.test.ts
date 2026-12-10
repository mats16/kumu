import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../..");
const CLI = join(ROOT, "packages/cli/src/cli.ts");

test("CLI の社外指定・環境変数と HTML の新規診断が届く", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-references-cli-"));
  const file = join(dir, "deck.json"), home = join(dir, "home");
  mkdirSync(home); cpSync(join(ROOT, "tmp/fonts"), join(home, "cache/fonts"), { recursive: true });
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "参照", references: { S1: { title: "内部", category: "article" } }, facts: { F1: { claim: "3倍", category: "number", sources: ["S1"] } }, pages: ["p.json"] }));
  writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "約3倍", source: ["S1"], factIds: ["F1"], body: [] }));
  const run = async (args: string[], external = "", saved?: boolean) => {
    writeFileSync(join(home, "config.json"), JSON.stringify(saved === undefined ? {} : { external: saved }));
    const p = Bun.spawn([process.execPath, CLI, ...args], { cwd: ROOT, env: { ...process.env, KUMU_EXTERNAL: external, KUMU_HOME: home }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
  try {
    const normal = await run(["lint", file]);
    expect(normal.code, normal.stderr).toBe(0);
    expect(normal.stdout).not.toContain('"ref/internal-source"');
    for (const [args, env] of [[["--external"], ""], [[], "true"]] as const) {
      const result = await run(["lint", file, ...args], env);
      expect(result.code, result.stderr).toBe(1);
      expect(result.stdout).toContain('"ref/internal-source"');
    }
    for (const [flags, env, saved, expected] of [[[], "", true, 1], [[], "false", true, 0], [["--external"], "false", false, 1], [[], "", false, 0]] as const) {
      const result = await run(["lint", file, ...flags], env, saved);
      expect(result.code, result.stderr).toBe(expected);
      expect(result.stdout.includes('"ref/internal-source"')).toBe(expected === 1);
    }
    const out = join(dir, "html"), html = await run(["html", file, "--out", out]);
    expect(html.code, html.stderr).toBe(0);
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain("ref/weak-source");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);
