import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { compileDeck, localDeck, type CompileOptions, type Presentation } from "../src/compile-deck.ts";
import { loadDeck, presentationOf } from "../src/engine.ts";
import { lint, locate } from "../src/lint.ts";
import { iconify, png } from "../src/deck.ts";
import { createRenderer, iconOf } from "../src/renderer.ts";
import type { mountViewer } from "../src/viewer.ts";

const ROOT = join(import.meta.dir, "../../.."), SRC = join(import.meta.dir, "../src");
const CHROME = process.env.KUMU_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const B = { copyright: "© Example" };

async function withDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "kumu-browser-"));
  try {
    return await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("kumu/viewer は描く部品だけを持ち、組む部品（engine・spec・theme・deck）を読まない", async () => {
  const r = await Bun.build({ entrypoints: [join(SRC, "viewer.ts")], target: "browser", format: "esm" });
  expect(r.success).toBe(true);
  const js = await r.outputs[0]!.text(), modules = js.match(/^\/\/ \S+\.ts$/gm)!.map((m) => relative(SRC, resolve(m.slice(3))));
  expect(modules.filter((m) => !m.startsWith("../")).sort()).toEqual(["renderer", "scene", "svg", "viewer", "webfonts"].map((f) => `${f}.ts`));
  expect(js).not.toMatch(/["']node:|\.wasm/);
  const web = await import(join(SRC, "viewer.ts"));
  expect([typeof web.createRenderer, typeof web.mountViewer, typeof web.missingFonts]).toEqual(["function", "function", "function"]);
});

test("ブラウザー向けの compileDeck は node:・Google・wasm・lint を持たず、渡したファイルだけで Node と同じデッキを組む", () => withDir(async (dir) => {
  const r = await Bun.build({ entrypoints: [join(SRC, "compile-deck.ts")], target: "browser", format: "esm" });
  expect(r.success).toBe(true);
  expect(r.outputs.length).toBe(1); // 隣に置くファイル（wasm・テーマ）がない
  const js = await r.outputs[0]!.text();
  // Google の API と、書体のファイルを読む処理（font.ts の readFont・gposKern）は入れない。描く部品（renderer・webfonts）は kumu/viewer に置く
  for (const re of [/["']node:/, /(?<!fonts\.)googleapis/, /\.wasm/, /^\/\/ \S*\/(lint|raster|font|subset|google\/\w+|renderer|webfonts|viewer)\.ts$/m]) expect(js).not.toMatch(re);
  writeFileSync(join(dir, "browser.mjs"), js);
  const web = (await import(join(dir, "browser.mjs"))) as typeof import("../src/compile-deck.ts");

  const samples = join(ROOT, "fixtures/samples"), assets = join(ROOT, "fixtures/assets");
  const files = Object.fromEntries([samples, assets].flatMap((d) => readdirSync(d, { recursive: true, encoding: "utf8" }).filter((f) => /\.(json|png)$/.test(f)).map((f) => [join(d, f), readFileSync(join(d, f))])));
  const o = { ...B, assetsDirs: [assets] }, deck = join(samples, "deck.json");
  const got = await web.compileDeck(deck, { ...o, files });
  expect(got).toEqual(await compileDeck(deck, o));
  expect(got.presentation!.slides!.length).toBe(22);
  const image = "/virtual/photo.png", imageBytes = readFileSync(join(ROOT, "fixtures/parity/img/wide.png"));
  for (const compile of [web.compileDeck, compileDeck]) for (const page of [
    { type: "blank", body: [{ type: "image", src: image, w: 2, h: 4, fit: "cover" }] },
    { type: "cover", title: "表紙", kicker: "画像", background: { src: image } },
    { type: "page", title: "領域", pageLayout: "image-left", areas: { image: [{ type: "image", src: image, fit: "cover" }] } },
  ]) {
    const c = await compile(page, { ...B, files: { [image]: imageBytes } });
    expect(c.presentation).not.toBeNull();
    const renderedImage = c.presentation!.slides![0]!.pageElements.find((e: any) => e.image).image;
    expect(renderedImage.contentUrl).toBe(image);
    if (page.type !== "cover") expect(renderedImage.imageProperties.cropProperties).toBeDefined();
  }
  for (const compile of [web.compileDeck, compileDeck]) for (const name of ["hero", "hero-image", "1"]) {
    const theme = "/virtual/areas.json";
    const files = { [theme]: JSON.stringify({ apiVersion: "slides/v1", kind: "theme", pageLayouts: { page: { areas: { [name]: { x: 1, y: 2, w: 4, h: 0.5 } } } } }) };
    const opts = { ...B, theme: "areas", themeFiles: [theme], files };
    const page = { title: "領域の場所", areas: { [name]: [{ type: "text", text: "領域", h: 1 }] } };
    const c = await compile(page, opts);
    expect(c.presentation!.slides![0]!.pageElements.some((e: any) => e.odPath === `/areas/${name}/0`)).toBe(true);
    expect(c.diagnostics.some((d) => d.path === `/areas/${name}`)).toBe(true);
    const bad = await compile({ ...page, areas: { [name]: [{ type: "text", text: 1 }] } }, opts);
    expect(bad.presentation).toBeNull();
    expect(bad.diagnostics[0]!.path).toBe(`/areas/${name}/0/text`);
  }
  // 渡していないファイルはホストから読まず、形の誤りとして返す
  const miss = await web.compileDeck(JSON.parse(readFileSync(deck, "utf8")), o);
  expect(miss.presentation).toBeNull();
  expect(miss.diagnostics).toMatchObject([{ rule: "json/spec", severity: "error", file: "/cover.json", path: "" }]);

  const source = "/kumu-source/page.json";
  for (const compile of [web.compileDeck, compileDeck]) for (const ref of ["/kumu-source/chapters/../page.json", "/kumu-source//./page.json"]) {
    const input = { name: "パスの正規化", pages: [ref] };
    const page = { apiVersion: "slides/v1", kind: "page", title: "あ".repeat(80), body: [] };
    const c = await compile(input, { ...B, files: { [source]: JSON.stringify(page) } });
    expect(c.presentation!.slides![0]).toMatchObject({ odFile: source, odPath: "" });
    expect(c.diagnostics).toMatchObject([{ file: source, path: "/title", where: `${ref}.title` }]);
    for (const text of [null, "{", "null", JSON.stringify({ ...page, body: "配列でない" })]) {
      const bad = await compile(input, { ...B, files: text === null ? {} : { [source]: text } });
      expect(bad.presentation).toBeNull();
      expect(bad.diagnostics).toMatchObject([{ file: text === null && compile === compileDeck ? ref : source }]);
      expect(bad.diagnostics[0]!.where).toStartWith(ref);
      expect(bad.diagnostics[0]!.message).toStartWith(ref);
    }
    const component = { apiVersion: "slides/v1", kind: "element", type: "text", text: "部品" };
    const array = await compile([ref], { ...B, files: { [source]: JSON.stringify(component) } });
    expect(array.presentation!.slides![0]).toMatchObject({ odFile: source, odPath: "" });
  }
}), 120_000);

const at = (o: unknown, ptr: string): any => ptr.split("/").slice(1).reduce((x: any, k) => x[k.replace(/~1/g, "/").replace(/~0/g, "~")], o);
const find = (els: any[], path: string): any => els.flatMap((e) => [e, ...(e.elementGroup?.children ?? [])]).find((e) => e.odPath === path);

test("symlink/.. のディスクの原稿と仮想ファイルは、実際に読んだほうの出典を返す", () => withDir(async (dir) => {
  mkdirSync(join(dir, "real/sub"), { recursive: true });
  symlinkSync(join(dir, "real/sub"), join(dir, "link"), "dir");
  const ref = `${dir}/link/../page.json`, normalized = join(dir, "page.json"), disk = join(dir, "real/page.json");
  const page = (title: string) => ({ apiVersion: "slides/v1", kind: "page", title: title.repeat(80), body: [] });
  writeFileSync(normalized, JSON.stringify(page("別")));
  writeFileSync(disk, JSON.stringify(page("実")));
  const input = { name: "symlink", pages: [ref] };
  for (const overlay of [false, true]) {
    const file = overlay ? normalized : ref, title = page(overlay ? "仮" : "実").title;
    const c = await compileDeck(input, { ...B, files: overlay ? { [normalized]: JSON.stringify(page("仮")) } : {} });
    expect(c.presentation!.slides![0]).toMatchObject({ odFile: file, odPath: "" });
    const heading = find(c.presentation!.slides![0]!.pageElements, "/title");
    expect(heading.shape.text.textElements.map((t: any) => t.textRun?.content ?? "").join("").trimEnd()).toBe(title);
    expect(c.diagnostics).toMatchObject([{ file, path: "/title", where: `${ref}.title` }]);
  }
  writeFileSync(disk, "{");
  const invalid = await compileDeck(input, B);
  expect(invalid.diagnostics).toMatchObject([{ file: ref, where: ref, path: "" }]);
  const missing = `${dir}/link/../missing.json`;
  expect((await compileDeck([missing], B)).diagnostics).toMatchObject([{ file: missing, where: missing, path: "" }]);
}));

test("ページ・表紙・章扉の文字は各フィールドを指し、ページと本文の場所も保つ", async () => {
  const pages = [
    { title: "見出し", kicker: "小見出し", lead: "リード", body: [{ type: "text", text: "本文" }] },
    { type: "cover", title: "表紙", kicker: "小見出し", subtitle: "副題" },
    { type: "divider", title: "章扉", num: "01", subtitle: "副題" },
  ];
  const c = await compileDeck(pages, B), renderer = createRenderer();
  for (const [i, input] of pages.entries()) {
    const page = c.presentation!.slides![i]!;
    expect(page.odPath).toBe(`/${i}`);
    const svg = renderer.renderPage(c.presentation!, i).svg;
    for (const key of ["title", "lead", "kicker", "sub", "num"].filter((k) => Object.hasOwn(input, k))) {
      const path = `/${i}/${key}`, e = find(page.pageElements, path);
      expect(e).toBeDefined();
      const text = e.shape.text.textElements.map((t: any) => t.textRun?.content ?? "").join("").trimEnd();
      expect(text).toBe(at(input, `/${key}`));
      expect(svg).toContain(`data-kumu-path="${path}"`);
    }
  }
  expect(find(c.presentation!.slides![0]!.pageElements, "/0/body/0")).toBeDefined();
});

test("入れ子のデッキは、読めない場合も表示名とは別に解決済みのファイルを返す", async () => {
  const root = "chapters/intro/deck.json", file = "chapters/intro/page.json";
  const deck = JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "入れ子", pages: ["page.json"] });
  const page = { apiVersion: "slides/v1", kind: "page", title: "あ".repeat(80), body: [] };
  const c = await compileDeck(root, { ...B, files: { [root]: deck, [file]: JSON.stringify(page) } });
  expect(c.presentation!.slides![0]).toMatchObject({ odFile: resolve(file), odPath: "" });
  expect(createRenderer().renderPage(c.presentation!, 0).svg).toContain(`data-kumu-file="${resolve(file)}"`);
  expect(c.diagnostics).toMatchObject([{ file: resolve(file), path: "/title" }]);
  for (const text of [null, "{", "null", JSON.stringify({ ...page, body: "配列でない" })]) {
    const bad = await compileDeck(root, { ...B, files: { [root]: deck, ...(text === null ? {} : { [file]: text }) } });
    expect(bad.presentation).toBeNull();
    expect(bad.diagnostics).toMatchObject([{ file: resolve(file), path: text?.includes("配列でない") ? "/body" : "" }]);
    expect(bad.diagnostics[0]!.message).toStartWith("page.json");
    expect(bad.diagnostics[0]!.where).toStartWith("page.json");
  }
});

test("別の入れ子のデッキに同名の部品があっても、各ページの元の JSON を保つ", async () => {
  const table = { type: "table", w: 1, rows: [["同じ長いセル".repeat(8)]] };
  const a = { apiVersion: "slides/v1", kind: "element", type: "row", items: [table] };
  const b = { apiVersion: "slides/v1", kind: "element", ...table };
  const files = Object.fromEntries([["a", a], ["b", b]].flatMap(([dir, component]) => [
    [`${dir}/deck.json`, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: dir, pages: ["element.json"] })],
    [`${dir}/element.json`, JSON.stringify(component)],
  ]));
  const c = await compileDeck({ name: "同名の部品", pages: ["a/deck.json", "b/deck.json"] }, { ...B, files });
  for (const [i, input] of [a, b].entries()) {
    const page = c.presentation!.slides![i]!;
    expect(page.odFile).toBe(resolve(`${i === 0 ? "a" : "b"}/element.json`));
    for (const e of page.pageElements.flatMap((e: any) => [e, ...(e.elementGroup?.children ?? [])])) {
      if (typeof e.odPath === "string") expect(at(input, e.odPath)).toBeDefined();
    }
  }
  expect(find(c.presentation!.slides![0]!.pageElements, "/items/0")).toBeDefined();
  expect(c.diagnostics.filter((d) => d.message.startsWith("表のセル"))).toMatchObject([
    { file: resolve("a/element.json"), path: "/items/0" },
    { file: resolve("b/element.json"), path: "" },
  ]);
});

test("先頭の JSON・参照したページ・テーマが壊れていても、診断を返して次の入力を組める", async () => {
  for (const text of ["{", "null", "42", '"文字列"']) {
    const c = await compileDeck("bad.json", { ...B, files: { "bad.json": text } });
    expect(c.presentation).toBeNull();
    expect(c.diagnostics).toMatchObject([{ rule: "json/spec", file: resolve("bad.json"), path: "" }]);
  }
  const badOptions: Partial<CompileOptions>[] = [
    { theme: "bad", themeFiles: ["bad.json"], files: { "bad.json": "{" } },
  ];
  for (const o of badOptions) {
    const c = await compileDeck({ title: "本文", body: [] }, { ...B, ...o });
    expect(c.presentation).toBeNull();
  }
  expect((await compileDeck(["bad.json"], { ...B, files: { "bad.json": "{" } })).presentation).toBeNull();
  expect((await compileDeck("/kumu-missing.json", B)).presentation).toBeNull();
  expect((await compileDeck({ title: "次の入力", body: [] }, B)).presentation).not.toBeNull();
});

test("部品のラッパーとカードの合成した文字も、展開前の JSON に戻る", async () => {
  const component = { type: "text", text: "部品" };
  const page = { title: "カード", body: [{ type: "card", num: "1", items: [{ title: "見出し", text: "本文" }] }] };
  for (const input of [component, [component, page]]) {
    const c = await compileDeck(input, B);
    expect(c.presentation).not.toBeNull();
    const walk = (e: any): void => {
      if (typeof e.odPath === "string") expect(at(input, e.odPath)).toBeDefined();
      for (const child of e.elementGroup?.children ?? []) walk(child);
    };
    c.presentation!.slides!.forEach((s) => { walk(s); s.pageElements.forEach(walk); });
  }
  for (const file of ["my files/spec.json", "my files/spec（改）.json"]) {
    const c = await compileDeck(file, { ...B, files: { [file]: JSON.stringify({ apiVersion: "slides/v1", kind: "element", ...component }) } });
    expect(c.presentation!.slides![0]).toMatchObject({ odFile: resolve(file), odPath: "" });
    expect(find(c.presentation!.slides![0]!.pageElements, "")).toBeDefined();
  }
});

test("組めない部品の診断も、合成した body でなく元の JSON の場所を返す", async () => {
  const bad = { type: "text", txt: "誤り" };
  const direct = await compileDeck(bad, B);
  expect(direct.diagnostics).toMatchObject([{ rule: "json/spec", path: "/txt" }]);
  const array = await compileDeck([{ title: "先のページ", body: [] }, bad], B);
  expect(array.diagnostics).toMatchObject([{ rule: "json/spec", path: "/1/txt" }]);
  const file = await compileDeck("bad.json", { ...B, files: { "bad.json": JSON.stringify({ apiVersion: "slides/v1", kind: "element", ...bad }) } });
  expect(file.diagnostics).toMatchObject([{ rule: "json/spec", file: resolve("bad.json"), path: "/txt" }]);
  const card = await compileDeck({ type: "card", items: "配列でない" }, B);
  expect(card.diagnostics).toMatchObject([{ rule: "json/spec", path: "/items" }]);
});

test("読めないファイルの名前は、JSON を読める前でも文字から推測せずに返す", async () => {
  const file = "資料（改）.json";
  for (const text of ["{", "null", "{}", '{"apiVersion":"unknown","kind":"page"}']) {
    const files = { [file]: text };
    const root = await compileDeck(file, { ...B, files });
    expect(root.diagnostics).toMatchObject([{ rule: "json/spec", file: resolve(file), path: "" }]);
    const child = await compileDeck({ name: "参照", pages: [file] }, { ...B, files });
    expect(child.diagnostics).toMatchObject([{ rule: "json/spec", file: resolve(file), path: "" }]);
  }
  const theme = await compileDeck({ title: "本文", body: [] }, { ...B, theme: "bad", themeFiles: ["配色（改）/bad.json"], files: { "配色（改）/bad.json": "{" } });
  expect(theme.diagnostics).toMatchObject([{ file: "配色（改）/bad.json", path: "" }]);
});

test("場所を文中に書かない警告と同じ文の警告も、ブラウザーと CLI HTML で発生元を保つ", async () => {
  const input = { title: "あ".repeat(80), body: [0, 1].map(() => ({ type: "table", w: 1, rows: [["同じ長いセル".repeat(8)]] })) };
  const browser = await compileDeck(input, B);
  const l = await loadDeck(input, B);
  const cli = localDeck(l, locate(await lint(presentationOf(l), { ...B, warnings: l.deck.warnings }), l.deck));
  const build = browser.diagnostics.filter((d) => d.rule === "json/build");
  expect(build.find((d) => d.message.startsWith("見出しを"))?.path).toBe("/title");
  expect(build.filter((d) => d.message.startsWith("表のセル")).map((d) => d.path)).toEqual(["/body/0", "/body/1"]);
  expect(cli.diagnostics.filter((d) => d.rule === "json/build").map((d) => [d.where, d.path, d.file])).toEqual(build.map((d) => [d.where, d.path, d.file]));
});

test("ID と画像参照の置き換えは、同じ文字列の見出し・本文・ノートを変えない", async () => {
  const c = await compileDeck({ title: "od_0001", body: [{ type: "text", text: "@IMG0" }], speakerNotes: "od_0001" }, B);
  const page = createRenderer().renderPage(c.presentation!, 0);
  expect(page.svg).toContain("od_0001");
  expect(page.svg).toContain("@IMG0");
  expect(page.notes).toBe("od_0001");
});

test("アイコン・カード・リストのアイコンは resolveIcon に名前と 6 桁の色で渡り、null なら resolveImage に PNG の URL が渡る", async () => {
  const c = await compileDeck({ title: "アイコン", body: [
    { type: "icon", icon: "tabler:cloud", size: 0.4, color: "ACCENT" },
    { type: "card", icon: "simple-icons:github", title: "取り込む", text: "届いたまま" },
    { type: "list", items: [{ icon: "tabler:check", text: "項目" }] },
  ] }, B);
  const icons: string[] = [], images: string[] = [];
  const svg = createRenderer({
    resolveIcon: (name, color) => (icons.push(`${name} ${color}`), name === "tabler:check" ? null : `app-icon://${name}?${color}`),
    resolveImage: (ref) => (images.push(ref), null),
  }).renderPage(c.presentation!, 0).svg;
  expect(icons).toEqual(["tabler:cloud FF3621", "simple-icons:github 303F47", "tabler:check 303F47"]);
  expect(svg).toContain('href="app-icon://tabler:cloud?FF3621"');
  expect(svg).toContain('href="app-icon://simple-icons:github?303F47"');
  expect(images).toEqual([iconify("tabler:check", "303F47")]);
  // 手元の画像や URL の画像はアイコンにしない
  expect([iconOf("/img/logo.png"), iconOf(png("https://example.com/a.svg"))]).toEqual([null, null]);
});

test("通常の画像に指定した色付き Iconify SVG は resolveIcon に渡さない", async () => {
  const src = "https://api.iconify.design/tabler/cloud.svg?color=%23303F47";
  const c = await compileDeck({ title: "画像とアイコン", body: [
    { type: "image", src, w: 1, h: 1 },
    { type: "icon", icon: "tabler:cloud", size: 0.4 },
  ] }, B);
  const icons: string[] = [], images: string[] = [];
  const svg = createRenderer({
    resolveIcon: (name, color) => (icons.push(`${name} ${color}`), "app-icon://cloud"),
    resolveImage: (ref) => (images.push(ref), "app-image://cloud"),
  }).renderPage(c.presentation!, 0).svg;
  expect(icons).toEqual(["tabler:cloud 303F47"]);
  expect(images).toEqual([png(src)]);
  expect(svg).toContain('href="app-image://cloud"');
  expect(svg).toContain('href="app-icon://cloud"');
  expect(iconOf(png(src, 512).replace("output=png", "output=webp"))).toBeNull();
});

test("同じデッキの masters・layouts・ページサイズ・ページ順を直すと、キャッシュを更新する", async () => {
  const p = (await compileDeck([{ title: "一", body: [{ type: "card", text: "本文", backgroundColor: "ACCENT" }] }, { title: "二", body: [] }], B)).presentation!;
  const renderer = createRenderer();
  let before = renderer.renderPage(p, 0);
  for (const change of [
    () => { for (const c of p.masters![0]!.pageProperties.colorScheme.colors) c.color = { red: 1, green: 0, blue: 1 }; },
    () => { p.layouts![0]!.pageProperties = { pageBackgroundFill: { solidFill: { color: { rgbColor: { green: 1 } } } } }; },
    () => { p.pageSize = { width: { magnitude: 720, unit: "PT" }, height: { magnitude: 480, unit: "PT" } }; },
    () => { p.slides!.reverse(); },
  ]) {
    change();
    const after = renderer.renderPage(p, 0);
    expect(after).not.toBe(before);
    expect(after).toEqual(createRenderer().renderPage(p, 0));
    expect(renderer.renderPage(p, 0)).toBe(after);
    before = after;
  }
});

test("masters・layouts が未指定か空配列なら、代わりに渡した下地の変更もキャッシュに反映する", async () => {
  for (const empty of [undefined, []]) {
    const p = (await compileDeck({ title: "下地", body: [] }, B)).presentation!;
    const bases = { masters: p.masters!, layouts: p.layouts! };
    p.masters = empty;
    p.layouts = empty;
    const renderer = createRenderer(bases);
    let before = renderer.renderPage(p, 0);
    for (const change of [
      () => { for (const c of bases.masters[0]!.pageProperties.colorScheme.colors) c.color = { red: 1, green: 0, blue: 1 }; },
      () => { bases.layouts[0]!.pageProperties = { pageBackgroundFill: { solidFill: { color: { rgbColor: { green: 1 } } } } }; },
    ]) {
      change();
      const after = renderer.renderPage(p, 0);
      expect(after).not.toBe(before);
      expect(after).toEqual(createRenderer(bases).renderPage(p, 0));
      expect(renderer.renderPage(p, 0)).toBe(after);
      before = after;
    }
  }
});

test("1 ページを直しても、ほかのページの ID と SVG は変わらず、SVG の要素から元の JSON に戻れる", async () => {
  const before = [
    { title: "一", body: [{ type: "text", text: "最初のページ" }] },
    { title: "二", body: [{ type: "text", text: "直す前" }] },
    { title: "三", body: [{ type: "text", text: "最後のページ" }] },
  ];
  const after = structuredClone(before);
  after[1]!.body[0]!.text = "直した";
  after[1]!.body.push({ type: "text", text: "足した段落" });
  const renderer = createRenderer();
  const a = (await compileDeck(before, B)).presentation!, b = (await compileDeck(after, B)).presentation!;
  const ra = [0, 1, 2].map((i) => renderer.renderPage(a, i)), rb = [0, 1, 2].map((i) => renderer.renderPage(b, i));
  expect(rb[0]).toBe(ra[0]!); // 描き直さずに前の結果を返す
  expect(rb[2]).toBe(ra[2]!);
  expect(rb[1]!.svg).not.toBe(ra[1]!.svg);
  expect(b.slides!.map((s) => s.objectId)).toEqual(["p1", "p2", "p3"]);

  const added = find(b.slides![1]!.pageElements!, "/1/body/1");
  expect(JSON.stringify(added.shape.text)).toContain("足した段落");
  expect(at(after, added.odPath).text).toBe("足した段落");
  expect(rb[1]!.svg).toContain(`data-kumu-id="${added.objectId}" data-kumu-path="/1/body/1"`);
  expect(rb[1]!.svg).toMatch(/^<svg [^>]*data-kumu-id="p2" data-kumu-path="\/1"/);

  const bad = await compileDeck([before[0], { title: "二", body: [{ type: "text", txt: "x" }] }], B);
  expect(bad.presentation).toBeNull();
  expect(bad.diagnostics).toMatchObject([{ rule: "json/spec", severity: "error", where: "spec[1].body[0]（text）", path: "/1/body/0/txt" }]);
}, 60_000);

type Od = { compileDeck: typeof compileDeck; createRenderer: typeof createRenderer; mountViewer: typeof mountViewer };

test.skipIf(!existsSync(CHROME))("厳しい CSP のブラウザーで JSON を組んで描き、独自の scheme の画像を使い、危ないリンクと文字を実行しない。直したページだけを差し替える", () => withDir(async (dir) => {
  const entry = join(dir, "entry.ts");
  writeFileSync(entry, `import { compileDeck } from ${JSON.stringify(join(SRC, "compile-deck.ts"))};
import { createRenderer, mountViewer } from ${JSON.stringify(join(SRC, "viewer.ts"))};
Object.assign(globalThis, { od: { compileDeck, createRenderer, mountViewer } });`);
  const r = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", minify: true });
  if (!r.success) throw new Error(r.logs.map(String).join("\n"));
  const bundle = (await r.outputs[0]!.text()).replace(/<\/script/gi, "<\\/script");

  async function run(od: Od, png: number[]): Promise<string> {
    const check = (ok: unknown, message: string): void => { if (!ok) throw new Error(message); };
    const deck = (text: string) => [
      { title: "危ない文字とリンク", body: [{ type: "text", text: "</text><script>window.bad=1</script> & [危ない](javascript:window.bad=2) [外](https://example.com/)" }, { type: "image", src: "img/logo.png", w: 1 }] },
      { title: "直すページ", body: [{ type: "text", text }] },
    ];
    const opts = { copyright: "© Example", files: { "img/logo.png": new Uint8Array(png) } };
    const c1 = await od.compileDeck(deck("直す前"), opts);
    check(c1.presentation, `組めない: ${JSON.stringify(c1.diagnostics)}`);
    const renderer = od.createRenderer({ resolveImage: (u) => (u === "/img/logo.png" ? "kumu-asset://img/logo.png" : null) });
    const root = document.getElementById("root")!;
    root.style.height = "540px";
    let seen = (_: string[]) => {}, hint = "";
    const found = new Promise<string[]>((r) => { seen = r; });
    const viewer = od.mountViewer(root, c1.presentation as Presentation, { renderer, diagnostics: c1.diagnostics, onDiagnostics: (_p, ds) => { hint = ds.find((d) => d.rule === "layout/font-missing")?.message ?? ""; seen(ds.map((d) => d.rule)); } });
    const draft = root.querySelector<SVGSVGElement>("svg[data-kumu-id]")!;
    check(draft.style.visibility === "hidden", "書体がそろうまではページを見せない");
    const ds = await found;
    check(ds.includes("layout/font-missing"), "書体がないことをデータで返す");
    check(hint.includes("fonts.googleapis.com") && hint.includes("@font-face"), `取れなかった書体に、許可する URL と @font-face の書き方を示す: ${hint}`);
    const svg = root.querySelector<SVGSVGElement>("svg[data-kumu-id]")!;
    check(svg.style.visibility === "", "書体を待ったあとはページを見せる");
    check(svg.querySelector('image[href="kumu-asset://img/logo.png"]'), "独自の scheme の画像を描く");
    check(!document.querySelector("svg script") && !svg.querySelector('a[href^="javascript"]') && !(window as any).bad, "スクリプトも javascript: のリンクも描かない");
    check(svg.querySelector('a[href="https://example.com/"]'), "https のリンクは残す");
    check(svg.textContent!.includes("</text><script>window.bad=1</script> &"), "文字はそのまま見せる");
    check(svg.querySelector('[data-kumu-path="/0/body/0"]')?.textContent?.includes("危ない"), "要素から元の JSON の場所に戻れる");

    const c2 = await od.compileDeck(deck("直した"), opts);
    viewer.update(c2.presentation!, c2.diagnostics);
    check(root.querySelector("svg[data-kumu-id]") === svg, "見ているページが変わらなければ SVG を差し替えない");
    viewer.next();
    check(root.querySelector('svg[data-kumu-id="p2"] [data-kumu-path="/1/body/0"]')?.textContent?.includes("直した"), "直したページを描く");
    viewer.destroy();
    return "pass";
  }

  const png = [...readFileSync(join(ROOT, "fixtures/assets/gcp/bigquery.png"))];
  const test = `const violations = [];
// Google Fonts は CSP で止まる（止まったことを layout/font-missing で返すかを見る）。ほかの違反は出さない
document.addEventListener("securitypolicyviolation", (e) => { if (!e.blockedURI.startsWith("https://fonts.googleapis.com/")) violations.push(e.violatedDirective + " " + e.blockedURI); });
const out = document.createElement("pre"); out.id = "result";
(${run.toString()})(globalThis.od, ${JSON.stringify(png)})
  .then((r) => { out.textContent = violations.length ? "CSP: " + violations.join(", ") : r; }, (e) => { out.textContent = String(e); })
  .finally(() => document.body.append(out));`.replace(/<\/script/gi, "<\\/script");
  const sha = (s: string): string => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;
  const csp = `default-src 'none'; script-src ${sha(bundle)} ${sha(test)}; img-src kumu-asset: data:`;
  const html = join(dir, "index.html");
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><div id="root"></div><script>${bundle}</script><script>${test}</script>`);
  const { stdout } = await promisify(execFile)(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`,
    "--virtual-time-budget=10000", "--dump-dom", pathToFileURL(html).href], { timeout: 60_000, maxBuffer: 8 << 20 });
  expect(/<pre id="result">([^]*?)<\/pre>/.exec(stdout)?.[1] ?? stdout.slice(-2000)).toBe("pass");
}), 120_000);
