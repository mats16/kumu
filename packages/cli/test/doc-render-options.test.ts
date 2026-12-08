import { expect, test } from "bun:test";
import { Faces, layoutParagraphs, resolveTextLayout, SCENE_FORMAT, type SceneDeck, type TextParagraph } from "@kumu/core/scene";
import { renderScenePageToSvg } from "@kumu/slides-render/scene-svg";
import { createRenderer } from "@kumu/slides-render/renderer";
import { rasterSize } from "@kumu/slides-render/raster";

const paragraph: TextParagraph = { runs: [{ text: "本文", fontFamily: "Noto Sans JP", fontSize: 10, color: { hex: "000000" } }], align: "START", lineSpacing: 100 };
const deck: SceneDeck<"estimated"> = { format: SCENE_FORMAT, title: "題", pageSize: { w: 595.28, h: 841.89 }, themeName: "standard", font: "Noto Sans JP", mono: "Roboto Mono", cornerRadius: 0, copyright: "", composer: "", textLayout: "estimated", diagnostics: [], pages: [1, 2].map((n) => ({ id: `p${n}`, pageLayout: "document", notes: "", nodes: [{ kind: "text", id: `t${n}`, rect: { x: 20, y: 20, w: 300, h: 100 }, insetX: 0, insetY: 0, valign: "TOP", paragraphs: [{ ...paragraph, bulletLabel: "a.", indentStart: 18, indentFirstLine: 10 }], lines: undefined }] })) };

test("Docs の行送り・箇条書き・ページ番号指定は、Slides の省略値を変えない", () => {
  const glyphs = new Faces([]);
  expect(layoutParagraphs(glyphs, [paragraph], 300).height).toBe(12);
  const options = { lineHeight: ({ big, asc, desc, sp }: { big: number; asc: number; desc: number; sp: number }) => big * (asc + desc) * 1.3 * sp };
  expect(layoutParagraphs(glyphs, [paragraph], 300, false, options).height).toBeCloseTo(18.824);
  const resolved = resolveTextLayout(deck, glyphs, options);
  expect(renderScenePageToSvg(resolved, 1)).toContain('id="p2_n"');
  const renderer = createRenderer();
  const numbered = renderer.renderPage(resolved, 1).svg;
  const svg = renderer.renderPage({ ...resolved, pageNumbers: false }, 1).svg;
  expect(numbered).not.toBe(svg);
  expect(svg).not.toContain('id="p2_n"');
  expect(svg).toContain('>a.</text>');
});

test("長辺の画素数を固定し、Slides と A4 の縦横比を保つ", () => {
  expect(["large", "medium", "small"].map((s) => rasterSize(s as "large", { w: 960, h: 540 }))).toEqual([[1600, 900], [800, 450], [200, 113]]);
  expect(["large", "medium", "small"].map((s) => rasterSize(s as "large", deck.pageSize))).toEqual([[1131, 1600], [566, 800], [141, 200]]);
});
