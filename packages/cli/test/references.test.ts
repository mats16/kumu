import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchFonts } from "@kumu/slides-render/raster";

const ROOT = join(import.meta.dir, "../../..");
const CLI = join(ROOT, "packages/cli/src/cli.ts");

test("CLI の社外指定だけが lint の対象を変え、HTML の新規診断も届く", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-references-cli-"));
  const file = join(dir, "deck.json"), home = join(dir, "home");
  mkdirSync(home);
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "参照", references: { S1: { title: "内部", category: "article" } }, facts: { F1: { claim: "3倍", category: "number", sources: ["S1"] } }, pages: ["p.json"] }));
  writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "約3倍", source: ["S1"], factIds: ["F1"], body: [] }));
  const run = async (args: string[], external = "") => {
    const p = Bun.spawn([process.execPath, CLI, ...args], { cwd: ROOT, env: { ...process.env, KUMU_EXTERNAL: external, KUMU_HOME: home }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
  try {
    await fetchFonts(join(home, "cache/fonts"));
    const normal = await run(["lint", file]);
    expect(normal.code, normal.stderr).toBe(0);
    expect(normal.stdout).not.toContain('"ref/internal-source"');
    for (const env of ["", "true", "false", "maybe"]) {
      for (const flags of [[], ["--external"]]) {
        const result = await run(["lint", file, ...flags], env);
        expect(result.code, result.stderr).toBe(flags.length ? 1 : 0);
        expect(result.stdout.includes('"ref/internal-source"')).toBe(flags.length > 0);
      }
    }
    const out = join(dir, "html"), html = await run(["html", file, "--out", out]);
    expect(html.code, html.stderr).toBe(0);
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain("ref/weak-source");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);
