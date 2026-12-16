import { documentSource, frontmatter } from "@kumu/docs-core/frontmatter";
// 文書の入口・引数・Google 書き込み前の検証。
import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { main as kumu } from "@kumu/cli";
import { main } from "@kumu/cli/docs";
import { DOCS_COMMANDS, OPTIONS, USAGE } from "@kumu/cli/doc-options";
import { writeRemoteFileId } from "@kumu/cli/remote";
import { nodeFs } from "@kumu/core/fs-node";
import { compileDocument } from "@kumu/docs-core/compile-document";
import { fakeApi } from "./fake.ts";
import { writeDocument } from "./source.ts";
import { bodyHash } from "../src/google.ts";
import { diagramPath } from "../src/mermaid.ts";
import { defaultTheme } from "@kumu/docs-core/theme";
import { color, font, mm, pt } from "../src/write.ts";

const dirs: string[] = [];
const work = () => { const d = mkdtempSync(join(tmpdir(), "kumu-docs-cli-")); dirs.push(d); return d; };
const oldCode = process.exitCode;
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); process.exitCode = oldCode; });
const quiet = async <T>(fn: () => Promise<T>): Promise<[T, string]> => {
  const output: string[] = [], write = process.stdout.write;
  process.stdout.write = ((s: string) => { output.push(s); return true; }) as typeof write;
  try { return [await fn(), output.join("")]; } finally { process.stdout.write = write; }
};

test("Docs のオプション表は USAGE と一致し、コマンドごとの受け付け先を持つ", async () => {
  expect(USAGE).not.toMatch(/[ぁ-んァ-ヶ一-龠]/);
  const listed = [...new Set(USAGE.match(/--[a-z][a-z0-9-]*/g))].filter((k) => k !== "--help");
  expect(listed.sort()).toEqual([...OPTIONS].sort());
  expect(new Set(Object.values(DOCS_COMMANDS).flat())).toEqual(new Set(OPTIONS.filter((k) => k !== "--version")));
  await expect(main(["themes", "--composer", "sharp"])).rejects.toThrow("applies only to slides");
  await expect(main(["themes", "--force"])).rejects.toThrow("themes does not accept it");
  await expect(main(["apply", "doc.md", "--copyright", "--force"])).rejects.toThrow("Missing value for --copyright");
});

test("スキーマ・テーマ・ヘルプは Google と無関係の環境変数を読まない", async () => {
  const old = process.env.KUMU_COMPOSER;
  process.env.KUMU_COMPOSER = "./does-not-exist.ts";
  try {
    const [, schema] = await quiet(() => kumu(["schema", "docs"]));
    expect(JSON.parse(schema).properties).not.toHaveProperty("body");
    expect(JSON.parse(schema).properties.description.type).toBe("string");
    expect((await quiet(() => kumu(["schema", "docs", "--brief"])))[1]).not.toContain("body:");
    expect((await quiet(() => kumu(["themes"])))[1]).toContain("standard");
    const [, renderHelp] = await quiet(() => main(["render", "--help"]));
    expect(renderHelp).toContain("render <doc.md>");
    expect(renderHelp).toMatch(/--assets .*Repeat .*KUMU_ASSETS .*macOS\/Linux.*Windows/);
    expect(renderHelp).toMatch(/--theme-file .*Repeat .*KUMU_DOCS_THEME_FILE .*macOS\/Linux.*Windows/);
    expect((await quiet(() => main(["lint", "--help"])))[1]).toContain("sources in the refs ledger unless marked public: true");
    const [, liveHelp] = await quiet(() => main(["live", "--help"]));
    expect(liveHelp).toContain("scrolling preview with editable file details at /docs");
    expect(liveHelp).toContain("display_language");
    expect(USAGE).not.toMatch(/^ +(?:init|copy-template|configure)\b/m);
  } finally { if (old === undefined) delete process.env.KUMU_COMPOSER; else process.env.KUMU_COMPOSER = old; }
});

test("文書の旧 serve は両方の CLI で live を案内して拒否する", async () => {
  const file = join(work(), "doc.md");
  writeDocument(file, { name: "題" }, "本文");
  expect(USAGE).not.toContain("serve <doc.md>");
  await expect(kumu(["serve", file])).rejects.toThrow("live");
  await expect(main(["serve", file])).rejects.toThrow("live");
});

test("Markdown を文書へ振り分け、旧 JSON と Google API JSON を案内付きで拒否する", async () => {
  const dir = work(), file = join(dir, "doc.md"), api = fakeApi();
  writeDocument(file, { name: "題" }, "本文\n");
  await expect(kumu(["new", "folder", "x", file, "--copyright", "© X"], api.client)).rejects.toThrow("YYYYMMDD_");
  const json = join(dir, "doc.json");
  writeFileSync(json, JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["body.md"] }));
  for (const entry of [main, kumu]) await expect(entry(["apply", json], api.client)).rejects.toThrow("YAML front matter");
  writeFileSync(json, JSON.stringify({ documentId: "id", body: { content: [] } }));
  await expect(kumu(["lint", json], api.client)).rejects.toThrow("--document <file-or-URL>");
  expect(api.calls).toEqual([]);
});

test("不正な図表の幅では既存の本文を書き換える前に止まる", async () => {
  const dir = work(), file = join(dir, "doc.md");
  for (const text of ["表: 比較 {widths: 0 0}\n|a|b|\n|---|---|", "|---|---|", "![図](https://example.com/x.png){width=0}"]) {
    writeDocument(file, { name: "題", remote: { google: { fileId: "id" } } }, text);
    const api = fakeApi();
    await expect(main(["apply", file, "--copyright", "© X"], api.client)).rejects.toThrow(); // remote があるので、ID の誤りではなく原稿の誤りで止まる
    expect(api.calls).toEqual([]);
  }
});

test("copy-template は明示した出力先に原稿一式を写し、上書きせず止まる", async () => {
  const dir = work(), file = join(dir, "tpl.md"), out = join(dir, "out");
  writeDocument(file, { name: "題", original: "https://docs.google.com/document/d/source", skeletonOk: [{ section: "要旨", reason: "理由" }], remote: { google: { fileId: "template-doc" } } }, "<!-- 保つ注記 -->\n# 要旨\n本文\n");
  const source = readFileSync(file, "utf8");
  await expect(kumu(["copy-template", file])).rejects.toThrow("--out");
  await quiet(() => kumu(["copy-template", file, "--out", out]));
  const result = frontmatter(readFileSync(join(out, "doc.md"), "utf8"), "doc.md").data;
  expect(result.name).toBe("<資料名>");
  expect(result.original).toBeUndefined();
  expect(result.skeletonOk).toBeUndefined();
  expect(result.remote).toBeUndefined(); // 写すと、新しい文書の apply がテンプレートの文書を書き換える
  expect(readFileSync(file, "utf8")).toBe(source);
  expect(readFileSync(join(out, "doc.md"), "utf8")).toContain("<!-- 保つ注記 -->");
  await expect(kumu(["copy-template", file, "--out", out])).rejects.toThrow("already exists");
});

test("copy-template は外部の standard テーマが設定されていても原稿だけで複製先を検証する", async () => {
  const dir = work(), base = join(dir, "tpl"), file = join(base, "doc.md"), theme = join(dir, "standard.json"), out = join(dir, "out");
  mkdirSync(base); writeDocument(file, { name: "題" }, "本文\n");
  writeFileSync(theme, JSON.stringify({ apiVersion: "docs/v1", kind: "theme", font: "BIZ UDPGothic" }));
  await quiet(() => kumu(["copy-template", file, "--out", out, "--theme-file", theme]));
  expect(compileDocument(join(out, "doc.md"), { fs: nodeFs(), applyTheme: false }).blocks).toMatchObject([{ kind: "paragraph", runs: [["本文", {}]] }]);
});

test("new が失敗したら作った文書をゴミ箱に移す", async () => {
  const file = join(work(), "doc.md");
  writeDocument(file, { name: "題" }, "本文\n");
  const api = fakeApi({ get: (u) => u.includes("/files?") ? { id: "made" } : u.includes("body(content(endIndex))") ? { body: { content: [] } } : undefined });
  await expect(main(["new", "folder", "20261208_題", file, "--copyright", "© X"], api.client)).rejects.toThrow();
  expect(api.calls.some((c) => c.body?.trashed === true)).toBe(true);
});

test("apply は doc.md の remote.google.fileId の文書を組み、ない・旧形の引数・URL では Google を呼ぶ前に止める", async () => {
  const dir = work(), file = join(dir, "doc.md"), api = fakeApi();
  writeDocument(file, { name: "題" }, "本文\n");
  await expect(main(["apply", file, "--copyright", "© X"], api.client)).rejects.toThrow(`${file} is missing remote.google.fileId. Create a document with kumu-docs new <Drive-folder> <YYYYMMDD_name> ${file}`);
  await expect(main(["apply", "https://docs.google.com/document/d/1AbC/edit", file], api.client)).rejects.toThrow(`Set "remote": {"google": {"fileId": "1AbC"}} in ${file}, remove the ID or URL argument and keep the source path and options.`);
  await expect(kumu(["apply", "1AbC", file], api.client)).rejects.toThrow('"fileId": "1AbC"'); // kumu からも文書へ振り分けて止める
  writeDocument(file, { name: "題", remote: { google: { fileId: "https://docs.google.com/document/d/1AbC/edit" } } }, "本文\n");
  await expect(main(["apply", file], api.client)).rejects.toThrow('Use the ID from the URL for google.fileId: "fileId": "1AbC"');
  writeDocument(file, { name: "題", publish: { google: { fileId: "1AbC" } } }, "本文\n");
  await expect(kumu(["new", "folder", "20261208_題", file], api.client)).rejects.toThrow(/publish.*remote/);
  await expect(kumu(["apply", file], api.client)).rejects.toThrow(/publish.*remote/);
  writeDocument(file, { name: "題", remote: { gogle: { fileId: "1AbC" } } }, "本文\n");
  await expect(main(["apply", file], api.client)).rejects.toThrow("Unknown destination gogle (Did you mean google?");
  expect(api.calls).toEqual([]);
  writeDocument(file, { name: "題", remote: { google: { fileId: "1AbC" } } }, "本文\n");
  await expect(main(["build", file, "--force"], api.client)).rejects.toThrow("Replace kumu-docs build with kumu-docs apply");
  await expect(kumu(["build", file, "--force"], api.client)).rejects.toThrow("Replace kumu build with kumu apply");
  expect(api.calls).toEqual([]);
  expect((await quiet(() => kumu(["apply", file, "--help"])))[1]).toContain("apply [doc.md] [--force]");
  const [, out] = await quiet(() => main(["apply", file, "--copyright", "© X", "--force"], api.client));
  expect(JSON.parse(out)).toMatchObject({ documentId: "1AbC", url: "https://docs.google.com/document/d/1AbC/edit" });
  expect(api.calls[0]!.url).toContain("/documents/1AbC?");
});

test("説明だけの変更はコメントを保ち、原稿や Google の本文が変われば通常の保護を通す", async () => {
  const file = join(work(), "doc.md");
  const write = (description: string, body = "本文") => writeDocument(file, { name: "題", remote: { google: { fileId: "made" } }, description }, body);
  let properties: Record<string, string>, edited = false;
  const api = fakeApi({ before: ({ url, body }) => {
    if (body?.properties) properties = body.properties;
    if (url.includes("fields=properties,description")) return { properties, description: "前の説明" };
    if (url.includes("appProperties")) return { appProperties: { kumu_doc_body: properties.kumu_revision } };
    if (url.includes("/comments?")) return { comments: [{ id: "open" }] };
    if (edited && url.endsWith("?fields=body,revisionId")) return { body: { changed: true }, revisionId: "edit" };
  } });
  const run = (...args: string[]) => quiet(() => kumu(["apply", file, "--copyright", "© X", ...args], api.client));
  write("前の説明");
  await run("--force");
  api.calls.length = 0;
  for (const description of ["概要", ""]) {
    write(description);
    expect(JSON.parse((await run())[1]).requests).toBe(0);
    expect(api.calls.splice(0).filter(c => c.method !== "GET")).toEqual([
      { method: "PATCH", url: expect.stringContaining("/files/made?"), body: { description } },
    ]);
  }
  write("概要", "変更");
  await expect(run()).rejects.toThrow("unresolved comments");
  write("概要");
  edited = true;
  await expect(run()).rejects.toThrow("manual edits since the last build");
  expect(api.calls.every(c => c.method === "GET")).toBe(true);
});

test("公開プロパティの上限で失敗しても本文の指紋を残し、次の apply が手編集と取り違えない", async () => {
  const file = join(work(), "doc.md");
  writeDocument(file, { name: "題", remote: { google: { fileId: "made" } } }, "本文");
  let saved: Record<string, string> = {};
  const api = fakeApi({ before: ({ body, url }) => {
    if (body?.appProperties) saved = body.appProperties;
    if (body?.properties) return new Response("property limit", { status: 403 });
    if (url.includes("appProperties")) return { appProperties: saved };
    if (url.includes("/comments?")) return { comments: [] };
  } });
  const run = () => quiet(() => main(["apply", file, "--copyright", "© X"], api.client));
  await expect(run()).rejects.toThrow(/public Drive metadata.*property limit/s);
  expect(saved.kumu_doc_body).toBe(bodyHash({ content: [] }));
  await expect(run()).rejects.toThrow("public Drive metadata");
});

test("new・apply は本文の確認後に文書の説明と管理情報を Drive に書く", async () => {
  const file = join(work(), "doc.md");
  const api = fakeApi({ get: (u) => u.includes("/files?") ? { id: "made" } : undefined });
  const create = () => quiet(() => main(["new", "folder", "20261213_説明", file, "--copyright", "© X"], api.client));
  writeDocument(file, { name: "題", description: null }, "本文");
  await expect(create()).rejects.toThrow(".description");
  expect(api.calls).toEqual([]);
  const description = "文書の概要\n第 2 版";
  writeDocument(file, { name: "題", description }, "本文");
  await create();
  const revision = bodyHash({ content: [] }), { font, mono } = defaultTheme();
  const metadata = { properties: { kumu_api_version: "docs/v1", kumu_revision: revision, kumu_source_hash: expect.any(String) } };
  const patches = () => api.calls.filter((c) => c.method === "PATCH").map((c) => c.body);
  expect(patches()).toEqual([
    { appProperties: { kumu_doc_body: revision, kumu_doc_fonts: `${font}\t${mono}` } },
    { ...metadata, description },
  ]);
  for (const next of ["", undefined]) {
    writeDocument(file, { name: "題", description: next, remote: { google: { fileId: "made" } } }, "本文");
    await quiet(() => main(["apply", file, "--copyright", "© X", "--force"], api.client));
    expect(patches().at(-1)).toEqual(next === undefined ? metadata : { ...metadata, description: next });
  }
});

test.each(["doc.md", "doc.MD"])("new は %s に ID を書き戻して再構築でき、ほかのキー・書式を保つ。remote.google があれば作らずに止める", async (name) => {
  const dir = work(), file = join(dir, name);
  writeDocument(file, { name: "題" }, "本文\n");
  const doc = frontmatter(readFileSync(file, "utf8"), file).data;
  writeFileSync(file, documentSource({ ...doc, remote: {} }, "本文").replaceAll("\n", "\r\n"));
  const api = fakeApi({ get: (u) => u.includes("/files?") ? { id: "made" } : undefined });
  await quiet(() => kumu(["new", "folder", "20261208_題", file, "--copyright", "© X"], api.client));
  const raw = readFileSync(file, "utf8");
  expect(frontmatter(raw, file).data).toEqual({ ...doc, remote: { google: { fileId: "made" } } });
  expect(raw).toEndWith("---\r\n本文");
  expect(raw.endsWith("\n")).toBe(false);
  const calls = api.calls.length;
  await expect(main(["new", "folder", "20261208_題", file, "--copyright", "© X"], api.client)).rejects.toThrow(`${file} already has remote.google.fileId (made). Run kumu-docs apply ${file}`);
  expect(api.calls.length).toBe(calls);
  for (const entry of [main, kumu]) {
    const [, out] = await quiet(async () => { await entry(["apply", file, "--copyright", "© X", "--force"], api.client); });
    expect(JSON.parse(out)).toMatchObject({ documentId: "made" });
  }
});

test("new は拡張子のない文書を Google に通信する前に拒む", async () => {
  const file = join(work(), "doc"), api = fakeApi();
  writeDocument(file, { name: "題" }, "本文\n");
  for (const entry of [main, kumu]) {
    await expect(entry(["new", "folder", "20261212_題", file, "--copyright", "© X"], api.client)).rejects.toThrow("input file");
  }
  expect(api.calls).toEqual([]);
});

test.each([
  { remote: { google: { fileId: "first" } }, reason: "first", advice: "set remote.google.fileId to second in another source" },
  { remote: "編集中", reason: ".remote:", advice: "If no destination is set, set remote.google.fileId to second" },
])("new の実行中に追加された remote を保ち、作った ID を警告する（%j）", async ({ remote, reason, advice }) => {
  const dir = work(), file = join(dir, "doc.md");
  writeDocument(file, { name: "題" }, "本文\n");
  let saved = "";
  const api = fakeApi({ get: (url) => {
    if (!url.includes("/files?")) return undefined;
    const doc = frontmatter(readFileSync(file, "utf8"), file).data;
    saved = documentSource({ ...doc, remote }, "本文");
    writeFileSync(file, saved);
    return { id: "second" };
  } });
  const write = process.stderr.write;
  let warning = "";
  process.stderr.write = ((text: string) => { warning += text; return true; }) as typeof write;
  try {
    await quiet(() => main(["new", "folder", "20261208_題", file, "--copyright", "© X"], api.client));
  } finally { process.stderr.write = write; }
  expect(saved).not.toBe("");
  expect(readFileSync(file, "utf8")).toBe(saved);
  expect(warning).toContain(reason);
  expect(warning).toContain(advice);
  expect(warning).not.toContain('"remote":');
  expect(api.calls.some((call) => call.method === "DELETE")).toBe(false);
});

test("new は文書へのシンボリックリンクを保ち、実体へ書き戻して本文の解決先を変えない", async () => {
  const dir = work(), source = join(dir, "source"), alias = join(dir, "alias"), file = join(source, "doc.md"), link = join(alias, "doc.md");
  mkdirSync(source); mkdirSync(alias);
  writeDocument(file, { name: "題" }, "本文\n");
  symlinkSync(file, link);
  const api = fakeApi({ get: (url) => url.includes("/files?") ? { id: "made" } : undefined });
  await quiet(() => main(["new", "folder", "20261208_題", link, "--copyright", "© X"], api.client));
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(frontmatter(readFileSync(file, "utf8"), file).data.remote).toEqual({ google: { fileId: "made" } });
  expect(() => compileDocument(link, { fs: nodeFs() })).not.toThrow();
});

test("書き戻す実体が消えたら ID を警告し、リンクを保ったまま実体の復元後に再試行できる", () => {
  const dir = work(), file = join(dir, "doc.md"), link = join(dir, "alias.md");
  writeDocument(file, { name: "題" }, "本文\n");
  symlinkSync(file, link);
  rmSync(file);
  const write = process.stderr.write;
  let warning = "";
  process.stderr.write = ((text: string) => { warning += text; return true; }) as typeof write;
  try { writeRemoteFileId(link, "made"); } finally { process.stderr.write = write; }
  expect(warning).toContain("If no destination is set, set remote.google.fileId to made");
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(existsSync(file)).toBe(false);
  writeDocument(file, { name: "題" }, "本文\n");
  writeRemoteFileId(link, "made");
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(frontmatter(readFileSync(file, "utf8"), file).data.remote).toEqual({ google: { fileId: "made" } });
});

test("copy-template は入れ子の画像を写し、分割原稿を拒否する", async () => {
  const dir = work(), base = join(dir, "tpl"), out = join(dir, "out"), file = join(base, "doc.md");
  mkdirSync(join(base, "sub"), { recursive: true });
  writeFileSync(file, documentSource({ apiVersion: "docs/v1", kind: "document", name: "題" }, "![図](sub/a.png)")); writeFileSync(join(base, "sub/a.png"), "image");
  await quiet(() => kumu(["copy-template", file, "--out", out]));
  expect(readFileSync(join(out, "sub/a.png"), "utf8")).toBe("image");
  expect(readFileSync(join(out, "doc.md"), "utf8")).toContain("![図]");
  writeFileSync(file, documentSource({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["../tpl-other/body.md"] }));
  const rejected = join(dir, "rejected");
  await expect(kumu(["copy-template", file, "--out", rejected])).rejects.toThrow("Remove body");
  expect(existsSync(rejected)).toBe(false);
});

test("copy-template はテンプレート外の本文画像・表紙ロゴ・assets を書き込み前に拒否する", async () => {
  for (const kind of ["relative", "absolute", "cover", "assets"]) {
    const dir = work(), base = join(dir, "tpl"), file = join(base, "doc.md"), out = join(dir, "out"), shared = join(dir, "shared");
    mkdirSync(base); mkdirSync(shared); writeFileSync(join(shared, "logo.gif"), "image");
    const source = kind === "absolute" ? join(shared, "logo.gif") : kind === "assets" ? "logo.gif" : "../shared/logo.gif";
    writeFileSync(file, documentSource({ apiVersion: "docs/v1", kind: "document", name: "題", ...(kind === "cover" ? { cover: { lines: ["題"], logo: source } } : {}) }, kind === "cover" ? "本文" : `![図](${source})`));
    await expect(kumu(["copy-template", file, "--out", out, ...(kind === "assets" ? ["--assets", shared] : [])])).rejects.toThrow("cannot resolve all sources and images in the copy");
    expect(existsSync(out)).toBe(false);
  }
});

test("copy-template は元のテンプレート内でも絶対パスや assets に依存した画像を拒否する", async () => {
  for (const assets of [false, true]) {
    const dir = work(), base = join(dir, "tpl"), file = join(base, "doc.md"), images = join(base, "assets"), out = join(dir, "out");
    mkdirSync(images, { recursive: true }); writeFileSync(join(images, "logo.gif"), "image");
    writeFileSync(file, documentSource({ apiVersion: "docs/v1", kind: "document", name: "題" }, `![図](${assets ? "logo.gif" : join(images, "logo.gif")})`));
    await expect(kumu(["copy-template", file, "--out", out, ...(assets ? ["--assets", images] : [])])).rejects.toThrow("cannot resolve all sources and images in the copy");
    expect(existsSync(out)).toBe(false);
  }
});

test("copy-template は本文から親フォルダへ戻るテンプレート内の画像と URL 画像を保つ", async () => {
  const dir = work(), base = join(dir, "tpl"), file = join(base, "doc.md"), out = join(dir, "out");
  mkdirSync(join(base, "sub"), { recursive: true }); writeFileSync(join(base, "logo.gif"), "image");
  writeFileSync(file, documentSource({ apiVersion: "docs/v1", kind: "document", name: "題", cover: { lines: ["題"], logo: "https://example.com/logo.gif" } }, "![図](sub/../logo.gif)\n\n![外部](https://example.com/figure.gif)"));
  await quiet(() => kumu(["copy-template", file, "--out", out]));
  expect(readFileSync(join(out, "logo.gif"), "utf8")).toBe("image");
  rmSync(base, { recursive: true });
  const copied = compileDocument(join(out, "doc.md"), { fs: nodeFs() });
  expect(copied.blocks.filter((b) => b.kind === "image").map((b) => b.src)).toEqual(["logo.gif", "https://example.com/figure.gif"]);
});

test.each(["check", "file", "api"].flatMap((mode) => [true, false].map((cached) => ({ mode, cached }))))("Google 照合は Mermaid の実幅を使う（%j）", async ({ mode, cached }) => {
  const dir = work(), file = join(dir, "doc.md"), code = "flowchart LR; A --> B", t = defaultTheme();
  writeDocument(file, { name: "題" }, "```mermaid\n" + code + "\n```\n");
  const image = join(dir, diagramPath(code, t)), png = Buffer.alloc(24), log = join(dir, "npx.log");
  png.set([137, 80, 78, 71, 13, 10, 26, 10]); png.writeUInt32BE(600, 16); png.writeUInt32BE(240, 20);
  if (cached) { mkdirSync(join(dir, "mermaid")); writeFileSync(image, png); }
  const doc = {
    title: "題", documentStyle: { pageSize: { width: mm(t.page[0]), height: mm(t.page[1]) }, marginTop: mm(t.marginTb), marginLeft: mm(t.marginLr) },
    namedStyles: { styles: Object.entries(t.styles).map(([namedStyleType, [size, bold, c]]) => ({ namedStyleType, textStyle: { ...font(t.font), fontSize: pt(size), bold, foregroundColor: color(c) } })) },
    body: { content: [{ paragraph: { elements: [{ inlineObjectElement: { inlineObjectId: "image" } }], paragraphStyle: {} } }] },
    inlineObjects: { image: { inlineObjectProperties: { embeddedObject: { size: { width: pt(150) } } } } },
  };
  const api = fakeApi({ get: (u) => u.endsWith("/documents/id") ? doc : u.includes("/export?") ? "%PDF" : u.includes("appProperties") ? { appProperties: {} } : undefined });
  const saved = join(dir, "google.json"); writeFileSync(saved, JSON.stringify(doc));
  const alias = join(dir, "alias/doc.md");
  mkdirSync(join(dir, "alias")); symlinkSync(file, alias);
  const args = mode === "check" ? ["check", "id", alias, "--out", join(dir, "check")] : ["lint", alias, "--document", mode === "file" ? saved : "id"];
  const old = process.env.PATH; process.env.PATH = dir;
  try {
    if (!cached) {
      const [status, offline] = await quiet(() => main(["lint", file, "--brief"], api.client));
      expect(status).toBe(0); expect(offline).toContain("build/diagram-unrendered");
      expect(existsSync(image)).toBe(false);
      await expect(quiet(() => main(args, api.client))).rejects.toThrow("requires Node.js");
      expect(existsSync(image)).toBe(false);
      writeFileSync(join(dir, "npx"), `#!${process.execPath}\nconst fs = require("node:fs"); fs.appendFileSync(${JSON.stringify(log)}, "rendered\\n"); fs.writeFileSync(process.argv[process.argv.indexOf("-o") + 1], Buffer.from(${JSON.stringify(png.toString("base64"))}, "base64"));\n`);
      chmodSync(join(dir, "npx"), 0o755);
    }
    const [result, output] = await quiet(() => main(args, api.client));
    expect(result).toBe(0);
    if (mode === "check") expect(output).not.toContain("[Built document differs from source]");
    else expect(JSON.parse(output).diagnostics.filter((d: any) => ["google/fidelity", "build/diagram-unrendered"].includes(d.rule))).toEqual([]);
    expect(readFileSync(image)).toEqual(png);
    expect(cached ? existsSync(log) : readFileSync(log, "utf8")).toBe(cached ? false : "rendered\n");
  } finally { process.env.PATH = old; }
});

test.each(["source", "template", "link", "other"])("check は出力と重なる原稿を上書きしない（%s）", async mode => {
  const out = work(), file = join(out, mode === "link" ? "report.md" : "text.md");
  writeDocument(file, { name: "題" }, "未公開の原稿");
  const original = readFileSync(file, "utf8");
  if (mode === "link") linkSync(file, join(out, "document.json"));
  const api = fakeApi({ get: () => ({ title: "題", body: { content: [] } }) });
  const input = mode === "template" ? ["--template", file] : mode === "other" ? [] : [file];
  await expect(kumu(["check", "id", ...input, "--out", out], api.client)).rejects.toThrow("Choose a separate --out directory");
  expect(readFileSync(file, "utf8")).toBe(original);
  expect(existsSync(join(out, "document.json"))).toBe(mode === "link");
});

test("check は PDF 取得中にできた原稿へのリンクも書き込み前に検出する", async () => {
  const out = work(), file = join(out, "doc.md");
  writeDocument(file, { name: "題" }, "未公開の原稿");
  const original = readFileSync(file, "utf8");
  const api = fakeApi({ get: (url) => {
    if (url.includes("/export?")) { linkSync(file, join(out, "doc.pdf")); return "%PDF"; }
    if (url.includes("appProperties")) return { appProperties: {} };
    return { title: "別の文書", documentStyle: { pageSize: { width: { magnitude: 595.28 }, height: { magnitude: 841.89 } } }, body: { content: [] } };
  } });
  await expect(quiet(() => main(["check", "id", file, "--out", out], api.client))).rejects.toThrow("Choose a separate --out directory");
  expect(readFileSync(file, "utf8")).toBe(original);
});

test("check は暗黙の doc.md が一般の Markdown なら照合を省き、明示した原稿は検証する", async () => {
  const dir = work(), file = join(dir, "doc.md"), out = join(dir, "check");
  const doc = { title: "題", documentStyle: { pageSize: { width: { magnitude: 595.28 }, height: { magnitude: 841.89 } } }, body: { content: [] } };
  const api = fakeApi({ get: u => u.endsWith("/documents/id") ? doc : u.includes("/export?") ? "%PDF" : u.includes("appProperties") ? { appProperties: {} } : undefined });
  const cwd = process.cwd(), path = process.env.PATH;
  process.chdir(dir);
  process.env.PATH = "";
  try {
    const run = (...files: string[]) => quiet(() => main(["check", "id", ...files, "--out", out], api.client));
    for (const text of ["# Notes", "---\ntitle: Notes\n---\nBody"]) {
      writeFileSync(file, text);
      expect((await run())[1]).toContain("Comparison skipped");
      expect(existsSync(join(out, "doc.pdf"))).toBe(true);
      await expect(run("doc.md")).rejects.toThrow();
      expect(readFileSync(file, "utf8")).toBe(text);
    }
    writeFileSync(file, documentSource({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["old.md"] }));
    await expect(run()).rejects.toThrow("Remove body");
  } finally { process.chdir(cwd); process.env.PATH = path; }
});

test("check の API ダンプは document.json として書く", async () => {
  const out = join(work(), "check"), doc = { title: "題", documentStyle: { pageSize: { width: { magnitude: 595.28 }, height: { magnitude: 841.89 } } }, body: { content: [] } };
  const api = fakeApi({ get: (u) => u.endsWith("/documents/id") ? doc : u.includes("/export?") ? "%PDF" : u.includes("appProperties") ? { appProperties: {} } : undefined });
  const old = process.env.PATH;
  process.env.PATH = "";
  try { await quiet(() => main(["check", "id", "--out", out], api.client)); } finally { process.env.PATH = old; }
  expect(existsSync(join(out, "document.json"))).toBe(true);
  expect(existsSync(join(out, "doc.md"))).toBe(false);
});

test.each(["check", "lint"].flatMap((mode) => ["要旨\n背景", "要旨」背景", "長い見出しを省略せず照合するための二十四文字を超える節名", "要旨: 背景"].map((heading) => ({ mode, heading }))))("骨組みの承認は表示用メッセージによらず節名全体で照合する（%j）", async ({ mode, heading }) => {
  const dir = work(), file = join(dir, "doc.md"), saved = join(dir, "document.json"), t = defaultTheme();
  const head = { paragraph: { elements: [{ textRun: { content: heading.replaceAll("\n", "\v") + "\n" } }], paragraphStyle: { namedStyleType: "HEADING_1" } } };
  const doc = {
    title: "題", documentStyle: { pageSize: { width: mm(t.page[0]), height: mm(t.page[1]) }, marginTop: mm(t.marginTb), marginLeft: mm(t.marginLr) },
    namedStyles: { styles: Object.entries(t.styles).map(([namedStyleType, [size, bold, c]]) => ({ namedStyleType, textStyle: { ...font(t.font), fontSize: pt(size), bold, foregroundColor: color(c) } })) },
    body: { content: [head, { paragraph: { elements: [{ textRun: { content: "項目\n" } }], paragraphStyle: {}, bullet: { listId: "list" } } }] },
  };
  const original = { ...doc, body: { content: [head] } };
  const api = fakeApi({ get: (u) => u.endsWith("/documents/id") ? doc : u.endsWith("/documents/source") ? original : u.includes("/export?") ? "%PDF" : u.includes("appProperties") ? { appProperties: {} } : undefined });
  writeFileSync(saved, JSON.stringify(doc));
  const old = process.env.PATH; process.env.PATH = "";
  try {
    for (const accepted of [false, true]) {
      writeDocument(file, { name: "題", original: "https://docs.google.com/document/d/source", skeletonOk: accepted ? [{ section: heading, reason: "確認: 済み" }] : [] }, `# ${heading.replaceAll("\n", "\v")}\n\n- 項目\n`);
      const [result, output] = await quiet(() => main(mode === "check" ? ["check", "id", file, "--out", join(dir, "out")] : ["lint", file, "--document", saved], api.client));
      expect(result).toBe(0);
      if (mode === "check") expect(output.split("[Document structure differs from original]").length - 1).toBe(accepted ? 0 : 1);
      else expect(JSON.parse(output).diagnostics.filter((d: any) => d.rule === "google/skeleton").length).toBe(accepted ? 0 : 1);
    }
  } finally { process.env.PATH = old; }
});

test.each(["check", "lint"])("骨組みの承認は接頭辞が同じ別の節へ広げない（%s）", async (mode) => {
  const dir = work(), file = join(dir, "doc.md"), saved = join(dir, "document.json"), t = defaultTheme();
  const short = "Intro: Background", long = "Intro: Background: History";
  const head = (name: string) => ({ paragraph: { elements: [{ textRun: { content: name + "\n" } }], paragraphStyle: { namedStyleType: "HEADING_1" } } });
  const item = { paragraph: { elements: [{ textRun: { content: "項目\n" } }], paragraphStyle: {}, bullet: { listId: "list" } } };
  const doc = {
    title: "題", documentStyle: { pageSize: { width: mm(t.page[0]), height: mm(t.page[1]) }, marginTop: mm(t.marginTb), marginLeft: mm(t.marginLr) },
    namedStyles: { styles: Object.entries(t.styles).map(([namedStyleType, [size, bold, c]]) => ({ namedStyleType, textStyle: { ...font(t.font), fontSize: pt(size), bold, foregroundColor: color(c) } })) },
    body: { content: [head(short), item, head(long), item] },
  };
  writeFileSync(saved, JSON.stringify(doc));
  const old = process.env.PATH; process.env.PATH = "";
  try {
    for (const longerChanged of [true, false]) {
      const original = { ...doc, body: { content: [head(short), head(long), ...(longerChanged ? [] : [item])] } };
      const api = fakeApi({ get: (u) => u.endsWith("/documents/id") ? doc : u.endsWith("/documents/source") ? original : u.includes("/export?") ? "%PDF" : u.includes("appProperties") ? { appProperties: {} } : undefined });
      for (const [names, pending] of [[[long], 1], [[short], longerChanged ? 1 : 0], [[short, long], 0], [[], longerChanged ? 2 : 1], [["Unknown"], longerChanged ? 2 : 1]] as const) {
        writeDocument(file, { name: "題", original: "https://docs.google.com/document/d/source", skeletonOk: names.map((section) => ({ section, reason: "History: approved" })) }, `# ${short}\n\n- 項目\n\n# ${long}\n\n- 項目\n`);
        const [result, output] = await quiet(() => main(mode === "check" ? ["check", "id", file, "--out", join(dir, "out")] : ["lint", file, "--document", saved], api.client));
        expect(result).toBe(0);
        if (mode === "check") expect(output.split("[Document structure differs from original]").length - 1).toBe(pending);
        else expect(JSON.parse(output).diagnostics.filter((d: any) => d.rule === "google/skeleton").length).toBe(pending);
        if (names.length === 1 && names[0] === long) expect(mode === "check" ? output : JSON.parse(output).diagnostics.find((d: any) => d.rule === "google/skeleton").message).toContain('built "Intro: Background"');
      }
    }
  } finally { process.env.PATH = old; }
});

test("直接起動の終了コードは成功 0・入力の誤り 2", () => {
  const cli = join(import.meta.dir, "../../cli/src/docs-bin.ts");
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
  expect(run("--help").status).toBe(0);
  expect(run("--version").status).toBe(0);
  expect(run("lint", "missing.json").status).toBe(2);
  for (const cmd of ["init", "copy-template", "configure"]) {
    const result = run(cmd, "missing.json");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Unknown command");
  }
});

test("check はテンプレートと元文書の警告を集めてから一度だけ suppress を適用する", async () => {
  const dir = work(), file = join(dir, "doc.md"), template = join(dir, "template.md"), t = defaultTheme();
  writeDocument(template, { name: "ひな型" }, "# 要旨\n\n本文\n");
  writeDocument(file, { name: "題", template: "ひな型", original: "https://docs.google.com/document/d/source", suppress: [
    { rule: "build/template", reason: "追加の節を承認した" },
    { rule: "google/skeleton", reason: "元文書からの追加を承認した" },
    { rule: "build/warning", reason: "原稿の点検で扱う" },
    { rule: "build/diagram-unrendered", reason: "図の原稿の点検で扱う" },
    { rule: "layout/image-unavailable", reason: "画像の原稿の点検で扱う" },
  ] }, "# 要旨\n\n本文\n\n# 追加\n\n追記\n");
  const paragraph = (text: string, style = "NORMAL_TEXT") => ({ paragraph: { elements: [{ textRun: { content: text + "\n" } }], paragraphStyle: { namedStyleType: style } } });
  const doc = {
    title: "題", documentStyle: { pageSize: { width: mm(t.page[0]), height: mm(t.page[1]) }, marginTop: mm(t.marginTb), marginLeft: mm(t.marginLr) },
    namedStyles: { styles: Object.entries(t.styles).map(([namedStyleType, [size, bold, c]]) => ({ namedStyleType, textStyle: { ...font(t.font), fontSize: pt(size), bold, foregroundColor: color(c) } })) },
    body: { content: [paragraph("要旨", "HEADING_1"), paragraph("本文"), paragraph("追加", "HEADING_1"), paragraph("追記")] },
  };
  const original = { ...doc, body: { content: doc.body.content.slice(0, 2) } };
  const api = fakeApi({ get: (u) => u.endsWith("/documents/id") ? doc : u.endsWith("/documents/source") ? original : u.includes("/export?") ? "%PDF" : u.includes("appProperties") ? { appProperties: {} } : undefined });
  const old = process.env.PATH; process.env.PATH = "";
  try {
    const [result, output] = await quiet(() => main(["check", "id", file, "--template", template, "--out", join(dir, "out")], api.client));
    expect(result).toBe(0);
    expect(output).toContain("[build/template]");
    expect(output).toContain("追加の節を承認した");
    expect(output).toContain("[google/skeleton]");
    expect(output).toContain("元文書からの追加を承認した");
    expect(output).not.toContain("Unused suppression");
    expect(output).not.toContain("[Template mismatch]");
    expect(output).not.toContain("[Document structure differs from original]");
  } finally { process.env.PATH = old; }
});


test("check は名前が一致しない暗黙の doc.md の例外とテンプレート設定を適用しない", async () => {
  const dir = work(), t = defaultTheme();
  writeDocument(join(dir, "doc.md"), { name: "ローカル資料", template: "ひな型", original: "https://docs.google.com/document/d/source", suppress: [
    { rule: "text/ja-latin-space", reason: "この資料だけの表記" },
  ] }, "# 背景\n\nAIエージェント\n");
  const paragraph = (text: string, style = "NORMAL_TEXT") => ({ paragraph: { elements: [{ textRun: { content: text + "\n" } }], paragraphStyle: { namedStyleType: style } } });
  const doc = {
    title: "別の資料", documentStyle: { pageSize: { width: mm(t.page[0]), height: mm(t.page[1]) }, marginTop: mm(t.marginTb), marginLeft: mm(t.marginLr) },
    namedStyles: { styles: Object.entries(t.styles).map(([namedStyleType, [size, bold, c]]) => ({ namedStyleType, textStyle: { ...font(t.font), fontSize: pt(size), bold, foregroundColor: color(c) } })) },
    body: { content: [paragraph("背景", "HEADING_1"), paragraph("AIエージェント")] },
  };
  const api = fakeApi({ get: (u) => u.endsWith("/documents/id") ? doc : u.includes("/export?") ? "%PDF" : u.includes("appProperties") ? { appProperties: {} } : undefined });
  const oldPath = process.env.PATH, oldCwd = process.cwd();
  process.env.PATH = ""; process.chdir(dir);
  try {
    const [, output] = await quiet(() => main(["check", "id", "--out", join(dir, "out")], api.client));
    expect(output).toContain("Comparison skipped");
    expect(output).toContain("Facts unchecked. No comparison with the source doc.md. Run kumu lint doc.md to check facts.");
    expect(output).toContain("AIエージェント");
    expect(output).not.toContain("== Suppressed:");
    expect(output).not.toContain("この資料だけの表記");
    doc.title = "ローカル資料";
    writeDocument(join(dir, "doc.md"), { name: "ローカル資料", suppress: [{ rule: "text/ja-latin-space", reason: "この資料だけの表記" }] }, "# 背景\n\nAIエージェント\n");
    const [, matched] = await quiet(() => main(["check", "id", "--out", join(dir, "out")], api.client));
    expect(matched).toContain("== Suppressed: 1 ==");
    expect(matched).toContain("この資料だけの表記");
    expect(matched).not.toContain("Facts unchecked");
    // Google の文書に <!-- facts --> は残らないので、事実の検査は照合した原稿から出す
    writeFileSync(join(dir, "refs.json"), JSON.stringify({ apiVersion: "refs/v1", kind: "refs", sources: {}, facts: {} }));
    writeDocument(join(dir, "doc.md"), { name: "ローカル資料", refs: "refs.json" }, "# 背景\n\n費用は 30% 減る。\n");
    const [, facts] = await quiet(() => main(["check", "id", "--out", join(dir, "out")], api.client));
    expect(facts).toContain("[Section contains numbers without linked facts] 背景: Numbers found without");
  } finally { process.chdir(oldCwd); process.env.PATH = oldPath; }
});


test("copy-template はテンプレート外の共有台帳を複製せず、異なる深さから同じ台帳を参照する", async () => {
  for (const internal of [false, true]) {
    const dir = work(), base = join(dir, "tpl"), research = internal ? join(base, "research") : join(dir, "research"), out = join(dir, "drafts/deep/out");
    mkdirSync(research, { recursive: true }); mkdirSync(base, { recursive: true });
    const refs = join(research, "refs.json");
    writeFileSync(refs, JSON.stringify({ apiVersion: "refs/v1", kind: "refs", sources: { S: { title: "資料", location: "report.pdf" } }, facts: { F: { claim: "提供中", category: "availability", basis: { refs: ["S"] } } } }));
    writeFileSync(join(research, "report.pdf"), "PDF");
    writeDocument(join(base, "doc.md"), { name: "題", refs: internal ? "research/refs.json" : "../research/refs.json" }, "# 提供状況\n<!-- facts: F -->\n提供中。\n");
    await quiet(() => kumu(["copy-template", join(base, "doc.md"), "--out", out]));
    const meta = frontmatter(readFileSync(join(out, "doc.md"), "utf8"), "doc.md").data;
    expect(resolve(out, String(meta.refs))).toBe(internal ? join(out, "research/refs.json") : refs);
    const d = compileDocument(join(out, "doc.md"), { fs: nodeFs(), applyTheme: false });
    expect(d.factBindings.map((b) => b.ids)).toEqual([["F"]]);
    expect(d.refs!.sources.S!.location).toBe("report.pdf");
    expect(existsSync(join(out, "research/refs.json"))).toBe(internal);
    // 台帳と同じ外部フォルダの画像でも、原稿・画像の複製境界は広げない。
    if (!internal) {
      writeDocument(join(base, "doc.md"), { name: "題", refs: "../research/refs.json" }, "![図](../research/report.pdf)");
      await expect(kumu(["copy-template", join(base, "doc.md"), "--out", join(dir, "rejected")])).rejects.toThrow("cannot resolve all sources and images in the copy");
      expect(existsSync(join(dir, "rejected"))).toBe(false);
    }
  }
});


test("copy-template の共有台帳は出力先とテンプレートのリンク経由・実体のどちらからも参照できる", async () => {
  const dir = work(), base = join(dir, "tpl"), research = join(dir, "research"), storage = join(dir, "storage/team/deep"), alias = join(dir, "drafts/alias");
  mkdirSync(base); mkdirSync(research); mkdirSync(storage, { recursive: true }); mkdirSync(join(dir, "drafts"));
  symlinkSync(storage, alias); symlinkSync(base, join(dir, "tpl-alias"));
  const refs = join(research, "refs.json");
  writeFileSync(refs, JSON.stringify({ apiVersion: "refs/v1", kind: "refs", sources: { S: { title: "資料", location: "report.pdf" } }, facts: { F: { claim: "提供中", category: "availability", basis: { refs: ["S"] } } } }));
  writeDocument(join(base, "doc.md"), { name: "題", refs: "../research/refs.json" }, "# 提供状況\n<!-- facts: F -->\n提供中。\n");
  await quiet(() => kumu(["copy-template", join(dir, "tpl-alias/doc.md"), "--out", join(alias, "new/out")]));
  for (const out of [join(alias, "new/out"), join(storage, "new/out")]) {
    const d = compileDocument(join(out, "doc.md"), { fs: nodeFs(), applyTheme: false });
    expect(d.factBindings.map((b) => b.ids)).toEqual([["F"]]);
    expect(d.readFiles).toContain(realpathSync.native(refs));
    expect(d.refs!.sources.S!.location).toBe("report.pdf");
  }
});


test("refs-dump は manifest 自体のリンクからも実体側の本文を出す", async () => {
  const dir = work(), base = join(dir, "physical");
  mkdirSync(base); writeDocument(join(base, "doc.md"), { name: "題", refs: "refs.json" }, "# 結論\n本文を保つ。\n");
  writeFileSync(join(base, "refs.json"), JSON.stringify({ apiVersion: "refs/v1", kind: "refs", sources: {} }));
  symlinkSync(join(base, "doc.md"), join(dir, "alias.md"));
  const [, output] = await quiet(() => main(["refs-dump", join(dir, "alias.md")]));
  expect(output).toContain("本文を保つ。");
});


test("copy-template はリンク元と実体の manifest を監視し、元の manifest を余分に複製しない", async () => {
  const dir = work(), base = join(dir, "tpl"), out = join(dir, "out");
  mkdirSync(base);
  const source = join(base, "template.md"), alias = join(base, "doc.md");
  writeDocument(source, { name: "元の名前", original: "https://docs.google.com/document/d/original", refs: "research/template.json" }, "# 本文\n保つ本文。\n");
  mkdirSync(join(base, "research"));
  writeFileSync(join(base, "research/template.json"), JSON.stringify({ apiVersion: "refs/v1", kind: "refs", sources: {} }));
  symlinkSync(source, alias);
  const d = compileDocument(alias, { fs: nodeFs(), applyTheme: false });
  expect(d.readFiles).toContain(resolve(alias));
  expect(d.readFiles).toContain(realpathSync.native(source));
  await quiet(() => kumu(["copy-template", alias, "--out", out]));
  expect(existsSync(join(out, "template.md"))).toBe(false);
  expect(frontmatter(readFileSync(join(out, "doc.md"), "utf8"), "doc.md").data).toMatchObject({ name: "<資料名>", refs: "research/template.json" });
  expect(frontmatter(readFileSync(join(out, "doc.md"), "utf8"), "doc.md").data.original).toBeUndefined();
  expect(existsSync(join(out, "research/template.json"))).toBe(true);
  expect(readFileSync(join(out, "doc.md"), "utf8")).toContain("保つ本文。");
});
