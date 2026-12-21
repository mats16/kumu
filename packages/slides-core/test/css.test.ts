import { expect, test } from "bun:test";
import type { SceneNode, TextRun } from "@kumu/core/scene";
import { compileDeck } from "../src/compile-deck.ts";
import { compileToSceneDetailed } from "../src/layout/compile-scene.ts";
import { themePages, resolveDeckTheme } from "../src/theme.ts";

function runs(nodes: readonly SceneNode[]): TextRun[] {
  return nodes.flatMap(node => node.kind === "group" ? runs(node.children) : node.kind === "text" ? node.paragraphs.flatMap(paragraph => paragraph.runs) : []);
}

const page = { title: "題", lead: "要点", body: [{ type: "row", items: [
  { type: "text", id: "target", class: "highlight test", text: "本文" },
  { type: "text", text: "明示", fontSize: 13 },
] }] };

test("CSS の詳細度、同順位の順序、変数のスコープと継承、原稿の明示値を組版前に解く", () => {
  const theme = `:root { --accent: #134579; --ink: var(--accent); border-radius: 12px; }
    page { padding: 48px 64px; }
    page > title { color: var(--ink); }
    page lead { font-size: 11pt; font-weight: 700; }
    row { --accent: #008877; gap: 24px; font-size: 20px; }
    #target { color: var(--accent); }
    row > text.highlight { color: #ffffff; font-weight: normal; }
    row > text.highlight { font-weight: bold; }
    text { color: var(--missing, #223344); }`;
  const { scene, themeCtx } = compileToSceneDetailed(page, { theme });
  expect(themeCtx.radius).toBe(0.125);
  expect(themeCtx.layouts.pageLayouts.page!.body!.x).toBeCloseTo(64 / 96);
  expect(runs(scene.pages[0]!.nodes)).toMatchObject([
    { text: "題", color: { hex: "134579" } }, { text: "要点", fontSize: 11, bold: true },
    { text: "本文", fontSize: 15, bold: true, color: { hex: "008877" } }, { text: "明示", fontSize: 13, color: { hex: "223344" } },
  ]);
  expect(page.body[0]!.items[0]).not.toHaveProperty("color");
  expect(runs(compileToSceneDetailed(page, {}).scene.pages[0]!.nodes)[2]!.fontSize).toBe(11);
});

for (const type of ["text", "tag"]) test(`${type} は原稿の色を維持し、CSS の地色と文字色を組み合わせる`, () => {
  const item = { type, text: "本文" };
  const theme = `:root { --text: #111111; --rule: #333333; } page { color: #303F47 } ${type} { background-color: PANEL }`;
  const input = { title: "色", body: [item, { ...item, color: "ACCENT" }, { ...item, backgroundColor: "CARD" }] };
  const { scene } = compileToSceneDetailed(input, { theme });
  expect(runs(scene.pages[0]!.nodes).filter(run => run.text === "本文").map(run => run.color.hex)).toEqual(["303F47", "FF3621", "303F47"]);
  const invalid = { title: "色", body: [{ ...item, color: "TEXT", backgroundColor: "PANEL" }] };
  expect(() => compileToSceneDetailed(invalid, { theme })).toThrow("backgroundColor determines text color");
});

test("flow のノードも原稿での地色と文字色の併記を拒否する", async () => {
  const first = { id: "a", text: "A", color: "TEXT", backgroundColor: "PANEL" };
  const flow = { type: "flow", nodes: [first, { id: "b", text: "B" }], edges: [{ from: "a", to: "b" }] };
  for (const theme of [undefined, "tag { color: ACCENT }"]) {
    const result = await compileDeck({ title: "題", body: [flow] }, { theme });
    expect(result.scene).toBeNull();
    expect(result.diagnostics[0]).toMatchObject({ path: "/body/0/nodes/0", message: expect.stringContaining("backgroundColor determines text color") });
  }
});

test("CSS の地色で本文、表紙、扉の文字色を決め、明示した見出し色は保つ", () => {
  const input = [{ title: "題", lead: "要点" }, { type: "cover", title: "表紙" }, { type: "divider", num: "1", title: "扉" },
    { type: "blank", body: [{ type: "text", text: "本文" }] }];
  const theme = "page { background-color: INVERSE } blank { background-color: #102030 } cover, divider { background-color: BACKGROUND }";
  const { pages } = compileToSceneDetailed(input, { theme }).scene;
  expect(pages.map(page => page.dark)).toEqual([true, false, false, true]);
  for (const page of pages) for (const run of runs(page.nodes)) expect(run.color.hex).not.toBe(page.background?.hex);
  const custom = compileToSceneDetailed(input[0]!, { theme: ":root { --background: #101010 } page > title { color: #FFCCBB }" });
  expect(runs(custom.scene.pages[0]!.nodes).map(run => run.color.hex)).toEqual(["FFCCBB", "FFFFFF"]);
});

test("明るい CSS 背景の役割にかかわらず本文とリストの色を明るい地に合わせる", () => {
  const theme = ":root { --accent: #FFFFFF } page, blank { background-color: ACCENT }";
  const body = [{ type: "text", text: "本文" }, { type: "list", start: 1, items: ["項目"] }];
  const { scene } = compileToSceneDetailed([{ title: "見出し", body }, { type: "blank", body }], { theme });
  for (const page of scene.pages) {
    expect(page.background).toMatchObject({ role: "HYPERLINK", hex: "FFFFFF" });
    const ink = runs(page.nodes).filter(run => ["本文", "項目"].includes(run.text));
    expect(ink.map(run => run.color.hex)).toEqual(["303F47", "303F47"]);
  }
});

test("CSS で大きくした見出しとリードが次の文字に重ならない", () => {
  const input = [{ title: "題", lead: "要点", body: [{ type: "text", text: "本文" }] },
    { type: "cover", title: "表紙\n二行目", subtitle: "副題" }, { type: "divider", num: "1", title: "扉", subtitle: "副題" }];
  const theme = "page > title { font-size: 48pt } cover > title, divider > title, page > lead { font-size: 96pt }";
  const { pages } = compileToSceneDetailed(input, { theme, logWarnings: false }).scene;
  for (const page of pages) {
    const fields = page.nodes.filter(node => node.kind === "text").filter(node => node.paragraphs[0]!.runs[0]!.text !== "1");
    expect(fields.length).toBeGreaterThanOrEqual(2);
    for (const [index, field] of fields.slice(0, -1).entries()) {
      const height = field.paragraphs.reduce((sum, para) => sum + para.runs[0]!.fontSize * 1.2 * para.lineSpacing / 100, 0);
      expect(field.rect.y + height).toBeLessThan(fields[index + 1]!.rect.y);
    }
  }
});

test("巨大な見出しの指定でも幅に収まるサイズを計算できる", () => {
  const { scene } = compileToSceneDetailed({ title: "見出しの文字サイズを確認する" }, { theme: "page > title { font-size: 10000000000000000pt }", logWarnings: false });
  const size = runs(scene.pages[0]!.nodes)[0]!.fontSize;
  expect(size).toBeGreaterThanOrEqual(18);
  expect(size).toBeLessThan(100);
});

test("継承した配置は対応する部品だけに適用し、原稿の配置違反は拒否する", () => {
  const card = { type: "card", title: "通常" };
  const input = { title: "配置", body: [{ type: "row", items: [card, { ...card, num: 1, valign: "middle" }, { type: "stat", value: "1" }, { type: "text", text: "説明" }] }] };
  for (const align of ["center", "right"]) {
    const { scene } = compileToSceneDetailed(input, { theme: `page { text-align: ${align} }` });
    expect(JSON.stringify(scene.pages[0]!.nodes)).toContain(`"align":"${align === "right" ? "END" : "CENTER"}"`);
  }
  expect(() => compileToSceneDetailed({ title: "配置", body: [{ ...card, align: "center" }] }, { theme: "page { text-align: left }" })).toThrow("require a marker");
});

test("引用符内のカンマをセレクターリストの区切りにしない", () => {
  const theme = `page[title="A, B"] > text, page[title='C, D'] > text { font-size: 18pt }`;
  const { scene } = compileToSceneDetailed(["A, B", "C, D", "B"].map(title => ({ title, body: [{ type: "text", text: "内容" }] })), { theme });
  expect(scene.pages.map(page => runs(page.nodes).at(-1)?.fontSize)).toEqual([18, 18, 11]);
});

test.each(["--on-inverse", "--stage-public-preview"])("変更できない色 %s を上書きしない", name => {
  expect(() => resolveDeckTheme({ theme: `:root { ${name}: #123456 }` })).toThrow(`Remove ${name}`);
});

test("アイコンの解決済みの色は既定の文字色と同じでも再変換しない", () => {
  const { scene } = compileToSceneDetailed({ title: "題", body: [{ type: "icon", icon: "tabler:home" }] }, {
    theme: ":root { --text: #111111 } icon { color: #303F47 }",
  });
  expect(scene.pages[0]!.nodes.find(node => node.kind === "icon")).toMatchObject({ color: { hex: "303F47" } });
});

test("数値と注釈、ガントの状態別の色を同じ CSS で指定する", () => {
  const theme = `stat::value { font-size: 30pt; color: #007766 } stat::caption { font-size: 14pt }
    gantt bar[status="done"] { background-color: #133377; color: #ffffff }`;
  const { scene } = compileToSceneDetailed({ title: "進捗", body: [
    { type: "stat", value: "50", caption: "進捗率" },
    { type: "gantt", periods: ["月", "火"], rows: [{ name: "工程", bars: [{ from: 1, to: 2, status: "done", text: "完了" }] }] },
  ] }, { theme });
  const text = runs(scene.pages[0]!.nodes);
  expect(text.find(run => run.text === "50")).toMatchObject({ fontSize: 30, color: { hex: "007766" } });
  expect(text.find(run => run.text === "進捗率")?.fontSize).toBe(14);
  expect(JSON.stringify(scene)).toContain("133377");
});

test.each([":root { --ink: var(--ink) }", "text { color: var(--missing) }", "text { font-sze: 14pt }", "row { gap: 2em }", "text { display: block }", "@import 'a.css';", "page {", "text:hover { color: TEXT }"])("CSS エラーをファイルに結ぶ: %s", async theme => {
  const result = await compileDeck(page, { themeFile: "brand.css", files: { "brand.css": theme } });
  expect(result.scene).toBeNull();
  expect(result.diagnostics[0]).toMatchObject({ file: "/brand.css", severity: "error" });
});

test("旧 JSON テーマを拒否し、部品 CSS が失われる Google の目印だけでの再構築を止める", () => {
  expect(() => resolveDeckTheme({ theme_file: "old.json" })).toThrow(".css");
  const { table } = resolveDeckTheme({ theme: "text { color: #112233 }" });
  const saved = themePages("inline", table);
  expect(JSON.stringify(saved)).not.toContain("text { color");
  expect(() => resolveDeckTheme({}, { themeFromDeck: saved })).toThrow("CSS component rules");
});
