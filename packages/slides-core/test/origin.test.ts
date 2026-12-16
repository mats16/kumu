// 読み込み（Load/Parse）・スキーマ検証・Composer 展開のエラーおよび警告が、正規表現逆引きなしで正確な SourceOrigin を持つことを確認する。
import { expect, test } from "bun:test";
import { compileDeck, defineComposer } from "../src/compile-deck.ts";

test("Load/Parse・スキーマ検証エラーが file と JSON Pointer の SourceOrigin を持つ", async () => {
  const missing = await compileDeck("/deck/missing.json", { copyright: "© Example", files: {} });
  expect(missing.scene).toBeNull();
  expect(missing.diagnostics[0]?.origin).toEqual({ file: "/deck/missing.json", pointer: "" });

  const badPage = await compileDeck("/deck/p1.json", {
    copyright: "© Example",
    files: { "/deck/p1.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題", body: [{ type: "text", text: "本文", fontSzie: 12 }] }) },
  });
  expect(badPage.scene).toBeNull();
  expect(badPage.diagnostics[0]?.origin).toEqual({ file: "/deck/p1.json", pointer: "/body/0/fontSzie" });
  expect(badPage.diagnostics[0]?.path).toBe("/body/0/fontSzie");
  expect(badPage.diagnostics[0]?.file).toBe("/deck/p1.json");
});

test("表紙の speaker は文字列や未知の項目を拒み、書き直す位置を示す", async () => {
  for (const [speaker, path, hint] of [
    ["山田", "/speaker", '{"name":'],
    ["", "/speaker", "{}"],
    [null, "/speaker", "{}"],
    [{ nme: "山田" }, "/speaker/nme", "Did you mean name?"],
    [{ type: "guest" }, "/speaker/type", "Unknown key"],
    [{ role: 42 }, "/speaker/role", "string"],
  ] as const) {
    const result = await compileDeck({ type: "cover", title: "題", speaker }, {});
    expect(result.scene).toBeNull();
    expect(result.diagnostics[0]?.path).toBe(path);
    expect(result.diagnostics[0]?.message).toContain(hint);
  }
});

test("Composer 展開のエラーと警告が expandedBy チェーンを含む SourceOrigin を持つ", async () => {
  const composer = defineComposer({
    name: "acme",
    components: {
      callout: {
        schema: { required: { text: "markup" }, optional: { tone: ["info", "warn"] as const } },
        expand: (e, ctx) => {
          if (e.tone === "warn") ctx.warn("注意の文");
          return { type: "text", text: e.text, ...(e.tone === "info" ? { unknownKey: 1 } : {}) };
        },
      },
    },
  });

  const warned = await compileDeck("/deck/p1.json", {
    copyright: "© Example",
    composer,
    files: { "/deck/p1.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題", body: [{ type: "callout", text: "中身", tone: "warn" }] }) },
  });
  expect(warned.scene).not.toBeNull();
  const w = warned.diagnostics.find((d) => d.message.includes("注意の文"));
  expect(w?.origin).toEqual({ file: "/deck/p1.json", pointer: "/body/0" });
  expect(w?.path).toBe("/body/0");
  expect(w?.file).toBe("/deck/p1.json");

  const failed = await compileDeck("/deck/p1.json", {
    copyright: "© Example",
    composer,
    files: { "/deck/p1.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題", body: [{ type: "callout", text: "中身", tone: "info" }] }) },
  });
  expect(failed.scene).toBeNull();
  expect(failed.diagnostics[0]?.origin?.expandedBy?.composer).toBe("acme");
  expect(failed.diagnostics[0]?.origin?.expandedBy?.component).toBe("callout");
  expect(failed.diagnostics[0]?.origin?.expandedBy?.origin).toEqual({ file: "/deck/p1.json", pointer: "/body/0" });
  expect(failed.diagnostics[0]?.path).toBe("/body/0");
  expect(failed.diagnostics[0]?.file).toBe("/deck/p1.json");
});

test("部品の意味の検査（w: fit は tag だけ、表の中の誤りなど）も、元の JSON の場所を持つ", async () => {
  const page = (body: unknown[]) => ({ "/deck/p1.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題", body }) });
  const fit = await compileDeck("/deck/p1.json", { copyright: "c", logWarnings: false, files: page([{ type: "text", text: "本文", w: "fit" }]) });
  expect(fit.scene).toBeNull();
  expect([fit.diagnostics[0]?.file, fit.diagnostics[0]?.path]).toEqual(["/deck/p1.json", "/body/0/w"]);
  // 場所を渡していない検査は、いちばん内の部品の場所になる
  const table = await compileDeck("/deck/p1.json", { copyright: "c", logWarnings: false,
    files: page([{ type: "row", items: [{ type: "table", rows: [["a", "b"], ["c"]], columnRatios: [1, 2, 3] }] }]) });
  expect(table.scene).toBeNull();
  expect([table.diagnostics[0]?.file, table.diagnostics[0]?.path]).toEqual(["/deck/p1.json", "/body/0/items/0"]);
});

test("棒グラフ・リストの項目が組む図形は、その項目の JSON の場所を持つ", async () => {
  const files = { "/deck/p1.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題", body: [
    { type: "bars", items: [{ name: "A", value: 1 }, { name: "B", value: 2 }] },
    { type: "list", items: ["一つ目", "二つ目"] },
  ] }) };
  const c = await compileDeck("/deck/p1.json", { copyright: "c", logWarnings: false, files });
  const pointers = new Set<string>();
  const walk = (n: { origin?: { pointer?: string }; children?: readonly unknown[] }): void => {
    if (n.origin?.pointer !== undefined) pointers.add(n.origin.pointer);
    for (const k of n.children ?? []) walk(k as typeof n);
  };
  for (const n of c.scene!.pages[0]!.nodes) walk(n);
  expect([...pointers].filter((p) => /^\/body\/[01]\/items\/\d+$/.test(p)).sort()).toEqual(["/body/0/items/0", "/body/0/items/1", "/body/1/items/0", "/body/1/items/1"]);
});

test("置き終えてからの処理（矢印のつなぎ・番号と札・重なりの点検）も、元の JSON の場所を持つ", async () => {
  const compile = (body: unknown[]) => compileDeck("/review/page.json", { copyright: "c", logWarnings: false,
    files: { "/review/page.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "Review", body }) } });
  // つなぎ先のない矢印で止める
  const missing = await compile([{ type: "tag", id: "a", text: "A" }, { type: "arrow", from: "a", to: "missing" }]);
  expect(missing.scene).toBeNull();
  expect([missing.diagnostics[0]?.file, missing.diagnostics[0]?.path]).toEqual(["/review/page.json", "/body/1"]);
  // 一部だけ重なる警告
  const overlap = await compile([{ type: "frame", h: 2, items: [{ type: "tag", text: "A", x: 0, y: 0, w: 2, h: 1 }, { type: "tag", text: "B", x: 1, y: 0.5, w: 2, h: 1 }] }]);
  const w = overlap.diagnostics.find((d) => d.message.includes("partially overlap"));
  expect([w?.file, w?.path]).toEqual(["/review/page.json", "/body/0/items/0"]);
  // 矢印の番号と札の文字
  const marked = await compile([{ type: "frame", h: 2, items: [
    { type: "tag", id: "a", text: "A", x: 0, y: 0, w: 2, h: 0.6 }, { type: "tag", id: "b", text: "B", x: 4, y: 0, w: 2, h: 0.6 },
    { type: "arrow", from: "a", to: "b", label: "continue", num: 1 },
  ] }]);
  const texts = new Map<string, string | undefined>();
  const walk = (n: { kind: string; origin?: { pointer?: string }; children?: readonly unknown[]; paragraphs?: { runs: { text: string }[] }[] }): void => {
    if (n.kind === "text") texts.set(n.paragraphs!.map((p) => p.runs.map((r) => r.text).join("")).join(""), n.origin?.pointer);
    for (const k of n.children ?? []) walk(k as typeof n);
  };
  for (const n of marked.scene!.pages[0]!.nodes) walk(n as Parameters<typeof walk>[0]);
  expect([texts.get("continue"), texts.get("1")]).toEqual(["/body/0/items/2/label", "/body/0/items/2/num"]);
});

test("frame の外に出る部品は、置く前に止めても、その部品の場所を持つ", async () => {
  const c = await compileDeck("/review/page.json", { copyright: "c", logWarnings: false,
    files: { "/review/page.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "Review", body: [{ type: "frame", h: 1, items: [{ type: "tag", text: "A", x: 0, y: 0.8, w: 1, h: 0.5 }] }] }) } });
  expect(c.scene).toBeNull();
  expect([c.diagnostics[0]?.file, c.diagnostics[0]?.path]).toEqual(["/review/page.json", "/body/0/items/0"]);
});

test("flow と U 字のコピーも、ノード・辺・札・番号の元の場所を保つ", async () => {
  const compile = (body: unknown[]) => compileDeck("/review/flow.json", { copyright: "c", logWarnings: false,
    files: { "/review/flow.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "Flow", body }) } });
  const flow = await compile([{ type: "flow", nodes: [{ id: "a", text: "Alpha" }, { id: "b", text: "Beta" }], edges: [{ from: "a", to: "b", label: "continue", num: 1 }] }]);
  const u = await compile([{ type: "frame", h: 3, items: [
    { type: "tag", id: "a", text: "Alpha", x: 0, y: 0, w: 2, h: 0.6 }, { type: "tag", id: "b", text: "Beta", x: 4, y: 0, w: 2, h: 0.6 },
    { type: "arrow", from: "a.bottom", to: "b.bottom", label: "continue", num: 1 },
  ] }]);
  for (const [result, arrow, alpha, beta] of [
    [flow, "/body/0/edges/0", "/body/0/nodes/0", "/body/0/nodes/1"],
    [u, "/body/0/items/2", "/body/0/items/0", "/body/0/items/1"],
  ] as const) {
    expect(result.scene).not.toBeNull();
    const texts = new Map<string, string | undefined>(), lines: string[] = [];
    const walk = (n: import("@kumu/core/scene").SceneNode): void => {
      if (n.kind === "text") texts.set(n.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join(""), n.origin?.pointer);
      if (n.kind === "line") lines.push(n.origin?.pointer ?? "");
      if (n.kind === "group") n.children.forEach(walk);
    };
    result.scene!.pages[0]!.nodes.forEach(walk);
    expect([texts.get("Alpha"), texts.get("Beta"), texts.get("continue"), texts.get("1")]).toEqual([alpha, beta, `${arrow}/label`, `${arrow}/num`]);
    expect(lines).toContain(arrow);
  }
  const invalid = await compile([{ type: "flow", nodes: [{ id: "a", text: "A" }], edges: [{ from: "a", to: "missing" }] }]);
  expect([invalid.diagnostics[0]?.file, invalid.diagnostics[0]?.path]).toEqual(["/review/flow.json", "/body/0/edges/0"]);
});

test("値の入力を編集して組み直しても、古い場所を使わず、入力自体に場所を残さない", async () => {
  const { getOrigin } = await import("@kumu/core/origin");
  const page: { title: string; body: { type: string; text: string | number }[] } = { title: "編集", body: [{ type: "text", text: "A" }, { type: "text", text: "B" }] };
  const initial = JSON.stringify(page);
  expect((await compileDeck(page, { copyright: "", logWarnings: false })).scene).not.toBeNull();
  expect(JSON.stringify(page)).toBe(initial);
  expect(getOrigin(page)).toBeUndefined();
  expect(getOrigin(page.body[0])).toBeUndefined();
  page.body.reverse();
  page.body[0]!.text = 123;
  expect((await compileDeck(page, { copyright: "", logWarnings: false })).diagnostics[0]?.path).toBe("/body/0/text");
  page.body[0] = { type: "text", text: 456 };
  expect((await compileDeck(page, { copyright: "", logWarnings: false })).diagnostics[0]?.path).toBe("/body/0/text");
  expect((await compileDeck([page], { copyright: "", logWarnings: false })).diagnostics[0]?.path).toBe("/0/body/0/text");
});

test("composer の共有テンプレートは呼ぶたびに独立し、別の部品やファイルの場所を残さない", async () => {
  const { getOrigin } = await import("@kumu/core/origin");
  const template = { type: "stack" as const, items: [{ type: "text" as const, text: "shared" }] };
  const composer = defineComposer({ name: "shared-template", components: { shared: { schema: { required: {}, optional: {} }, expand: () => template } } });
  for (const file of ["/a.json", "/b.json"]) {
    const c = await compileDeck(file, { copyright: "", logWarnings: false, composer,
      files: { [file]: JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "共有", body: [{ type: "shared" }, { type: "shared" }] }) } });
    expect(c.scene).not.toBeNull();
    const origins: unknown[] = [];
    const walk = (n: import("@kumu/core/scene").SceneNode): void => {
      if (n.kind === "text" && n.paragraphs.some((p) => p.runs.some((r) => r.text === "shared"))) origins.push({ file: n.origin?.file, pointer: n.origin?.pointer });
      if (n.kind === "group") n.children.forEach(walk);
    };
    c.scene!.pages[0]!.nodes.forEach(walk);
    expect(origins).toEqual([{ file, pointer: "/body/0" }, { file, pointer: "/body/1" }]);
    expect(getOrigin(template.items[0])).toBeUndefined();
  }
});
