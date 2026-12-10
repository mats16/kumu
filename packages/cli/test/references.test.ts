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
    // facts は読む材料なので、lint が 1 で終わる台帳でも 0 で終わり、書いたページの JSON（apiVersion・kind は除く）を入れる
    const facts = await run(["facts", file]);
    expect(facts.code, facts.stderr).toBe(0);
    expect(facts.stdout).toContain("- F1 \"3倍\" — category: number・status: unverified・sources: S1・derivedFrom: なし・pages: p1・lint: ref/weak-source・ref/unverified-fact");
    expect(facts.stdout).toContain("- S1 内部 — category: article・facts: F1・pages: p1");
    expect(facts.stdout).toContain(`### p1（p.json）\n\n\`\`\`json\n${JSON.stringify({ title: "約3倍", source: ["S1"], factIds: ["F1"], body: [] }, null, 2)}`);
    const out = join(dir, "html"), html = await run(["html", file, "--out", out]);
    expect(html.code, html.stderr).toBe(0);
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain("ref/weak-source");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("facts は親デッキの台帳と spotlight 自身の JSON も出し、factIds の型の誤りは組むときと同じく止める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-facts-cli-"));
  const write = (name: string, v: unknown) => writeFileSync(join(dir, name), JSON.stringify(v));
  const run = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, CLI, ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
  try {
    const page = { apiVersion: "slides/v1", kind: "page" };
    write("parent.json", { apiVersion: "slides/v1", kind: "deck", name: "親", references: { ROOT: { title: "親の資料" } }, facts: { FROOT: { claim: "親の事実", category: "hypothesis" } }, pages: ["child.json"] });
    write("child.json", { apiVersion: "slides/v1", kind: "deck", name: "子", references: { S1: { title: "子の資料" } }, facts: { F1: { claim: "10倍", category: "number", sources: ["S1"] } }, pages: ["base.json", "spot.json", "element.json"] });
    write("base.json", { ...page, title: "10倍", source: ["S1"], factIds: ["F1"], body: [{ type: "text", id: "result", text: "10倍" }] });
    write("spot.json", { ...page, type: "spotlight", base: "base.json", focus: ["result"], text: "20倍高速", authorNotes: ["この主張は仮置き"] });
    const element = { type: "text", text: "単体の部品" };
    write("element.json", { apiVersion: "slides/v1", kind: "element", ...element });
    const all = await run("facts", join(dir, "parent.json"));
    expect(all.code, all.stderr).toBe(0);
    expect(all.stdout).toContain("- FROOT ");
    expect(all.stdout).toContain("- ROOT 親の資料");
    expect(all.stdout).toContain(`### p3（element.json）\n\n\`\`\`json\n${JSON.stringify(element, null, 2)}\n\`\`\``);
    const spot = await run("facts", join(dir, "parent.json"), "--pages", "2");
    expect(spot.stdout).toContain("### p2（spot.json・spotlight）");
    expect(spot.stdout).toContain('"text": "20倍高速"');
    expect(spot.stdout).toContain("この主張は仮置き");
    expect(spot.stdout).toContain("覆う前の元のページ（base.json。factIds と source はこちら）");
    expect(spot.stdout).toContain("- F1 \"10倍\" — category: number・status: unverified・sources: S1・derivedFrom: なし・pages: p2");
    write("base.json", { ...page, title: "10倍", factIds: "F1", body: [] });
    const bad = await run("facts", join(dir, "child.json"), "--pages", "1");
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("factIds は 1 件以上の事実 ID の配列で書く");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
