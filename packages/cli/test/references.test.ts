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
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "参照", references: { S1: { title: "内部", location: "https://intra.example.com/r", category: "article" } }, facts: { F1: { claim: "3倍", category: "number", basis: { refs: ["S1"] } } }, pages: ["p.json"] }));
  writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "約3倍", source: "[内部](https://intra.example.com/r)", factIds: ["F1"], body: [] }));
  const run = async (args: string[], external = "") => {
    const p = Bun.spawn([process.execPath, CLI, ...args], { cwd: ROOT, env: { ...process.env, KUMU_EXTERNAL: external, KUMU_HOME: home }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
  try {
    await fetchFonts(join(home, "cache/fonts"));
    const normal = await run(["lint", file]);
    expect(normal.code, normal.stderr).toBe(0);
    expect(normal.stdout).not.toContain('"ref/nonpublic-source"');
    for (const env of ["", "true", "false", "maybe"]) {
      for (const flags of [[], ["--external"]]) {
        const result = await run(["lint", file, ...flags], env);
        expect(result.code, result.stderr).toBe(flags.length ? 1 : 0);
        expect(result.stdout.includes('"ref/nonpublic-source"')).toBe(flags.length > 0);
      }
    }
    // facts は読む材料なので、lint が 1 で終わる台帳でも 0 で終わり、書いたページの JSON（apiVersion・kind は除く）を入れる
    const facts = await run(["facts", file]);
    expect(facts.code, facts.stderr).toBe(0);
    expect(facts.stdout).toContain("- F1 \"3倍\" — category: number・status: unverified・basis: S1・pages: p1・lint: ref/weak-source・ref/unverified-fact");
    expect(facts.stdout).toContain("- S1 内部 <https://intra.example.com/r> — category: article・facts: F1・pages: p1");
    expect(facts.stdout).toContain(`### p1（p.json）\n\n\`\`\`json\n${JSON.stringify({ title: "約3倍", source: "[内部](https://intra.example.com/r)", factIds: ["F1"], body: [] }, null, 2)}`);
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
    write("child.json", { apiVersion: "slides/v1", kind: "deck", name: "子", references: { S1: { title: "子の資料" } }, facts: { F1: { claim: "10倍", category: "number", basis: { refs: ["S1"] } } }, pages: ["base.json", "spot.json", "element.json"] });
    write("base.json", { ...page, title: "10倍", source: "子の資料", factIds: ["F1"], body: [{ type: "text", id: "result", text: "10倍" }] });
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
    expect(spot.stdout).toContain("- F1 \"10倍\" — category: number・status: unverified・basis: S1・pages: p2");
    write("base.json", { ...page, title: "10倍", factIds: "F1", body: [] });
    const bad = await run("facts", join(dir, "child.json"), "--pages", "1");
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("factIds は 1 件以上の事実 ID の配列で書く");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("lint は台帳のファイルだけでも検証し、どのページも使っていない事実も事実ごとに出す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-ledger-lint-"));
  const file = join(dir, "references.json");
  const run = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, CLI, ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
  try {
    const ledger = { apiVersion: "references/v1", kind: "references",
      references: { S1: { title: "ブログ", category: "article", checkedAt: "2000-01-01" }, S2: { title: "公式", category: "official", location: "~/data/regions.csv", note: "p3 の表" } },
      facts: { F1: { claim: "3倍", category: "number", basis: { refs: ["S1"] } }, F2: { claim: "東京で使える", category: "availability", basis: { refs: ["S2"] }, status: "verified" }, F3: { claim: "4 つの型", category: "hypothesis" } } };
    writeFileSync(file, JSON.stringify(ledger));
    const ok = await run("lint", file);
    expect(ok.code, ok.stderr).toBe(0);
    const ds = JSON.parse(ok.stdout).diagnostics as { rule: string; page: number; where: string; message: string }[];
    expect(ds.map((d) => [d.rule, d.where])).toEqual([["ref/weak-source", `${file}.facts.F1`], ["ref/unverified-fact", `${file}.facts.F1`], ["ref/stale-source", `${file}.facts.F1`]]);
    expect(ds.every((d) => d.page === 0)).toBe(true);
    expect(ds[2]!.message).toBe("F1「3倍」の出典 S1。出典の最新版を確認し、claim と checkedAt を更新する");
    expect((await run("lint", file, "--brief")).stdout).toContain("ledger  warn  ref/unverified-fact  ");
    expect((await run("lint", file, "--pages", "1")).stderr).toContain("--pages はデッキの lint のオプション");
    writeFileSync(file, JSON.stringify({ ...ledger, references: { ...ledger.references, S3: { title: "定例 12/10", location: "https//example.com/m" } } }));
    expect((await run("lint", file)).code).toBe(0); // スキームのない文字列は場所のメモとして読む
    writeFileSync(file, JSON.stringify({ ...ledger, references: { ...ledger.references, S3: { title: "定例 12/10", location: "https:example.com" } } }));
    expect((await run("lint", file)).stderr).toContain("http(s) なら正しい URL");
    writeFileSync(file, JSON.stringify({ ...ledger, references: { ...ledger.references, S3: { title: "定例 12/10", url: "https://example.com/m" } } }));
    expect((await run("lint", file)).stderr).toContain("知らないキー url");
    writeFileSync(file, JSON.stringify({ ...ledger, facts: { F1: { ...ledger.facts.F1, basis: { refs: ["S9"] } } } }));
    const bad = await run("lint", file);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("references に ID「S9」がない");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
