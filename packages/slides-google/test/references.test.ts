import { expect, test } from "bun:test";
import { compileToSceneDetailed } from "@kumu/slides-core/layout/compile-scene";
import { loadDeck, presentationOf } from "../src/engine.ts";
import { lint } from "../src/lint.ts";
import { pageKey } from "../src/google/notes.ts";
import { pagesOf, chosen } from "../src/google/build.ts";
import { sceneDiagnostics } from "../src/html-deck.ts";
import { memoryFs } from "@kumu/core/fs";

const refs = { S1: { title: "公式", location: "https://example.com", public: true, category: "official" }, S2: { title: "会議", category: "meeting", public: false } };
const facts = { F1: { claim: "3倍", category: "number", basis: { refs: ["S1", "S2"] }, status: "verified" }, F2: { claim: "6倍", category: "computed", basis: { refs: ["S1"], note: "F1 の 2 倍" }, status: "checked" } };
const page = (extra = {}) => ({ apiVersion: "slides/v1", kind: "page", title: "結果", body: [{ type: "text", text: "約3倍" }], ...extra });
const files = (p = page(), extra = {}) => ({ "p.json": JSON.stringify(p), ...extra });
const deck = (extra = {}) => ({ apiVersion: "slides/v1", kind: "deck", name: "参照", pages: ["p.json"], references: refs, facts, ...extra });
const compile = (p = page(), d = deck()) => compileToSceneDetailed(d, { copyright: "", files: files(p), logWarnings: false });
const check = async (p = page(), d = deck(), options = {}) => {
  const l = await loadDeck(d, { copyright: "", files: files(p), logWarnings: false });
  return { l, ds: await lint(presentationOf(l), { referenceMeta: l.deck.referenceMeta, ...options }) };
};

test("source は記法の文字列だけを受け付け、出典 ID の配列は止める", () => {
  expect(() => compile(page({ source: ["S1"] }))).toThrow("source");
  expect(compile(page({ source: "[公式](https://example.com)" })).scene.pages).toHaveLength(1);
});
test("factIds の重複を警告し、単体ページ・未知 ID・空配列・排他指定は JSON の場所を付けて止める", () => {
  const c = compile(page({ factIds: ["F2", "F2"] }));
  expect(Object.values(c.meta.referenceMeta!)[0]!.factIds).toEqual(["F2"]);
  expect(c.meta.warnings.join("\n")).toContain("重複");
  expect(() => compileToSceneDetailed(page({ factIds: ["F1"] }), { copyright: "" })).toThrow("単体ページ");
  expect(() => compile(page({ factIds: [] }))).toThrow("factIds");
  try { compile(page({ factIds: ["F9"] })); throw new Error("検証されなかった"); } catch (e: any) { expect(e.origin.pointer).toBe("/factIds/0"); }
  expect(() => compile(page(), deck({ references_file: "refs.json" }))).toThrow("同時");
  expect(() => compile(page(), deck({ references_file: "refs.json", references: null, facts: null }))).toThrow();
});
test("ネストしたデッキは独立スコープで、親にしかない ID の直し方を示す", () => {
  const fs = memoryFs({
    "root.json": JSON.stringify(deck({ pages: ["child.json"] })),
    "child.json": JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "子", pages: ["p.json"] }),
    "p.json": JSON.stringify(page({ factIds: ["F1"] })),
  });
  expect(() => compileToSceneDetailed("root.json", { copyright: "", fs })).toThrow("同じ references_file");
});
test("外部台帳を VirtualFS だけで共有し依存ファイルを記録する。未使用警告はインラインだけ", () => {
  const data = { apiVersion: "references/v1", kind: "references", references: refs, facts };
  const fs = memoryFs({ "refs.json": JSON.stringify(data), "p.json": JSON.stringify(page({ factIds: ["F1"] })) });
  const input = { apiVersion: "slides/v1", kind: "deck", name: "共有", pages: ["p.json"], references_file: "refs.json" };
  const c = compileToSceneDetailed(input, { copyright: "", fs, logWarnings: false });
  expect(c.meta.readFiles.some((s) => s.endsWith("refs.json"))).toBe(true);
  expect(c.meta.warnings.some((s) => s.includes("使われていない"))).toBe(false);
  expect(compile(page(), deck({ facts: {} })).meta.warnings.some((s) => s.includes("使われていない"))).toBe(true);
});
test("社外向けでは、社外可でない出典の location へのリンクを出典行でも本文でも止める", async () => {
  const internal = { ...refs, S2: { title: "社内の議事録", location: "https://docs.google.com/document/d/AAAAAAAAAAAAAAAAAAAAAAAA/edit", public: false } };
  const linked = "[社内の議事録](https://docs.google.com/document/d/AAAAAAAAAAAAAAAAAAAAAAAA/view#h1)";
  for (const external of [false, true]) {
    for (const p of [page({ source: linked }), page({ body: [{ type: "text", text: `詳細は ${linked}` }] })]) {
      const { ds } = await check(p, deck({ references: internal }), { external });
      expect(ds.find((d) => d.rule === "ref/nonpublic-source")?.severity).toBe(external ? "error" : undefined);
    }
    const { ds } = await check(page({ source: "社内の議事録" }), deck({ references: internal }), { external });
    expect(ds.some((d) => d.rule === "ref/nonpublic-source")).toBe(false); // リンクのない出典名は、画面で開けないので止めない
  }
});
test("Google の図形・画像・線・チャート全体のリンクも、グループ内を含めて点検する", async () => {
  const url = "https://intra.example.com/report";
  const { l } = await check(page(), deck({ references: { S1: { title: "内部", location: url, public: false } }, facts: {} }));
  const original = presentationOf(l), link = { url };
  const shape = original.slides[0]!.pageElements.find((e: any) => e.shape)!;
  for (const content of [
    { shape: { ...shape.shape, shapeProperties: { ...shape.shape.shapeProperties, link } } },
    { image: { imageProperties: { link } } },
    { line: { lineProperties: { link } } },
    { sheetsChart: { sheetsChartProperties: { chartImageProperties: { link } } } },
  ]) for (const grouped of [false, true]) {
    const p = structuredClone(original), { shape: _, ...base } = shape;
    const element = { ...base, objectId: "linked", ...content };
    p.slides[0]!.pageElements.push(grouped ? { objectId: "group", elementGroup: { children: [element] } } : element);
    for (const external of [false, true]) {
      const ds = await lint(p, { external, referenceMeta: l.deck.referenceMeta });
      expect(ds.some((d) => d.rule === "ref/nonpublic-source")).toBe(external);
    }
  }
});
test("事実照合は指定した事実に絞り、factIds 省略時は全台帳に戻る。HTML も同じ診断を返す", async () => {
  const { l, ds } = await check(page({ factIds: ["F1"], source: "公式", body: [{ type: "text", text: "6倍" }] }));
  expect(ds.some((d) => d.rule === "ref/unbacked-number")).toBe(true);
  expect((await sceneDiagnostics(l, [], "")).diagnostics.some((d) => d.rule === "ref/unbacked-number")).toBe(true);
  const fallback = await check(page({ source: "公式", body: [{ type: "text", text: "6倍" }] }));
  expect(fallback.ds.some((d) => d.rule === "ref/unbacked-number")).toBe(false);
  expect((await lint(presentationOf(l))).some((d) => d.rule === "ref/unbacked-number")).toBe(false);
});

test("spotlight は元ページの事実を引き継ぐ", () => {
  const p = page({ source: "公式", factIds: ["F2"], body: [{ type: "tag", id: "target", text: "強調" }] });
  const fs = memoryFs(files(p, { "spot.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "spotlight", base: "p.json", focus: ["target"] }) }));
  const c = compileToSceneDetailed(deck({ pages: ["p.json", "spot.json"] }), { copyright: "", fs, logWarnings: false });
  const [first, second] = Object.values(c.meta.referenceMeta!);
  expect(first?.factIds).toEqual(["F2"]);
  expect(second?.factIds).toEqual(["F2"]);
});
test("Google の並べ替え後も対応する手元ページの事実だけを点検する", async () => {
  const l = await loadDeck(deck({ pages: ["p.json", "q.json"] }), { copyright: "", logWarnings: false, files: files(page({ source: "公式", factIds: ["F1"], body: [{ type: "text", text: "6倍" }] }), { "q.json": JSON.stringify(page({ source: "公式", factIds: ["F2"], body: [{ type: "text", text: "6倍" }] })) }) });
  const local = presentationOf(l), hashes = pagesOf(l.deck, l.requests)[1];
  const names = Object.fromEntries(Object.entries(l.deck.pageNames).map(([name, id]) => [id, name]));
  const google = { ...local, slides: [...local.slides].reverse().map((p: any, i: number) => ({ ...p, objectId: `google_${i}k${pageKey(names[p.objectId]!)}h${hashes[p.objectId]}` })) };
  const ds = await lint(google, { local: { deck: local, hashes: pagesOf(l.deck, l.requests)[1], pageNames: l.deck.pageNames }, referenceMeta: l.deck.referenceMeta });
  expect(ds.filter((d) => d.rule === "ref/unbacked-number").map((d) => d.page)).toEqual([2]);
});

test("対応先がない・一意でない Google ページも非公開リンクを点検し、別ページの事実は借りない", async () => {
  const url = "https://intra.example.com/report";
  const { l } = await check(page({ source: `[内部](${url})`, factIds: ["F1"], body: [{ type: "text", text: "25%" }] }), deck({ references: { S1: { title: "内部", location: url, public: false } }, facts: { F1: { claim: "3倍", category: "number", basis: { refs: ["S1"] } } } }));
  const original = presentationOf(l), source = original.slides[0]!, hashes = pagesOf(l.deck, l.requests)[1], hash = hashes[source.objectId];
  for (const mode of ["added", "ambiguous", "unhashed-id"]) {
    const local = { deck: structuredClone(original), hashes: { ...hashes } };
    const saved = structuredClone(original);
    saved.slides[0]!.objectId += `h${hash}`;
    const added = structuredClone(source);
    added.objectId = mode === "unhashed-id" ? source.objectId : "google_added";
    saved.slides.push(added);
    if (mode === "ambiguous") {
      const duplicate = structuredClone(source);
      duplicate.objectId = "local_duplicate";
      local.deck.slides.push(duplicate);
      local.hashes[duplicate.objectId] = hash!;
    }
    for (const external of [false, true]) {
      const ds = await lint(saved, { local, external, referenceMeta: l.deck.referenceMeta });
      expect(ds.filter((d) => d.rule === "ref/nonpublic-source").map((d) => d.page)).toEqual(external ? [1, 2] : []);
      expect(ds.some((d) => d.page === 1 && d.rule === "ref/unverified-fact")).toBe(mode !== "ambiguous");
      expect(ds.filter((d) => d.page === 2 && d.rule.startsWith("ref/") && !["ref/nonpublic-source", "ref/no-source", "ref/source-link"].includes(d.rule))).toEqual([]);
    }
  }
});


test("参照ファイルを部分ビルド対象にすると、自動差分ビルドへの案内で止める", async () => {
  const { l } = await check(page());
  expect(() => chosen(["refs.json"], l.deck, null, { fileKind: () => "references", specNames: () => [], themePath: () => null })).toThrow("参照ファイルはページ単位では選べない");
});

test("Google 側で出典行を消した場合は no-source を出す", async () => {
  const { l } = await check(page({ source: "公式" }));
  const local = presentationOf(l), hashes = pagesOf(l.deck, l.requests)[1], saved = structuredClone(local);
  const slide = saved.slides[0]!;
  slide.objectId += `h${hashes[slide.objectId]}`;
  const opts = { referenceMeta: l.deck.referenceMeta, local: { deck: local, hashes, pageNames: l.deck.pageNames } };
  expect((await lint(saved, opts)).some((d) => d.rule === "ref/no-source")).toBe(false);
  slide.pageElements = slide.pageElements.filter((e: any) => !JSON.stringify(e.shape?.text ?? {}).includes("出典"));
  expect((await lint(saved, opts)).some((d) => d.rule === "ref/no-source")).toBe(true);
});

test("社外向けの判定は lint の指定だけを使い、子と孫にも同じ条件を適用する", async () => {
  for (const external of [false, true]) for (const fileLedger of [false, true]) {
    const child = { apiVersion: "slides/v1", kind: "deck", name: "子", pages: ["grand.json"] };
    const ownRefs = { S1: { title: "内部の子資料", location: "https://intra.example.com/child", public: false } };
    const grand = { apiVersion: "slides/v1", kind: "deck", name: "孫", pages: ["p.json"], ...(fileLedger ? { references_file: "refs.json" } : { references: ownRefs }) };
    const l = await loadDeck(deck({ pages: ["child.json", "sibling.json"] }), { copyright: "", logWarnings: false, files: {
      "child.json": JSON.stringify(child), "grand.json": JSON.stringify(grand),
      "refs.json": JSON.stringify({ apiVersion: "references/v1", kind: "references", references: ownRefs }),
      "p.json": JSON.stringify(page({ source: "[内部の子資料](https://intra.example.com/child)" })),
      "sibling.json": JSON.stringify(page({ source: "公式" })),
    } });
    const ds = await lint(presentationOf(l), { external, referenceMeta: l.deck.referenceMeta });
    expect(ds.some((d) => d.page === 1 && d.rule === "ref/nonpublic-source")).toBe(external);
    const [nested] = Object.values(l.deck.referenceMeta!);
    expect(nested?.scope.references.S1?.title).toBe("内部の子資料");
    expect((await sceneDiagnostics(l, [], "")).diagnostics.some((d) => d.page === 1 && d.rule === "ref/nonpublic-source")).toBe(false);
  }
});

test("deck.json の external は親でも子でも未知キーとして拒否する", async () => {
  for (const external of [false, true]) {
    await expect(check(page(), deck({ external }))).rejects.toThrow("external");
    await expect(loadDeck(deck({ pages: ["child.json"] }), { copyright: "", files: {
      "child.json": JSON.stringify(deck({ external })), "p.json": JSON.stringify(page()),
    } })).rejects.toThrow("external");
  }
});

test("引用の題名・補足・複数段落は事実照合から除き、同じ数字が本文にあれば報告する", async () => {
  for (const source of ["[Report on the $50M market](https://example.com)・補足は$60M", "[Report on the $50M market](https://example.com)\n補足は$60M"]) for (const body of ["20%", "20% $50M $60M"]) {
    const { l } = await check(page({ source, factIds: ["F1"], body: [{ type: "text", text: body }] }), deck({ references: { S1: { title: "Report on the $50M market", location: "https://example.com" } }, facts: { F1: { claim: "20%", category: "number", basis: { refs: ["S1"] }, status: "verified" } } }));
    const hasBodyNumbers = body.includes("$50M");
    const local = presentationOf(l), hashes = pagesOf(l.deck, l.requests)[1];
    const options = { referenceMeta: l.deck.referenceMeta, local: { deck: local, hashes, pageNames: l.deck.pageNames } };
    expect((await lint(local, { referenceMeta: l.deck.referenceMeta })).some((d) => d.rule === "ref/unbacked-number")).toBe(hasBodyNumbers);
    expect((await sceneDiagnostics(l, [], "")).diagnostics.some((d) => d.rule === "ref/unbacked-number")).toBe(hasBodyNumbers);
    const run = /^(.*)_\d+$/.exec(local.slides[0]!.objectId)![1]!;
    const saved = JSON.parse(JSON.stringify(local).replaceAll(`${run}_`, "saved_")), slide = saved.slides[0]!;
    slide.objectId += `h${hashes[local.slides[0]!.objectId]}`;
    const ids = Object.values(l.deck.referenceMeta!)[0]!.sourceIds!.map((id) => id.replace(`${run}_`, "saved_"));
    expect(ids.length).toBe(1);
    for (const e of slide.pageElements) if (ids.includes(e.objectId)) {
      for (const t of e.shape.text.textElements) if (t.textRun) t.textRun.content = t.textRun.content.replace("出典:", "資料:");
    }
    expect((await lint(saved, options)).some((d) => d.rule === "ref/unbacked-number")).toBe(hasBodyNumbers);
  }
});
