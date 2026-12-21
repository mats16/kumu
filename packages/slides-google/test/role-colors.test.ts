import { cssFixture, readCss } from "../../../tools/css-fixture.ts";
// slides/v1（色を使い方の名前で書く）: 見本が期待値（fixtures/slides）と同じ要求になるか、古い名前・古い版を止めるか、raw の昇格が 役割の名前で書くか。
import { expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDeck, presentationOf } from "../src/prepare-deck.ts";
import { fromGooglePresentation } from "../src/presentation/decode.ts";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { type TextFrame } from "@kumu/render/node-svg";
import { specSchema } from "@kumu/slides-core/spec/schema";
import { ROLE_COLOR_NAMES } from "@kumu/elements/palette";
import { readTheme } from "@kumu/elements/theme";

const root = join(import.meta.dir, "../../..");
const opts = { copyright: "© Example", company: "Example", run: "r0", assetsDirs: [join(root, "fixtures/assets")] };
const copy = () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-roles-"));
  cpSync(join(root, "fixtures/samples"), d, { recursive: true });
  return d;
};

test("画像の枠線は役割色で Google の要求と SVG に残り、不正な色は元の場所で止める", async () => {
  const page = (borderColor?: string) => ({ apiVersion: "slides/v1", kind: "page", title: "題", body: [
    { type: "image", src: "https://example.com/image.png", w: 4, h: 2, ...(borderColor ? { borderColor } : {}) },
  ] });
  const l = await loadDeck(page("ACCENT"), opts);
  const border = l.requests.find((r: any) => r.updateShapeProperties?.shapeProperties?.outline?.outlineFill?.solidFill?.color?.themeColor === "HYPERLINK") as any;
  expect(border).toBeDefined();
  const p = presentationOf(l);
  const shape = p.slides[0].pageElements.find((e: any) => e.objectId === border.updateShapeProperties.objectId);
  expect(shape.shape.shapeProperties.outline.propertyState).not.toBe("NOT_RENDERED");
  const svg = renderScenePageToSvg(fromGooglePresentation(p), 0, { resolveImage: (ref) => ref });
  expect(svg).toContain('stroke="#ff3621"');
  expect((await loadDeck(page(), opts)).requests.length).toBeLessThan(l.requests.length);
  await expect(loadDeck(page("pink"), opts)).rejects.toThrow(".borderColor");
});

test("画像の枠線の見本は縦横の contain・cover を組め、札の枠線警告を出さない", async () => {
  const l = await loadDeck(join(root, "fixtures/parity/deck_image_borders.json"), { ...opts, logWarnings: false });
  expect(l.requests.filter((r: any) => r.createImage)).toHaveLength(4);
  expect(l.requests.filter((r: any) => r.updateShapeProperties?.shapeProperties?.outline?.outlineFill)).toHaveLength(4);
  expect(l.deck.warnings.filter((w) => w.includes("this element has none"))).toEqual([]);
});

for (const theme of ["navy", "white", "blue"])
  test(`見本は期待値と同じ要求になる（${theme}）`, async () => {
    const d = join(root, "fixtures/samples");
    const l = await loadDeck(join(d, "deck.json"), { ...opts, themeName: theme });
    expect(l.requests).toEqual(JSON.parse(readFileSync(join(root, "fixtures/slides", theme, "requests.json"), "utf8")));
  });

test("知らない色の名前を書くと、書ける名前を並べて止める", async () => {
  const d = copy();
  writeFileSync(join(d, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "x", pages: ["p.json"] }));
  for (const [c, hint] of [["NAVY", '.backgroundColor: Invalid value "NAVY" (expected color role (TEXT, BACKGROUND, INVERSE,'], ["PINK", '.backgroundColor: Invalid value "PINK" (expected color role (']]) {
    writeFileSync(join(d, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "t", body: [{ type: "box", backgroundColor: c, h: 1 }] }));
    await expect(loadDeck(join(d, "deck.json"), opts)).rejects.toThrow(hint);
  }
});

test("slides/v2 のファイルは読まない", async () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-v1-"));
  writeFileSync(join(d, "p.json"), JSON.stringify({ apiVersion: "slides/v2", kind: "page", title: "t" }));
  await expect(loadDeck(join(d, "p.json"), opts)).rejects.toThrow('Unsupported apiVersion "slides/v2". Expected slides/v1.');
  writeFileSync(join(d, "old.json"), JSON.stringify({ apiVersion: "slides/v2", kind: "theme", colors: { NAVY: "112233" } }));
  expect(() => readTheme(join(d, "old.json"), nodeFs())).toThrow('expected {"apiVersion": "slides/v1", "kind": "theme", …}');
  writeFileSync(join(d, "names.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "theme", colors: { NAVY: "112233" } }));
  expect(() => readTheme(join(d, "names.json"), nodeFs())).toThrow("unknown color role NAVY");
});

test("組み込みのテーマは使い方の名前で書く", () => {
  for (const name of ["navy", "white", "blue"]) {
    const o = JSON.parse(readFileSync(join(root, "packages/elements/themes", `${name}.json`), "utf8"));
    expect(o.apiVersion).toBe("slides/v1");
    expect(Object.keys(o.colors).every((k) => ROLE_COLOR_NAMES.includes(k))).toBe(true);
  }
});

test("schema は色を使い方の名前で並べる", () => {
  const s = JSON.stringify(specSchema());
  expect(s).toContain('"INVERSE"');
  expect(s).not.toContain('"NAVY"');
  expect(s).not.toContain("slides/v2");
});

test("テーマの pageLayouts・footer とページの pageLayout・areas・background を読み、背景の overlay の色を使い方の名前で書ける", async () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-roles-"));
  writeFileSync(join(d, "lay.css"), cssFixture({ apiVersion: "slides/v1", kind: "theme", footer: { pageNumber: { x: 11.5 } }, pageLayouts: { photo: { extends: "page", areas: { a: { x: 0, y: 0, w: 6, h: 6 } } } } }));
  const img = join(root, "fixtures/assets/gcp/bigquery.png");
  const page = (color: string) => ({ apiVersion: "slides/v1", kind: "page", type: "page", title: "見出し", pageLayout: "photo", areas: { a: [{ type: "image", src: img }] },
    background: { src: img, overlay: { color, opacity: 0.5 } } });
  const o = { ...opts, themeName: "lay", themeDirs: [d] };
  const inverse = await loadDeck(page("INVERSE"), o), accent = await loadDeck(page("ACCENT"), o);
  expect(inverse.requests).not.toEqual(accent.requests);
  await expect(loadDeck(page("NAVY"), o)).rejects.toThrow('"overlay":{"color":"NAVY","opacity":0.5}} (expected');
  expect(readCss(join(d, "lay.css"), nodeFs()).footer).toEqual({ pageNumber: { x: 11.5 } });
});

test("存在しない旧キーと旧型はスキーマ検証で止める", async () => {
  const page = (o: object) => loadDeck([{ apiVersion: "slides/v1", kind: "page", title: "t", ...o }], opts);
  for (const el of [
    { type: "text", text: "a", size: 14 },
    { type: "text", text: "a", para_gap: 4 },
    { type: "card", title: "a", border_left_color: "ACCENT" },
    { type: "card", title: "a", items: [["a", "b"]], step: 0.5 },
    { type: "stat", value: "1", label: "a" },
    { type: "bars", items: [{ name: "a", value: 1 }], hot: [1] },
    { type: "bars", items: [{ name: "a", value: 1 }], line: { values: [1] } },
    { type: "gantt", cols: ["1 月"], rows: [{ name: "a" }] },
    { type: "grid", cols: 2, items: [{ type: "text", text: "a" }] },
    { type: "icon", name: "tabler:cloud" },
    { type: "num", n: 1 },
    { type: "list", items: ["a"], fill: "ACCENT" },
    { type: "table", rows: [["a"]], first_col: false },
    { type: "label", text: "GA" },
  ] as const) await expect(page({ body: [el] })).rejects.toThrow();
  await expect(page({ band: "結論" })).rejects.toThrow("Unknown key band");
  await expect(page({ type: "cover", kicker: "k", sub: "s" })).rejects.toThrow("Unknown key sub");
  await expect(page({ type: "slide" })).rejects.toThrow("unknown type \"slide\"");
  await expect(page({ type: "blank", bg: "INVERSE" })).rejects.toThrow("bg");
  await expect(page({ body: [{ type: "text", text: "a", backgroundColor: "PANEL", shape: "round_rectangle" }] })).rejects.toThrow("round-rectangle");
  await expect(page({ body: [{ type: "gantt", periods: ["1 月"], rows: [{ name: "a", bars: [{ from: 1, to: 1, status: "hot" }] }] }] })).rejects.toThrow("critical");
});

test("$schema を書いてもよく、知らないキーには近い書けるキーを添える", async () => {
  const page = (o: object) => loadDeck([{ $schema: "https://example.com/slides-v1.schema.json", apiVersion: "slides/v1", kind: "page", title: "t", ...o }], opts);
  expect((await page({})).requests.length).toBeGreaterThan(0);
  const d = mkdtempSync(join(tmpdir(), "kumu-schema-"));
  writeFileSync(join(d, "t.json"), JSON.stringify({ $schema: "x", apiVersion: "slides/v1", kind: "theme", colors: { ACCENT: "112233" } }));
  expect(readTheme(join(d, "t.json"), nodeFs()).ACCENT).toBe("112233");
  for (const [el, near] of [[{ type: "card", header: "a" }, "Did you mean title"], [{ type: "bars", items: [{ name: "a", value: 1 }], title: "x" }, "Did you mean caption"],
    [{ type: "image", url: "a.png" }, "Did you mean src"], [{ type: "text", text: "a", fontsize: 12 }, "Did you mean fontSize"]] as const)
    await expect(page({ body: [el] })).rejects.toThrow(near);
  await expect(loadDeck([{ apiVersion: "slides/v1", kind: "deck", name: "d", pages: ["p.json"], type: "deck" }], opts)).rejects.toThrow("Allowed keys: name, pages, description, theme, theme_name, theme_file, authorNotes");
});

test("stat の value は数でも書け、card・bars の items はオブジェクトで書く", async () => {
  const page = (body: object[]) => loadDeck([{ apiVersion: "slides/v1", kind: "page", title: "t", body }], opts);
  const num = await page([{ type: "stat", value: 40, unit: "%" }]), str = await page([{ type: "stat", value: "40", unit: "%" }]);
  expect(num.requests).toEqual(str.requests);
  await expect(page([{ type: "card", title: "a", items: [["見出し", "説明"]] }])).rejects.toThrow(" (card).items: ");
  await expect(page([{ type: "bars", items: [["2024", 1]] }])).rejects.toThrow(" (bars).items: ");
  await expect(page([{ type: "bars", items: [{ name: "a", value: 1 }], highlight: [1] }])).rejects.toThrow("Unknown key highlight");
  await expect(page([{ type: "bars", series: ["x", "y"], items: [{ name: "a", value: 1 }] }])).rejects.toThrow(" (bars).items[0]: Found 2 series. Supply 2 numbers in values, in series order.");
  await expect(page([{ type: "bars", series: ["x", "y"], items: [{ name: "a", values: [1, 2], tentative: [3] }] }])).rejects.toThrow(" (bars).items[0].tentative: Use series indices from 1 to 2");
  const hot = await page([{ type: "bars", items: [{ name: "a", value: 1 }, { name: "b", value: 2, highlight: true }] }]);
  const plain = await page([{ type: "bars", items: [{ name: "a", value: 1 }, { name: "b", value: 2 }] }]);
  expect(hot.requests).not.toEqual(plain.requests);
});

test("入れ子でも棒の強調と見込みを保ち、元の chart 単位の指定は拒否する", async () => {
  const page = (body: object[]) => loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t", body }, opts);
  const variants = [
    { items: [{ name: "a", value: 1, highlight: true }] },
    { items: [{ name: "a", value: 1, tentative: true }] },
    { series: ["x", "y"], items: [{ name: "a", values: [1, 2], tentative: [2] }] },
  ];
  for (const type of ["row", "grid", "stack", "frame"]) {
    const wrap = (bars: object) => ({ type, ...(type === "grid" ? { columns: 1 } : {}),
      ...(type === "frame" ? { h: 3 } : {}), items: [{ ...bars, ...(type === "frame" ? { x: 0, y: 0, w: 8 } : {}) }] });
    for (const variant of variants) {
      const bars = { type: "bars", ...variant };
      const top = await page([bars]), nested = await page([wrap(bars)]);
      const styles = (l: typeof top) => l.deck.resolved[0]!.els.filter((e: any) => e.call === "box")
        .map(({ fill, line, dash, alt }: any) => ({ fill, line, dash, alt }));
      expect(styles(top).length).toBeGreaterThan(0);
      expect(styles(nested)).toEqual(styles(top));
    }
    await expect(page([wrap({ type: "bars", items: [{ name: "a", value: 1 }], highlight: [1] })])).rejects.toThrow("Unknown key highlight");
  }
});

test("記法で変えた文字サイズで、文字を横切る矢印を警告する", async () => {
  for (const [extra, crosses] of [
    [{ fontSize: 36 }, true],
    [{ fontSize: 36, text: "{11:文字文字文字文字}" }, false],
    [{ fontSize: 11, text: "{36:文字文字文字文字}" }, true],
    [{ fontSize: 36, text: "{11:文字文字}文字文字" }, true],
    [{ fontSize: 36, text: "{11:文字文字}<br>{11:文字文字}" }, false],
    [{ fontSize: 11, align: "center" }, true],
    [{ fontSize: 11, backgroundColor: "PANEL" }, true],
    [{ fontSize: 36, text: "iiiiiiiiii", mono: true }, true],
    [{ fontSize: 36, text: "- 文字文字" }, true],
  ] as const) {
    const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t", body: [
      { type: "frame", h: 3, items: [
        { type: "text", text: "文字文字文字文字", x: 0, y: 0.5, w: 5, h: 0.8, ...extra },
        { type: "arrow", from: [2.5, 0], to: [2.5, 2] },
      ] },
    ] }, opts);
    expect(l.deck.warnings.some((w: string) => w.includes("items[0]") && w.includes("items[1]"))).toBe(crosses);
  }
});

test("矢印の札も記法で大きくした文字が収まる幅を使う", async () => {
  const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t", body: [
    { type: "frame", h: 3, items: [
      { type: "arrow", from: [0, 1], to: [6, 1], label: "{36:文字文字文字文字}" },
    ] },
  ] }, opts);
  const label = l.deck.resolved[0]!.els.find((e) => e.call === "text" && e.loc.endsWith(".label")) as { w: number; parts: unknown };
  expect(label.w).toBeGreaterThanOrEqual(4);
  expect(label.parts).toEqual([["文字文字文字文字", { size: 36 }]]);
});

test("描かない空文字は矢印を遮らず、塗り・枠線のある空の箱は遮る", async () => {
  const source = (items: object[]) => ({ apiVersion: "slides/v1", kind: "page", title: "t", body: [{ type: "frame", h: 3, items }] });
  const arrow = { type: "arrow", from: [0.3, 0], to: [0.3, 2] };
  const baseline = await loadDeck(source([arrow]), opts);
  for (const extra of [{ text: "" }, { text: "- " }, { text: "", align: "center" }])
    for (const paint of [{}, { backgroundColor: "PANEL" }, { borderColor: "RULE" }]) {
      const painted = Object.keys(paint).length > 0;
      const l = await loadDeck(source([
        { type: "text", fontSize: 36, x: 0, y: 0.5, w: 5, h: 0.8, ...extra, ...paint }, arrow,
      ]), opts);
      expect(l.deck.warnings.some((w: string) => w.includes("items[0]") && w.includes("items[1]"))).toBe(painted);
      if (!painted) expect(l.requests).toEqual(baseline.requests);
    }
});

test("段落の寄せ・箇条書き・折り返しを組み合わせても、描いた文字を横切る線を見落とさない", async () => {
  for (const align of ["left", "center", "right"]) for (const bullets of [false, true])
    for (const s of ["文字文字", "文字".repeat(16), "文字文字\n文字", "文字文字<br>文字", "文字😀文字"]) {
      const text = { type: "text", text: bullets ? "- " + s.replaceAll("\n", "\n- ") : s,
        fontSize: 36, x: 0, y: 0.5, w: 5, h: 2.5, align };
      const source = (items: object[]) => ({ apiVersion: "slides/v1", kind: "page", title: "t", body: [{ type: "frame", h: 4, items }] });
      const before = await loadDeck(source([text]), opts);
      const placed = before.deck.resolved[0]!.els.find((e) => e.call === "text" && e.loc.endsWith("items[0]")) as { x: number; y: number };
      const frames: TextFrame[] = [];
      renderScenePageToSvg(fromGooglePresentation(presentationOf(before)), 0, { frames });
      const frame = frames.find((f) => Math.abs(f.y / 72 - placed.y) < 0.001)!;
      expect(frame.lines.length).toBeGreaterThan(0);
      for (const line of frame.lines) {
        const x = (line.x0 + (line.x1 - line.x0) * 0.95) / 72 - placed.x;
        const after = await loadDeck(source([text, { type: "arrow", from: [x, 0], to: [x, 3.8] }]), opts);
        expect(after.deck.warnings.some((w: string) => w.includes("arrow crosses") && w.includes("items[0]"))).toBe(true);
      }
    }
});

test("色の変換で表の backgroundColors の要素数を変えず、不正な指定を拒否する", async () => {
  const page = (fills: unknown[]) => loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t",
    body: [{ type: "table", rows: [["見出し"], ["本文"]], backgroundColors: fills }] }, opts);
  await page([[2, 1, "ACCENT_SOFT"]]);
  for (const fill of [[2, 1, "ACCENT_SOFT", 0.5], [2, 1], [2, 1, "ACCENT_SOFT", "all", 3]])
    await expect(page([fill])).rejects.toThrow(" (table).backgroundColors:");
});

test("棒の数は value か values の一方に書き、series の数と揃える", async () => {
  const page = (bars: object) => loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t",
    body: [{ type: "bars", ...bars }] }, opts);
  for (const bars of [
    { items: [{ name: "A" }] },
    { items: [{ name: "A", value: 1, values: [1, 2] }] },
    { items: [{ name: "A", values: [1, 2] }] },
    { series: ["x", "y"], items: [{ name: "A", value: 1 }] },
    { series: ["x", "y"], items: [{ name: "A", values: [1, 2, 3] }] },
  ]) await expect(page(bars)).rejects.toThrow(" (bars).items[0]:");
  await page({ items: [{ name: "A", value: 1 }] });
  for (const n of [2, 3, 4]) await page({ series: Array.from({ length: n }, (_, i) => `系列${i + 1}`),
    items: [{ name: "A", values: Array.from({ length: n }, (_, i) => i + 1) }] });
});

test("地の色のある text・tag・表のセルに color を書けば止め、文字の色は地の色から決める", async () => {
  const els = async (body: unknown[]) => (await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t", body }, opts)).deck.resolved[0]!.els as Record<string, any>[];
  for (const type of ["text", "tag"])
    await expect(els([{ type, text: "a", backgroundColor: "INVERSE", color: "ACCENT" }])).rejects.toThrow(` (${type}).color: backgroundColor determines text color`);
  await expect(els([{ type: "text", text: "a", fill: "PANEL" }])).rejects.toThrow("backgroundColor");
  // 札の地（STAGE_GA など）は ON_STAGE の文字になる。地のない text と tag は color を書ける
  const [ga, plain, tag] = await els([{ type: "tag", text: "GA", backgroundColor: "STAGE_GA" }, { type: "text", text: "a", color: "MUTED" }, { type: "tag", text: "b", color: "ACCENT_TEXT" }]);
  expect(ga!.color).toBe((await els([{ type: "text", text: "a", color: "ON_STAGE" }]))[0]!.color);
  expect([plain!.color, tag!.color]).toEqual((await els([{ type: "text", text: "a", color: "MUTED" }, { type: "text", text: "b", color: "ACCENT_TEXT" }])).map((e) => e.color));
  const table = (cell: object, more: object = {}) => els([{ type: "table", headerRows: 1, rows: [["見出し", "列"], [cell, "b"], ["c", "d"]], ...more }]);
  const cell = { text: "a", color: "ACCENT" };
  for (const [over, more, from] of [
    [{ backgroundColor: "PANEL" }, {}, "the cell backgroundColor"],
    [{}, { backgroundColors: [[2, "all", "ACCENT_SOFT"]] }, "table backgroundColors entry 1"],
    [{}, { backgroundColors: [["all", 1, "ACCENT_SOFT"]] }, "table backgroundColors entry 1"],
    [{}, { backgroundColors: [["all", "all", "PANEL"], [3, 2, "PANEL"]] }, "table backgroundColors entry 1"],
  ] as const) await expect(table({ ...cell, ...over }, more)).rejects.toThrow(`rows[1][0].color: ${from}`);
  await expect(els([{ type: "table", rows: [[{ text: "見出し", color: "ACCENT" }], ["b"]] }])).rejects.toThrow("rows[0][0].color: the header row");
  // 地のないセルと zebra の淡い地のセルは color を書ける。見出しの列は地を持たない
  await table(cell);
  await table(cell, { zebra: true, headerColumn: true });
  await table(cell, { backgroundColors: [[3, "all", "PANEL"]] });
});

test("部品の札も地色を役割名で検証し、Google の図形と文字に変換する", async () => {
  const source = (badge: unknown) => ({ apiVersion: "slides/v1", kind: "page", title: "題", body: [{ type: "card", title: "案", badge }] });
  await expect(loadDeck(source({ text: "推奨", backgroundColor: "PINK" }), opts)).rejects.toThrow(".badge.backgroundColor");
  const l = await loadDeck(source({ text: "推奨", backgroundColor: "ACCENT" }), opts);
  const b = l.deck.resolved[0]!.els.find((e) => e.call === "text" && e.loc.endsWith(".badge"));
  expect(b?.call === "text" && b.fill).toBe("HYPERLINK");
  expect(JSON.stringify(l.requests)).toContain("推奨");
  expect(l.requests.some((r: any) => r.groupObjects)).toBe(true);
});
