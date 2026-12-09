import { expect, test } from "bun:test";
import { compileToSceneDetailed } from "@kumu/slides-core/layout/compile-scene";
import { loadDeck, presentationOf } from "../src/engine.ts";
import { lint } from "../src/lint.ts";
import { pageKey } from "../src/google/notes.ts";
import { pagesOf, chosen } from "../src/google/build.ts";
import { sceneDiagnostics } from "../src/html-deck.ts";
import { memoryFs } from "@kumu/core/fs";

const refs = { S1: { title: "公式", url: "https://example.com", external: true, category: "official" }, S2: { title: "会議", category: "meeting", external: false } };
const facts = { F1: { claim: "3倍", category: "number", sources: ["S1", "S2"], status: "verified" }, F2: { claim: "6倍", category: "computed", derivedFrom: ["F1"], status: "checked" } };
const page = (extra = {}) => ({ apiVersion: "slides/v1", kind: "page", title: "結果", body: [{ type: "text", text: "約3倍" }], ...extra });
const files = (p = page(), extra = {}) => ({ "p.json": JSON.stringify(p), ...extra });
const deck = (extra = {}) => ({ apiVersion: "slides/v1", kind: "deck", name: "参照", pages: ["p.json"], references: refs, facts, ...extra });
const compile = (p = page(), d = deck()) => compileToSceneDetailed(d, { copyright: "", files: files(p), logWarnings: false });
const check = async (p = page(), d = deck(), options = {}) => {
  const l = await loadDeck(d, { copyright: "", files: files(p), logWarnings: false });
  return { l, ds: await lint(presentationOf(l), { referenceMeta: l.deck.referenceMeta, ...options }) };
};

test("参照配列は既存の手書き出典と同じ要求・ハッシュになり、全件非表示なら出典行を置かない", async () => {
  const a = await check(page({ source: ["S1", { id: "S2", note: "検証" }] }));
  const b = await check(page({ source: "[公式](https://example.com)・会議（検証）" }));
  expect(Object.values(pagesOf(a.l.deck, a.l.requests)[1])).toEqual(Object.values(pagesOf(b.l.deck, b.l.requests)[1]));
  const hidden = compile(page({ source: [{ id: "S2", hidden: true }] }));
  const none = compile(page());
  expect(hidden.scene.pages).toEqual(none.scene.pages);
});
test("重複を初出順でまとめ、可視を残し、note と factIds の警告を出す", () => {
  const c = compile(page({ source: [{ id: "S1", hidden: true, note: "非表示" }, { id: "S1", note: "節1" }, { id: "S1", note: "節2" }], factIds: ["F2", "F2"] }));
  const m = Object.values(c.meta.referenceMeta!)[0]!;
  expect(m.refs).toEqual([{ id: "S1", hidden: false }]);
  expect(m.factIds).toEqual(["F2"]);
  expect(c.meta.warnings.join("\n")).toContain("重複");
  expect(c.meta.warnings.join("\n")).toContain("note を描画しない");
});
test("単体ページ・未知 ID・空配列・排他指定は JSON の場所を付けて止める", () => {
  expect(() => compileToSceneDetailed(page({ source: ["S1"] }), { copyright: "" })).toThrow("単体ページ");
  for (const p of [page({ source: [] }), page({ factIds: [] }), page({ source: [{ id: "S3" }] }), page({ factIds: ["F3"] })]) expect(() => compile(p)).toThrow();
  try { compile(page({ source: [{ id: "bad" }] })); throw new Error("検証されなかった"); } catch (e: any) { expect(e.origin.pointer).toBe("/source/0/id"); }
  expect(() => compile(page(), deck({ references_file: "refs.json" }))).toThrow("同時");
  expect(() => compile(page(), deck({ references_file: "refs.json", references: null, facts: null }))).toThrow();
  expect(() => compile(page({ source: [{ id: "S1", unknown: true }] }))).toThrow("unknown");
});
test("ネストしたデッキは独立スコープで、親にしかない ID の直し方を示す", () => {
  const fs = memoryFs({
    "root.json": JSON.stringify(deck({ pages: ["child.json"] })),
    "child.json": JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "子", pages: ["p.json"] }),
    "p.json": JSON.stringify(page({ source: ["S1"] })),
  });
  expect(() => compileToSceneDetailed("root.json", { copyright: "", fs })).toThrow("同じ references_file");
});
test("外部台帳を VirtualFS だけで共有し依存ファイルを記録する。未使用警告はインラインだけ", () => {
  const data = { apiVersion: "references/v1", kind: "references", references: refs, facts };
  const fs = memoryFs({ "refs.json": JSON.stringify(data), "p.json": JSON.stringify(page({ source: ["S1"], factIds: ["F1"] })) });
  const input = { apiVersion: "slides/v1", kind: "deck", name: "共有", pages: ["p.json"], references_file: "refs.json" };
  const c = compileToSceneDetailed(input, { copyright: "", fs, logWarnings: false });
  expect(c.meta.readFiles.some((s) => s.endsWith("refs.json"))).toBe(true);
  expect(c.meta.warnings.some((s) => s.includes("使われていない"))).toBe(false);
  expect(compile(page(), deck({ facts: {} })).meta.warnings.some((s) => s.includes("使われていない"))).toBe(true);
});
test("非表示と社外可否で no-source と internal-source を判定する", async () => {
  for (const external of [false, true]) {
    const { ds } = await check(page({ source: [{ id: "S2", hidden: true }], factIds: ["F1"] }), deck({ external }));
    expect(ds.some((d) => d.rule === "json/no-source")).toBe(external);
    expect(ds.some((d) => d.rule === "json/internal-source")).toBe(false);
  }
  for (const externalValue of [false, undefined]) {
    const { ds } = await check(page({ source: ["S2"] }), deck({ external: true, references: { ...refs, S2: { title: "社内", ...(externalValue === undefined ? {} : { external: externalValue }) } } }));
    expect(ds.find((d) => d.rule === "json/internal-source")?.severity).toBe("error");
  }
});
test("事実照合はページの閉包に絞り、factIds 省略時は全台帳に戻る。HTML も同じ診断を返す", async () => {
  const { l, ds } = await check(page({ factIds: ["F1"], source: ["S1"], body: [{ type: "text", text: "6倍" }] }));
  expect(ds.some((d) => d.rule === "json/unbacked-number")).toBe(true);
  expect((await sceneDiagnostics(l, [], "")).some((d) => d.rule === "json/unbacked-number")).toBe(true);
  const fallback = await check(page({ source: ["S1"], body: [{ type: "text", text: "6倍" }] }));
  expect(fallback.ds.some((d) => d.rule === "json/unbacked-number")).toBe(false);
  expect((await lint(presentationOf(l))).some((d) => d.rule === "json/unbacked-number")).toBe(false);
});

test("spotlight は元ページの参照と事実を引き継ぐ", () => {
  const p = page({ source: ["S1"], factIds: ["F2"], body: [{ type: "tag", id: "target", text: "強調" }] });
  const fs = memoryFs(files(p, { "spot.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "spotlight", base: "p.json", focus: ["target"] }) }));
  const c = compileToSceneDetailed(deck({ pages: ["p.json", "spot.json"] }), { copyright: "", fs, logWarnings: false });
  const [first, second] = Object.values(c.meta.referenceMeta!);
  expect(first?.refs).toEqual(second?.refs);
  expect(second?.factIds).toEqual(["F2"]);
});
test("Google の並べ替え後も対応する手元ページの事実だけを点検する", async () => {
  const l = await loadDeck(deck({ pages: ["p.json", "q.json"] }), { copyright: "", logWarnings: false, files: files(page({ source: ["S1"], factIds: ["F1"], body: [{ type: "text", text: "6倍" }] }), { "q.json": JSON.stringify(page({ source: ["S1"], factIds: ["F2"], body: [{ type: "text", text: "6倍" }] })) }) });
  const local = presentationOf(l), hashes = pagesOf(l.deck, l.requests)[1];
  const names = Object.fromEntries(Object.entries(l.deck.pageNames).map(([name, id]) => [id, name]));
  const google = { ...local, slides: [...local.slides].reverse().map((p: any, i: number) => ({ ...p, objectId: `google_${i}k${pageKey(names[p.objectId]!)}h${hashes[p.objectId]}` })) };
  const ds = await lint(google, { local: { deck: local, hashes: pagesOf(l.deck, l.requests)[1], pageNames: l.deck.pageNames }, referenceMeta: l.deck.referenceMeta });
  expect(ds.filter((d) => d.rule === "json/unbacked-number").map((d) => d.page)).toEqual([2]);
});


test("参照ファイルを部分ビルド対象にすると、自動差分ビルドへの案内で止める", async () => {
  const { l } = await check(page({ source: ["S1"] }));
  expect(() => chosen(["refs.json"], l.deck, null, { fileKind: () => "references", specNames: () => [], themePath: () => null })).toThrow("参照ファイルはページ単位では選べない");
});

test("Google 側で出典行を消した場合は、手元の可視宣言で no-source を抑制しない", async () => {
  for (const external of [false, true]) for (const hidden of [false, true]) {
    const { l } = await check(page({ source: [{ id: "S1", hidden }] }), deck({ external }));
    const local = presentationOf(l), hashes = pagesOf(l.deck, l.requests)[1], saved = structuredClone(local);
    const slide = saved.slides[0]!;
    slide.objectId += `h${hashes[slide.objectId]}`;
    const opts = { referenceMeta: l.deck.referenceMeta, local: { deck: local, hashes, pageNames: l.deck.pageNames } };
    expect((await lint(saved, opts)).some((d) => d.rule === "json/no-source")).toBe(hidden && external);
    const before = slide.pageElements.length;
    slide.pageElements = slide.pageElements.filter((e: any) => !JSON.stringify(e.shape?.text ?? {}).includes("出典"));
    expect(before - slide.pageElements.length).toBe(hidden ? 0 : 1);
    expect((await lint(saved, opts)).some((d) => d.rule === "json/no-source")).toBe(!hidden || external);
    expect((await lint(saved)).some((d) => d.rule === "json/no-source")).toBe(true);
  }
});
