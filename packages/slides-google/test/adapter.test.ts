// Google と Scene の境界で、指定した組版と幾何を落とさない。
import { expect, test } from "bun:test";
import { Faces, pageLinkIndex, resolveTextLayout, type SceneDeck, type TextNode, type TextParagraph } from "@kumu/core/scene";
import { compileDeck } from "@kumu/slides-core/compile-deck";
import { renderScenePageToSvg } from "@kumu/slides-render/scene-svg";
import { rasterPixels } from "@kumu/slides-render/raster";
import { encodeGoogleSlides, fromGooglePresentation } from "../src/google/encode.ts";
import { localJson } from "../src/local.ts";
import type { Dict } from "@kumu/slides-core/theme";

const size = (w: number, h: number) => ({ width: { magnitude: w, unit: "PT" }, height: { magnitude: h, unit: "PT" } });
const presentation = (elements: Dict[]) => ({ pageSize: size(200, 150), slides: [{ objectId: "slide1", pageElements: elements }] });
const paragraph = (text: string, lineSpacing: number): TextParagraph => ({ runs: [{ text, fontFamily: "Arial", fontSize: 12, color: { hex: "000000" } }], align: "START", lineSpacing });
const roundTrip = (scene: SceneDeck): Dict => {
  const e = encodeGoogleSlides(resolveTextLayout(scene, new Faces([])), { run: "adapter", insertSoftBreaks: false });
  return { ...localJson(e.requests, { name: "Adapter", notes: {} }, {}, { full: true }), pageSize: size(scene.pageSize.w, scene.pageSize.h) };
};

test("100% 未満と段落ごとの行間を、本文と表セルの Google 出力に保持する", async () => {
  const c = await compileDeck({ apiVersion: "slides/v1", kind: "page", title: "行間", body: [{ type: "text", text: "Line one<br>Line two", lineSpacing: 80 }] }, { copyright: "", logWarnings: false });
  expect(c.scene).not.toBeNull();
  const authored = c.scene!.pages[0]!.nodes.find((n): n is TextNode<"estimated"> => n.kind === "text" && n.paragraphs[0]?.lineSpacing === 80)!;
  expect(authored).toBeDefined();
  const text = { ...authored, id: "text", paragraphs: [paragraph("One", 80), paragraph("Two", 60)] };
  const scene: SceneDeck = { ...c.scene!, pages: [{ ...c.scene!.pages[0]!, footer: false, nodes: [text, {
    kind: "table", id: "table", rect: { x: 0, y: 60, w: 150, h: 60 }, colWidths: [150], rowHeights: [60], minRowHeights: [60],
    cells: [{ row: 0, col: 0, rowSpan: 1, colSpan: 1, valign: "TOP", paragraphs: text.paragraphs, lines: undefined }],
  }] }] };
  const p = roundTrip(scene);
  const spacing = (t: Dict) => t.textElements.filter((e: Dict) => e.paragraphMarker).map((e: Dict) => e.paragraphMarker.style.lineSpacing);
  const els = p.slides[0].pageElements;
  expect(spacing(els.find((e: Dict) => e.shape).shape.text)).toEqual([80, 60]);
  expect(spacing(els.find((e: Dict) => e.table).table.tableRows[0].tableCells[0].text)).toEqual([80, 60]);
  const only80 = roundTrip({ ...scene, pages: [{ ...scene.pages[0]!, nodes: [authored] }] });
  expect(spacing(only80.slides[0].pageElements.find((e: Dict) => e.shape).shape.text)).toEqual([80]);
});

test("Google の非対称 crop を画素に反映し、再エンコードでも切り抜きを保つ", async () => {
  const source = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><path fill="red" d="M0 0h100v100H0z"/><path fill="lime" d="M100 0h200v100H100z"/><path fill="blue" d="M300 0h100v100H300z"/></svg>';
  const ref = `data:image/svg+xml;base64,${Buffer.from(source).toString("base64")}`;
  for (const left of [0.25, -0.25]) {
    const p = presentation([{ objectId: "image", size: size(150, 100), transform: { scaleX: 1, scaleY: 1, unit: "PT" },
      image: { contentUrl: ref, imageProperties: { cropProperties: { leftOffset: left, rightOffset: left < 0 ? 0.25 : 0 } } } }]);
    const scene = fromGooglePresentation(p);
    const croppedCover: SceneDeck = { ...scene, pages: [{ ...scene.pages[0]!, nodes: scene.pages[0]!.nodes.map((n) => n.kind === "image" ? { ...n, fit: "cover", aspectRatio: 4 } : n) }] };
    expect(encodeGoogleSlides(resolveTextLayout(croppedCover, new Faces([])), { run: "crop" }).imageRatios).toEqual({});
    const draw = async (s: SceneDeck) => rasterPixels(renderScenePageToSvg(s, 0, { resolveImage: () => ref }), { size: [200, 150], fonts: [] });
    const px = await draw(scene), back = await draw(fromGooglePresentation(roundTrip(scene)));
    expect(Buffer.compare(Buffer.from(back.rgba), Buffer.from(px.rgba))).toBe(0);
    const at = (x: number) => [...px.rgba.slice((50 * 200 + x) * 4, (50 * 200 + x) * 4 + 3)];
    expect(at(10)).toEqual(left > 0 ? [0, 255, 0] : [255, 255, 255]);
    expect(at(140)).toEqual(left > 0 ? [0, 0, 255] : [0, 255, 0]);
  }
});

test("回転した長方形の四隅と文字の向きを、親グループと再エンコードを通して保つ", async () => {
  const r = Math.SQRT1_2;
  const p = presentation([{ objectId: "group", transform: { scaleX: r, shearY: r, shearX: -r, scaleY: r, translateX: 50, translateY: 30, unit: "PT" },
    elementGroup: { children: [{ objectId: "rect", size: size(100, 20), transform: { scaleX: 1, scaleY: 1, unit: "PT" },
      shape: { shapeType: "RECTANGLE", shapeProperties: { shapeBackgroundFill: { solidFill: { color: { rgbColor: { red: 1 } } } } } } }] } }]);
  const scene = fromGooglePresentation(p);
  for (const s of [scene, fromGooglePresentation(roundTrip(scene))]) {
    const px = await rasterPixels(renderScenePageToSvg(s, 0), { size: [200, 150], fonts: [] });
    const at = (x: number, y: number) => [...px.rgba.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)];
    for (const [x, y] of [[51, 33], [117, 100], [106, 112], [39, 45]]) expect(at(x!, y!)).toEqual([255, 0, 0]);
    for (const [x, y] of [[40, 100], [115, 40]]) expect(at(x!, y!)).toEqual([255, 255, 255]);
  }
  p.slides[0]!.pageElements[0]!.elementGroup!.children[0]!.shape.text = { textElements: [{ paragraphMarker: { style: {} } }, { textRun: { content: "Rotated", style: { fontSize: { magnitude: 10, unit: "PT" } } } }] };
  const withText = fromGooglePresentation(p), group = withText.pages[0]!.nodes[0]!;
  expect(group.kind).toBe("group");
  if (group.kind !== "group") return;
  const text = group.children.find((n) => n.kind === "text")!;
  expect(text.transform).toEqual([r, r, -r, r, 50, 30]);
  expect(text.kind === "text" && text.rect).toEqual({ x: 0, y: 0, w: 100, h: 20 });
  expect(renderScenePageToSvg(withText, 0)).toMatch(/data-kumu-id="rect"[^>]*transform="matrix\(0\.707/);
});

test("内部リンクは前方参照を通し、名前・番号・ID の欠落を同じ境界で止める", async () => {
  const c = await compileDeck("/page.json", { copyright: "", logWarnings: false, files: { "/page.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "Link", body: [{ type: "text", text: "[Click](#missing)" }] }) } });
  expect(c.scene).toBeNull();
  expect(c.diagnostics[0]?.message).toContain("リンク先");
  expect([c.diagnostics[0]?.file, c.diagnostics[0]?.path]).toEqual(["/page.json", "/body/0"]);
  const cellLink = await compileDeck({ apiVersion: "slides/v1", kind: "page", title: "Cell link", body: [
    { type: "row", items: [{ type: "table", rows: [["[Click](#missing)"]], headerRows: 0 }] },
  ] }, { copyright: "", logWarnings: false });
  expect(cellLink.scene).toBeNull();
  expect(cellLink.diagnostics[0]?.message).toContain("リンク先");
  expect(cellLink.diagnostics[0]?.path).toBe("/body/0/items/0");
  const forward = await compileDeck("/deck.json", { copyright: "", logWarnings: false, files: {
    "/deck.json": JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "Links", pages: ["first.json", "target.json"] }),
    "/first.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "First", body: [{ type: "text", text: "[Click](#target)" }] }),
    "/target.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "Target", body: [] }),
  } });
  expect(forward.scene).not.toBeNull();
  expect(renderScenePageToSvg(forward.scene!, 0)).toContain('href="#p2"');
  const scene = fromGooglePresentation(presentation([]));
  const pages = [...scene.pages, { ...scene.pages[0]!, id: "second", pageName: "target" }];
  expect(pageLinkIndex({ pageName: "target" }, pages)).toBe(1);
  expect(pageLinkIndex({ pageId: "second" }, pages)).toBe(1);
  expect(pageLinkIndex({ pageIndex: 1 }, pages)).toBe(1);
  for (const link of [{ pageName: "missing" }, { pageId: "missing" }, { pageIndex: 2 }, { pageIndex: 0.5 }]) expect(() => pageLinkIndex(link, pages)).toThrow("リンク先");
});

test("せん断と反転を、複数の子を持つ入れ子グループでも保つ", async () => {
  for (const reflected of [false, true]) {
    const p = presentation([{ objectId: "outer", transform: { scaleX: 1, scaleY: 1, translateX: 10, translateY: 5, unit: "PT" }, elementGroup: { children: [
      { objectId: "inner", transform: { scaleX: reflected ? -1 : 1, scaleY: 1, shearX: reflected ? 0 : 0.5, translateX: reflected ? 140 : 20, translateY: 25, unit: "PT" }, elementGroup: { children: [
        { objectId: "red", size: size(100, 20), transform: { scaleX: 1, scaleY: 1, unit: "PT" }, shape: { shapeType: "RECTANGLE", shapeProperties: { shapeBackgroundFill: { solidFill: { color: { rgbColor: { red: 1 } } } } } } },
        { objectId: "blue", size: size(10, 10), transform: { scaleX: 1, scaleY: 1, translateY: 30, unit: "PT" }, shape: { shapeType: "RECTANGLE", shapeProperties: { shapeBackgroundFill: { solidFill: { color: { rgbColor: { blue: 1 } } } } } } },
      ] } },
    ] } }]);
    const scene = fromGooglePresentation(p);
    for (const s of [scene, fromGooglePresentation(roundTrip(scene))]) {
      const px = await rasterPixels(renderScenePageToSvg(s, 0), { size: [200, 150], fonts: [] });
      const at = (x: number, y: number) => [...px.rgba.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)];
      expect(at(reflected ? 145 : 40, 40)).toEqual([255, 0, 0]);
      expect(at(reflected ? 145 : 52, 65)).toEqual([0, 0, 255]);
      expect(at(reflected ? 155 : 31, 48)).toEqual([255, 255, 255]);
    }
  }
});

test("画像・表・線も、回転を保持して同じ位置に描く", async () => {
  const ref = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><path fill="red" d="M0 0h40v20H0z"/></svg>').toString("base64")}`;
  const red = { solidFill: { color: { rgbColor: { red: 1 } } } };
  const cases = [
    { image: { contentUrl: ref } },
    { table: { rows: 1, columns: 1, tableColumns: [{ columnWidth: { magnitude: 40, unit: "PT" } }], tableRows: [{ rowHeight: { magnitude: 20, unit: "PT" }, tableCells: [{ tableCellProperties: { tableCellBackgroundFill: red } }] }] } },
    { line: { lineCategory: "STRAIGHT", lineProperties: { lineFill: red, weight: { magnitude: 2, unit: "PT" } } } },
  ];
  for (const content of cases) {
    const isLine = "line" in content;
    const scene = fromGooglePresentation(presentation([{ objectId: "element", size: size(40, isLine ? 0 : 20), transform: {
      scaleX: 0, shearY: 1, shearX: -1, scaleY: 0, translateX: 150, translateY: 20, unit: "PT",
    }, ...content }]));
    for (const s of [scene, fromGooglePresentation(roundTrip(scene))]) {
      const px = await rasterPixels(renderScenePageToSvg(s, 0, { resolveImage: () => ref }), { size: [200, 150], fonts: [] });
      const at = (x: number, y: number) => [...px.rgba.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)];
      expect({ kind: Object.keys(content)[0], roundtrip: s !== scene, pixel: at(isLine ? 150 : 140, 40) }).toEqual({ kind: Object.keys(content)[0], roundtrip: s !== scene, pixel: [255, 0, 0] });
      expect(at(160, 30)).toEqual([255, 255, 255]);
    }
  }
});
