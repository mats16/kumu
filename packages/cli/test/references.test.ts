import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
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
    // refs-dump は読む材料なので、lint が 1 で終わる台帳でも 0 で終わり、書いたページの JSON（apiVersion・kind は除く）を入れる
    const facts = await run(["refs-dump", file]);
    expect(facts.code, facts.stderr).toBe(0);
    expect(facts.stdout).toContain("- F1 \"3倍\" — category: number・status: unverified・basis: S1・pages: p1・lint: ref/weak-source・ref/unverified-fact");
    expect(facts.stdout).toContain("- S1 内部 <https://intra.example.com/r> — category: article・facts: F1・pages: p1");
    expect(facts.stdout).toContain(`### p1（p.json）\n\n\`\`\`json\n${JSON.stringify({ title: "約3倍", source: "[内部](https://intra.example.com/r)", factIds: ["F1"], body: [] }, null, 2)}`);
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
    write("parent.json", { apiVersion: "slides/v1", kind: "deck", name: "親", references: { ROOT: { title: "親の資料" } }, facts: { FROOT: { claim: "親の事実", category: "hypothesis" } }, pages: ["child.json"] });
    write("child.json", { apiVersion: "slides/v1", kind: "deck", name: "子", references: { S1: { title: "子の資料" } }, facts: { F1: { claim: "10倍", category: "number", basis: { refs: ["S1"] } } }, pages: ["base.json", "spot.json", "element.json"] });
    write("base.json", { ...page, title: "10倍", source: "子の資料", factIds: ["F1"], body: [{ type: "text", id: "result", text: "10倍" }] });
    write("spot.json", { ...page, type: "spotlight", base: "base.json", focus: ["result"], text: "20倍高速", authorNotes: ["この主張は仮置き"] });
    const element = { type: "text", text: "単体の部品" };
    write("element.json", { apiVersion: "slides/v1", kind: "element", ...element });
    const all = await run("refs-dump", join(dir, "parent.json"));
    expect(all.code, all.stderr).toBe(0);
    expect(all.stdout).toContain("- FROOT ");
    expect(all.stdout).toContain("- ROOT 親の資料");
    expect(all.stdout).toContain(`### p3（element.json）\n\n\`\`\`json\n${JSON.stringify(element, null, 2)}\n\`\`\``);
    const spot = await run("refs-dump", join(dir, "parent.json"), "--pages", "2");
    expect(spot.stdout).toContain("### p2（spot.json・spotlight）");
    expect(spot.stdout).toContain('"text": "20倍高速"');
    expect(spot.stdout).toContain("この主張は仮置き");
    expect(spot.stdout).toContain("覆う前の元のページ（base.json。factIds と source はこちら）");
    expect(spot.stdout).toContain("- F1 \"10倍\" — category: number・status: unverified・basis: S1・pages: p2");
    write("base.json", { ...page, title: "10倍", factIds: "F1", body: [] });
    const bad = await run("refs-dump", join(dir, "child.json"), "--pages", "1");
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("factIds は 1 件以上の事実 ID の配列で書く");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("refs-search はフォルダの下の台帳から語で探し、同じ文書の出典を新しい記録を先にして 1 行にまとめる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-refs-search-"));
  const write = (name: string, v: unknown) => { mkdirSync(join(dir, name, ".."), { recursive: true }); writeFileSync(join(dir, name), typeof v === "string" ? v : JSON.stringify(v)); };
  const run = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, CLI, ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { stdout, stderr, code };
  };
  const ledger = (references: unknown, facts?: unknown) => ({ apiVersion: "references/v1", kind: "references", references, ...(facts ? { facts } : {}) });
  try {
    write("Customers/acme/references.json", ledger({ S1: { title: "Unity Catalog の概要", location: "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/edit#slide=id.p3", checkedAt: "2026-10-01", note: "古いメモ" }, S2: { title: "社内ヒアリング", location: "山田さん 2026-09" } },
      { F1: { claim: "ＵＮＩＴＹ catalog は 3 リージョンで使える", category: "availability", basis: { refs: ["S1"] }, status: "verified" } }));
    write("Research/uc/references.json", ledger({ R9: { title: "Unity Catalog overview", location: "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/view", checkedAt: "2026-12-01", note: "新しいメモ" } }));
    write("Customers/deck/deck.json", { apiVersion: "slides/v1", kind: "deck", name: "直書き", references: { D1: { title: "Unity の価格表", location: "https://example.com/price" } }, pages: [] });
    write("Customers/old/references.json", ledger({ X: {} }));
    write("Customers/acme/.git/references.json", ledger({ Z: { title: "Unity hidden" } }));
    const r = await run("refs-search", "unity", "Customers", "Research");
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("（台帳 3 件・出典 2 件・事実 1 件）");
    expect(r.stdout).toContain("- Unity Catalog overview <https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/view> — checkedAt: 2026-12-01・in: Research/uc/references.json#R9（2026-12-01）・Customers/acme/references.json#S1（2026-10-01）・note: \"新しいメモ\"");
    expect(r.stdout).toContain("- Unity の価格表 <https://example.com/price> — in: Customers/deck/deck.json#D1");
    // 全角・大文字の claim も小文字の語で当たる
    expect(r.stdout).toContain("- \"ＵＮＩＴＹ catalog は 3 リージョンで使える\" — category: availability・status: verified・basis: S1 Unity Catalog の概要・in: Customers/acme/references.json#F1");
    expect(r.stdout).toContain("- Customers/old/references.json: references.X: title がない");
    expect(r.stdout).not.toContain("hidden");
    symlinkSync("acme/references.json", join(dir, "Customers/alias.json"));
    const overlap = await run("refs-search", "unity", "Customers", "Customers/acme", "./Customers/acme/references.json", join(dir, "Customers/acme/references.json"), "Customers/alias.json", "Research", "Research/uc/references.json");
    expect(overlap.code, overlap.stderr).toBe(0);
    expect(overlap.stdout).toBe(r.stdout);
    const aliasFirst = await run("refs-search", "unity", "Customers/alias.json", "Customers", "Research");
    expect(aliasFirst.code, aliasFirst.stderr).toBe(0);
    expect(aliasFirst.stdout).toBe(r.stdout.replaceAll("Customers/acme/references.json", "Customers/alias.json"));
    // 古い記録の題だけに当たっても、同じ文書の新しい記録を先に出す
    const old = await run("refs-search", "概要", "Customers", "Research");
    expect(old.stdout).toContain("- Unity Catalog overview <https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/view> — checkedAt: 2026-12-01・in: Research/uc/references.json#R9（2026-12-01）・Customers/acme/references.json#S1（2026-10-01）");
    // 空白で区切った語はすべてを含むものだけ
    const both = await run("refs-search", "unity 価格", "Customers");
    expect(both.stdout).toContain("（台帳 2 件・出典 1 件・事実 0 件）");
    const none = await run("refs-search", "存在しない語", "Customers/acme/references.json");
    expect(none.code).toBe(0);
    expect(none.stdout).toContain("## 出典（references）\n\nなし");
    // 同じ手元のファイルは、絶対パス・file://・台帳から辿れる相対パスのどれで書いても 1 行にまとめる。辿れない相対パスは台帳ごと
    write("data/survey.csv", "a,b\n");
    const csv = join(dir, "data/survey.csv");
    write("Internal/a/references.json", ledger({ A: { title: "Unity 調査", location: csv, checkedAt: "2026-11-01" }, A2: { title: "Unity メモ", location: "missing.csv" } }));
    write("Internal/b/references.json", ledger({ B: { title: "Unity 調査", location: "../../data/survey.csv", checkedAt: "2026-12-01" }, B2: { title: "Unity メモ", location: "missing.csv" } }));
    write("Internal/c/references.json", ledger({ C: { title: "Unity 調査", location: pathToFileURL(csv).href } }));
    const local = await run("refs-search", "unity", "Internal");
    expect(local.code, local.stderr).toBe(0);
    expect(local.stdout).toContain("（台帳 3 件・出典 3 件・事実 0 件）");
    expect(local.stdout).toContain("in: Internal/b/references.json#B（2026-12-01）・Internal/a/references.json#A（2026-11-01）・Internal/c/references.json#C");
    write("page.json", { apiVersion: "slides/v1", kind: "page", title: "Unity" });
    const notLedger = await run("refs-search", "unity", "page.json");
    expect(notLedger.code).toBe(2);
    expect(notLedger.stderr).toContain("page.json は台帳ではない");
    const discoveredNotLedger = await run("refs-search", "unity", ".", "page.json");
    expect(discoveredNotLedger.code).toBe(2);
    expect(discoveredNotLedger.stderr).toContain("page.json は台帳ではない");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("refs-search は台帳の別名や消えたファイルの親の別名でも同じ出典にまとめる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-refs-search-links-"));
  const write = (name: string, value: unknown) => writeFileSync(join(dir, name), JSON.stringify(value));
  const ledger = (references: unknown) => ({ apiVersion: "references/v1", kind: "references", references });
  const run = async (...paths: string[]) => {
    const p = Bun.spawn([process.execPath, CLI, "refs-search", "調査", ...paths], { cwd: dir, stdout: "pipe", stderr: "pipe" });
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
    expect(actual).toContain("台帳 2 件・出典 3 件");
    expect(alias).toBe(actual.replaceAll("actual/references.json", "alias.json"));
    expect(alias).toContain("other.json#C・other.json#D・other.json#E・other.json#F");
    expect(alias).toContain("alias.json#A・alias.json#A2・other.json#B・other.json#G");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("refs-search は読めないファイル・フォルダと壊れたインライン台帳を報告し、ほかの台帳を探し続ける", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-refs-search-errors-"));
  const deniedFile = join(dir, "denied.json"), deniedDir = join(dir, "denied");
  const ledger = JSON.stringify({ apiVersion: "references/v1", kind: "references", references: { S1: { title: "Unity" } } });
  try {
    writeFileSync(join(dir, "good.json"), ledger);
    writeFileSync(deniedFile, ledger);
    mkdirSync(deniedDir);
    writeFileSync(join(deniedDir, "references.json"), ledger);
    writeFileSync(join(dir, "deck.json"), '{"apiVersion":"slides/v1","kind":"deck","references":{"S1":{"title":"Unity"}},}');
    writeFileSync(join(dir, "broken.json"), '{"apiVersion":"references/v1","references":');
    writeFileSync(join(dir, "truncated.json"), '{"apiVersion":"references/v1",');
    writeFileSync(join(dir, "missing.json"), '{"apiVersion":"references/v1"}');
    writeFileSync(join(dir, "kind-only.json"), '{"kind":"references",');
    for (const inline of [{ references: {} }, { facts: {} }])
      writeFileSync(join(dir, `conflict-${Object.keys(inline)[0]}.json`), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", references_file: "good.json", ...inline }));
    chmodSync(deniedFile, 0);
    chmodSync(deniedDir, 0);
    for (const paths of [[dir], [deniedFile, join(dir, "good.json")]]) {
      const p = Bun.spawn([process.execPath, CLI, "refs-search", "unity", ...paths], { stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      expect(code, stderr).toBe(0);
      expect(stdout).toContain("台帳 1 件・出典 1 件");
      expect(stdout).toContain(`${deniedFile}: ファイルを読めない`);
      if (paths.length === 1) {
        expect(stdout).toContain(`${deniedDir}: フォルダを読めない`);
        expect(stdout).toContain(`${join(dir, "deck.json")}: JSON として読めない`);
        expect(stdout).toContain(`${join(dir, "broken.json")}: JSON として読めない`);
        expect(stdout).toContain(`${join(dir, "truncated.json")}: JSON として読めない`);
        expect(stdout).toContain(`${join(dir, "missing.json")}:`);
        expect(stdout).toContain("references がない");
        expect(stdout).toContain(`${join(dir, "kind-only.json")}: JSON として読めない`);
        for (const key of ["references", "facts"])
          expect(stdout).toContain(`${join(dir, `conflict-${key}.json`)}: references\\_file は references・facts と同時に書けない`);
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
