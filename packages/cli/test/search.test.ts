import { documentSource } from "@kumu/docs-core/frontmatter";
import { afterEach, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { main } from "../src/cli.ts";
import { createCatalog } from "../src/search/catalog.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const page = (title: string) => `<section data-slide id="s"><h1>${title}</h1></section>`;
function folder() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), ".kumu-search-")));
  dirs.push(root);
  const home = join(root, ".kumu"), indexFile = join(home, "search-index.sqlite");
  const write = (name: string, value: unknown) => {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof value === "string" ? value : value && typeof value === "object" && "kind" in value && value.kind === "document" ? documentSource(value) : JSON.stringify(value));
  };
  const run = (...args: string[]) => {
    const p = spawnSync(process.execPath, [join(import.meta.dir, "../src/cli.ts"), ...args], {
      cwd: root, env: { ...process.env, KUMU_HOME: home, KUMU_ROOT_DIR: "work" }, encoding: "utf8",
    });
    expect(p.status, p.stderr || p.stdout).toBe(0);
    return JSON.parse(p.stdout);
  };
  return { root, indexFile, write, run };
}
const report = (text: string, extra = {}) => documentSource({ apiVersion: "docs/v1", kind: "document", name: "文書", ...extra }, text);

test("索引は 1 ファイル。親子の重複・似た名前・記号・リンクを区別し、削除と再構築を指定範囲に限る", () => {
  const { root, indexFile, write, run } = folder();
  const sub = "work/a_%", flags = ["--root-dir", sub];
  write(sub + "/p.html", page("東京"));
  write("work/a_%more/p.html", page("東京"));
  write("work/abc/p.html", page("東京"));
  write("work/.hidden/p.html", page("東京"));
  write("work/node_modules/p.html", page("東京"));
  write("work/unrelated.json", { title: "東京" });
  symlinkSync("../abc", join(root, sub, "link"), "dir");
  expect(run("index", "--status")).toMatchObject({ indexFile, files: 0 });
  expect(existsSync(indexFile)).toBe(false);
  expect(run("index")).toMatchObject({ rootDir: join(root, "work"), indexFile, files: 3, added: 3 });
  expect(run("index", ...flags)).toMatchObject({ indexFile, files: 1, unchanged: 1 });
  expect(run(...flags, "index", "--status").files).toBe(1);
  expect(run("search", "東京", ...flags).matches).toHaveLength(1);
  write(sub + "/p.html", page("京都"));
  expect(run("index", ...flags)).toMatchObject({ files: 1, updated: 1 });
  expect(run("search", "東京").matches).toHaveLength(2);
  expect(run("index", "--rebuild", ...flags)).toMatchObject({ files: 1, updated: 1 });
  expect(run("index", "--remove", ...flags)).toMatchObject({ files: 0, deleted: 1 });
  expect(run("index", "--status").files).toBe(2);
  expect(run("search", "京都").matches).toHaveLength(1);
  rmSync(join(root, sub), { recursive: true });
  expect(run("index")).toMatchObject({ files: 2, deleted: 1 });
  const db = new DatabaseSync(indexFile, { readOnly: true });
  try { expect(db.prepare("SELECT count(*) AS n FROM terms").get()?.n).toBe(4); }
  finally { db.close(); }
}, 15000);

test("分割原稿は一部だけを索引に残さず、修正後に再び検索できる", () => {
  const { write, run } = folder();
  write("work/doc.md", report("調査結果", { body: ["sub/body.md"] }));
  write("work/sub/body.md", "調査詳細");
  expect(run("search", "調査")).toMatchObject({ matches: [], errors: [{ message: expect.stringContaining("Remove body") }] });
  write("work/doc.md", report("調査結果"));
  expect(run("search", "調査").matches).toHaveLength(1);
  write("work/doc.md", "調査結果");
  expect(run("search", "調査").matches).toEqual([]);
}, 15000);

test("検索と索引の曖昧な指定、辞書の未知の操作は止める", async () => {
  await expect(main(["search", " "])).rejects.toThrow("query");
  await expect(main(["search", "A", "--kind", "doc"])).rejects.toThrow("docs");
  await expect(main(["search", "A", "--kind", "refs", ".", "--root-dir", "."])).rejects.toThrow("--root-dir");
  await expect(main(["index", "--remove", "--rebuild"])).rejects.toThrow("Choose at most one");
  await expect(main(["dict", "update"])).rejects.toThrow("kumu dict download");
  await expect(main(["live", "deck.json", "--root-dir", "."])).rejects.toThrow("without a file");
});

test("辞書を追加・削除した次の検索で未変更のファイルも再解析する", () => {
  const { root, write } = folder(), home = process.env.KUMU_HOME;
  process.env.KUMU_HOME = join(root, ".kumu");
  try {
    write("p.html", page("前".repeat(220) + "見直した"));
    const search = () => createCatalog().searchMaterials(root, "見直す");
    expect(search().matches).toHaveLength(0);
    const dict = () => ({ dictionary: "test", tokenize: (s: string) => s.replace("見直した", "見直す"), findForm: (s: string) => s.indexOf("見直した") });
    const catalog = createCatalog(dict);
    expect(catalog.searchMaterials(root, "見直す").matches[0]!.snippet).toContain("見直した");
    expect(catalog.syncIndex(root).unchanged).toBe(1);
    expect(search().matches).toHaveLength(0);
  } finally { process.env.KUMU_HOME = home; }
});

test("辞書があっても 1 語が別の欄にまたがらず、URL は文字通りに照合する", () => {
  const { root, write } = folder();
  const tokenize = (s: string) => " " + s.replaceAll("東京本社", "東京 本社").replaceAll("見直した", "見直す").trim().replace(/\s+/g, " ") + " ";
  const catalog = createCatalog(() => ({ dictionary: "test", tokenize, findForm: (s) => s.indexOf("見直した") }));
  const search = (query: string) => catalog.searchMaterials(root, query);
  write("p.html", '<section data-slide id="p"><table><tr><td>東京</td><td>本社</td></tr></table></section>');
  write("refs.json", { apiVersion: "refs/v1", kind: "refs", sources: {
    S: { title: "東京", note: "本社" }, U: { title: "資料", location: "https://example.com/見直した" },
  } });
  const joined = search("東京本社");
  expect(joined.matches).toEqual([]);
  expect(joined.references().sources).toEqual([]);
  const separate = search("東京 本社");
  expect(separate.matches).toMatchObject([{ kind: "slides" }]);
  expect(separate.references().sources).toHaveLength(1);
  expect(search("https://example.com/見直す").references().sources).toHaveLength(0);
  expect(search("https://example.com/見直した").references().sources).toHaveLength(1);
});

test("辞書の検証に失敗したらファイルを置き換えない", async () => {
  const { root, write } = folder(), home = process.env.KUMU_HOME;
  process.env.KUMU_HOME = root;
  const request = spyOn(globalThis, "fetch").mockResolvedValue(new Response("bad dictionary"));
  try {
    const path = "dictionaries/lindera-ipadic-7.4.0.zip";
    write(path, "previous");
    await expect(main(["dictionary", "download"])).rejects.toThrow("Unknown command");
    await expect(main(["dict", "download"])).rejects.toThrow("SHA-256");
    expect(readFileSync(join(root, path), "utf8")).toBe("previous");
  } finally { request.mockRestore(); process.env.KUMU_HOME = home; }
});

test("文書の検索では図表の題に表示用の番号や言語を補わない", () => {
  const { write, run } = folder();
  write("work/doc.md", report("Table: First\n| a | b |\n|---|---|\n| x | y |\n\nTable: Second\n| a | b |\n|---|---|\n| x | y |\n\n![Photo](test.png)\n", { lang: "en" }));
  expect(run("search", "Second").matches[0].snippet).toStartWith("Second");
  expect(run("search", "Photo").matches[0].snippet).toBe("Photo");
  expect(run("search", "1").matches).toEqual([]);
});

test("文字数が変わる正規化の後も原文の一致箇所を抜粋する", () => {
  const { write, run } = folder();
  write("work/p.html", page("㍿".repeat(180) + "表示位置" + "後".repeat(240)));
  expect(run("search", "表示位置").matches[0].snippet).toContain("表示位置");
});

test("Markdown のリスト、表、引用、コード、段落で一致した原稿の行を返す", () => {
  const { write, run } = folder();
  const lines = ["# Heading", "", "- red", "- green", "  yellow", "", "Table: Price", "",
    "| name | cost |", "|---|---|", "| hat | blue |", "", "> one", "> two", "", "```txt", "", "abc", "def", "```", "", "東京", "大阪"];
  write("work/one.md", report(lines.join("\r\n")));
  for (const word of ["green", "yellow", "Price", "blue", "two", "def", "大阪"]) {
    expect(run("search", word).matches[0].line).toBe(lines.findIndex((l) => l.includes(word)) + 6);
  }
});

test("初めての索引更新が失敗しても状態を読み取れ、次回は同期できる", async () => {
  const { root, write, run } = folder(), home = process.env.KUMU_HOME;
  process.env.KUMU_HOME = join(root, ".kumu");
  try {
    write("work/p.json", { apiVersion: "canvas/v1", kind: "canvas", nodes: [] });
    await expect(main(["search", "巻末", "--kind", "refs", join(root, "work/p.json")])).rejects.toThrow("not a ledger");
    expect(run("index", "--status").files).toBe(0);
    expect(run("index").added).toBe(1);
    expect(run("index", "--status").files).toBe(1);
  } finally { process.env.KUMU_HOME = home; }
});

test("解決できなくなった出典のパスを含む台帳も検索できる", () => {
  const { root, write, run } = folder(), home = process.env.KUMU_HOME;
  process.env.KUMU_HOME = join(root, ".kumu");
  try {
    write("work/p.html", page("巻末"));
    write("work/old", "file");
    write("work/refs.json", { apiVersion: "refs/v1", kind: "refs", sources: { S1: { title: "資料", location: join(root, "work/old/data.csv") } } });
    expect(run("search", "巻末").matches).toHaveLength(1);
    expect(run("search", "資料").sources).toHaveLength(1);
    expect(createCatalog().searchLedgers("資料", [join(root, "work")]).sources).toHaveLength(1);
  } finally { process.env.KUMU_HOME = home; }
});

test("インラインリンクの URL と表示文をそれぞれ元の位置で検索できる", () => {
  const { write, run } = folder();
  const url = "https://example.com/report?x=1&y=2";
  const text = `[前](https://example.com/first)[証拠](${url})後`;
  write("work/body.md", report("# 報告\n\n" + text));
  const { matches } = run("search", url);
  expect(matches).toMatchObject([{ line: 8 }]);
  for (const match of matches) expect(match.snippet).toContain(url);
  expect(run("search", "前証拠後").matches).toHaveLength(1);
});

test("題名の記法は形式と役割で決まり、表紙と部品の文字列はそのまま保つ", () => {
  const { write, run } = folder();
  const title = "月次**売上**報告";
  const doc = { apiVersion: "docs/v1", kind: "document", name: "報告" };
  write("work/doc.md", { ...doc, title, subtitle: "年間[集計](https://example.com/results)速報" });
  write("work/cover.md", { ...doc, cover: { lines: [title] } });
  write("work/board.json", { apiVersion: "canvas/v1", kind: "canvas", name: "図", groups: [{ id: "g", title }],
    nodes: [{ type: "card", title, badge: { text: "A<br>B" } }], edges: [{ label: "先**行**調査" }] });
  expect(run("search", "月次売上報告").matches.map((m: { pointer: string }) => m.pointer)).toEqual(["/groups/0/title", "/title"]);
  expect(run("search", title).matches.map((m: { pointer: string }) => m.pointer)).toEqual(["/nodes/0/title", "/cover/lines/0"]);
  expect(run("search", "年間集計速報 https://example.com/results").matches).toMatchObject([{ pointer: "/subtitle" }]);
  expect(run("search", "先行調査 A<br>B").matches).toMatchObject([{ kind: "canvas" }]);
});

test("区切りの後のオプション名やヘルプ指定は検索語になる", () => {
  const { write, run } = folder();
  write("work/p.html", page("kumu skills --dry-run --help -h"));
  for (const query of ["--dry-run", "--help", "-h", "--"]) {
    expect(run("search", "--kind", "slides", "--", query)).toMatchObject({ query, matches: [{ kind: "slides" }] });
  }
});

test("台帳だけの同期でも同じファイルの旧表記を消し、別の台帳は残す", () => {
  const { root, write } = folder(), work = join(root, "work"), catalog = createCatalog();
  const old = join(work, "Refs.json"), current = join(work, "refs.json");
  const ledger = (title: string) => ({ apiVersion: "refs/v1", kind: "refs", sources: { S: { title } } });
  write("work/Refs.json", ledger("更新前"));
  write("work/other.json", ledger("対象外"));
  expect(catalog.syncIndex(work).files).toBe(2);
  renameSync(old, current);
  const alias = existsSync(old);
  if (!alias) write("work/Refs.json", ledger("別の台帳"));
  write("work/refs.json", ledger("更新後"));
  expect(catalog.searchLedgers("更新後", [current]).sources).toHaveLength(1);
  expect(catalog.indexStatus(work).files).toBe(alias ? 2 : 3);
  expect(catalog.syncIndex(work).deleted).toBe(0);
});

test("Docs の記法を段落・引用・リスト項目ごとに解釈し、一致した元の行を返す", () => {
  const { write, run } = folder();
  const lines = ["# The \`<br>\` tag", "月次**売上<br>金額**報告", "", "今期**予算", "集計**結果", "",
    "> 概要**引用", "> 箇所**確認", "", "- 検証**手順", "  最終**段階 [資料](https://example.com/last)"];
  write("work/one.md", report(lines.join("\n")));
  for (const [i, text] of [[1, "<br>"], [2, "月次売上 金額報告"], [4, "今期予算集計"], [5, "集計結果"],
    [8, "箇所確認"], [11, "最終段階"], [11, "https://example.com/last"]] as const)
    expect(run("search", text).matches, text).toMatchObject([{ line: i + 5 }]);
});

test("台帳の記法が書かれた Markdown のエラーも Docs に報告する", () => {
  const { root, write, run } = folder();
  write("work/bad.md", report("refs/v1 <!-- open"));
  expect(run("search", "手順", "--kind", "docs").errors).toMatchObject([{ kind: "docs", file: join(root, "work/bad.md") }]);
});

test("ラベル直後で改行したリンクは URL が書かれた行と表示文の先頭を区別する", () => {
  const { write, run } = folder();
  write("work/body.md", report("[資料\n](https://example.com/foo)本文"));
  expect(run("search", "example.com/foo").matches[0].line).toBe(7);
  expect(run("search", "資料本文").matches[0].line).toBe(6);
  write("work/body.md", report("[資料](https://example.com/\n報告\n詳細)後続"));
  for (const [word, line] of [["https", 1], ["報告", 2], ["詳細", 3], ["後続", 3], ["資料後続", 1]] as const)
    expect(run("search", word).matches[0].line, word).toBe(line + 5);
});

test("明示した台帳の読み取りエラーを残し、本文と台帳の読み方を区別する", () => {
  const { write, root } = folder();
  const work = join(root, "work"), catalog = createCatalog(), explicit = (file: string) => catalog.searchLedgers("検索語", [join(work, file)]);
  write("work/deck.json", '{"apiVersion":"slides/v1",');
  write("work/body.md", { apiVersion: "refs/v1", kind: "refs", sources: { S: { title: "検索語" } } });
  expect(explicit("deck.json").unreadable).toHaveLength(1);
  expect(explicit("body.md").sources).toHaveLength(1);
  expect(catalog.searchMaterials(work, "検索語", "docs").matches).toHaveLength(0);
  expect(explicit("body.md").sources).toHaveLength(1);
});

test("文書の front matter と本文を同じ原稿として検索し、本文の行番号と台帳の使用先を返す", () => {
  const { root, write, run } = folder();
  write("work/report.md", "---\napiVersion: \"docs\\/v1\"\nkind: document\nname: 月次報告\nrefs: refs.json\n---\n# 要旨\n<!-- facts: F -->\n東京支店");
  write("work/refs.json", { apiVersion: "refs/v1", kind: "refs", sources: {}, facts: { F: { claim: "調査結果", category: "hypothesis" } } });
  write("work/notes.md", "---\ntitle: 月次報告\n---\n東京支店");
  write("work/plain.md", "---\n[Link](docs/v1)\n東京支店");
  expect(run("search", "東京支店").errors).toEqual([]);
  const file = join(root, "work/report.md");
  expect(run("search", "東京支店").matches).toMatchObject([{ file, line: 9, uses: [{ file }] }]);
  expect(run("search", "月次報告").matches).toMatchObject([{ file, pointer: "/name" }]);
  expect(run("search", "調査結果").facts).toMatchObject([{ id: "F", uses: [{ file }] }]);
  write("work/slides.html", '\uFEFF<meta name="kumu-refs" content="refs.json"><section data-slide id="a"></section><section data-slide id="b" data-facts="F"></section>');
  expect(run("search", "調査結果").facts).toMatchObject([{ id: "F", uses: [{ file }, { file: join(root, "work/slides.html"), page: 2 }] }]);
});
