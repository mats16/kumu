// 部品の shape（角丸・四角・ピル・card の帯）。Python にない記述なので、要求とエラーを直接確かめる。
import { expect, test } from "bun:test";
import { CARD_EDGE_W, EMU } from "@kumu/slides-core/layout/constants";
import { loadDeck } from "../src/prepare-deck.ts";

const page = (el: Record<string, unknown>) => loadDeck([{ apiVersion: "slides/v1", kind: "page", type: "page", title: "t", body: [el] }], { copyright: "c", run: "r0" });
const load = (card: Record<string, unknown>) => page({ type: "card", title: "h", text: "b", ...card });
/** 図形の [x, y, w, h]（in）と塗り。 */
const shapes = async (card: Record<string, unknown>, el = false) => {
  const rs = (await (el ? page(card) : load(card))).requests as any[];
  return rs.filter((r) => r.createShape).map(({ createShape: { objectId, shapeType, elementProperties: { size, transform } } }) => ({
    kind: shapeType as string,
    box: [transform.translateX, transform.translateY, size.width.magnitude, size.height.magnitude].map((v: number) => Math.round((v / EMU) * 100000) / 100000),
    fill: rs.find((r) => r.updateShapeProperties?.objectId === objectId)?.updateShapeProperties.shapeProperties.shapeBackgroundFill?.solidFill?.color,
  }));
};

test("左の帯は、四角のカードの左端に、カードと同じ高さで重なる", async () => {
  const [card, bar] = (await shapes({ accentBar: { side: "left", color: "INVERSE" } })).filter((s) => s.kind === "RECTANGLE" && s.fill);
  expect(card!.box[2]).toBeGreaterThan(1);
  expect(bar!.box).toEqual([card!.box[0]!, card!.box[1]!, CARD_EDGE_W, card!.box[3]!]);
  expect(bar!.fill).toEqual({ themeColor: "DARK1" }); // INVERSE は内部の INVERSE
});

test("上の帯はカードの幅いっぱい", async () => {
  const s = await shapes({ accentBar: { side: "top", color: "ACCENT" } });
  const bar = s.find((v) => v.box[3] === CARD_EDGE_W)!, card = s[s.indexOf(bar) - 1]!;
  expect(card.kind).toBe("RECTANGLE");
  expect(bar.box).toEqual([card.box[0]!, card.box[1]!, card.box[2]!, CARD_EDGE_W]);
  expect(bar.fill).toEqual((await shapes({ backgroundColor: "ACCENT" })).find((v) => v.fill && v.box[2] > 1)!.fill);
});

test("薄いカードの帯はカードの高さ・幅を超えない", async () => {
  for (const edge of ["top", "left"]) {
    const s = (await shapes({ accentBar: { side: edge, color: "ACCENT" }, h: edge === "top" ? 0.03 : 1, w: edge === "left" ? 0.03 : 2, title: "", text: "" }))
      .filter((v) => v.kind === "RECTANGLE" && v.fill);
    const [card, bar] = s;
    expect(bar!.box).toEqual(card!.box);
  }
});

test("帯は左か上の 1 つだけ。カードに描けない形は止める", async () => {
  await expect(load({ accentBar: { side: "right", color: "ACCENT" } })).rejects.toThrow("accentBar");
  await expect(load({ shape: "chevron" })).rejects.toThrow("shape");
});

test("角丸カードの帯は外側が角の円弧に沿い、内側は一直線になる", async () => {
  for (const side of ["left", "top"]) {
    const card = { shape: "round-rectangle", accentBar: { side, color: "INVERSE" }, ...(side === "top" ? { num: 1 } : {}) };
    expect((await load(card)).deck.warnings).toEqual([]);
    const shapesOnPage = await shapes(card);
    const corner = shapesOnPage.find((s) => s.kind === "ELLIPSE")!.box;
    const bars = shapesOnPage.filter((s) => s.fill?.themeColor === "DARK1");
    expect(bars.length).toBeGreaterThan(1);
    const across = side === "left" ? 0 : 1, along = 1 - across;
    const r = corner[2]! / 2;
    for (const { box } of bars) {
      const depth = box[across]! - corner[across]!;
      expect(depth + box[across + 2]!).toBeCloseTo(CARD_EDGE_W, 3);
      expect(Math.hypot(r - depth, corner[along]! + r - box[along]!)).toBeCloseTo(r, 3);
      expect(box[along]! + box[along + 2]! / 2).toBeCloseTo(bars[0]!.box[along]! + bars[0]!.box[along + 2]! / 2, 3);
    }
  }
});

test("四角では帯を描き、ピルでは帯を省いて警告する", async () => {
  const accentBar = { side: "left", color: "ACCENT" };
  const sq = await shapes({ shape: "rectangle", accentBar });
  expect(sq.filter((s) => s.kind === "RECTANGLE" && s.fill).length).toBe(2);
  const d = await load({ shape: "pill", accentBar });
  expect(d.requests).toEqual((await load({ shape: "pill" })).requests);
  expect(d.deck.warnings.join()).toContain("cannot be drawn with shape: pill");
});

test("四角のカードは四角 1 つ、既定と round-rectangle は角丸（部品の組み合わせ）", async () => {
  const sq = (await shapes({ shape: "rectangle" })).filter((s) => s.fill);
  expect(sq.map((s) => s.kind)).toEqual(["RECTANGLE"]);
  const round = (await shapes({})).map((s) => s.kind);
  expect(round).toContain("ELLIPSE");
  expect((await shapes({ shape: "round-rectangle" })).map((s) => s.kind)).toEqual(round);
});

test("tag・text の pill は短い辺の半分の丸み、tag の rectangle は四角", async () => {
  // 角丸は隅の円と十字の四角で組む。pill は左右の円が上下で重なり、円の直径は短い辺と同じ
  const pill = (await shapes({ type: "tag", text: "札", w: 2, h: 0.5, shape: "pill" }, true)).filter((s) => s.kind === "ELLIPSE");
  expect(pill.map((s) => s.box[3])).toEqual([0.5, 0.5]);
  const text = (await shapes({ type: "text", text: "文", backgroundColor: "PANEL", h: 0.6, shape: "pill" }, true)).filter((s) => s.kind === "ELLIPSE");
  expect(text[0]!.box[3]).toBe(0.6);
  const sq = (await shapes({ type: "tag", text: "札", w: 2, shape: "rectangle" }, true)).filter((s) => s.fill);
  expect(sq.map((s) => s.kind)).toEqual(["RECTANGLE"]);
});

test("番号の形は numShape。num のあるカードの shape: round-rectangle は書き換えを促す", async () => {
  const dot = async (card: Record<string, unknown>) => (await shapes(card)).filter((s) => s.kind === "ELLIPSE" && s.box[2] === s.box[3] && s.box[2] > 0.3).length;
  expect(await dot({ num: 1 })).toBe(1); // 番号の正円
  expect(await dot({ num: 1, numShape: "round-rectangle" })).toBe(0);
  expect((await load({ num: 1, shape: "round-rectangle" })).deck.warnings.join()).toContain("Use numShape for the number");
  await expect(load({ numShape: "ellipse" })).rejects.toThrow("numShape: specify num to use a number shape");
  await expect(load({ num: 1, shape: "ellipse" })).rejects.toThrow("use numShape: ellipse for the number");
});

test("背の高い text・tag のピルは丸みと文字領域の重なりを警告する", async () => {
  for (const el of [
    { type: "text", backgroundColor: "PANEL", valign: "top" },
    { type: "text", borderColor: "RULE", valign: "bottom" },
    { type: "tag" },
    { type: "tag", align: "left" },
  ]) {
    const d = await page({ ...el, text: "Status", w: 3, h: 2, shape: "pill" });
    expect(d.deck.warnings.join()).toContain("rounded pill ends may overlap the text");
  }
  for (const el of [
    { type: "tag", text: "札", w: 2, h: 0.4 },
    { type: "text", text: "文", backgroundColor: "PANEL", w: 3, h: 2, padding: 1 },
    { type: "text", text: "", backgroundColor: "PANEL", w: 3, h: 2 },
  ]) {
    expect((await page({ ...el, shape: "pill" })).deck.warnings.join()).not.toContain("rounded pill ends may overlap the text");
  }
  const row = await page({ type: "row", items: [
    { type: "tag", text: "札", shape: "pill" },
    { type: "text", text: "文", h: 2 },
  ] });
  expect(row.deck.warnings.join()).toContain("rounded pill ends may overlap the text");
});

test("ピルの診断は描画と同じ文字サイズの既定余白を使う", async () => {
  for (const type of ["text", "tag"]) {
    const el = { type, text: "Status", fontSize: 18, backgroundColor: "PANEL", align: "left", w: 3, h: 0.8, shape: "pill" };
    const implicit = await page(el), explicit = await page({ ...el, padding: 0.25 });
    expect(implicit.requests).toEqual(explicit.requests);
    expect(implicit.deck.warnings).toEqual(explicit.deck.warnings);
    expect(implicit.deck.warnings.join()).not.toContain("rounded pill ends may overlap the text");
    const small = { ...el, text: "{9:Status}" };
    const a = await page(small), b = await page({ ...small, padding: 9 / 72 });
    expect(a.requests).toEqual(b.requests);
    expect(a.deck.warnings).toEqual(b.deck.warnings);
    expect(a.deck.warnings.join()).toContain("rounded pill ends may overlap the text");
  }
});
