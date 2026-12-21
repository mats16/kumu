// テーマの cornerRadius（角丸の半径）による要求と警告を直接確かめる。
import { expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SceneBuilder, sceneMeta } from "@kumu/slides-core/layout/scene-builder";
import { encodeDeck, type BuiltDeck, makeDeck } from "../src/presentation/deck.ts";
import { EMU } from "@kumu/slides-core/layout/constants";
import { loadDeck } from "../src/prepare-deck.ts";
import { readCss } from "../../../tools/css-fixture.ts";
import { themePages } from "@kumu/slides-core/theme";

const dir = mkdtempSync(join(tmpdir(), "kumu-radius-"));
/** navy に cornerRadius を足したテーマのファイル */
const theme = (radius: unknown): string => {
  const f = join(dir, "rounded.css");
  writeFileSync(f, `:root { border-radius: ${JSON.stringify(radius)}in }`);
  return f;
};
const opts = (radius?: unknown) => ({ copyright: "c", run: "r0", ...(radius === undefined ? {} : { themeName: "rounded", themeDirs: [dirname(theme(radius))] }) });
const page = (el: Record<string, unknown>, radius?: unknown) => loadDeck([{ apiVersion: "slides/v1", kind: "page", title: "t", body: [el] }], opts(radius));
/** 正円の直径（in）。角丸は隅の円と十字の四角で組むので、円の直径が半径の 2 倍（枠線の内側の塗りは線の太さだけ小さい） */
const circles = async (el: Record<string, unknown>, radius?: unknown) =>
  ((await page(el, radius)).requests as any[]).filter((r) => r.createShape?.shapeType === "ELLIPSE")
    .map((r) => Math.round((r.createShape.elementProperties.size.height.magnitude / EMU) * 1000) / 1000);

test("角丸の半径はテーマの cornerRadius。書かなければ 0.1 in、pill には効かない", async () => {
  const card = { type: "card", title: "h", text: "b" };
  expect(Math.max(...(await circles(card)))).toBe(0.2);
  expect(Math.max(...(await circles(card, 0.2)))).toBe(0.4);
  expect(new Set(await circles({ type: "tag", text: "札", w: 2 }, 0.2))).toEqual(new Set([0.4]));
  expect(await circles({ type: "tag", text: "札", w: 2, h: 0.5, shape: "pill" }, 0.2)).toEqual([0.5, 0.5]);
});

test("正円の pill は単独の楕円をグループにせず、太い枠線でも正の寸法を保つ", async () => {
  const box = { type: "box", w: 1, h: 1, shape: "pill", backgroundColor: "PANEL" };
  for (const element of [box, { ...box, h: 0.1, borderColor: "RULE", borderWidth: 5 }]) {
    const { requests } = await page(element);
    for (const request of requests) {
      if (request.groupObjects) expect(request.groupObjects.childrenObjectIds.length).toBeGreaterThan(1);
      if (request.createShape) {
        const { width, height } = request.createShape.elementProperties.size;
        expect(Math.min(width.magnitude, height.magnitude)).toBeGreaterThan(0);
      }
    }
  }
});

test("cornerRadius 0 は角丸を四角 1 つで描き、コードの窓も組める", async () => {
  expect(await circles({ type: "card", title: "h", text: "b" }, 0)).toEqual([]);
  const kinds = ((await page({ type: "code", code: "$ ls", title: "zsh" }, 0)).requests as any[]).filter((r) => r.createShape).map((r) => r.createShape.shapeType);
  expect(kinds).not.toContain("ROUND_RECTANGLE");
});

test("cornerRadius は 0 以上の数だけ", async () => {
  await expect(page({ type: "card", title: "h" }, -0.1)).rejects.toThrow("Invalid length");
  await expect(page({ type: "card", title: "h" }, "0.2")).rejects.toThrow("Invalid length");
});

test("cornerRadius はデッキの目印に残り、テーマのファイルがなくても同じ要求で組む", async () => {
  const el = [{ apiVersion: "slides/v1", kind: "page", title: "t", body: [{ type: "card", title: "h", text: "b" }] }];
  const o = { copyright: "c", run: "r0", themeName: "rounded" };
  const byFile = await loadDeck(el, { ...o, themeDirs: [dirname(theme(0.25))] });
  const byDeck = await loadDeck(el, { ...o, themeFromDeck: themePages("rounded", readCss(theme(0.25), nodeFs())) });
  expect(byDeck.requests).toEqual(byFile.requests);
});

test("大きな cornerRadius の丸みが文字にかかる見込みを知らせ、既定の 0.1 in では知らせない", async () => {
  const label = { type: "tag", text: "長めの札の文字", align: "left", w: 3, h: 1.2 };
  expect((await page(label, 0.6)).deck.warnings.join()).toContain("rounded corners (theme cornerRadius 0.60 in) may overlap text");
  expect((await page(label, 0.3)).deck.warnings.join()).not.toContain("rounded corners");
  expect((await page(label)).deck.warnings.join()).not.toContain("rounded corners");
});

test("カードの大きな角丸も知らせ、四角と帯のカードは除く", async () => {
  const card = { type: "card", w: 3, h: 2, title: "MMMMMMMM", text: "body" };
  for (const shape of [undefined, "round-rectangle"])
    expect((await page({ ...card, ...(shape ? { shape } : {}) }, 1)).deck.warnings.join()).toContain("rounded corners");
  for (const extra of [{ shape: "rectangle" }, { accentBar: { side: "left", color: "ACCENT" } }])
    expect((await page({ ...card, ...extra }, 1)).deck.warnings.join()).not.toContain("rounded corners");
  expect((await page(card, 0.2)).deck.warnings.join()).not.toContain("rounded corners");
});

test("テーマの半径は単独の SceneBuilder と makeDeck、および先に作った SceneBuilder に漏れない", async () => {
  const draw = (d: SceneBuilder, radius?: number) => d.box(d.slide(), { x: 1, y: 1, w: 3, h: 2, fill: "FFFFFF", ...(radius === undefined ? {} : { radius }) });
  const diameters = (d: SceneBuilder | BuiltDeck) => (d instanceof SceneBuilder ? encodeDeck(d.build(""), sceneMeta(d)).deck : d).reqs.filter((r: any) => r.createShape?.shapeType === "ELLIPSE").map((r: any) => r.createShape.elementProperties.size.height.magnitude / EMU);
  const held = new SceneBuilder("held");
  const before = new SceneBuilder("before"); draw(before);
  const original = diameters(before);
  expect(new Set(original)).toEqual(new Set([0.2]));
  await page({ type: "card", title: "h" }, 0.3);
  const after = new SceneBuilder("after"); draw(after); draw(held);
  expect(diameters(after)).toEqual(original);
  expect(diameters(held)).toEqual(original);
  expect(diameters(makeDeck((d) => { draw(d); }, "made"))).toEqual(original); // makeDeck は組み終えている
  const custom = new SceneBuilder("custom", { radius: 0.4 });
  await page({ type: "card", title: "h" }, 0.1);
  draw(custom); draw(custom, 0.25);
  expect(new Set(diameters(custom))).toEqual(new Set([0.8, 0.5]));
});

test("タイトル付きコード窓は帯の半分を半径の上限にして各背景の輪郭をそろえる", async () => {
  const code = { type: "code", w: 3, code: "$ ls\na\nb\nc\nd\ne", title: "zsh" };
  const large = await page(code, 0.6);
  const capped = await page(code, 0.15);
  expect(large.requests).toEqual(capped.requests);
  const ds = (large.requests as any[]).filter((r) => r.createShape?.shapeType === "ELLIPSE")
    .map((r) => r.createShape.elementProperties.size.height.magnitude / EMU);
  expect(new Set(ds)).toEqual(new Set([0.3, 0.11]));
});
