import { expect, test } from "bun:test";
import { Faces, layoutParagraphs, runWeight } from "@kumu/core/scene";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { rasterPixels } from "@kumu/render/raster";
import { fromGooglePresentation, toTextParagraphs } from "../src/presentation/decode.ts";
import { lint } from "../src/lint.ts";

const pt = (magnitude: number) => ({ magnitude, unit: "PT" });
const textOf = (content: string, style: object = {}) => ({ textElements: [{ paragraphMarker: {} }, { textRun: { content, style } }] });
const element = (objectId: string) => ({ objectId, size: { width: pt(180), height: pt(80) }, transform: { scaleX: 1, scaleY: 1, unit: "PT" }, shape: { shapeType: "TEXT_BOX", text: textOf("本文\n", { fontSize: pt(14) }) } });

test("段落の既定書体・太さ・末尾の改行を、共通エンジンに渡す形へ変換する", () => {
  expect(toTextParagraphs(undefined)).toEqual([]);
  for (const weight of [400, 599, 600, 700]) {
    const input = { textElements: [{ paragraphMarker: { style: { alignment: "END", lineSpacing: 120, indentStart: pt(12), spaceAbove: pt(3) }, bullet: {} } },
      { textRun: { content: "😀A\vB\n", style: { weightedFontFamily: { weight }, fontSize: pt(10), foregroundColor: { opaqueColor: { themeColor: "TEXT1" } } } } }] };
    const paras = toTextParagraphs(input, { defaultFont: "BIZ UDGothic", scheme: { DARK1: "123456" } });
    expect(paras[0]).toMatchObject({ align: "END", lineSpacing: 120, indentStart: 12, spaceAbove: 3, bullet: true });
    const run = paras[0]!.runs[0]!;
    expect(run).toMatchObject({ text: "😀A\vB", fontFamily: "BIZ UDGothic", fontSize: 10, color: { hex: "123456", role: "DARK1" } });
    expect(runWeight(run)).toBe(weight >= 600 ? 700 : 400);
    expect(layoutParagraphs(new Faces([]), paras, 300).lines.map((l) => l.at)).toEqual([0, 4]);
    expect(input.textElements[1]!.textRun!.content).toBe("😀A\vB\n");
  }
  expect(runWeight(toTextParagraphs(textOf("A", { bold: true, fontFamily: "Cascadia Mono" }))[0]!.runs[0]!)).toBe(400);
  expect(toTextParagraphs(textOf("A\n\n"))[0]!.runs[0]!.text).toBe("A\n");
});

test("省略された書体はデッキの書体を使い、lint も同じ書体で行を確かめる", async () => {
  const p = { masters: [{ objectId: "master", pageElements: [{ shape: { placeholder: { type: "BODY" }, text: textOf("", { fontFamily: "BIZ UDGothic" }) } }] }],
    slides: [{ objectId: "page", pageElements: [element("text")] }] };
  const scene = fromGooglePresentation(p), text = scene.pages[0]!.nodes[0]!;
  expect(text.kind === "text" && text.paragraphs[0]!.runs[0]!.fontFamily).toBe("BIZ UDGothic");
  const ds = await lint(p, { metrics: [{ family: "BIZ UDGothic", weight: 400, upem: 1000, ascent: 1000, descent: 200, lineGap: 0, widths: { 本: 1000, 文: 1000 } }] });
  expect(ds.filter((d) => d.rule === "layout/wrap-unverified").map((d) => d.message)).toEqual([expect.stringContaining("Line breaks for font BIZ UDGothic have not been verified on Google")]);
});

test("位置のないプレースホルダーは描かず、位置のあるものは保つ", () => {
  const placed = { ...element("placed"), shape: { ...element("placed").shape, placeholder: { type: "BODY" } } };
  const { transform, ...inherited } = { ...placed, objectId: "inherited" };
  const scene = fromGooglePresentation({ slides: [{ objectId: "page", pageElements: [inherited, placed, element("normal")] }] });
  expect(scene.pages[0]!.nodes.map((n) => n.id)).toEqual(["placed", "normal"]);
  expect(renderScenePageToSvg(scene, 0)).not.toContain('data-kumu-id="inherited"');
});

test("背景画像はスライド・レイアウト・マスターから継承し、全面に伸ばす", async () => {
  const ref = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="10"><path fill="red" d="M0 0h200v10H0z"/></svg>').toString("base64")}`;
  const image = { stretchedPictureFill: { contentUrl: ref } };
  const solid = { solidFill: { color: { rgbColor: { blue: 1 } } } };
  for (const [slideFill, layoutFill, masterFill, expected] of [
    [image, solid, solid, "image"], [undefined, image, solid, "image"], [{ propertyState: "INHERIT" }, undefined, image, "image"],
    [solid, image, image, "solid"], [{ propertyState: "NOT_RENDERED" }, image, image, "none"],
  ] as const) {
    const scene = fromGooglePresentation({ pageSize: { width: pt(200), height: pt(150) },
      masters: [{ objectId: "master", pageProperties: { pageBackgroundFill: masterFill } }],
      layouts: [{ objectId: "layout", layoutProperties: { masterObjectId: "master" }, pageProperties: { pageBackgroundFill: layoutFill } }],
      slides: [{ objectId: "page", slideProperties: { layoutObjectId: "layout" }, pageProperties: { pageBackgroundFill: slideFill }, pageElements: [] }] });
    const bg = scene.pages[0]!.backgroundNodes ?? [];
    expect(bg.map((n) => n.kind)).toEqual(expected === "image" ? ["image"] : []);
    const svg = renderScenePageToSvg(scene, 0, { resolveImage: () => ref });
    const pixels = await rasterPixels(svg, { size: [200, 150], fonts: [] });
    for (const [x, y] of [[1, 1], [100, 75], [198, 148]]) {
      const offset = (y! * 200 + x!) * 4;
      expect([...pixels.rgba.slice(offset, offset + 3)]).toEqual(expected === "image" ? [255, 0, 0] : expected === "solid" ? [0, 0, 255] : [255, 255, 255]);
    }
  }
});
