// kumu pages: lint・render と同じ番号で、ページのファイルと見出しを並べる。
import { afterEach, expect, test } from "bun:test";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { main } from "../src/slides.ts";
import { defineComposer } from "@kumu/slides-core/compile-deck";
import { loadDeck } from "@kumu/slides-google/prepare-deck";

const print = console.log;
afterEach(() => { console.log = print; });

async function run(argv: string[]): Promise<string> {
  const out: string[] = [];
  console.log = (s: string) => out.push(s);
  await main(argv);
  return out.join("\n");
}

test("入れ子のデッキを展開し、起点の deck.json からのファイルと各列を出す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-pages-"));
  try {
    const w = (f: string, o: object) => writeFileSync(join(dir, f), JSON.stringify({ apiVersion: "slides/v1", ...o }));
    mkdirSync(join(dir, "appendix"));
    w("deck.json", { kind: "deck", name: "見本", theme_name: "white", pages: ["01-cover.json", "02-divider.json", "appendix/deck.json", "04-page.json"] });
    w("01-cover.json", { kind: "page", type: "cover", kicker: "勉強会", title: "表紙の\n見出し" });
    w("02-divider.json", { kind: "page", type: "divider", num: "01", title: "章" });
    w("appendix/deck.json", { kind: "deck", name: "付録", pages: ["x.json"] });
    w("appendix/x.json", { kind: "element", type: "text", text: "要素だけ" });
    w("04-page.json", { kind: "page", kicker: "効果", title: "半分になった", lead: "前置き", takeaway: { text: "まとめ", subtitle: "補足" }, body: [] });
    const deck = join(dir, "deck.json");
    expect(JSON.parse(await run(["pages", deck]))).toEqual([
      { page: 1, type: "cover", file: "01-cover.json", kicker: "勉強会", num: null, title: "表紙の\n見出し", lead: null, takeaway: null },
      { page: 2, type: "divider", file: "02-divider.json", kicker: null, num: "01", title: "章", lead: null, takeaway: null },
      { page: 3, type: "blank", file: join("appendix", "x.json"), kicker: null, num: null, title: null, lead: null, takeaway: null },
      { page: 4, type: "page", file: "04-page.json", kicker: "効果", num: null, title: "半分になった", lead: "前置き", takeaway: "まとめ" },
    ]);
    expect((await run(["pages", deck, "--brief"])).split("\n")).toEqual([
      "p1  cover    01-cover.json    勉強会  表紙の 見出し",
      "p2  divider  02-divider.json  01  章",
      `p3  blank    ${join("appendix", "x.json")}  ${"  "}`,
      "p4  page     04-page.json     効果  半分になった",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test("独自の色名を受け取る部品があっても、展開せずにページ情報を読む", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-pages-"));
  try {
    const status = { type: "status", color: "success" };
    const deck = join(dir, "deck.json");
    writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "独自の色名", pages: ["page.json", "element.json"] }));
    writeFileSync(join(dir, "page.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", kicker: "分類", title: "見出し", body: [{ type: "row", items: [status] }] }));
    writeFileSync(join(dir, "element.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "element", ...status }));
    const composer = defineComposer({ name: "status", components: {
      status: { schema: { required: { color: ["success", "error"] } }, expand: () => ({ type: "text", text: "正常", backgroundColor: "PANEL" }) },
    } });
    const compiled = await loadDeck(deck, { copyright: "", composer });
    expect(compiled.deck.slides).toHaveLength(2);
    process.env.KUMU_COMPOSER = join(dir, "missing.ts"); // pages は composer を読まない（--composer は受け取らない）
    const listed = JSON.parse(await run(["pages", deck]).finally(() => delete process.env.KUMU_COMPOSER));
    expect(listed.map(({ page, type, file, kicker, title }: Record<string, unknown>) => ({ page, type, file, kicker, title }))).toEqual([
      { page: 1, type: "page", file: "page.json", kicker: "分類", title: "見出し" },
      { page: 2, type: "blank", file: "element.json", kicker: null, title: null },
    ]);
    expect((await run(["pages", deck, "--brief"])).split("\n")).toHaveLength(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test("symlink の後に .. がある参照も、実際に読んだファイルを示す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-pages-"));
  try {
    mkdirSync(join(dir, "real", "sub"), { recursive: true });
    symlinkSync(join(dir, "real", "sub"), join(dir, "link"), "dir");
    const w = (f: string, title: string) => writeFileSync(join(dir, f), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title }));
    w("page.json", "別のページ");
    w("real/page.json", "読んだページ");
    symlinkSync(join(dir, "real", "page.json"), join(dir, "alias.json"));
    const deck = join(dir, "deck.json");
    writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "参照", pages: [`${dir}/link/../page.json`, "alias.json"] }));
    const listed = JSON.parse(await run(["pages", deck]));
    expect(listed.map((p: { file: string }) => p.file)).toEqual([join("real", "page.json"), join("real", "page.json")]);
    for (const p of listed) expect(JSON.parse(readFileSync(join(dir, p.file), "utf8")).title).toBe(p.title);
    symlinkSync(dir, join(dir, "root-link"), "dir");
    expect(JSON.parse(await run(["pages", join(dir, "root-link", "deck.json")]))).toEqual(listed);
    await expect(run(["pages", join(dir, "missing", "deck.json")])).rejects.toThrow("file not found");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test("デッキのディレクトリがリンクでも、実ディレクトリから file を解けば元のページを読める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-pages-"));
  try {
    mkdirSync(join(dir, "actual", "deck"), { recursive: true });
    symlinkSync(join(dir, "actual", "deck"), join(dir, "alias"), "dir");
    const page = (title: string) => JSON.stringify({ apiVersion: "slides/v1", kind: "page", title });
    writeFileSync(join(dir, "page.json"), page("読んだページ"));
    writeFileSync(join(dir, "actual", "page.json"), page("別のページ"));
    writeFileSync(join(dir, "actual", "deck", "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "参照", pages: ["../page.json"] }));
    const [listed] = JSON.parse(await run(["pages", join(dir, "alias", "deck.json")]));
    expect(listed.title).toBe("読んだページ");
    expect(listed.file).toBe(join("..", "..", "page.json"));
    const base = realpathSync.native(join(dir, "alias"));
    expect(JSON.parse(readFileSync(resolve(base, listed.file), "utf8")).title).toBe(listed.title);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("オブジェクト形式・番号のみの kicker も JSON と --brief で崩れずに出る", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-pages-kicker-"));
  try {
    const w = (f: string, o: object) => writeFileSync(join(dir, f), JSON.stringify({ apiVersion: "slides/v1", kind: "page", ...o }));
    writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "見本", pages: ["01.json", "02.json", "03.json"] }));
    w("01.json", { kicker: { num: "01", text: "効果", placement: "corner" }, title: "両方あり" });
    w("02.json", { kicker: { num: "00", placement: "corner" }, title: "番号のみ" });
    w("03.json", { kicker: { text: "補足", placement: "title" }, title: "文字のみ" });
    const deck = join(dir, "deck.json");
    expect(JSON.parse(await run(["pages", deck])).map((p: Record<string, unknown>) => p.kicker)).toEqual(["効果", "00", "補足"]);
    expect((await run(["pages", deck, "--brief"])).split("\n")).toEqual([
      "p1  page  01.json  01 効果  両方あり",
      "p2  page  02.json  00  番号のみ",
      "p3  page  03.json  補足  文字のみ",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HTML のページ一覧はブラウザーなしで単独ファイルとマニフェストから読める", async () => {
  const pages = JSON.parse(await run(["pages", "fixtures/html/example.html"]));
  expect(pages.map((p: { title: string }) => p.title)).toEqual(["観測データの集計方法", "再測定までの期間"]);
  expect(JSON.parse(await run(["pages", "fixtures/html/deck.json"]))).toEqual(pages);
});

test("ビューアの出力先がハードリンクでも原稿は残す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-viewer-link-"));
  try {
    const file = join(dir, "slides.html"), output = join(dir, "index.html");
    const source = '<section data-slide id="one"><p>Original</p></section>';
    writeFileSync(file, source);
    linkSync(file, output);
    await run(["html", file, "--out", dir, "--copyright", "© Example"]);
    expect(readFileSync(file, "utf8")).toBe(source);
    expect(readFileSync(output, "utf8")).not.toBe(source);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20000);
