// 部品の shape（角丸・四角・ピル・card の帯）。Python にない記述なので、要求とエラーを直接確かめる。
import { expect, test } from "bun:test";
import { CARD_EDGE_W, EMU } from "../src/consts.ts";
import { loadDeck } from "../src/engine.ts";

const page = (el: Record<string, unknown>) => loadDeck([{ apiVersion: "slides/v1", kind: "page", type: "page", title: "t", body: [el] }], { copyright: "c", run: "r0" });
const load = (card: Record<string, unknown>) => page({ type: "card", title: "h", text: "b", ...card });
/** 図形の [x, y, w, h]（in）と塗り。 */
const shapes = async (card: Record<string, unknown>, el = false) => {
  const rs = (await (el ? page(card) : load(card))).requests as any[];
  return rs.filter((r) => r.createShape).map(({ createShape: { objectId, shapeType, elementProperties: { size, transform } } }) => ({
    kind: shapeType as string,
    box: [transform.translateX, transform.translateY, size.width.magnitude, size.height.magnitude].map((v: number) => Math.round((v / EMU) * 1000) / 1000),
    fill: rs.find((r) => r.updateShapeProperties?.objectId === objectId)?.updateShapeProperties.shapeProperties.shapeBackgroundFill?.solidFill?.color,
  }));
};

test("左の帯は、四角のカードの左端に、カードと同じ高さで重なる", async () => {
  const [card, bar] = (await shapes({ accentBar: { side: "left", color: "INVERSE" } })).filter((s) => s.kind === "RECTANGLE" && s.fill);
  expect(card!.box[2]).toBeGreaterThan(1);
  expect(bar!.box).toEqual([card!.box[0]!, card!.box[1]!, CARD_EDGE_W, card!.box[3]!]);
  expect(bar!.fill).toEqual({ themeColor: "DARK1" }); // INVERSE は内部の NAVY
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

test("帯は四角のカードにだけ描き、角丸・ピルのカードでは描かずに警告する", async () => {
  const sq = await shapes({ shape: "rectangle", accentBar: { side: "left", color: "ACCENT" } });
  expect(sq.filter((s) => s.kind === "RECTANGLE" && s.fill).length).toBe(2);
  for (const shape of ["round-rectangle", "pill"]) {
    const d = await load({ shape, accentBar: { side: "left", color: "ACCENT" } });
    expect(d.requests).toEqual((await load({ shape })).requests);
    expect(d.deck.warnings.join()).toContain(`shape: ${shape} のカードには描かない`);
  }
});

test("0.1.x の corner・edge・edge_color・radius は、書き換え先を示して止める", async () => {
  await expect(load({ corner: "square" })).rejects.toThrow("corner: shape に変わった（round → round-rectangle、square → rectangle、pill → pill）");
  await expect(load({ edge: "left" })).rejects.toThrow("edge: accentBar に変わった");
  await expect(load({ edge_color: "ACCENT" })).rejects.toThrow("edge_color: accentBar に変わった");
  await expect(page({ type: "tag", text: "札", radius: 0.2 })).rejects.toThrow("radius: 書けなくなった");
  await expect(page({ type: "box", h: 1, backgroundColor: "PANEL", radius: 0.2 })).rejects.toThrow("radius: 書けなくなった");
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
  expect((await load({ num: 1, shape: "round-rectangle" })).deck.warnings.join()).toContain("番号の形なら numShape に書く");
  await expect(load({ numShape: "ellipse" })).rejects.toThrow("numShape: 番号（num）の形なので、num を書いたカードで使う");
  await expect(load({ num: 1, shape: "ellipse" })).rejects.toThrow("番号の形は numShape: ellipse に書く");
});

test("背の高い text・tag のピルは丸みと文字領域の重なりを警告する", async () => {
  for (const el of [
    { type: "text", backgroundColor: "PANEL", valign: "top" },
    { type: "text", borderColor: "RULE", valign: "bottom" },
    { type: "tag" },
    { type: "tag", align: "left" },
  ]) {
    const d = await page({ ...el, text: "Status", w: 3, h: 2, shape: "pill" });
    expect(d.deck.warnings.join()).toContain("ピルの丸みが文字領域にかかる見込み");
  }
  for (const el of [
    { type: "tag", text: "札", w: 2, h: 0.4 },
    { type: "text", text: "文", backgroundColor: "PANEL", w: 3, h: 2, padding: 1 },
    { type: "text", text: "", backgroundColor: "PANEL", w: 3, h: 2 },
  ]) {
    expect((await page({ ...el, shape: "pill" })).deck.warnings.join()).not.toContain("ピルの丸みが文字領域にかかる見込み");
  }
  const row = await page({ type: "row", items: [
    { type: "tag", text: "札", shape: "pill" },
    { type: "text", text: "文", h: 2 },
  ] });
  expect(row.deck.warnings.join()).toContain("ピルの丸みが文字領域にかかる見込み");
});

test("ピルの診断は描画と同じ文字サイズの既定余白を使う", async () => {
  for (const type of ["text", "tag"]) {
    const el = { type, text: "Status", fontSize: 18, backgroundColor: "PANEL", align: "left", w: 3, h: 0.8, shape: "pill" };
    const implicit = await page(el), explicit = await page({ ...el, padding: 0.25 });
    expect(implicit.requests).toEqual(explicit.requests);
    expect(implicit.deck.warnings).toEqual(explicit.deck.warnings);
    expect(implicit.deck.warnings.join()).not.toContain("ピルの丸みが文字領域にかかる見込み");
    const small = { ...el, text: "{9:Status}" };
    const a = await page(small), b = await page({ ...small, padding: 9 / 72 });
    expect(a.requests).toEqual(b.requests);
    expect(a.deck.warnings).toEqual(b.deck.warnings);
    expect(a.deck.warnings.join()).toContain("ピルの丸みが文字領域にかかる見込み");
  }
});
