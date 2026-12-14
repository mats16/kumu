import { afterEach, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { compileDeck } from "@kumu/slides-core/compile-deck";
import type { SceneNode } from "@kumu/core/scene";
import { main } from "../src/cli.ts";
import { createCatalog } from "../src/search/catalog.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const page = (title: string) => ({ apiVersion: "slides/v1", kind: "page", type: "cover", title });
function folder() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), ".kumu-search-")));
  dirs.push(root);
  const home = join(root, ".kumu"), indexFile = join(home, "search-index.sqlite");
  const write = (name: string, value: unknown) => {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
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

test("索引は 1 ファイル。親子の重複・似た名前・記号・リンクを区別し、削除と再構築を指定範囲に限る", () => {
  const { root, indexFile, write, run } = folder();
  const sub = "work/a_%", flags = ["--root-dir", sub];
  write(sub + "/p.json", page("東京"));
  write("work/a_%more/p.json", page("東京"));
  write("work/abc/p.json", page("東京"));
  write("work/.hidden/p.json", page("東京"));
  write("work/node_modules/p.json", page("東京"));
  write("work/unrelated.json", { title: "東京" });
  symlinkSync("../abc", join(root, sub, "link"), "dir");
  expect(run("index", "--status")).toMatchObject({ indexFile, files: 0 });
  expect(existsSync(indexFile)).toBe(false);
  expect(run("index")).toMatchObject({ rootDir: join(root, "work"), indexFile, files: 3, added: 3 });
  expect(run("index", ...flags)).toMatchObject({ indexFile, files: 1, unchanged: 1 });
  expect(run(...flags, "index", "--status").files).toBe(1);
  expect(run("search", "東京", ...flags).matches).toHaveLength(1);
  write(sub + "/p.json", page("京都"));
  expect(run("index", ...flags)).toMatchObject({ files: 1, updated: 1 });
  expect(run("search", "東京").matches).toHaveLength(2);
  expect(run("index", "--rebuild", ...flags)).toMatchObject({ files: 1, updated: 1 });
  expect(run("index", "--remove", ...flags)).toMatchObject({ files: 0, deleted: 1 });
  expect(run("index", "--status").files).toBe(2);
  expect(run("search", "京都").matches).toHaveLength(1);
  rmSync(join(root, sub), { recursive: true });
  expect(run("index")).toMatchObject({ files: 2, deleted: 1 });
  const db = new DatabaseSync(indexFile, { readOnly: true });
  try { expect(db.prepare("SELECT count(*) AS n FROM terms").get()?.n).toBe(2); }
  finally { db.close(); }
}, 15000);

test("横断検索は入れ子のページ番号・出典と事実・Markdown の行・Canvas を返し、本文以外の設定を探さない", () => {
  const { root, write, run } = folder();
  const dir = join(root, "work");
  const deck = { apiVersion: "slides/v1", kind: "deck", name: "資料" };
  write("work/deck.json", { ...deck, pages: ["a.json", "sub/deck.json"] });
  write("work/a.json", { ...page("表紙"), authorNotes: "東京", remote: { name: "東京" } });
  write("work/sub/deck.json", { ...deck, refs: "refs.json", pages: ["p.json"] });
  write("work/sub/p.json", { ...page("Ｕｎｉｔｙ の東京拠点"), factIds: ["F1"] });
  write("work/sub/refs.json", { apiVersion: "refs/v1", kind: "refs", sources: { S1: { title: "東京" } },
    facts: { F1: { claim: "東京で使える", category: "availability", basis: { refs: ["S1"] } } } });
  write("work/board.json", { apiVersion: "canvas/v1", kind: "canvas", nodes: [{ type: "card", title: "東京" }] });
  write("work/doc.json", { apiVersion: "docs/v1", kind: "document", cover: { lines: ["分析報告書"] }, body: ["file.md"], refs: "sub/refs.json" });
  write("work/file.md", "# 冒頭\n<!-- facts: F1 -->\n**東京** から。\n");
  write("work/unrelated.md", "東京");
  write("work/broken.json", '{"apiVersion":"slides/v1",');
  const { matches, sources, facts, dictionary, errors } = run("search", "東京");
  expect(dictionary).toBeNull();
  expect(errors).toMatchObject([{ file: join(dir, "broken.json") }]);
  expect(matches).toHaveLength(3);
  expect(matches[0]).toMatchObject({ kind: "canvas", pointer: "/nodes/0/title" });
  expect(matches[1]).toMatchObject({ kind: "docs", line: 3, snippet: "東京 から。", uses: [{ file: join(dir, "doc.json") }] });
  expect(matches[2]).toMatchObject({ kind: "slides", uses: [{ file: join(dir, "deck.json"), page: 2 }, { file: join(dir, "sub/deck.json"), page: 1 }] });
  expect(sources[0].records[0].id).toBe("S1");
  expect(facts[0]).toMatchObject({ id: "F1", uses: [matches[2].uses[0], matches[1].uses[0], matches[2].uses[1]] });
  expect(run("search", "使える").facts).toEqual(facts);
  expect(run("search", "分析報告書").matches[0].pointer).toBe("/cover/lines/0");
  expect(run("search", "unity 京", "--kind", "slides").matches).toEqual([matches[2]]);
  expect(run("search", "unity 大阪").matches).toEqual([]);
  expect(run("search", '") OR *').matches).toEqual([]);
});

test("Docs と Canvas の検索は別のデッキの参照上限に影響されない", () => {
  const { root, write, run } = folder();
  write("work/doc.json", { apiVersion: "docs/v1", kind: "document", body: ["body.md"], refs: "refs.json" });
  write("work/body.md", "<!-- facts: F1 -->\n東京の報告");
  write("work/refs.json", { apiVersion: "refs/v1", kind: "refs", sources: {},
    facts: { F1: { claim: "東京の見込み", category: "hypothesis" } } });
  write("work/board.json", { apiVersion: "canvas/v1", kind: "canvas", name: "東京の構成図", description: "物流経路", nodes: [] });
  let child = "page.json";
  write("work/" + child, page("表紙"));
  for (let i = 0; i < 5; i++) {
    const file = `deck${i}.json`;
    write("work/" + file, { apiVersion: "slides/v1", kind: "deck", name: "別資料", pages: Array(10).fill(child) });
    child = file;
  }
  const doc = { kind: "docs", uses: [{ file: join(root, "work/doc.json") }] };
  const canvas = { kind: "canvas", uses: [{ file: join(root, "work/board.json") }] };
  expect(run("search", "東京", "--kind", "docs").matches).toMatchObject([doc]);
  expect(run("search", "東京", "--kind", "canvas").matches).toMatchObject([canvas]);
  expect(run("search", "物流経路", "--kind", "canvas").matches).toMatchObject([canvas]);
  const all = run("search", "東京");
  expect(all.matches).toMatchObject([canvas, doc]);
  expect(all.facts).toMatchObject([{ id: "F1", uses: doc.uses }]);
  expect(run("search", "見込み").facts).toEqual(all.facts);
});

test("範囲外の表紙と入れ子のデッキを数えても、検索結果に範囲外の本文やパスを出さない", () => {
  const { root, write, run } = folder();
  const deck = { apiVersion: "slides/v1", kind: "deck", name: "提案" };
  write("work/cover.json", page("社外秘 表紙"));
  write("work/part.json", { ...deck, pages: ["cover.json", "cover.json"] });
  write("work/sub/deck.json", { ...deck, pages: ["../cover.json", "../part.json", "p.json"] });
  write("work/sub/p.json", page("社外秘 本文"));
  const flags = ["--root-dir", "work/sub"];
  const last = run("pages", "work/sub/deck.json").at(-1);
  expect(last).toMatchObject({ file: "p.json", page: 4 });
  const expected = [{ file: join(root, "work/sub/deck.json"), page: last.page }];
  for (const args of [flags, [], flags]) {
    const { matches } = run("search", "社外秘", ...args);
    if (args.length) expect(matches).toHaveLength(1);
    expect(matches.find((m: { title: string }) => m.title === "社外秘 本文").uses).toEqual(expected);
  }
});

test("親の文書が参照する Markdown を子の検索で消さず、変更・削除・参照の解除を同期する", () => {
  const { root, write, run } = folder();
  const doc = { apiVersion: "docs/v1", kind: "document", name: "報告", body: ["sub/body.md"] };
  write("work/doc.json", doc);
  write("work/sub/body.md", "調査の結果");
  write("work/sub/unrelated.md", "調査の対象外");
  const flags = ["--root-dir", "work/sub"];
  expect(run("index").files).toBe(2);
  expect(run("search", "調査", ...flags).matches).toMatchObject([{ file: join(root, "work/sub/body.md"), uses: [] }]);
  expect(run("index", "--status").files).toBe(2);
  write("work/sub/body.md", "修正した結果");
  expect(run("index", "--rebuild", ...flags)).toMatchObject({ files: 1, updated: 1, deleted: 0 });
  expect(run("search", "修正").matches[0].uses).toEqual([{ file: join(root, "work/doc.json") }]);
  write("work/doc.json", { ...doc, body: ["sub/unrelated.md"] });
  expect(run("index")).toMatchObject({ files: 2, added: 1, deleted: 1 });
  expect(run("search", "修正", ...flags).matches).toEqual([]);
  rmSync(join(root, "work/sub/unrelated.md"));
  expect(run("index", ...flags)).toMatchObject({ files: 0, deleted: 1 });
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
    write("p.json", page("前".repeat(220) + "見直した"));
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
  write("p.json", { ...page("拠点一覧"), body: [{ type: "table", rows: [["東京", "本社"]] }] });
  write("refs.json", { apiVersion: "refs/v1", kind: "refs", sources: {
    S: { title: "東京", note: "本社" }, U: { title: "資料", location: "https://example.com/見直した" },
  } });
  const joined = search("東京本社");
  expect(joined.matches).toEqual([]);
  expect(joined.references().sources).toEqual([]);
  const separate = search("東京 本社");
  expect(separate.matches).toMatchObject([{ pointer: "/body/0/rows/0/0" }]);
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

test("code の JSON はそのまま検索し、設定の JSON は除外する", () => {
  const { write, run } = folder();
  write("work/p.json", { ...page("例"), body: [{ type: "code", json: { str: "OnlyHere" } }], json: { title: "Hidden" } });
  expect(run("search", "OnlyHere").matches).toMatchObject([{ pointer: "/body/0/json" }]);
  expect(run("search", "Hidden").matches).toEqual([]);
});

test("表紙に書いた登壇者の氏名・役職・会社名をそれぞれの位置で検索できる", () => {
  const { write, run } = folder();
  const speaker = { name: "Yamada", role: "Architect", company: "Acme" };
  write("work/cover.json", { ...page("題"), speaker });
  for (const [key, text] of Object.entries(speaker))
    expect(run("search", text).matches).toMatchObject([{ pointer: `/speaker/${key}` }]);
});

test("書式を持たないテキストのタグでページ全体を落とさない", () => {
  const { write, run } = folder();
  write("work/p.json", { ...page("手順"), kicker: { text: "<b> タグ" }, takeaway: { text: "<code> の例" } });
  const result = run("search", "手順 <b> <code>");
  expect(result.errors).toEqual([]);
  expect(result.matches).toHaveLength(1);
});

test("文書の検索では図表の題に表示用の番号や言語を補わない", () => {
  const { write, run } = folder();
  write("work/doc.json", { apiVersion: "docs/v1", kind: "document", lang: "en", body: ["one.md", "two.md"] });
  write("work/one.md", "Table: First\n| a | b |\n|---|---|\n| x | y |\n");
  write("work/two.md", "Table: Second\n| a | b |\n|---|---|\n| x | y |\n\n![Photo](test.png)\n");
  expect(run("search", "Second").matches[0].snippet).toStartWith("Second");
  expect(run("search", "Photo").matches[0].snippet).toBe("Photo");
  expect(run("search", "1").matches).toEqual([]);
});

test("文字数が変わる正規化の後も原文の一致箇所を抜粋する", () => {
  const { write, run } = folder();
  write("work/p.json", page("㍿".repeat(180) + "表示位置" + "後".repeat(240)));
  expect(run("search", "表示位置").matches[0].snippet).toContain("表示位置");
});

test("Markdown のリスト、表、引用、コード、段落で一致した原稿の行を返す", () => {
  const { write, run } = folder();
  write("work/doc.json", { apiVersion: "docs/v1", kind: "document", body: ["one.md"] });
  const lines = ["# Heading", "", "- red", "- green", "  yellow", "", "Table: Price", "",
    "| name | cost |", "|---|---|", "| hat | blue |", "", "> one", "> two", "", "```txt", "", "abc", "def", "```", "", "東京", "大阪"];
  write("work/one.md", lines.join("\r\n"));
  for (const word of ["green", "yellow", "Price", "blue", "two", "def", "大阪"]) {
    expect(run("search", word).matches[0].line).toBe(lines.findIndex((l) => l.includes(word)) + 1);
  }
});

test("除外フォルダの参照は入れ子の枚数だけ数え、本文を保存しない", () => {
  const { write, run, root } = folder();
  const deck = { apiVersion: "slides/v1", kind: "deck", name: "資料" };
  write("work/deck.json", { ...deck, pages: [".shared/deck.json", "link.json", "last.json"] });
  write("work/.shared/deck.json", { ...deck, pages: ["a.json", "a.json"] });
  write("work/.shared/a.json", page("非表示"));
  write("work/last.json", page("巻末"));
  symlinkSync(".shared/deck.json", join(root, "work/link.json"));
  expect(run("search", "巻末").matches[0].uses[0].page).toBe(5);
  expect(run("search", "非表示").matches).toEqual([]);
  expect(run("index", "--status").files).toBe(2);
});

test("初めての索引更新が失敗しても状態を読み取れ、次回は同期できる", async () => {
  const { root, write, run } = folder(), home = process.env.KUMU_HOME;
  process.env.KUMU_HOME = join(root, ".kumu");
  try {
    write("work/p.json", page("巻末"));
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
    write("work/p.json", page("巻末"));
    write("work/old", "file");
    write("work/refs.json", { apiVersion: "refs/v1", kind: "refs", sources: { S1: { title: "資料", location: join(root, "work/old/data.csv") } } });
    expect(run("search", "巻末").matches).toHaveLength(1);
    expect(run("search", "資料").sources).toHaveLength(1);
    expect(createCatalog().searchLedgers("資料", [join(root, "work")]).sources).toHaveLength(1);
  } finally { process.env.KUMU_HOME = home; }
});

test("領域名が設定キーと同じでも本文を検索し、棒グラフのしきい値は記法を外さない", () => {
  const { write, run } = folder();
  const areas = Object.fromEntries(["background", "theme", "json", "remote", "authorNotes"].map((name) =>
    [name, [{ type: "text", text: "本文" + name }]]));
  write("work/p.json", { ...page("原稿"), areas, background: { text: "設定値" } });
  write("work/board.json", { apiVersion: "canvas/v1", kind: "canvas", nodes: [{ type: "bars", threshold: { label: "A<br>B" } }] });
  expect(run("search", "本文theme 本文background 本文json 本文remote 本文authorNotes").matches).toHaveLength(1);
  expect(run("search", "設定値").matches).toHaveLength(0);
  expect(run("search", "A<br>B").matches).toHaveLength(1);
});

test("参照名の大小文字と Unicode の違いはファイルシステムに従い、改名後も再解決する", () => {
  const { root, write, run } = folder(), work = join(root, "work");
  write("work/deck.json", { apiVersion: "slides/v1", kind: "deck", name: "提案", pages: ["COVER.json"] });
  write("work/cover.json", page("東京"));
  write("work/doc.json", { apiVersion: "docs/v1", kind: "document", body: ["BODY.md"], refs: "データ.json" });
  write("work/body.md", "<!-- facts: F1 -->\n東京");
  write("work/" + "データ.json".normalize("NFD"), { apiVersion: "refs/v1", kind: "refs", sources: {},
    facts: { F1: { claim: "東京の資料", category: "hypothesis" } } });
  const insensitive = existsSync(join(work, "COVER.json"));
  const check = (body: boolean) => {
    const { matches, facts } = run("search", "東京");
    expect(matches.find((x: { kind: string }) => x.kind === "slides").uses).toHaveLength(insensitive ? 1 : 0);
    expect(matches.filter((x: { kind: string }) => x.kind === "docs")).toHaveLength(body ? 1 : 0);
    expect(facts[0].uses).toHaveLength(body && existsSync(join(work, "データ.json")) ? 1 : 0);
  };
  check(insensitive);
  renameSync(join(work, "body.md"), join(work, "BODY.MD"));
  check(insensitive);
  if (insensitive) expect(run("index").unchanged).toBe(5);
  renameSync(join(work, "BODY.MD"), join(work, "BODY.md"));
  check(true);
  expect(run("index").updated).toBe(0);
});

test("範囲外のデッキが範囲内のページと台帳を参照するとき、事実だけの一致でも利用箇所を返す", () => {
  const { root, write, run } = folder();
  const deck = { apiVersion: "slides/v1", kind: "deck", name: "資料" };
  write("work/deck.json", { ...deck, pages: ["../outer.json"] });
  write("outer.json", { ...deck, pages: ["work/p.json"], refs: "work/refs.json" });
  write("work/p.json", { ...page("東京"), factIds: ["F1"] });
  write("work/refs.json", { apiVersion: "refs/v1", kind: "refs", sources: {},
    facts: { F1: { claim: "東京の見込み", category: "hypothesis" } } });
  const uses = [{ file: join(root, "work/deck.json"), page: 1 }];
  expect(run("search", "見込み").facts[0].uses).toEqual(uses);
  expect(run("search", "東京").facts[0].uses).toEqual(uses);
  write("outer.json", { ...deck, pages: ["work/p.json"] });
  expect(run("search", "見込み").facts[0].uses).toEqual([]);
  expect(run("index", "--status").files).toBe(3);
});

test("インラインリンクの URL と表示文をそれぞれ元の位置で検索できる", () => {
  const { write, run } = folder();
  const url = "https://example.com/report?x=1&y=2";
  const text = `[前](https://example.com/first)[証拠](${url})後`;
  write("work/p.json", { ...page("東京"), citation: text });
  write("work/doc.json", { apiVersion: "docs/v1", kind: "document", body: ["body.md"] });
  write("work/body.md", "# 報告\n\n" + text);
  const { matches } = run("search", url);
  expect(matches).toMatchObject([{ line: 3 }, { pointer: "/citation" }]);
  for (const match of matches) expect(match.snippet).toContain(url);
  expect(run("search", "前証拠後").matches).toHaveLength(2);
});

test("範囲外と隠しファイルの spotlight は元ページの本文と事実だけを範囲内で紐付ける", () => {
  const { root, write, run } = folder();
  const slide = { apiVersion: "slides/v1", kind: "page" };
  write("work/deck.json", { ...slide, kind: "deck", name: "報告", refs: "refs.json", pages: ["../spot.json", ".spot.json"] });
  write("work/refs.json", { apiVersion: "refs/v1", kind: "refs", sources: {}, facts: { F1: { claim: "仮説", category: "hypothesis" } } });
  write("work/base.json", { ...slide, title: "元ページ", body: [{ type: "tag", id: "x", text: "結果" }], factIds: ["F1"] });
  const spot = { ...slide, type: "spotlight", focus: ["x"], text: "範囲外の注釈" };
  write("spot.json", { ...spot, base: "work/base.json" });
  write("work/.spot.json", { ...spot, base: "base.json" });
  const uses = [1, 2].map((page) => ({ file: join(root, "work/deck.json"), page }));
  expect(run("search", "元ページ").matches[0].uses).toEqual(uses);
  expect(run("search", "仮説").facts[0].uses).toEqual(uses);
  expect(run("search", "範囲外の注釈").matches).toEqual([]);
  write("spot.json", { ...spot, base: "other.json" });
  expect(run("search", "仮説").facts[0].uses).toEqual(uses.slice(1));
  expect(run("index", "--status").files).toBe(3);
});

test("題名の記法は形式と役割で決まり、表紙と部品の文字列はそのまま保つ", () => {
  const { write, run } = folder();
  const title = "月次**売上**報告";
  const doc = { apiVersion: "docs/v1", kind: "document", name: "報告", body: ["body.md"] };
  write("work/doc.json", { ...doc, title, subtitle: "年間[集計](https://example.com/results)速報" });
  write("work/body.md", "本文");
  write("work/cover.json", { ...doc, cover: { lines: [title] } });
  write("work/page.json", page(title));
  write("work/board.json", { apiVersion: "canvas/v1", kind: "canvas", name: "図", groups: [{ id: "g", title }],
    nodes: [{ type: "card", title, badge: { text: "A<br>B" } }], edges: [{ label: "先**行**調査" }] });
  expect(run("search", "月次売上報告").matches.map((m: { pointer: string }) => m.pointer)).toEqual(["/groups/0/title", "/title"]);
  expect(run("search", title).matches.map((m: { pointer: string }) => m.pointer)).toEqual(["/nodes/0/title", "/cover/lines/0", "/title"]);
  expect(run("search", "年間集計速報 https://example.com/results").matches).toMatchObject([{ pointer: "/subtitle" }]);
  expect(run("search", "先行調査 A<br>B").matches).toMatchObject([{ kind: "canvas" }]);
});

test("区切りの後のオプション名やヘルプ指定は検索語になる", () => {
  const { write, run } = folder();
  write("work/p.json", page("kumu skills --dry-run --help -h"));
  for (const query of ["--dry-run", "--help", "-h", "--"]) {
    expect(run("search", "--kind", "slides", "--", query)).toMatchObject({ query, matches: [{ pointer: "/title" }] });
  }
});

test("カード項目の検索は Slides が組んだ本文と一致し、Canvas では行間を変えても記法を読む", async () => {
  const { write, run, root } = folder();
  const raw = "C:\\*.csv", inline = "C:*.csv";
  const card = { type: "card", items: [{ title: "ファイル", text: raw }] };
  const fixed = { ...card, itemPitch: 0.9 };
  const texts = (nodes: readonly SceneNode[]): string[] => nodes.flatMap((n) =>
    n.kind === "group" ? texts(n.children) : n.kind === "text" ? n.paragraphs.map((p) => p.runs.map((r) => r.text).join("")) : []);
  for (const [file, item, expected] of [["fixed", fixed, raw], ["flow", card, inline], ["marked", { ...fixed, num: 1 }, inline]] as const) {
    const source = { apiVersion: "slides/v1", kind: "page", title: "原稿", body: [{ type: "stack", items: [item] }] };
    write("work/" + file + ".json", source);
    const { scene, diagnostics } = await compileDeck(source, { copyright: "© Example", logWarnings: false });
    expect(diagnostics).toEqual([]);
    expect(texts(scene!.pages[0]!.nodes)).toContain(expected);
  }
  write("work/element.json", { apiVersion: "slides/v1", kind: "element", ...fixed });
  write("work/area.json", { ...page("原稿"), areas: { left: [fixed] } });
  write("work/board.json", { apiVersion: "canvas/v1", kind: "canvas", name: "図", nodes: [{ id: "a", ...fixed }] });
  const hit = (file: string, pointer: string, snippet: string) => ({ file: join(root, "work", file + ".json"), pointer, snippet });
  const nested = "/body/0/items/0/items/0/text";
  expect(run("search", raw).matches).toMatchObject([
    hit("area", "/areas/left/0/items/0/text", raw), hit("element", "/items/0/text", raw), hit("fixed", nested, raw),
  ]);
  expect(run("search", inline).matches).toMatchObject([
    hit("board", "/nodes/0/items/0/text", inline), hit("flow", nested, inline), hit("marked", nested, inline),
  ]);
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

test("子だけの同期は親が指定した本文の表記を現在のファイル名に照らす", () => {
  const { root, run, write } = folder();
  const sub = join(root, "work/sub"), body = join(sub, "body.md");
  const doc = { apiVersion: "docs/v1", kind: "document", body: ["sub/body.md"] };
  write("work/a.json", doc);
  write("work/b.json", doc);
  write("work/sub/body.md", "改名前");
  expect(run("index").files).toBe(3);
  renameSync(body, join(sub, "BODY.MD"));
  write("work/sub/BODY.MD", "改名後");
  const expected = existsSync(body) ? [{ file: join(sub, "BODY.MD"), uses: [] }] : [];
  expect(run("search", "改名後", "--root-dir", sub).matches).toMatchObject(expected);
  if (!existsSync(body)) {
    write("work/sub/body.md", "別のファイル");
    expect(run("search", "改名後", "--root-dir", sub).matches).toEqual([]);
  }
  const moved = join(root, "work/SUB");
  renameSync(sub, moved);
  if (existsSync(body)) expect(run("index", "--status", "--root-dir", moved).files).toBe(1);
  expect(run("index", "--rebuild", "--root-dir", moved).files).toBe(existsSync(body) ? 1 : 0);
  expect(run("search", "改名後", "--root-dir", moved).matches).toHaveLength(existsSync(body) ? 1 : 0);
  if (existsSync(body)) {
    expect(run("index", "--status").files).toBe(3);
    expect(run("index", "--remove", "--root-dir", moved).deleted).toBe(1);
    expect(run("index", "--status").files).toBe(2);
  } else expect(run("index", "--status").files).toBe(3);
});

test("Docs の記法を段落・引用・リスト項目ごとに解釈し、一致した元の行を返す", () => {
  const { write, run } = folder();
  write("work/doc.json", { apiVersion: "docs/v1", kind: "document", body: ["one.md"] });
  const lines = ["# The \`<br>\` tag", "月次**売上<br>金額**報告", "", "今期**予算", "集計**結果", "",
    "> 概要**引用", "> 箇所**確認", "", "- 検証**手順", "  最終**段階 [資料](https://example.com/last)"];
  write("work/one.md", lines.join("\n"));
  for (const [i, text] of [[1, "<br>"], [2, "月次売上 金額報告"], [4, "今期予算集計"], [5, "集計結果"],
    [8, "箇所確認"], [11, "最終段階"], [11, "https://example.com/last"]] as const)
    expect(run("search", text).matches, text).toMatchObject([{ line: i }]);
});

test("台帳の記法が書かれた Markdown のエラーも Docs に報告する", () => {
  const { root, write, run } = folder();
  write("work/doc.json", { apiVersion: "docs/v1", kind: "document", body: ["bad.md"] });
  write("work/bad.md", "refs/v1 <!-- open");
  expect(run("search", "手順", "--kind", "docs").errors).toMatchObject([{ kind: "docs", file: join(root, "work/bad.md") }]);
});

test("ラベル直後で改行したリンクは URL が書かれた行と表示文の先頭を区別する", () => {
  const { write, run } = folder();
  write("work/doc.json", { apiVersion: "docs/v1", kind: "document", body: ["body.md"] });
  write("work/body.md", "[資料\n](https://example.com/foo)本文");
  expect(run("search", "example.com/foo").matches[0].line).toBe(2);
  expect(run("search", "資料本文").matches[0].line).toBe(1);
  write("work/body.md", "[資料](https://example.com/\n報告\n詳細)後続");
  for (const [word, line] of [["https", 1], ["報告", 2], ["詳細", 3], ["後続", 3], ["資料後続", 1]] as const)
    expect(run("search", word).matches[0].line, word).toBe(line);
});

test("明示した台帳の読み取りエラーを残し、本文と台帳の読み方を区別する", () => {
  const { write, root } = folder();
  const work = join(root, "work"), catalog = createCatalog(), explicit = (file: string) => catalog.searchLedgers("検索語", [join(work, file)]);
  write("work/deck.json", '{"apiVersion":"slides/v1",');
  write("work/doc.json", { apiVersion: "docs/v1", kind: "document", body: ["body.md"] });
  write("work/body.md", { apiVersion: "refs/v1", kind: "refs", sources: { S: { title: "検索語" } } });
  expect(explicit("deck.json").unreadable).toHaveLength(1);
  expect(explicit("body.md").sources).toHaveLength(1);
  expect(catalog.searchMaterials(work, "検索語", "docs").matches).toHaveLength(1);
  expect(explicit("body.md").sources).toHaveLength(1);
});
