import { cssFixture } from "../../../tools/css-fixture.ts";
// spotlight（元のページを組み、強調する部品のほかを半透明の灰色で覆うページ）。
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDeck } from "../src/prepare-deck.ts";
import { SPOTLIGHT, veilRects } from "@kumu/slides-core/layout/helpers";
import { mergeHoles } from "@kumu/slides-core/spec/layout-page";
import { INSET } from "@kumu/slides-core/layout/constants";
import { compileDeck } from "@kumu/slides-core/compile-deck";
import { rootOrigin } from "@kumu/core/origin";
import { Faces, resolveTextLayout } from "@kumu/core/scene";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { BUILTIN } from "@kumu/elements/layouts";

const dir = mkdtempSync(join(tmpdir(), "kumu-spotlight-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const w = (f: string, o: object) => writeFileSync(join(dir, f), f.endsWith(".css") ? cssFixture(o) : JSON.stringify({ apiVersion: "slides/v1", ...o }));
w("base.json", { kind: "page", title: "取り込みを 1 本にする", speakerNotes: "元のノート", body: [{ type: "row", items: [
  { type: "card", id: "a", title: "取り込む", text: "そのまま残す" },
  { type: "card", id: "b", title: "整える", text: "型をそろえる" }] }] });
const deck = async (spot: object) => {
  w("spot.json", { kind: "page", type: "spotlight", ...spot });
  w("deck.json", { kind: "deck", name: "t", pages: ["base.json", "spot.json"] });
  return (await loadDeck(join(dir, "deck.json"), { copyright: "© Example", company: "Example" })).deck as any;
};
/** ページの覆いの四角（[x, y, w, h] in） */
const veils = (d: any, sid: string): number[][] => {
  const ids = new Set(d.reqs.filter((r: any) => r.updateShapeProperties?.shapeProperties?.shapeBackgroundFill?.solidFill?.alpha === SPOTLIGHT[1]).map((r: any) => r.updateShapeProperties.objectId));
  return d.reqs.filter((r: any) => ids.has(r.createShape?.objectId) && r.createShape.elementProperties.pageObjectId === sid).map((r: any) => {
    const { size, transform: t } = r.createShape.elementProperties;
    return [t.translateX, t.translateY, size.width.magnitude * t.scaleX, size.height.magnitude * t.scaleY].map((v: number) => v / 914400);
  });
};

test("元のページを同じ形で組み、強調する部品のほかを覆う。ノートは spotlight のページのものだけ", async () => {
  const d = await deck({ base: "base.json", focus: ["b"], speakerNotes: "整える所を話す" });
  const [p1, p2] = d.slides;
  expect(veils(d, p1)).toEqual([]);
  const vs = veils(d, p2);
  expect(vs.length).toBe(4); // 穴 1 つは上・左・右・下の 4 つ
  const [a, b] = d.resolved[1].els.filter((e: any) => e.call === "card");
  const covered = (c: any) => vs.some(([x, y, vw, vh]) => c.x + c.w / 2 > x && c.x + c.w / 2 < x + vw && c.y + c.h / 2 > y && c.y + c.h / 2 < y + vh);
  expect([covered(a), covered(b)]).toEqual([true, false]); // 強調した b だけ覆わない
  expect(d.resolved[1].speakerNotes).toBe("整える所を話す");
  expect(d.resolved[0].speakerNotes).toBe("元のノート");
});

test("focus を 2 つ書けば、両方を囲む 1 つの四角で抜く。separate なら離れた部品は 1 つずつ抜き、間を覆う。近い部品は 1 つにまとめる", async () => {
  const center = (vs: number[][], c: any) => vs.some(([x, y, vw, vh]) => c.x + c.w / 2 > x && c.x + c.w / 2 < x + vw && c.y + c.h / 2 > y && c.y + c.h / 2 < y + vh);
  w("base3.json", { kind: "page", title: "3 つ", body: [{ type: "row", items: ["a", "m", "b"].map((id) => ({ type: "card", id, title: id, text: "説明" })) }] });
  const one = await deck({ base: "base3.json", focus: ["a", "b"] });
  const m = one.resolved[1].els.filter((e: any) => e.call === "card")[1];
  expect(veils(one, one.slides[1]).length).toBe(4);
  expect(center(veils(one, one.slides[1]), m)).toBe(false); // 間の m も抜く
  const two = await deck({ base: "base3.json", focus: ["a", "b"], separate: true });
  expect(veils(two, two.slides[1]).length).toBe(5); // 上・左・間・右・下
  expect(center(veils(two, two.slides[1]), m)).toBe(true);
  const near = await deck({ base: "base3.json", focus: ["a", "m"], separate: true }); // 隣り合うカードは間 0.24 in
  expect(veils(near, near.slides[1]).length).toBe(4);
});

test("mergeHoles: 間が 0.3 in より狭い穴は、囲む 1 つの穴にする（つないで広げた穴が、さらに別の穴に近づいてもまとめる）", () => {
  expect(mergeHoles([[0, 0, 1, 1], [1.5, 0, 2, 1]])).toEqual([[0, 0, 1, 1], [1.5, 0, 2, 1]]);
  expect(mergeHoles([[0, 0, 1, 1], [1.2, 0, 2, 1]])).toEqual([[0, 0, 2, 1]]);
  expect(mergeHoles([[0, 0, 1, 1], [3, 0, 4, 1], [1.2, 0, 2.8, 0.5]])).toEqual([[0, 0, 4, 1]]);
  expect(mergeHoles([[0, 0, 1, 1], [0, 1.2, 1, 2]])).toEqual([[0, 0, 1, 2]]);
  const chain = [[0, 0, 1, 1], [2, 0, 3, 1.8], [1.2, 2, 2.2, 3]];
  for (const [a, b, c] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]])
    expect(mergeHoles([chain[a!]!, chain[b!]!, chain[c!]!])).toEqual([[0, 0, 3, 3]]);
});

test("ない id・デッキの base・spotlight の base は、直し方を付けて止める", async () => {
  await expect(deck({ base: "base.json", focus: ["c"] })).rejects.toThrow("spot.json (spotlight).focus[0]: no element with id \"c\" in base.json. Available IDs: a, b");
  w("two.json", { kind: "deck", name: "2", pages: ["base.json"] });
  await expect(deck({ base: "two.json", focus: ["a"] })).rejects.toThrow("two.json is a deck. Specify a single page file.");
  await expect(deck({ base: "deck.json", focus: ["a"] })).rejects.toThrow("deck.json leads back to this page");
  await expect(deck({ base: "spot.json", focus: ["a"] })).rejects.toThrow("spot.json leads back to this page");
  w("spot2.json", { kind: "page", type: "spotlight", base: "base.json", focus: ["a"] });
  await expect(deck({ base: "spot2.json", focus: ["a"] })).rejects.toThrow("spot2.json is another spotlight page");
  await expect(deck({ base: "base.json", focus: [] })).rejects.toThrow("focus");
});

test("veilRects: 穴を 1/12 in の目に広げ、穴の外だけを重ならない四角で覆う", () => {
  const pw = 160 / 12, ph = 7.5;
  const holes: [number, number, number, number][] = [[1.01, 1.01, 2, 1], [5, 1.5, 2, 2], [12.5, 7, 3, 3]];
  const rs = veilRects(holes, pw, ph);
  const area = rs.reduce((s, [, , w, h]) => s + w * h, 0);
  const g = (v: number, up: boolean) => (up ? Math.ceil(v * 12) : Math.floor(v * 12)) / 12;
  const holeArea = holes.reduce((s, [x, y, w, h]) => s + (Math.min(g(x + w, true), pw) - g(x, false)) * (Math.min(g(y + h, true), ph) - g(y, false)), 0);
  expect(area).toBeCloseTo(pw * ph - holeArea, 9); // 穴どうしは重ならないので、覆う面積は全面から穴を引いたもの
  for (const r of rs) for (const v of r) expect(Math.abs(v * 12 - Math.round(v * 12))).toBeLessThan(1e-9);
  expect(veilRects([], pw, ph)).toEqual([[0, 0, pw, ph]]);
});

test("margin で穴の余白を変え、text は覆いの上（覆いのあと）に、穴の下へ濃い地の文字の色で書く", async () => {
  const d = await deck({ base: "base.json", focus: ["b"], margin: 0.1, text: "型をそろえる所" });
  const b = d.resolved[1].els.filter((e: any) => e.call === "card")[1];
  const left = veils(d, d.slides[1]).find(([x, , w]) => x === 0 && w < 13)!; // 穴の左の四角
  expect(left[2]).toBeCloseTo(Math.floor((b.x - 0.1) * 12) / 12, 6);
  const at = (f: (r: any) => boolean) => d.reqs.findIndex(f);
  const text = at((r: any) => r.insertText?.text === "型をそろえる所");
  const lastVeil = d.reqs.findLastIndex((r: any) => r.updateShapeProperties?.shapeProperties?.shapeBackgroundFill?.solidFill?.alpha === SPOTLIGHT[1]);
  expect(text).toBeGreaterThan(lastVeil);
  const id = d.reqs[text].insertText.objectId;
  const t = d.reqs.find((r: any) => r.createShape?.objectId === id).createShape.elementProperties.transform.translateY / 914400;
  expect(t).toBeGreaterThan(b.y + b.h); // 穴の下
  const style = JSON.stringify(d.reqs.filter((r: any) => r.updateTextStyle?.objectId === id));
  expect(style).toContain('"rgbColor":{"red":1,"green":1,"blue":1}');
  expect(style).toContain('"bold":true'); // 透けた元のページの上で読めるよう、既定で太字
  expect(style).toContain('"magnitude":24'); // 既定の大きさ
  expect(JSON.stringify(d.reqs.filter((r: any) => r.updateParagraphStyle?.objectId === id))).toContain('"alignment":"CENTER"');
});

/** spotlight の文字の、ページの上端からの位置（in）と、組むときの警告 */
const textAt = async (body: object[], spot: object, page: object = {}) => {
  w("base2.json", { kind: "page", title: "見出し", body, ...page });
  w("spot.json", { kind: "page", type: "spotlight", base: "base2.json", focus: ["b"], text: "ここを見る", ...spot });
  w("deck.json", { kind: "deck", name: "t", pages: ["base2.json", "spot.json"] });
  const l = await loadDeck(join(dir, "deck.json"), { copyright: "© Example", company: "Example" });
  const d = l.deck as any, i = d.reqs.findIndex((r: any) => r.insertText?.text === "ここを見る");
  const shape = d.reqs.find((r: any) => r.createShape?.objectId === d.reqs[i].insertText.objectId).createShape.elementProperties;
  const b = d.resolved[1].els.find((e: any) => e.call === "label"), texts = d.resolved[1].els.filter((e: any) => e.call === "text");
  return { texts, x: shape.transform.translateX / 914400, w: shape.size.width.magnitude * shape.transform.scaleX / 914400, y: shape.transform.translateY / 914400, h: shape.size.height.magnitude * shape.transform.scaleY / 914400, b, warnings: d.warnings as string[], style: JSON.stringify(d.reqs.filter((r: any) => r.updateTextStyle?.objectId === d.reqs[i].insertText.objectId)) };
};
const long = { type: "text", text: "下の段の長い文。".repeat(12) };

test("text は穴から 0.5 in 離して下に置き、中ほどが下の文字にかぶれば、その下へずらす。fontSize で大きさを変えられる", async () => {
  const tag = { type: "tag", id: "b", text: "強調", w: 3, h: 0.6 };
  const below = await textAt([tag], {});
  expect(below.y + INSET).toBeCloseTo(below.b.y + below.b.h + 0.3 + 0.5, 1); // 穴（既定の余白 0.3）の下端から 0.5 in。文字の枠は INSET だけ上に出る
  expect(below.x + INSET).toBeCloseTo(0.6, 3); // 穴が本文の左端にあるので、広い枠は中央に置けず、4 in の枠を本文の内へ寄せる（図形は左右に INSET 出る）
  expect(below.w - 2 * INSET).toBeCloseTo(4, 3); // 文字の枠の大きさは Google が持つ値（縮尺の小数 4 けた）に丸める
  const mid = await textAt([{ type: "frame", h: 0.6, items: [{ ...tag, x: 5, y: 0 }] }], {});
  const cx = mid.b.x + mid.b.w / 2; // 枠は穴の中央を中心に、本文（0.6〜12.73 in）に収まるいちばん広い幅
  expect(mid.x + mid.w / 2).toBeCloseTo(cx, 3);
  expect(mid.w - 2 * INSET).toBeCloseTo(2 * Math.min(cx - 0.6, 12.73 - cx), 3);
  const shifted = await textAt([tag, long], { fontSize: 28 });
  const t = shifted.texts[0]!;
  expect(shifted.y + INSET).toBeGreaterThan(t.y + t.h - INSET); // 下の長い文の字の下端（枠の下端から INSET 上）より下
  expect(shifted.style).toContain('"magnitude":28');
  expect(shifted.warnings.filter((m) => m.includes("spotlight"))).toEqual([]);
});

test("下へずらすと穴から 2 in を越えるかページに入らなければ上に置き、上にも置けなければ穴のすぐ下に置いて警告する", async () => {
  const tag = { type: "tag", id: "b", text: "強調", w: 3, h: 0.6 }, many = [{ type: "text", text: "下の段の長い文。".repeat(100) }]; // 間のない 2 in 超の文
  const above = await textAt([{ type: "box", h: 1.5 }, tag, ...many], {});
  expect(above.y + above.h - INSET).toBeLessThanOrEqual(above.b.y - 0.3 - 0.5 + 0.05);
  expect(above.warnings.filter((m) => m.includes("spotlight"))).toEqual([]);
  const none = await textAt([tag, ...many], {});
  expect(none.y + INSET).toBeCloseTo(none.b.y + none.b.h + 0.3 + 0.5, 1);
  expect(none.warnings.some((m) => m.includes("No space within 2 in above or below the spotlight opening avoids the underlying text (spot.json (spotlight).text)"))).toBe(true);
});

test("説明の枠は、左右が半分の版面でも本文の幅に収める", async () => {
  for (const pageLayout of ["image-left", "image-right"]) {
    const t = await textAt([{ type: "tag", id: "b", text: "強調", w: 1, h: 0.6 }], {}, { pageLayout });
    const body = BUILTIN[pageLayout]!.body!;
    expect(t.x + INSET).toBeGreaterThanOrEqual(body.x - 1e-6);
    expect(t.x + t.w - INSET).toBeLessThanOrEqual(body.x + body.w + 1e-6);
  }
});

test("本文が短い版面でも、説明は本文の下の領域の文字をよけてページの空きへ置く。フッターもよける", async () => {
  w("short-theme.css", { kind: "theme", pageLayouts: { page: { body: { h: 1 }, areas: { label: { x: 3, y: 2.92, w: 7, h: 0.5 } } } },
    footer: { copyright: { x: 3, y: 3.7, w: 7 } } });
  w("short-spot.json", { kind: "page", type: "spotlight", base: "short.json", focus: ["b"], text: "ここを見る" });
  const positions: number[] = [];
  for (const footer of [true, false]) {
    w("short.json", { kind: "page", type: "blank", footer,
      body: [{ type: "frame", h: 0.5, items: [{ type: "tag", id: "b", text: "強調", x: 4.4, y: 0, w: 3, h: 0.5 }] }],
      areas: { label: [{ type: "text", text: "下の領域にある文字を避ける", fontSize: 24 }] } });
    const { deck: d } = await loadDeck(join(dir, "short-spot.json"), { copyright: "© Example", themeName: "short-theme", themeDirs: [dir] });
    const id = (d.reqs.find((r: any) => r.insertText?.text === "ここを見る") as any).insertText.objectId;
    const shape = d.reqs.find((r: any) => r.createShape?.objectId === id)!.createShape.elementProperties;
    const y = shape.transform.translateY / 914400 + INSET;
    positions.push(y);
    expect(y).toBeGreaterThan(3.2);
    expect(y).toBeLessThan(4.2);
    expect(d.warnings.filter((m) => m.includes("spotlight"))).toEqual([]);
  }
  expect(positions[0]!).toBeGreaterThan(positions[1]!); // フッターがあれば、その下までずらす
});

test("先頭のページでは消すページ番号の枠を避けず、後のページでは避ける", async () => {
  w("number-theme.css", { kind: "theme", footer: { pageNumber: { x: 3, y: 2.92, w: 7 } } });
  w("number-base.json", { kind: "page", title: "元のページ", body: [{ type: "frame", h: 0.5, items: [{ type: "tag", id: "b", text: "強調", x: 4.4, y: 0, w: 3, h: 0.5 }] }] });
  w("number-spot.json", { kind: "page", type: "spotlight", base: "number-base.json", focus: ["b"], text: "ここを見る" });
  const positions: number[] = [];
  for (const pages of [["number-spot.json"], ["number-base.json", "number-spot.json"]]) {
    w("number-deck.json", { kind: "deck", name: "番号", pages });
    const { deck: d } = await loadDeck(join(dir, "number-deck.json"), { copyright: "", themeName: "number-theme", themeDirs: [dir] });
    const id = (d.reqs.find((r: any) => r.insertText?.text === "ここを見る") as any).insertText.objectId;
    const shape = d.reqs.find((r: any) => r.createShape?.objectId === id)!.createShape.elementProperties;
    positions.push(shape.transform.translateY / 914400 + INSET);
    expect(d.warnings.filter((m) => m.includes("spotlight"))).toEqual([]);
  }
  expect(positions[0]).toBeCloseTo(2.92, 2);
  expect(positions[1]!).toBeGreaterThan(positions[0]! + 0.3);
});

test("説明は本文の外の結論・出典や、表紙・扉のタイトルもよける", async () => {
  const t = await textAt([{ type: "frame", h: 3.5, items: [{ type: "tag", id: "b", text: "強調", x: 4, y: 2.88, w: 3, h: 0.6 }] }], {}, { takeaway: "結論の言葉を長めに置く".repeat(4), citation: "出典の行にも文字を置いて、説明を上に回す。".repeat(4) });
  expect(t.y + t.h - INSET).toBeLessThan(t.b.y);
  expect(t.warnings.filter((m) => m.includes("spotlight"))).toEqual([]);
  for (const page of [{ type: "cover", title: "表紙の見出し".repeat(3), kicker: "表紙" }, { type: "divider", title: "扉の見出し".repeat(3), num: "01" }]) {
    w("field.json", { kind: "page", ...page, areas: { focus: [{ type: "tag", id: "b", text: "強調", w: 3, h: 0.6 }] } });
    w("fields-theme.css", { kind: "theme", pageLayouts: { field: { extends: page.type, areas: { focus: { x: 2, y: page.type === "cover" ? 1.3 : 2.1, w: 3, h: 0.6 } } } }, [page.type]: [{ pageLayout: "field" }] });
    w("field-spot.json", { kind: "page", type: "spotlight", base: "field.json", focus: ["b"], text: "ここを見る" });
    const { deck: d } = await loadDeck(join(dir, "field-spot.json"), { copyright: "", themeName: "fields-theme", themeDirs: [dir] });
    const caption = d.reqs.find((r: any) => r.insertText?.text === "ここを見る") as any;
    const id = caption.insertText.objectId;
    const shape = d.reqs.find((r: any) => r.createShape?.objectId === id)!.createShape.elementProperties;
    const y = shape.transform.translateY / 914400 + INSET;
    const title = d.textBounds[d.slides[0]!]![1]!;
    const h = shape.size.height.magnitude * shape.transform.scaleY / 914400 - 2 * INSET;
    expect(Math.min(y + h, title[1] + title[3]) - Math.max(y, title[1])).toBeLessThanOrEqual(h / 3);
  }
});

test("説明とその警告は、元のページではなく spotlight の text を指し、後ろにページがあってもページ番号を保つ", async () => {
  const json = (body: object) => JSON.stringify({ apiVersion: "slides/v1", ...body });
  const files = {
    "virtual/deck.json": json({ kind: "deck", name: "出典", pages: ["spot.json", "base.json"] }),
    "virtual/base.json": json({ kind: "page", title: "元のページ", body: [{ type: "tag", id: "b", text: "強調", w: 3, h: 0.6 }] }),
    "virtual/spot.json": json({ kind: "page", type: "spotlight", base: "base.json", focus: ["b"], text: "長い説明の行".repeat(20) + "<br>次の行" }),
  };
  const c = await compileDeck("virtual/deck.json", { copyright: "", files });
  expect(c.scene).not.toBeNull();
  // biome-ignore lint: SceneDeck のノードを読むだけ
  const captionOf = (page: any): any => [...page.nodes, ...(page.overlayNodes ?? [])].find((n: any) => n.origin && rootOrigin(n.origin).pointer === "/text");
  const s = c.scene!.pages[0]!;
  const caption = captionOf(s);
  expect(caption).toBeDefined();
  const captionFile = rootOrigin(caption.origin).file!;
  expect(captionFile).toEndWith("virtual/spot.json");
  expect(rootOrigin(s.origin!).file).toEndWith("virtual/base.json");
  expect(renderScenePageToSvg(resolveTextLayout(c.scene!, new Faces([])), 0)).toContain(`data-kumu-path="/text" data-kumu-file="${captionFile}"`);
  const warnings = c.diagnostics.filter((d) => d.message.includes("Manually broken line may overflow"));
  expect(warnings.length).toBeGreaterThan(0);
  for (const d of warnings) {
    expect(d.page).toBe(1);
    expect(d.file).toEndWith("virtual/spot.json");
    expect(d.path).toBe("/text");
  }
  files["virtual/spot.json"] = json({ kind: "page", type: "spotlight", base: "base.json", focus: ["b"], text: "あ".repeat(13) });
  const wrapped = await compileDeck("virtual/deck.json", { copyright: "", files });
  const short = wrapped.diagnostics.find((d) => d.message.includes("Last wrapped line may contain only one or two characters"));
  expect(short).toBeDefined();
  expect([short!.page, short!.path]).toEqual([1, "/text"]);
  expect(short!.file).toEndWith("virtual/spot.json");
  files["virtual/spot.json"] = json({ kind: "page", type: "spotlight", base: "base.json", focus: ["missing"] });
  const missing = await compileDeck("virtual/deck.json", { copyright: "", files });
  expect(missing.scene).toBeNull();
  expect(missing.diagnostics[0]!.file).toEndWith("virtual/spot.json");
  expect(missing.diagnostics[0]!.path).toBe("/focus/0");
  const inline = await compileDeck({ type: "spotlight", base: "virtual/base.json", focus: ["b"], text: "値で渡した説明" }, { copyright: "", files });
  expect(rootOrigin(captionOf(inline.scene!.pages[0]!).origin).file).toBeUndefined(); // 値で渡した JSON はファイルを持たない
  expect(renderScenePageToSvg(resolveTextLayout(inline.scene!, new Faces([])), 0)).toContain('data-kumu-path="/text" data-kumu-file=""');
  const empty = await compileDeck({ type: "spotlight", base: "virtual/base.json", focus: ["b"], text: "- " }, { copyright: "", files });
  expect(empty.scene).toBeNull();
  expect(empty.diagnostics[0]!.message).toContain("no visible text");
  expect(empty.diagnostics[0]!.path).toBe("/text");
});

test("説明はグラフの部品が描く値や見出しもよける", async () => {
  const tag = { type: "frame", h: 0.6, items: [{ type: "tag", id: "b", text: "強調", x: 1.5, y: 0, w: 3, h: 0.6 }] };
  const t = await textAt([tag, { type: "bars", h: 1.5, caption: "グラフの見出し", items: [{ name: "A", value: 1 }, { name: "B", value: 2 }] }], {});
  expect(t.y + INSET).toBeGreaterThan(t.b.y + t.b.h + 0.3 + 0.5 + 0.1);
  expect(t.warnings.filter((m) => m.includes("spotlight"))).toEqual([]);
});

test("表の行が複数行の文字・空セル・縦の結合で伸びても、説明は表の全高をよける", async () => {
  const tag = { type: "frame", h: 0.6, items: [{ type: "tag", id: "b", text: "強調", x: 4.5, y: 0, w: 3, h: 0.6 }] };
  const cases: [unknown[][], number][] = [
    [Array.from({ length: 3 }, () => ["A\nA", "B\nB", "C\nC"]), 4.33],
    [[["", "", ""], ["A\nA", "B\nB", "C\nC"]], 3.556],
    [[[{ text: "A\nA\nA\nA", rowspan: 2 }, "B", "C"], ["D", "E"]], 3.563],
  ];
  for (const [rows, bottom] of cases) {
    const t = await textAt([tag, { type: "table", rows }], {});
    expect(t.y + INSET).toBeGreaterThan(bottom + 0.1);
    expect(t.warnings.filter((m) => m.includes("spotlight"))).toEqual([]);
  }
});
