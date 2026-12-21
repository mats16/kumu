import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { fetchFonts } from "@kumu/render/raster";

const ROOT = join(import.meta.dir, "../../..");
const CLI = join(ROOT, "packages/cli/src/cli.ts");

test("CLI の社外指定だけが lint の対象を変え、HTML の新規診断も届く", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-references-cli-"));
  const file = join(dir, "deck.json"), home = join(dir, "home");
  mkdirSync(home);
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "参照", refs: "refs.json", pages: ["p.json"] }));
  writeFileSync(join(dir, "refs.json"), JSON.stringify({ apiVersion: "refs/v1", kind: "refs", sources: { S1: { title: "内部", location: "https://intra.example.com/r", category: "article" } }, facts: { F1: { claim: "3倍", category: "number", basis: { refs: ["S1"], quotes: { S1: "three times" } } } } }));
  writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "約3倍", citation: "[内部](https://intra.example.com/r)", factIds: ["F1"], body: [] }));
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
    // refs-dump は読む材料なので、lint が 1 で終わる台帳でも 0 で終わり、書いたページの JSON（apiVersion・kind は除く）を入れる
    const facts = await run(["refs-dump", file]);
    expect(facts.code, facts.stderr).toBe(0);
    expect(facts.stdout).toContain("- F1 \"3倍\" — category: number, verifiedAt: none, basis: S1, pages: p1, lint: ref/weak-source, ref/unverified-fact\n  - Quote from S1: \"three times\"");
    expect(facts.stdout).toContain("- S1 内部 <https://intra.example.com/r> — category: article, facts: F1, pages: p1");
    // 台帳だけを渡すと、ページの欄なしで並べる
    const ledgerOnly = await run(["refs-dump", join(dir, "refs.json")]);
    expect(ledgerOnly.code, ledgerOnly.stderr).toBe(0);
    expect(ledgerOnly.stdout).toContain("- F1 \"3倍\" — category: number, verifiedAt: none, basis: S1, lint:");
    expect(ledgerOnly.stdout).not.toContain("### p1");
    expect((await run(["refs-dump", join(dir, "refs.json"), "--pages", "1"])).stderr).toContain("--pages selects pages from deck.json");
    expect(facts.stdout).toContain(`### p1 (p.json)\n\n\`\`\`json\n${JSON.stringify({ title: "約3倍", citation: "[内部](https://intra.example.com/r)", factIds: ["F1"], body: [] }, null, 2)}`);
    const out = join(dir, "html"), html = await run(["html", file, "--out", out]);
    expect(html.code, html.stderr).toBe(0);
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain("ref/weak-source");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("refs-dump は親デッキの台帳と spotlight 自身の JSON も出し、factIds の型の誤りは組むときと同じく止める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-refs-dump-cli-"));
  const write = (name: string, v: unknown) => writeFileSync(join(dir, name), JSON.stringify(v));
  const run = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, CLI, ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
  try {
    const page = { apiVersion: "slides/v1", kind: "page" };
    const ledger = (sources: unknown, facts: unknown) => ({ apiVersion: "refs/v1", kind: "refs", sources, facts });
    write("parent-refs.json", ledger({ ROOT: { title: "親の資料" } }, { FROOT: { claim: "親の事実", category: "hypothesis" } }));
    write("child-refs.json", ledger({ S1: { title: "子の資料" } }, { F1: { claim: "10倍", category: "number", basis: { refs: ["S1"] } } }));
    write("parent.json", { apiVersion: "slides/v1", kind: "deck", name: "親", refs: "parent-refs.json", pages: ["child.json"] });
    write("child.json", { apiVersion: "slides/v1", kind: "deck", name: "子", refs: "child-refs.json", pages: ["base.json", "spot.json", "element.json"] });
    write("base.json", { ...page, title: "10倍", citation: "子の資料", factIds: ["F1"], body: [{ type: "text", id: "result", text: "10倍" }] });
    write("spot.json", { ...page, type: "spotlight", base: "base.json", focus: ["result"], text: "20倍高速", authorNotes: ["この主張は仮置き"] });
    const element = { type: "text", text: "単体の部品" };
    write("element.json", { apiVersion: "slides/v1", kind: "element", ...element });
    const all = await run("refs-dump", join(dir, "parent.json"));
    expect(all.code, all.stderr).toBe(0);
    expect(all.stdout).toContain("- FROOT ");
    expect(all.stdout).toContain("- ROOT 親の資料");
    expect(all.stdout).toContain(`### p3 (element.json)\n\n\`\`\`json\n${JSON.stringify(element, null, 2)}\n\`\`\``);
    const spot = await run("refs-dump", join(dir, "parent.json"), "--pages", "2");
    expect(spot.stdout).toContain("### p2 (spot.json, spotlight)");
    expect(spot.stdout).toContain('"text": "20倍高速"');
    expect(spot.stdout).toContain("この主張は仮置き");
    expect(spot.stdout).toContain("Original page before overlay \\(base.json, including factIds and citation\\)");
    expect(spot.stdout).toContain("- F1 \"10倍\" — category: number, verifiedAt: none, basis: S1, pages: p2");
    write("base.json", { ...page, title: "10倍", factIds: "F1", body: [] });
    const bad = await run("refs-dump", join(dir, "child.json"), "--pages", "1");
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("Use a nonempty array of fact IDs for factIds.");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("search --kind refs はフォルダの下の台帳から語で探し、同じ文書の出典を新しい記録を先にして 1 行にまとめる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-refs-search-"));
  const write = (name: string, v: unknown) => { mkdirSync(join(dir, name, ".."), { recursive: true }); writeFileSync(join(dir, name), typeof v === "string" ? v : JSON.stringify(v)); };
  const run = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, CLI, ...args], { cwd: dir, stdout: "pipe", stderr: "pipe", env: { ...process.env, KUMU_HOME: join(dir, ".kumu") } });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
  const ledger = (sources: unknown, facts?: unknown) => ({ apiVersion: "refs/v1", kind: "refs", sources, ...(facts ? { facts } : {}) });
  try {
    write("Customers/acme/references.json", ledger({ S1: { title: "Unity Catalog の概要", location: "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/edit#slide=id.p3", checkedAt: "2026-10-01", note: "古いメモ" }, S2: { title: "社内ヒアリング", location: "山田さん 2026-09" } },
      { F1: { claim: "ＵＮＩＴＹ catalog は 3 リージョンで使える", category: "availability", basis: { refs: ["S1"] }, verifiedAt: "2026-10-02" } }));
    write("Research/uc/references.json", ledger({ R9: { title: "Unity Catalog overview", location: "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/view", checkedAt: "2026-12-01", note: "新しいメモ" } }));
    write("Customers/deck/refs.json", ledger({ D1: { title: "Unity の価格表", location: "https://example.com/price" } }));
    write("Customers/deck/deck.json", { apiVersion: "slides/v1", kind: "deck", name: "資料", refs: "refs.json", pages: [] });
    write("Customers/old/references.json", ledger({ X: {} }));
    write("Customers/acme/.git/references.json", ledger({ Z: { title: "Unity hidden" } }));
    const r = await run("search", "--kind", "refs", "unity", "Customers", "Research");
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("(ledgers: 3, sources: 2, facts: 1)");
    expect(r.stdout).toContain("- Unity Catalog overview <https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/view> — checkedAt: 2026-12-01, in: Research/uc/references.json#R9 \\(2026-12-01\\), Customers/acme/references.json#S1 \\(2026-10-01\\), note: \"新しいメモ\"");
    expect(r.stdout).toContain("- Unity の価格表 <https://example.com/price> — in: Customers/deck/refs.json#D1");
    // 全角・大文字の claim も小文字の語で当たる
    expect(r.stdout).toContain("- \"ＵＮＩＴＹ catalog は 3 リージョンで使える\" — category: availability, verifiedAt: 2026-10-02, basis: S1 Unity Catalog の概要, in: Customers/acme/references.json#F1");
    expect(r.stdout).toContain("- Customers/old/references.json: Customers/old/references.json.sources.X: Missing required key title");
    expect(r.stdout).not.toContain("hidden");
    symlinkSync("acme/references.json", join(dir, "Customers/alias.json"));
    const overlap = await run("search", "--kind", "refs", "unity", "Customers", "Customers/acme", "./Customers/acme/references.json", join(dir, "Customers/acme/references.json"), "Customers/alias.json", "Research", "Research/uc/references.json");
    expect(overlap.code, overlap.stderr).toBe(0);
    expect(overlap.stdout).toBe(r.stdout);
    const aliasFirst = await run("search", "--kind", "refs", "unity", "Customers/alias.json", "Customers", "Research");
    expect(aliasFirst.code, aliasFirst.stderr).toBe(0);
    expect(aliasFirst.stdout).toBe(r.stdout.replaceAll("Customers/acme/references.json", "Customers/alias.json"));
    // 古い記録の題だけに当たっても、同じ文書の新しい記録を先に出す
    const old = await run("search", "--kind", "refs", "概要", "Customers", "Research");
    expect(old.stdout).toContain("- Unity Catalog overview <https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/view> — checkedAt: 2026-12-01, in: Research/uc/references.json#R9 \\(2026-12-01\\), Customers/acme/references.json#S1 \\(2026-10-01\\)");
    // 空白で区切った語はすべてを含むものだけ
    const both = await run("search", "--kind", "refs", "unity 価格", "Customers");
    expect(both.stdout).toContain("(ledgers: 2, sources: 1, facts: 0)");
    const none = await run("search", "--kind", "refs", "存在しない語", "Customers/acme/references.json");
    expect(none.code).toBe(0);
    expect(none.stdout).toContain("## Sources\n\nnone");
    // 同じ手元のファイルは、絶対パス・file://・台帳から辿れる相対パスのどれで書いても 1 行にまとめる。辿れない相対パスは台帳ごと
    write("data/survey.csv", "a,b\n");
    const csv = join(dir, "data/survey.csv");
    write("Internal/a/references.json", ledger({ A: { title: "Unity 調査", location: csv, checkedAt: "2026-11-01" }, A2: { title: "Unity メモ", location: "missing.csv" } }));
    write("Internal/b/references.json", ledger({ B: { title: "Unity 調査", location: "../../data/survey.csv", checkedAt: "2026-12-01" }, B2: { title: "Unity メモ", location: "missing.csv" } }));
    write("Internal/c/references.json", ledger({ C: { title: "Unity 調査", location: pathToFileURL(csv).href } }));
    const local = await run("search", "--kind", "refs", "unity", "Internal");
    expect(local.code, local.stderr).toBe(0);
    expect(local.stdout).toContain("(ledgers: 3, sources: 3, facts: 0)");
    expect(local.stdout).toContain("in: Internal/b/references.json#B \\(2026-12-01\\), Internal/a/references.json#A \\(2026-11-01\\), Internal/c/references.json#C");
    write("page.json", { apiVersion: "slides/v1", kind: "page", title: "Unity refs/v1" });
    const notLedger = await run("search", "--kind", "refs", "unity", "page.json");
    expect(notLedger.code).toBe(2);
    expect(notLedger.stderr).toContain("page.json is not a ledger");
    const discoveredNotLedger = await run("search", "--kind", "refs", "unity", ".", "page.json");
    expect(discoveredNotLedger.code).toBe(2);
    expect(discoveredNotLedger.stderr).toContain("page.json is not a ledger");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("search --kind refs は台帳の別名や消えたファイルの親の別名でも同じ出典にまとめる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-refs-search-links-"));
  const write = (name: string, value: unknown) => writeFileSync(join(dir, name), JSON.stringify(value));
  const ledger = (sources: unknown) => ({ apiVersion: "refs/v1", kind: "refs", sources });
  const run = async (...paths: string[]) => {
    const p = Bun.spawn([process.execPath, CLI, "search", "--kind", "refs", "調査", ...paths], { cwd: dir, stdout: "pipe", stderr: "pipe", env: { ...process.env, KUMU_HOME: join(dir, ".kumu") } });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    expect(code, stderr).toBe(0);
    return stdout;
  };
  try {
    mkdirSync(join(dir, "actual"));
    mkdirSync(join(dir, "actual/child"));
    writeFileSync(join(dir, "actual/data.csv"), "a,b\n");
    writeFileSync(join(dir, "data.csv"), "別のファイル\n");
    symlinkSync("actual", join(dir, "shortcut"));
    symlinkSync("actual/child", join(dir, "child-link"));
    symlinkSync("actual/references.json", join(dir, "alias.json"));
    write("actual/references.json", ledger({ A: { title: "調査", location: "data.csv" }, A2: { title: "調査", location: "../child-link/../data.csv" } }));
    const missing = join(dir, "actual/gone.csv");
    write("other.json", ledger({
      B: { title: "調査", location: join(dir, "actual/data.csv") },
      C: { title: "調査", location: missing },
      D: { title: "調査", location: join(dir, "shortcut/gone.csv") },
      E: { title: "調査", location: pathToFileURL(missing).href },
      F: { title: "調査", location: `~/${relative(homedir(), missing)}` },
      G: { title: "調査", location: `${dir}/child-link/../data.csv` },
      H: { title: "調査", location: join(dir, "data.csv") },
    }));
    const actual = await run("actual/references.json", "other.json");
    const alias = await run("alias.json", "actual/references.json", "other.json");
    expect(actual).toContain("ledgers: 2, sources: 3");
    expect(alias).toBe(actual.replaceAll("actual/references.json", "alias.json"));
    expect(alias).toContain("other.json#C, other.json#D, other.json#E, other.json#F");
    expect(alias).toContain("alias.json#A, alias.json#A2, other.json#B, other.json#G");
    const viaParent = () => run("child-link/..", "actual", "other.json");
    const expected = actual.replaceAll("actual/references.json", "child-link/../references.json");
    expect(await viaParent()).toBe(expected);
    write("references.json", ledger({ X: { title: "別の調査", location: "data.csv" } }));
    expect(await viaParent()).toBe(expected);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("search --kind refs は読めないファイル・フォルダと壊れた台帳・古い形の台帳を報告し、ほかの台帳を探し続ける", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-refs-search-errors-"));
  const deniedFile = join(dir, "denied.json"), deniedDir = join(dir, "denied");
  const ledger = JSON.stringify({ apiVersion: "refs/v1", kind: "refs", sources: { S1: { title: "Unity" } } });
  try {
    writeFileSync(join(dir, "good.json"), ledger);
    writeFileSync(deniedFile, ledger);
    mkdirSync(deniedDir);
    writeFileSync(join(deniedDir, "references.json"), ledger);
    writeFileSync(join(dir, "deck.json"), '{"apiVersion":"slides/v1","kind":"deck","refs":"good.json",}');
    writeFileSync(join(dir, "broken.json"), '{"apiVersion":"refs/v1","sources":');
    writeFileSync(join(dir, "truncated.json"), '{"apiVersion":"refs/v1",');
    writeFileSync(join(dir, "missing.json"), '{"apiVersion":"refs/v1","kind":"refs"}');
    writeFileSync(join(dir, "kind-only.json"), '{"kind":"refs",');
    writeFileSync(join(dir, "old.json"), JSON.stringify({ apiVersion: "references/v1", kind: "references", references: { S1: { title: "Unity" } } }));
    chmodSync(deniedFile, 0);
    chmodSync(deniedDir, 0);
    for (const paths of [[dir], [deniedFile, join(dir, "good.json")]]) {
      const p = Bun.spawn([process.execPath, CLI, "search", "--kind", "refs", "unity", ...paths], { stdout: "pipe", stderr: "pipe", env: { ...process.env, KUMU_HOME: join(dir, ".kumu") } });
      const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      expect(code, stderr).toBe(0);
      expect(stdout).toContain("ledgers: 1, sources: 1");
      expect(stdout).toContain(`${deniedFile}: Cannot read file`);
      if (paths.length === 1) {
        expect(stdout).toContain(`${deniedDir}: Cannot read directory`);
        expect(stdout).not.toContain(`${join(dir, "deck.json")}:`); // 資料は台帳でないので、壊れていても探さない
        expect(stdout).toContain(`${join(dir, "broken.json")}: Invalid JSON`);
        expect(stdout).toContain(`${join(dir, "truncated.json")}: Invalid JSON`);
        expect(stdout).toContain(`${join(dir, "missing.json")}:`);
        expect(stdout).toContain("Missing required key sources");
        expect(stdout).toContain(`${join(dir, "kind-only.json")}: Invalid JSON`);
        expect(stdout).toContain(`${join(dir, "old.json")}:`);
        expect(stdout).toContain("refs/v1");
      }
    }
  } finally {
    chmodSync(deniedFile, 0o600);
    chmodSync(deniedDir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lint は台帳のファイルだけでも検証し、どのページも使っていない事実も事実ごとに出す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-ledger-lint-"));
  const file = join(dir, "refs.json");
  const run = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, CLI, ...args], { cwd: ROOT, env: process.env, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
  try {
    const ledger = { apiVersion: "refs/v1", kind: "refs",
      sources: { S1: { title: "ブログ", category: "article", checkedAt: "2000-01-01" }, S2: { title: "公式", category: "official", location: "~/data/regions.csv", note: "p3 の表" } },
      facts: { F1: { claim: "3倍", category: "number", basis: { refs: ["S1"] } }, F2: { claim: "東京で使える", category: "availability", basis: { refs: ["S2"] }, verifiedAt: "2000-01-02" }, F3: { claim: "4 つの型", category: "hypothesis" } } };
    writeFileSync(file, JSON.stringify(ledger));
    const ok = await run("lint", file);
    expect(ok.code, ok.stderr).toBe(0);
    const ds = JSON.parse(ok.stdout).diagnostics as { rule: string; page: number; where: string; message: string }[];
    expect(ds.map((d) => [d.rule, d.where])).toEqual([["ref/weak-source", `${file}.facts.F1`], ["ref/unverified-fact", `${file}.facts.F1`], ["ref/stale-source", `${file}.facts.F1`]]);
    expect(ds.every((d) => d.page === 0)).toBe(true);
    expect(ds[2]!.message).toBe('F1 "3倍" uses stale sources S1. Check the latest source, update claim and checkedAt, then verify again.');
    expect((await run("lint", file, "--brief")).stdout).toContain("ledger  warn  ref/unverified-fact  ");
    expect((await run("lint", file, "--pages", "1")).stderr).toContain("Deck-only lint options: --pages");
    writeFileSync(file, JSON.stringify({ ...ledger, sources: { ...ledger.sources, S3: { title: "定例 12/10", location: "https//example.com/m" } } }));
    expect((await run("lint", file)).code).toBe(0); // スキームのない文字列は場所のメモとして読む
    writeFileSync(file, JSON.stringify({ ...ledger, sources: { ...ledger.sources, S3: { title: "定例 12/10", location: "https:example.com" } } }));
    expect((await run("lint", file)).stderr).toContain("valid HTTP(S) URL");
    writeFileSync(file, JSON.stringify({ ...ledger, sources: { ...ledger.sources, S3: { title: "定例 12/10", url: "https://example.com/m" } } }));
    expect((await run("lint", file)).stderr).toContain("Unknown key url");
    writeFileSync(file, JSON.stringify({ ...ledger, facts: { F1: { ...ledger.facts.F1, basis: { refs: ["S9"] } } } }));
    const bad = await run("lint", file);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('Unknown ID "S9" in sources');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

function mergeRunner(dir: string) {
  return async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, CLI, "refs-merge", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
}

function mergeFixture(dir: string) {
  const write = (name: string, v: unknown) => { mkdirSync(join(dir, name, ".."), { recursive: true }); writeFileSync(join(dir, name), JSON.stringify(v)); };
  const ledger = (sources: unknown, facts?: unknown) => ({ apiVersion: "refs/v1", kind: "refs", sources, ...(facts ? { facts } : {}) });
  return { write, ledger, run: mergeRunner(dir) };
}

test("refs-merge は照合済みの正本に追記し、衝突や入力エラーでは何も書かない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-refs-merge-"));
  const { write, ledger, run } = mergeFixture(dir);
  try {
    write("a/report.pdf", "a"); write("b/report.pdf", "b");
    write("a/part.json", ledger({ "A-S1": { title: "公式", location: "https://example.com/doc" }, "A-S2": { title: "A の PDF", location: "report.pdf" } }, { "A-F1": { claim: "3倍", category: "number", basis: { refs: ["A-S2"] } } }));
    write("b/part.json", ledger({ "B-S1": { title: "公式（再掲）", location: "https://example.com/doc#top" }, "B-S2": { title: "B の PDF", location: "report.pdf" }, "B-M": { title: "定例", location: "Interview: weekly sync" } }, { "B-F1": { claim: "4倍", category: "number", basis: { refs: ["B-S2"] } } }));
    const ok = await run("a/part.json", "b/part.json", "--out", "refs.json");
    expect(ok.code, ok.stderr).toBe(0);
    const merged = JSON.parse(readFileSync(join(dir, "refs.json"), "utf8"));
    expect(merged.apiVersion).toBe("refs/v1");
    expect(merged.sources["A-S2"].location).toBe("a/report.pdf");
    expect(merged.sources["B-S2"].location).toBe("b/report.pdf");
    expect(merged.sources["B-M"].location).toBe("Interview: weekly sync");
    expect(Object.keys(merged.facts)).toEqual(["A-F1", "B-F1"]);
    expect(ok.stderr).toContain("Multiple source IDs for the same document");
    expect((await run("refs.json", "--out", "refs.json")).code).toBe(0); // 正本だけを渡しても同じ
    // 照合した正本に、調べ足した部分ファイルを足す。正本の verifiedAt は残る
    merged.facts["A-F1"].verifiedAt = "2026-12-12";
    writeFileSync(join(dir, "refs.json"), JSON.stringify(merged));
    write("c/new.json", ledger({ "C-S1": { title: "追加", location: "https://example.com/c" } }));
    const more = await run("refs.json", "c/new.json", "--out", "refs.json");
    expect(more.code, more.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "refs.json"), "utf8")).facts["A-F1"].verifiedAt).toBe("2026-12-12");
    // 古い部分ファイルを戻すと衝突で止まり、正本を壊さない
    const before = readFileSync(join(dir, "refs.json"), "utf8");
    const stale = await run("refs.json", "a/part.json", "--out", "refs.json");
    expect(stale.code).toBe(2);
    expect(stale.stderr).toContain("different keys: verifiedAt");
    expect(stale.stderr).toContain("Remove older partial files from the inputs");
    expect(readFileSync(join(dir, "refs.json"), "utf8")).toBe(before);
    // 読めない入力があれば何も書かない
    writeFileSync(join(dir, "broken.json"), "{");
    const broken = await run("a/part.json", "broken.json", "--out", "broken-out.json");
    expect(broken.code).toBe(2);
    expect(() => readFileSync(join(dir, "broken-out.json"))).toThrow();
    expect((await run("a/part.json")).stderr).toContain("--out");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("refs-merge は台帳の実体を基準に相対パスを比較して書き直す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-refs-merge-"));
  const { write, ledger, run } = mergeFixture(dir);
  try {
    write("a/report.pdf", "a"); write("b/report.pdf", "b");
    write("a/part.json", ledger({ "A-S2": { title: "A の PDF", location: "report.pdf" } }));
    // 同じ ID・同じ文字の report.pdf でも、別のフォルダーなら別の文書
    write("x/part.json", ledger({ S: { title: "PDF", location: "../a/report.pdf" } }));
    write("y/part.json", ledger({ S: { title: "PDF", location: "../b/report.pdf" } }));
    write("z/part.json", ledger({ S: { title: "PDF", location: "../a/report.pdf" } }));
    expect((await run("x/part.json", "y/part.json", "--out", "xy.json")).stderr).toContain("location (resolved)");
    expect((await run("x/part.json", "a/../z/part.json", "--out", "xz.json")).code).toBe(0);
    // 別名（シンボリックリンク）で渡した台帳の相対パスも、実体のフォルダーから解いて書き直す
    symlinkSync("a/part.json", join(dir, "alias.json"));
    mkdirSync(join(dir, "out"));
    expect((await run("alias.json", "--out", "out/refs.json")).code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "out/refs.json"), "utf8")).sources["A-S2"].location).toBe("../a/report.pdf");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("refs-merge と refs-dump はシンボリックリンクの後の .. を OS の順で解く", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-refs-merge-"));
  const { write, ledger, run } = mergeFixture(dir);
  try {
    // リンクの後の .. は、字面を縮める前に OS の順で解く。読む台帳と location の基準を同じ実体にする
    write("part.json", ledger({ S: { title: "外側", location: "report.pdf" } }));
    write("report.pdf", "外側の PDF");
    write("nested/part.json", ledger({ S: { title: "内側", location: "report.pdf" } }));
    write("nested/report.pdf", "内側の PDF");
    mkdirSync(join(dir, "nested/child"));
    symlinkSync("nested/child", join(dir, "jump"));
    expect((await run("jump/../part.json", "--out", "jump-out.json")).code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "jump-out.json"), "utf8")).sources.S).toEqual({ title: "内側", location: "nested/report.pdf" });
    expect((await run("jump/../part.json", "nested/part.json", "--out", "duplicate.json")).stderr).toContain("Duplicate input");
    expect((await run("jump/../part.json", "part.json", "--out", "different.json")).stderr).toContain("Conflicting definitions");
    write("part.json", { kind: "other" });
    const dump = Bun.spawn([process.execPath, CLI, "refs-dump", "jump/../part.json"], { cwd: dir, stdout: "pipe", stderr: "pipe" });
    expect(await new Response(dump.stdout).text()).toContain("内側");
    expect(await dump.exited).toBe(0);
    // 出力も OS の順で辿り、字面を縮めた先の既存ファイルを壊さない。
    writeFileSync(join(dir, "merged.json"), "変更しない");
    for (const tail of ["merged.json", "new/deep/refs.json", "missing/../../again/refs.json"]) {
      const result = await run("nested/part.json", "--out", `jump/../${tail}`);
      expect(result.code, result.stderr).toBe(0);
      const target = join(dir, "nested", tail);
      const location = JSON.parse(readFileSync(target, "utf8")).sources.S.location;
      expect(readFileSync(join(target, "..", location), "utf8")).toBe(JSON.stringify("内側の PDF"));
      expect(readFileSync(join(dir, "merged.json"), "utf8")).toBe("変更しない");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("refs-merge は指定した事実と根拠だけを取り込み、衝突した出典の引用と事実 ID を一緒に直す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-import-"));
  const run = mergeRunner(dir);
  const base = join(dir, "base.json"), source = join(dir, "source.json");
  const header = { apiVersion: "refs/v1", kind: "refs" };
  const fact = { claim: "3倍", category: "number", basis: { refs: ["S"], quotes: { S: "three times" } }, verifiedAt: "2026-12-12" };
  try {
    writeFileSync(base, JSON.stringify({ ...header, sources: { S: { title: "元" }, keep: { title: "未使用" } }, facts: { F: fact } }));
    writeFileSync(source, JSON.stringify({ ...header,
      sources: { S: { title: "追加" }, "S-2": { title: "別" }, private: { title: "非公開" } },
      facts: { F: fact, "F-2": { ...fact, basis: { refs: ["S", "S-2"] } }, H: { claim: "仮説", category: "hypothesis" },
        skip: { ...fact, basis: { refs: ["private"] } } } }));
    const alias = join(dir, "alias.json");
    symlinkSync(base, alias);
    const rejected = await run(alias, source, "--facts", "H", "--out", alias);
    expect(rejected.code).toBe(2);
    expect(rejected.stderr).toContain("real file path");
    const args = [base, source, "--facts", "F,F-2,H", "--rename-conflicts", "--out", base];
    const result = await run(...args);
    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).renamed).toMatchObject([
      { kind: "sources", from: "S", to: "S-3" }, { kind: "facts", from: "F", to: "F-3" },
    ]);
    const saved = readFileSync(base, "utf8"), data = JSON.parse(saved);
    expect(readFileSync(alias, "utf8")).toBe(saved);
    expect(data.sources).toEqual({ S: { title: "元" }, keep: { title: "未使用" }, "S-3": { title: "追加" }, "S-2": { title: "別" } });
    expect(data.facts).toEqual({ F: fact, "F-3": { ...fact, basis: { refs: ["S-3"], quotes: { "S-3": "three times" } } },
      "F-2": { ...fact, basis: { refs: ["S-3", "S-2"] } }, H: { claim: "仮説", category: "hypothesis" } });
    expect((await run(...args)).code).toBe(0);
    expect((await run(base, source, "--facts", "missing", "--out", base)).stderr).toContain('Unknown ID "missing"');
    expect((await run(source, "--facts", "F,", "--out", base)).stderr).toContain("comma-separated");
    expect((await run(base, "--facts", "F", "--out", base)).code).toBe(2);
    expect((await run(source, "--facts", "F", "--out", base)).code).toBe(2);
    expect(readFileSync(base, "utf8")).toBe(saved);
    const out = join(dir, "one.json");
    expect((await run(source, "--facts", "H", "--out", out)).code).toBe(0);
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({ ...header, sources: {}, facts: { H: data.facts.H } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
