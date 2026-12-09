import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { compileDeck } from "../src/compile-deck.ts";
import { compileToSceneDetailed } from "../src/layout/compile-scene.ts";
import { memoryFs } from "@kumu/core/fs";
import { resolveDeckTheme } from "../src/theme.ts";
import { specBrief, specCheck, specSchema, SPEC_DECK } from "../src/spec/schema.ts";

const page = { apiVersion: "slides/v1", kind: "page", title: "本文", body: [] };
const deck = (selection: Record<string, unknown> = {}, pages = ["p.json"]) => ({ apiVersion: "slides/v1", kind: "deck", name: "テーマ", ...selection, pages });
const raw = { colors: { ACCENT: "123ABC" }, font: "Noto Sans JP", cornerRadius: 0.25 };
const themeFile = (body: object = raw) => JSON.stringify({ apiVersion: "slides/v1", kind: "theme", ...body });
const opts = { copyright: "", logWarnings: false };
const files = { "/work/p.json": JSON.stringify(page), "/work/themes/acme.json": themeFile() };
const warnings = (ds: { rule: string; message: string }[]) => ds.filter((d) => d.rule === "build/warning" && d.message.includes("内側のデッキ"));

for (const input of ["./themes/acme.json", "themes/acme.json", "../work/themes/acme.json", "/work/themes/acme.json"])
  test(`ブラウザーの files だけで ${input} のテーマを解き、stem を名前にする`, async () => {
    const all = { ...files, "/work/deck.json": JSON.stringify(deck({ theme_file: input })) };
    const result = await compileDeck("/work/deck.json", { ...opts, files: all, themeDirs: ["壊れた.json"] });
    expect(result.scene?.themeName).toBe("acme");
    const loaded = compileToSceneDetailed("/work/deck.json", { ...opts, files: all });
    expect(loaded.themeCtx.radius).toBe(0.25);
    expect(loaded.themeCtx.palette.HYPERLINK).toBe("123ABC");
  });

test("探索フォルダは cwd 基準で先頭が勝ち、既定 navy も上書きできる", async () => {
  const fs = memoryFs({
    "one/navy.json": themeFile(), "two/navy.json": themeFile({ colors: { ACCENT: "EEEEEE" } }),
  }, "/work");
  const l = compileToSceneDetailed(page, { ...opts, fs, themeDirs: ["one", "two"] });
  expect(l.theme).toBe("navy");
  expect(l.themeCtx.palette.HYPERLINK).toBe("123ABC");
  const result = await compileDeck(page, { ...opts, themeDirs: ["missing"] });
  expect(result.scene?.themeName).toBe("navy");
  for (const theme of [undefined, "navy"]) {
    const bad = await compileDeck(deck(theme === undefined ? {} : { theme_name: theme }), { ...opts, files: { "p.json": JSON.stringify(page) }, themeDirs: ["bad.json"] });
    expect(bad.scene).toBeNull();
    expect(bad.diagnostics[0]!.message).toContain("--theme-dir にはフォルダ");
  }
  const missing = await compileDeck(deck({ theme_name: "unknown" }), { ...opts, files: { "p.json": JSON.stringify(page) }, themeDirs: ["missing", "also-missing"] });
  expect(missing.diagnostics[0]!.message).toContain("/missing/unknown.json（なし）");
  expect(missing.diagnostics[0]!.message).toContain("/also-missing/unknown.json（なし）");
  expect(missing.diagnostics[0]!.message).toContain("blue, navy, white");
});

test("直書きは inline になり、値渡しの画像は fs.cwd()、ファイルの画像は deck.json から解く", async () => {
  const image = new Uint8Array(readFileSync(new URL("../../../fixtures/parity/img/wide.png", import.meta.url)));
  const input = { ...raw, pageLayouts: { page: { areas: { logo: { x: 1, y: 5, w: 2, h: 1, content: [{ type: "image", src: "logo.png" }] } } } } };
  for (const fromFile of [false, true]) {
    const root = fromFile ? "/work" : "/cwd";
    const all = { [`${root}/p.json`]: JSON.stringify(page), [`${root}/logo.png`]: image, "/work/deck.json": JSON.stringify(deck({ theme: input })) };
    const result = await compileDeck(fromFile ? "/work/deck.json" : deck({ theme: input }), { ...opts, fs: memoryFs({}, "/cwd"), files: all, themeDirs: ["bad.json"] });
    expect(result.scene?.themeName).toBe("inline");
    expect(result.scene!.pages[0]!.nodes.some((n: any) => n.kind === "image" && n.ref === `${root}/logo.png`)).toBe(true);
  }
  const badTheme = { pageLayouts: { page: { areas: { logo: { x: 1, y: 5, w: 2, h: 1, content: [{ type: "text", text: 1 }] } } } } };
  const bad = await compileDeck("/work/deck.json", { ...opts, files: { ...files, "/work/deck.json": JSON.stringify(deck({ theme: badTheme })) } });
  expect(bad.diagnostics).toMatchObject([{ file: "/work/deck.json", path: "/theme/pageLayouts/page/areas/logo/content/0/text" }]);
  expect(bad.diagnostics[0]!.message).toStartWith("/work/deck.json.theme.pageLayouts.page.areas.logo.content[0]");
});

test("外部テーマの画像はテーマのフォルダから解く", async () => {
  const image = new Uint8Array(readFileSync(new URL("../../../fixtures/parity/img/wide.png", import.meta.url)));
  const body = { pageLayouts: { page: { areas: { logo: { x: 1, y: 5, w: 2, h: 1, content: [{ type: "image", src: "logo.png" }] } } } } };
  const result = await compileDeck("/work/deck.json", { ...opts, files: {
    ...files, "/work/deck.json": JSON.stringify(deck({ theme_file: "./themes/acme.json" })), "/work/themes/acme.json": themeFile(body), "/work/themes/logo.png": image,
  } });
  expect(result.scene!.pages[0]!.nodes.some((n: any) => n.kind === "image" && n.ref === "/work/themes/logo.png")).toBe(true);
});

test("ヘッダーを省いた値渡しのデッキも、外側のテーマを適用し、不正値を警告に落とさない", async () => {
  const image = new Uint8Array(readFileSync(new URL("../../../fixtures/parity/img/wide.png", import.meta.url)));
  const inline = { ...raw, pageLayouts: { page: { areas: { logo: { x: 1, y: 5, w: 2, h: 1, content: [{ type: "image", src: "logo.png" }] } } } } };
  const options = { ...opts, fs: memoryFs({}, "/work"), files: { ...files, "/work/logo.png": image }, themeDirs: ["themes"] };
  for (const selection of [{ theme: inline }, { theme_name: "acme" }, { theme_file: "./themes/acme.json" }]) {
    const input = { name: "値渡し", pages: ["p.json"], ...selection };
    const loaded = compileToSceneDetailed(input, options);
    expect(loaded.meta.name).toBe("値渡し");
    expect(loaded.theme).toBe("theme" in selection ? "inline" : "acme");
    expect(loaded.themeCtx.radius).toBe(0.25);
    const result = await compileDeck(input, options);
    expect(warnings(result.diagnostics)).toEqual([]);
    if ("theme" in selection) expect(result.scene!.pages[0]!.nodes.some((n: any) => n.kind === "image" && n.ref === "/work/logo.png")).toBe(true);
  }
  for (const selection of [{ theme: { font: "unknown" } }, { theme_name: "missing" }, { theme_file: "missing.json" }]) {
    const result = await compileDeck({ name: "値渡し", pages: ["p.json"], ...selection }, options);
    expect(result.scene).toBeNull();
    expect(result.diagnostics[0]!.severity).toBe("error");
    if ("theme" in selection) expect(result.diagnostics[0]!.path).toBe("/theme/font");
  }
  const nested = { name: "値渡し", theme: raw, pages: ["sub.json"] };
  const result = await compileDeck(nested, { ...options, files: { ...options.files, "/work/sub.json": JSON.stringify(deck({ theme_name: "white" })) } });
  expect(result.scene?.themeName).toBe("inline");
  expect(warnings(result.diagnostics)).toMatchObject([{ file: "/work/sub.json", path: "/theme_name" }]);
});

for (const [theme, key] of [[{ apiVersion: "slides/v1" }, "apiVersion"], [{ kind: "theme" }, "kind"], [{ $schema: "schema" }, "$schema"], [{ colros: {} }, "colros"], [{ cornerRadius: -1 }, "cornerRadius"], [3, ""], [[], ""], [null, ""]] as const)
  test(`不正な直書き ${JSON.stringify(theme)} は /theme/${key} の診断で止まる`, async () => {
    const result = await compileDeck("/work/deck.json", { ...opts, files: { ...files, "/work/deck.json": JSON.stringify(deck({ theme })) } });
    expect(result.scene).toBeNull();
    expect(result.diagnostics).toMatchObject([{ file: "/work/deck.json", path: `/theme${key ? `/${key}` : ""}` }]);
    if (["apiVersion", "kind", "$schema"].includes(key)) expect(result.diagnostics[0]!.message).toContain("インラインのテーマには不要");
  });

test("inline は名前指定とファイル名で拒否し、空の直書きは受け入れる。LoadOptions の指定が勝つ", async () => {
  for (const selection of [{ theme_name: "inline" }, { theme_file: "./inline.json" }, { theme_name: "bad name" }, { theme_name: "" }]) {
    const r = await compileDeck(deck(selection), { ...opts, files: { "p.json": JSON.stringify(page), "inline.json": themeFile() } });
    expect(r.scene).toBeNull();
    expect(r.diagnostics[0]!.message).toContain(Object.values(selection)[0]!.includes("inline") ? "予約名" : "theme");
  }
  expect((await compileDeck(deck({ theme: {} }), { ...opts, files: { "p.json": JSON.stringify(page) } })).scene?.themeName).toBe("inline");
  expect((await compileDeck(deck({ theme_file: "./missing.json" }), { ...opts, theme: {}, files: { "p.json": JSON.stringify(page) } })).scene?.themeName).toBe("inline");
});

for (const outerDeck of [false, true])
  test(`入れ子のテーマは解決後に比較し、読めなくても警告だけにする（外側 deck: ${outerDeck}）`, async () => {
    for (const [selection, same] of [
      [{ theme_name: "white" }, false], [{ theme_file: "./missing.json" }, false], [{ theme_name: "missing" }, false],
      [{ theme: { apiVersion: "slides/v1" } }, false], [{ theme: 42 }, false],
      [{ theme_file: "../themes/acme.json" }, true], [{ theme: raw }, true],
    ] as const) {
      const all = { ...files, "/work/sub/deck.json": JSON.stringify(deck(selection, ["../p.json"])), "/work/deck.json": JSON.stringify(deck({ theme_file: "./themes/acme.json" }, ["sub/deck.json"])) };
      const r = await compileDeck(outerDeck ? "/work/deck.json" : ["/work/sub/deck.json"], { ...opts, files: all, ...(outerDeck ? {} : { themeFile: "/work/themes/acme.json" }) });
      expect(r.scene).not.toBeNull();
      expect(warnings(r.diagnostics)).toHaveLength(same ? 0 : 1);
      if (!same) expect(warnings(r.diagnostics)).toMatchObject([{ file: "/work/sub/deck.json", path: `/${Object.keys(selection)[0]}` }]);
    }
    const all = { ...files, "/work/sub/deck.json": JSON.stringify(deck({ theme_name: "navy" }, ["../p.json"])), "/work/deck.json": JSON.stringify(deck({ theme: raw }, ["sub/deck.json"])) };
    const r = await compileDeck(outerDeck ? "/work/deck.json" : ["/work/sub/deck.json"], { ...opts, files: all, themeDirs: ["bad.json"], ...(outerDeck ? {} : { theme: raw }) });
    expect(r.scene).not.toBeNull();
    expect(warnings(r.diagnostics)[0]!.message).toContain("読めない");
  });

test("配列入力の入れ子も既定 navy と比較し、同じ直書きには警告しない", async () => {
  const all = { ...files, "/work/sub.json": JSON.stringify(deck({ theme_name: "white" })) };
  expect(warnings((await compileDeck(["/work/sub.json"], { ...opts, files: all })).diagnostics)).toHaveLength(1);
  all["/work/sub.json"] = JSON.stringify(deck({ theme: raw }));
  expect(warnings((await compileDeck(deck({ theme: raw }, ["/work/sub.json"]), { ...opts, files: all })).diagnostics)).toEqual([]);
});

test("スキーマは用途別の 3 キーと排他制約を出す", () => {
  const schema = specSchema(), properties = schema.$defs.deck.properties;
  expect(properties.theme).toMatchObject({ $ref: "#/$defs/themeInline" });
  expect(properties.theme_name.type).toBe("string");
  expect(properties.theme_file.type).toBe("string");
  expect(schema.$defs.deck.allOf).toEqual(expect.arrayContaining([
    ...["theme", "theme_name", "theme_file"].flatMap((a, i, keys) => keys.slice(i + 1).map((b) => ({ not: { required: [a, b] } }))),
    ...["references", "facts"].map((key) => ({ not: { required: [key, "references_file"] } })),
  ]));
  expect(schema.$defs.deck.allOf).toHaveLength(5);
  expect(schema.$defs.themeInline.properties.apiVersion).toBeUndefined();
  expect(specBrief()).toContain("theme_name・theme_file と同時に書けない");
  expect(() => specCheck({ name: "x", pages: ["p.json"], theme: { colros: {} } }, SPEC_DECK, "deck")).toThrow("知らないキー colros");
});

test("テーマのキーは、値が空や null でも同時指定できず、内側や API の指定も排他になる", async () => {
  for (const selection of [
    { theme: {}, theme_name: "navy" }, { theme: {}, theme_file: "./themes/acme.json" },
    { theme_name: "navy", theme_file: "./themes/acme.json" }, { theme: {}, theme_name: "navy", theme_file: "./themes/acme.json" },
    { theme: null, theme_file: "" },
  ]) {
    for (const nested of [false, true]) {
      const result = await compileDeck("/work/deck.json", { ...opts, files: {
        ...files, "/work/deck.json": JSON.stringify(nested ? deck({ theme_name: "navy" }, ["sub.json"]) : deck(selection)), "/work/sub.json": JSON.stringify(deck(selection)),
      } });
      expect(result.scene).toBeNull();
      expect(result.diagnostics[0]!.message).toContain("同時に書けない");
      expect(result.diagnostics[0]!.file).toBe(nested ? "/work/sub.json" : "/work/deck.json");
    }
    expect(() => specCheck(deck(selection), SPEC_DECK, "deck")).toThrow("同時に書けない");
  }
  for (const selection of [{ theme: {}, themeName: "navy" }, { theme: {}, themeFile: "acme.json" }, { themeName: "navy", themeFile: "acme.json" }]) {
    const result = await compileDeck(page, { ...opts, ...selection });
    expect(result.scene).toBeNull();
    expect(result.diagnostics[0]!.message).toContain("同時に渡せない");
  }
  for (const selection of [{ theme: "navy" }, { theme: "./themes/acme.json" }, { theme_name: "./themes/acme.json" }, { theme_file: {} }, { theme_file: "" }]) {
    expect((await compileDeck(deck(selection), { ...opts, files })).scene).toBeNull();
  }
});

test("直書きの意味検証も元の JSON Pointer を保つ", async () => {
  const cases: [object, string][] = [
    [{ font: "unknown" }, "/font"],
    [{ mono: "unknown" }, "/mono"],
    [{ colors: { TYPO: "123456" } }, "/colors"],
    [{ pageLayouts: { page: { titel: { x: 1 } } } }, "/pageLayouts/page/titel"],
    [{ pageLayouts: { page: { title: { w: 0 } } } }, "/pageLayouts/page/title/w"],
    [{ pageLayouts: { divider: { body: {} } } }, "/pageLayouts/divider/body"],
    [{ pageLayouts: { custom: {} } }, "/pageLayouts/custom"],
    [{ pageLayouts: { custom: { extends: "unknown" } } }, "/pageLayouts/custom/extends"],
    [{ pageLayouts: { page: { areas: { logo: { x: -1, y: 0, w: 1, h: 1 } } } } }, "/pageLayouts/page/areas/logo/x"],
    [{ footer: { pageNumber: { x: 14 } } }, "/footer/pageNumber"],
    [{ footer: { typo: {} } }, "/footer/typo"],
    [{ badgeSlot: { w: 0 } }, "/badgeSlot/w"],
    [{ cover: [{ pageLayout: "missing" }] }, "/cover/0/pageLayout"],
    [{ divider: [{ pageLayout: "cover" }] }, "/divider/0/pageLayout"],
  ];
  for (const [theme, pointer] of cases) {
    const result = await compileDeck("/work/deck.json", { ...opts, files: { ...files, "/work/deck.json": JSON.stringify(deck({ theme })) } });
    expect(result.scene).toBeNull();
    expect(result.diagnostics).toMatchObject([{ file: "/work/deck.json", path: `/theme${pointer}` }]);
  }
});
