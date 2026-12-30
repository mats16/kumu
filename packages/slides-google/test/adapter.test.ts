// Google と Scene の境界で、指定した組版と幾何を落とさない。
import { expect, test } from "bun:test";
import { KumuError } from "@kumu/core/errors";
import { Faces, pageLinkIndex, resolveTextLayout, type SceneDeck, type SceneNode, type SceneTransform, type TableNode, type TextNode, type TextParagraph } from "@kumu/core/scene";
import { compileDeck } from "@kumu/slides-core/compile-deck";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { rasterPixels } from "@kumu/render/raster";
import { encodeGoogleSlides } from "../src/presentation/encode.ts";
import { fromGooglePresentation } from "../src/presentation/decode.ts";
import { simulatePresentation } from "../src/presentation/simulate.ts";
import { mismatch } from "../src/compare/pixels.ts";
import type { Dict } from "@kumu/elements/theme";

const size = (w: number, h: number) => ({ width: { magnitude: w, unit: "PT" }, height: { magnitude: h, unit: "PT" } });
const presentation = (elements: Dict[]) => ({ pageSize: size(200, 150), slides: [{ objectId: "slide1", pageElements: elements }] });
const paragraph = (text: string, lineSpacing: number): TextParagraph => ({ runs: [{ text, fontFamily: "Arial", fontSize: 12, color: { hex: "000000" } }], align: "START", lineSpacing });
const roundTrip = (scene: SceneDeck): Dict => {
  const e = encodeGoogleSlides(resolveTextLayout(scene, new Faces([])), { run: "adapter", insertSoftBreaks: false });
  return { ...simulatePresentation(e.requests, { name: "Adapter", notes: {} }, {}, { full: true }), pageSize: size(scene.pageSize.w, scene.pageSize.h) };
};

test.each([
  { transforms: [] },
  { transforms: [[0, 1, -1, 0, 100, 30]] },
  { transforms: [[-1, 0, 0, 1, 150, 0], [0, 1, -1, 0, 80, 30]] },
  { transforms: [[0, 1, -1, 0, 80, 60], [0, -1, 1, 0, 20, 20], [0, 1, -1, 0, 10, 10]] },
  { transforms: [[1, 0, 0, -1, 0, 120], [0, 1, -1, 0, 80, 20]] },
  { transforms: [[0, 2, -2, 0, 100, 20]] },
  { transforms: [[0, 0.5, -0.5, 0, 100, 20]] },
  { transforms: [[0, 2, -0.5, 0, 100, 20]] },
  { transforms: [[0, -0.5, 2, 0, 100, 80]] },
  { transforms: [[0, 1, -1, 0, 100, 20], [2, 0, 0, 0.5, 0, 0]] },
  { transforms: [[0, 2, -2, 0, 100, 20], [0.5, 0, 0, 0.5, 0, 0]] },
  { transforms: [[0, 1, 0, 0, 100, 20]] },
] satisfies { transforms: SceneTransform[] }[])("親と自身の変形を持つ短い矢印と通常の矢印は Google 往復で向きが変わらない: %#", async ({ transforms }) => {
  const empty = resolveTextLayout(fromGooglePresentation(presentation([])), new Faces([]));
  for (const length of [5, 7.2, 12, 24]) for (const own of [undefined, [1, 0, 0, -1, 0, 20] as const, [2, 0, 0, 0.5, 5, 5] as const]) {
    let node: SceneNode<"resolved"> = { kind: "line", id: "tiny", category: "STRAIGHT", x1: 10, y1: 10, x2: 10 + length, y2: 10,
      width: 1.25, color: { hex: "000000" }, endArrow: "FILL_ARROW", transform: own };
    for (const [index, transform] of transforms.slice().reverse().entries())
      node = { kind: "group", id: `group${index}`, transform, children: [node] };
    const scene = { ...empty, pages: [{ ...empty.pages[0]!, nodes: [node] }] };
    const decoded = resolveTextLayout(fromGooglePresentation(roundTrip(scene)), new Faces([]));
    const before = await rasterPixels(renderScenePageToSvg(scene, 0), { size: [400, 300], fonts: [] });
    const after = await rasterPixels(renderScenePageToSvg(decoded, 0), { size: [400, 300], fonts: [] });
    expect(before.rgba.some((channel, offset) => offset % 4 === 0 && channel < 128 && before.rgba[offset + 3]! > 128)).toBe(true);
    expect(mismatch(before, after, 0, 0).reduce((sum, pixel) => sum + pixel, 0)).toBe(0);
  }
});

test.each(["STRAIGHT", "BENT"] as const)("EMU 正規化済みの直線と折れ線は変形後のページ座標で矢じりと軸を描く: %s", async (category) => {
  const empty = resolveTextLayout(fromGooglePresentation(presentation([])), new Faces([]));
  for (const length of [0.02, 0.1016].map((scale) => scale * 3000000 / 12700)) for (const transform of [[0, 2, -0.5, 0, 100, 20], [1, 0.5, 0.5, 1, 30, 20]] as const) {
    const node = { kind: "line", id: "line", category, x1: 10, y1: 10, x2: 10 + length, y2: 10 + length,
      width: 1.25, color: { hex: "000000" }, endArrow: "FILL_ARROW", transform } as const;
    const scene = { ...empty, pages: [{ ...empty.pages[0]!, nodes: [node] }] };
    const decoded = resolveTextLayout(fromGooglePresentation(roundTrip(scene)), new Faces([]));
    const before = await rasterPixels(renderScenePageToSvg(scene, 0), { size: [400, 300], fonts: [] });
    const after = await rasterPixels(renderScenePageToSvg(decoded, 0), { size: [400, 300], fonts: [] });
    expect(mismatch(before, after, 0, 0).reduce((sum, pixel) => sum + pixel, 0)).toBe(0);
  }
});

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

test("Google の非対称 crop は画素に反映し、書き戻す前に読み取り専用の制約を伝える", async () => {
  const source = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><path fill="red" d="M0 0h100v100H0z"/><path fill="lime" d="M100 0h200v100H100z"/><path fill="blue" d="M300 0h100v100H300z"/></svg>';
  const ref = `data:image/svg+xml;base64,${Buffer.from(source).toString("base64")}`;
  for (const left of [0.25, -0.25]) {
    const p = presentation([{ objectId: "image", size: size(150, 100), transform: { scaleX: 1, scaleY: 1, unit: "PT" },
      image: { contentUrl: ref, imageProperties: { cropProperties: { leftOffset: left, rightOffset: left < 0 ? 0.25 : 0 } } } }]);
    const scene = fromGooglePresentation(p);
    const croppedCover: SceneDeck = { ...scene, pages: [{ ...scene.pages[0]!, nodes: scene.pages[0]!.nodes.map((n) => n.kind === "image" ? { ...n, fit: "cover", aspectRatio: 4 } : n) }] };
    expect(() => encodeGoogleSlides(resolveTextLayout(croppedCover, new Faces([])), { run: "crop" })).toThrow("Apply the crop to the source file");
    const draw = async (s: SceneDeck) => rasterPixels(renderScenePageToSvg(s, 0, { resolveImage: () => ref }), { size: [200, 150], fonts: [] });
    const px = await draw(scene);
    expect(() => encodeGoogleSlides(resolveTextLayout(scene, new Faces([])))).toThrow(KumuError);
    const at = (x: number) => [...px.rgba.slice((50 * 200 + x) * 4, (50 * 200 + x) * 4 + 3)];
    expect(at(10)).toEqual(left > 0 ? [0, 255, 0] : [255, 255, 255]);
    expect(at(140)).toEqual(left > 0 ? [0, 0, 255] : [0, 255, 0]);
  }
});

test("crop を省略した画像は書けるが、0 の crop による引き伸ばしは書き戻す前に止める", () => {
  for (const cropProperties of [undefined, {}, { leftOffset: 0, rightOffset: 0, topOffset: 0, bottomOffset: 0 }]) {
    const scene = fromGooglePresentation(presentation([{ objectId: "image", size: size(150, 100), transform: { scaleX: 1, scaleY: 1, unit: "PT" },
      image: { contentUrl: "https://example.com/image.png", imageProperties: { cropProperties } } }]));
    const resolved = resolveTextLayout(scene, new Faces([]));
    if (cropProperties) {
      expect(renderScenePageToSvg(resolved, 0, { resolveImage: () => "data:image/png;base64," })).toContain('preserveAspectRatio="none"');
      expect(() => encodeGoogleSlides(resolved)).toThrow("stretch image");
      continue;
    }
    const e = encodeGoogleSlides(resolved);
    expect(e.requests.filter((r) => r.createImage)).toHaveLength(1);
    expect(JSON.stringify(e.requests)).not.toContain("cropProperties");
    expect(e.requests.some((r) => r.updateImageProperties)).toBe(false);
  }
});

test("全面に伸ばした背景画像は、継承元によらず Google の背景として書き戻す", () => {
  const ref = "https://example.com/background.png";
  for (const owner of ["slide", "layout", "master"]) {
    const p: Dict = presentation([]);
    p.masters = [{ objectId: "master" }];
    p.layouts = [{ objectId: "layout", layoutProperties: { masterObjectId: "master" } }];
    p.slides[0].slideProperties = { layoutObjectId: "layout" };
    const pg = owner === "slide" ? p.slides[0] : owner === "layout" ? p.layouts[0] : p.masters[0];
    pg.pageProperties = { pageBackgroundFill: { stretchedPictureFill: { contentUrl: ref } } };
    const scene = resolveTextLayout(fromGooglePresentation(p), new Faces([]));
    const e = encodeGoogleSlides(JSON.parse(JSON.stringify(scene)), { run: "background" });
    expect(e.requests.filter((r) => r.updatePageProperties)).toEqual([{ updatePageProperties: {
      objectId: e.slides[0], pageProperties: { pageBackgroundFill: { stretchedPictureFill: { contentUrl: ref } } }, fields: "pageBackgroundFill",
    } }]);
    expect(e.requests.some((r) => r.createImage || r.replaceImage)).toBe(false);
    expect(e.images).toEqual([]);
    const restored = fromGooglePresentation(roundTrip(scene));
    const image = restored.pages[0]!.backgroundNodes![0]!;
    expect(image.kind === "image" && image.ref).toBe(ref);
    expect(renderScenePageToSvg(restored, 0, { resolveImage: () => "data:image/png;base64," })).toContain('preserveAspectRatio="none"');
  }
});

test("背景の手元画像は、通常の画像と同じ運搬用の参照に登録する", () => {
  const p: Dict = presentation([]);
  p.slides[0].pageProperties = { pageBackgroundFill: { stretchedPictureFill: { contentUrl: "/tmp/background.png" } } };
  const e = encodeGoogleSlides(resolveTextLayout(fromGooglePresentation(p), new Faces([])));
  expect(e.images).toEqual(["/tmp/background.png"]);
  expect(e.requests.find((r) => r.updatePageProperties)!.updatePageProperties.pageProperties.pageBackgroundFill).toEqual({ stretchedPictureFill: { contentUrl: "@IMG0" } });
  expect(e.imageRatios).toEqual({});
});

test("背景の塗りに変えると意味が変わる画像は、crop の事前検証を通り抜けない", () => {
  const empty = resolveTextLayout(fromGooglePresentation(presentation([])), new Faces([]));
  const bg: SceneNode<"resolved"> = { kind: "image", id: "background", rect: { x: 0, y: 0, w: 200, h: 150 }, ref: "https://example.com/bg.png", crop: {} };
  const shape: SceneNode<"resolved"> = { kind: "shape", id: "other", rect: bg.rect, shapeType: "RECTANGLE" };
  for (const page of [
    { ...empty.pages[0]!, backgroundNodes: [bg], background: { hex: "FF0000" } },
    { ...empty.pages[0]!, backgroundNodes: [shape, bg] },
    { ...empty.pages[0]!, backgroundNodes: [bg, { ...bg, id: "second" }] },
    { ...empty.pages[0]!, backgroundNodes: [{ ...bg, rect: { ...bg.rect, x: 1 } }] },
    { ...empty.pages[0]!, backgroundNodes: [{ ...bg, rect: { ...bg.rect, w: 199 } }] },
    { ...empty.pages[0]!, backgroundNodes: [{ ...bg, crop: { left: 0.1 } }] },
    { ...empty.pages[0]!, backgroundNodes: [{ ...bg, transform: [1, 0, 0, 1, 0, 0] as SceneTransform }] },
    { ...empty.pages[0]!, backgroundNodes: [{ ...bg, alt: "説明" }] },
    { ...empty.pages[0]!, backgroundNodes: [bg], nodes: [{ kind: "group" as const, id: "group", children: [{ kind: "line" as const, id: "line", category: "STRAIGHT" as const, x1: 0, y1: 0, x2: 10, y2: 10, color: { hex: "000000" }, width: 1, endConnection: { nodeId: bg.id, site: 0 } }] }] },
  ]) expect(() => encodeGoogleSlides({ ...empty, pages: [page] })).toThrow("Apply the crop to the source file");
});

test("Google に書けない表の変形・グループ化と、入れ子の切り抜きを要求生成前に止める", () => {
  const empty = resolveTextLayout(fromGooglePresentation(presentation([])), new Faces([]));
  const table: TableNode<"resolved"> = { kind: "table", id: "table", rect: { x: 0, y: 0, w: 40, h: 20 }, colWidths: [40], rowHeights: [20], minRowHeights: [20], cells: [] };
  const sceneOf = (node: SceneNode<"resolved">): SceneDeck<"resolved"> => ({ ...empty, pages: [{ ...empty.pages[0]!, nodes: [node] }] });
  for (const transform of [[0, 1, -1, 0, 0, 0], [1, 0, 0.5, 1, 0, 0], [-1, 0, 0, 1, 0, 0], [2, 0, 0, 2, 0, 0]] as const) {
    expect(() => encodeGoogleSlides(sceneOf({ ...table, transform }))).toThrow("Use only translation");
  }
  const moved = encodeGoogleSlides(sceneOf({ ...table, transform: [1, 0, 0, 1, 10, 20] }));
  expect(moved.requests.filter((r) => r.updatePageElementTransform).map((r) => r.updatePageElementTransform.transform)).toEqual([
    { scaleX: 1, shearY: 0, shearX: 0, scaleY: 1, translateX: 10, translateY: 20, unit: "PT" },
  ]);
  for (const transform of [undefined, [0, 1, -1, 0, 0, 0] as SceneTransform]) {
    const grouped = sceneOf({ kind: "group", id: "outer", transform, children: [
      { kind: "group", id: "inner", children: [table] },
      { kind: "shape", id: "other", rect: table.rect, shapeType: "RECTANGLE" },
    ] });
    const page = grouped.pages[0]!;
    for (const key of ["nodes", "backgroundNodes", "overlayNodes"] as const)
      expect(() => encodeGoogleSlides({ ...grouped, pages: [{ ...page, nodes: [], [key]: page.nodes }] })).toThrow("outside the group");
  }
  const origin = { file: "/imported.json", pointer: "/image" };
  for (const crop of [{}, { bottom: 0 }, { bottom: 0.2 }]) {
    const cropped = sceneOf({ kind: "group", id: "group", children: [{ kind: "image", id: "crop", rect: table.rect, ref: "https://example.com/image.png", crop, origin }] });
    const page = cropped.pages[0]!;
    for (const key of ["nodes", "backgroundNodes", "overlayNodes"] as const) {
      const scene: SceneDeck<"resolved"> = { ...cropped, pages: [{ ...page, nodes: [], [key]: page.nodes }] };
      try { encodeGoogleSlides(scene); throw new Error("止まらなかった"); }
      catch (e) { expect(e).toBeInstanceOf(KumuError); expect((e as KumuError).origin).toEqual(origin); }
    }
  }
});

test("帯付きの角丸図形は半径を省略しても SVG と同じ既定値で組み、ゼロでも帯を残す", () => {
  const empty = resolveTextLayout(fromGooglePresentation(presentation([])), new Faces([]));
  const encode = (cornerRadius?: number) => {
    const node: SceneNode<"resolved"> = { kind: "shape", id: "card", shapeType: "ROUND_RECTANGLE", cornerRadius,
      rect: { x: 0, y: 0, w: 100, h: 60 }, fill: { hex: "FFFFFF" }, accentBar: { left: true, width: 4, color: { hex: "FF0000" } } };
    return encodeGoogleSlides({ ...empty, pages: [{ ...empty.pages[0]!, nodes: [node] }] }, { run: "accent" }).requests;
  };
  expect(encode()).toEqual(encode(60 * 0.16667));
  expect(encode().filter((r) => r.createShape).length).toBeGreaterThan(6);
  expect(encode(0).filter((r) => r.createShape)).toHaveLength(2);
});

test("角丸の帯を反転しても元の枠内に収め、代替テキストを部品に一度だけ付ける", () => {
  const empty = resolveTextLayout(fromGooglePresentation(presentation([])), new Faces([]));
  for (const cornerRadius of [undefined, 8, 0]) for (const left of [true, false]) {
    const node: SceneNode<"resolved"> = { kind: "shape", id: "card", shapeType: "ROUND_RECTANGLE", cornerRadius,
      rect: { x: 12, y: 20, w: 100, h: 60 }, fill: { hex: "FFFFFF" }, accentBar: { left, width: 4, color: { hex: "FF0000" } },
      title: "要点", alt: "説明", flipX: left, flipY: !left };
    const { requests } = encodeGoogleSlides({ ...empty, pages: [{ ...empty.pages[0]!, nodes: [node] }] });
    const shapes = requests.flatMap((r) => r.createShape ?? []);
    const labels = requests.flatMap((r) => r.updatePageElementAltText ?? []);
    expect(labels).toEqual([{ objectId: shapes[0].objectId, title: "要点", description: "説明" }]);
    const strips = shapes.filter(({ elementProperties: { size } }) => (left ? size.width : size.height).magnitude <= 4 * 12700);
    expect(strips.length).toBeGreaterThan(0);
    for (const { elementProperties: { transform } } of strips)
      expect((left ? transform.translateX : transform.translateY) / 12700).toBe(left ? 108 : 76);
  }
});

test("表を包む子 1 つのグループは展開し、転送される変形だけを検証する", () => {
  const empty = resolveTextLayout(fromGooglePresentation(presentation([])), new Faces([]));
  const table: TableNode<"resolved"> = { kind: "table", id: "table", rect: { x: 0, y: 0, w: 40, h: 20 }, colWidths: [40], rowHeights: [20], minRowHeights: [20], cells: [], origin: { file: "/scene.json", pointer: "/table" } };
  const encode = (node: SceneNode<"resolved">) => encodeGoogleSlides({ ...empty, pages: [{ ...empty.pages[0]!, nodes: [node] }] }, { run: "singleton" });
  const wrap = (node: SceneNode<"resolved">, transform?: SceneTransform): SceneNode<"resolved"> => ({ kind: "group", id: "outer", transform, children: [{ kind: "group", id: "inner", children: [node] }] });
  const plain = encode(table), wrapped = encode(wrap(table));
  expect(wrapped.requests).toEqual(plain.requests);
  for (const id of ["outer", "inner", "table"]) expect(wrapped.idMap.get(id)).toBe(plain.idMap.get("table"));
  const moved = encode({ kind: "group", id: "outer", transform: [1, 0, 0, 1, 3, 6], children: [
    { kind: "group", id: "inner", transform: [1, 0, 0, 1, 2, 4], children: [{ ...table, transform: [1, 0, 0, 1, 10, 20] }] },
  ] });
  expect(moved.requests.some((r) => r.groupObjects)).toBe(false);
  expect(moved.requests.filter((r) => r.updatePageElementTransform).map((r) => {
    const v = r.updatePageElementTransform;
    expect(v.objectId).toBe(moved.idMap.get("table"));
    return [v.transform.translateX, v.transform.translateY];
  })).toEqual([[10, 20], [2, 4], [3, 6]]);
  const origin = { file: "/scene.json", pointer: "/wrapper" };
  for (const transform of [[0, 1, -1, 0, 0, 0], [1, 0, 0.5, 1, 0, 0], [-1, 0, 0, 1, 0, 0], [2, 0, 0, 2, 0, 0]] as const) {
    try { encode({ ...wrap(table, transform), origin }); throw new Error("止まらなかった"); }
    catch (e) { expect(e).toBeInstanceOf(KumuError); expect((e as KumuError).origin).toEqual(origin); expect((e as Error).message).toContain("Use only translation"); }
  }
  expect(() => encode(wrap({ ...table, transform: [2, 0, 0, 2, 0, 0] }, [0.5, 0, 0, 0.5, 0, 0]))).toThrow("Use only translation");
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
  expect(c.diagnostics[0]?.message).toContain("Link target");
  expect([c.diagnostics[0]?.file, c.diagnostics[0]?.path]).toEqual(["/page.json", "/body/0"]);
  const cellLink = await compileDeck({ apiVersion: "slides/v1", kind: "page", title: "Cell link", body: [
    { type: "row", items: [{ type: "table", rows: [["[Click](#missing)"]], headerRows: 0 }] },
  ] }, { copyright: "", logWarnings: false });
  expect(cellLink.scene).toBeNull();
  expect(cellLink.diagnostics[0]?.message).toContain("Link target");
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
  for (const link of [{ pageName: "missing" }, { pageId: "missing" }, { pageIndex: 2 }, { pageIndex: 0.5 }]) expect(() => pageLinkIndex(link, pages)).toThrow(/link target/i);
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
    const isTable = "table" in content;
    if (isTable) expect(() => encodeGoogleSlides(resolveTextLayout(scene, new Faces([])))).toThrow("replace the table with an image");
    for (const s of isTable ? [scene] : [scene, fromGooglePresentation(roundTrip(scene))]) {
      const px = await rasterPixels(renderScenePageToSvg(s, 0, { resolveImage: () => ref }), { size: [200, 150], fonts: [] });
      const at = (x: number, y: number) => [...px.rgba.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)];
      expect({ kind: Object.keys(content)[0], roundtrip: s !== scene, pixel: at(isLine ? 150 : 140, 40) }).toEqual({ kind: Object.keys(content)[0], roundtrip: s !== scene, pixel: [255, 0, 0] });
      expect(at(160, 30)).toEqual([255, 255, 255]);
    }
  }
});
