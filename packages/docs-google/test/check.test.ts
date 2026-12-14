import { writeDocument } from "./source.ts";
import { nodeFs } from "@kumu/core/fs-node";
// 組んだ文書の照合と lint。docs.py の md_selftest（canon_doc・canon_json・conform）と doc_lint.py の selftest を写した。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FONT } from "@kumu/core/brand";
import { canonDoc, canonJson, compareSkeleton, conform, fidelity, mdText, ptr, render, skeleton, textOf, unifiedDiff } from "../src/check.ts";
import { Doc, runs } from "@kumu/docs-core/doc";
import { lintDoc } from "../src/google-lint.ts";
import { RULES } from "@kumu/docs-core/lint";
import { compileDocument } from "@kumu/docs-core/compile-document";
import { defaultTheme, SMALL_PT } from "@kumu/docs-core/theme";
import { bodyHash } from "../src/google.ts";
import { color, font, mm } from "../src/write.ts";

const T = defaultTheme();
const NSTYLES = Object.keys(T.styles).length;
const run = (t: string, st: object = {}) => ({ textRun: { content: t, textStyle: st } });
const para = (els: object[], ps: object = {}) => ({ paragraph: { elements: els, paragraphStyle: { namedStyleType: "NORMAL_TEXT", ...ps } } });

describe("doc.json と組んだ文書の照合", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-check-"));
  const md = join(dir, "doc.json");
  writeDocument(md, {"name":"試し｜Internal Only","template":"t","apiVersion":"docs/v1","kind":"document"}, "<!-- 覚え書き -->\n# 1. 要旨\n\n一文目です。\n二文目は **太字** と [リンク](https://a.b/c) と <mark>赤</mark> です。\n\nUnity\nCatalog\n\n- 一つ目\n  - 二段目\n    の続き\n\n1. 番号\n\n> 引用<br>二行目\n\n表: 比べる {widths: 1 3}\n| 項目 | 中身 \\| 縦線 |\n|---|---|\n| a<br>b |  |\n\n出典: [docs](https://d)\n\n![構成](https://x/y.png){width=100}\n\n```\na = 1\n```\n\n\\newpage\n");
  const d = compileDocument(md, { fs: nodeFs() });

  test("doc.json の塊", () => {
    expect(d.blocks.map((b) => b.kind)).toEqual(["heading", "paragraph", "paragraph", "list", "list", "quote", "table", "citation", "image", "code", "pageBreak"]);
    expect(d.blocks[2]).toHaveProperty("runs", [["Unity Catalog", {}]]);
    const list = d.blocks[3];
    if (list?.kind !== "list") throw new Error("list");
    expect(list.items.map((item) => render(item.runs))).toEqual(["一つ目", "二段目の続き"]);
    expect(list.items[1]!.level).toBe(2);
    expect(d.blocks[4]).toHaveProperty("ordered", true);
    expect(d.blocks[5]).toHaveProperty("kind", "quote");
    expect(d.blocks[6]).toMatchObject({ caption: "表 1　比べる", widths: [37.5, 112.5] });
    if (d.blocks[6]?.kind === "table") expect(d.blocks[6].rows[0]![1]).toEqual([["中身 | 縦線", {}]]);
    expect(d.blocks[7]).toHaveProperty("kind", "citation");
    expect(d.blocks[8]).toHaveProperty("widthMm", 100);
    expect(d.meta.template).toBe("t");
    const c = canonDoc(d);
    expect(c).toContain("P 一文目です。二文目は **太字** と [リンク](https://a.b/c) と <mark>赤</mark> です。");
    expect(c).toContain("UL2 二段目の続き");
    expect(c).toContain("ROW a⏎b | ");
  });

  test("組んだ文書の JSON から同じ形を作る", () => {
    const doc = {
      documentStyle: { pageSize: { width: { magnitude: 595.3 }, height: { magnitude: 841.9 } }, marginTop: { magnitude: 70.87 }, marginLeft: { magnitude: 85.04 } },
      namedStyles: { styles: [] }, lists: { L: { listProperties: { nestingLevels: [{ glyphType: "DECIMAL" }] } } },
      inlineObjects: { i: { inlineObjectProperties: { embeddedObject: { size: { width: { magnitude: 283.46 } } } } } },
      body: { content: [para([run("1. 要旨\n")], { namedStyleType: "HEADING_1" }),
        para([run("二文目は "), run("太字", { bold: true }), run(" と "), run("リンク", { link: { url: "https://a.b/c" } }), run(" と "), run("赤", { bold: true, foregroundColor: color(T.red) }), run(" です。\n")]),
        { paragraph: { elements: [run("番号\n")], paragraphStyle: { namedStyleType: "NORMAL_TEXT" }, bullet: { listId: "L" } } },
        para([run("引用\v二行目\n")], { borderLeft: { width: { magnitude: 3 } } }),
        para([run("表 1　比べる\n", { fontSize: { magnitude: SMALL_PT } })], { alignment: "CENTER" }),
        { table: { rows: 1, columns: 2, tableStyle: { tableColumnProperties: Array(2).fill({ widthType: "FIXED_WIDTH", width: { magnitude: 106.3 } }) },
          tableRows: [{ tableCells: [{ content: [para([run("項目\n", { bold: true })])] }, { content: [para([run("\n")])] }] }] } },
        para([run("出典: ", { fontSize: { magnitude: SMALL_PT } }), run("docs", { link: { url: "https://d" }, fontSize: { magnitude: SMALL_PT } }), run("\n")]),
        para([{ inlineObjectElement: { inlineObjectId: "i" } }, run("\n")], { alignment: "CENTER" }),
        para([run("a = 1\n", { weightedFontFamily: { fontFamily: T.mono } })], { shading: { backgroundColor: { color: { rgbColor: { red: 0.9 } } } } }),
        para([{ pageBreak: {} }, run("\n")])] },
    };
    expect(canonJson(doc, T).slice(NSTYLES + 1)).toEqual(["H1 1. 要旨", "P 二文目は **太字** と [リンク](https://a.b/c) と <mark>赤</mark> です。", "OL1 番号", "QUOTE 引用⏎二行目",
      "CAPTION 表 1　比べる", "TABLE 1x2 106/106", "ROW 項目 | ", "SRC 出典: [docs](https://d)", "IMG 283pt", "CODE a = 1", "BREAK"]);
    expect(canonJson(doc, T)[0]).toBe("PAGE 210x297 margins 25/30");
    expect(canonDoc(d)[0]).toBe("PAGE 210x297 margins 25/30");
    expect(fidelity(d, doc).length).toBeGreaterThan(0);
    expect(textOf(doc)).toContain("## 1. 要旨");
    expect(textOf(doc)).toContain("出典: [docs](https://d)");
  });

  test("表紙: ロゴがなければ、左の語は中央寄せの段落", () => {
    for (const [logo, want] of [[null, ["TITLE 題", "CAPTION Acme 株式会社", "BREAK"]], ["https://a.b/logo.png", ["TITLE 題", `COVER Acme 株式会社 IMG ${ptr(70)}pt`, "BREAK"]]] as const) {
      const cv = new Doc("c", { fs: nodeFs(), theme: T });
      cv.cover(["題"], "Acme 株式会社", logo);
      expect(canonDoc(cv).slice(NSTYLES + 1)).toEqual([...want]);
    }
  });

  test("表紙のロゴと左の語の有無が、実際の段落と同じ照合結果になる", () => {
    for (const left of [null, "Acme", "  "]) for (const logo of [null, "https://a.b/logo.png"]) {
      const cv = new Doc("c", { fs: nodeFs(), theme: T });
      cv.cover(["題"], left, logo);
      const lead = (left ?? "") + (left && logo ? "　".repeat(6) : "");
      const doc = {
        documentStyle: { pageSize: { width: mm(T.page[0]), height: mm(T.page[1]) }, marginTop: mm(T.marginTb), marginLeft: mm(T.marginLr) },
        namedStyles: { styles: Object.entries(T.styles).map(([namedStyleType, [size, bold, c]]) => ({ namedStyleType, textStyle: { ...font(T.font), fontSize: { magnitude: size }, bold, foregroundColor: color(c) } })) },
        inlineObjects: { logo: { inlineObjectProperties: { embeddedObject: { size: { width: mm(70) } } } } },
        body: { content: [para([run("題\n")], { namedStyleType: "TITLE", alignment: "CENTER" }),
          para([run(lead), ...(logo ? [{ inlineObjectElement: { inlineObjectId: "logo" } }] : []), run("\n")], { alignment: "CENTER" }),
          para([{ pageBreak: {} }, run("\n")])] },
      };
      expect(fidelity(cv, doc)).toEqual([]);
    }
  });

  test("テンプレートとの照合", () => {
    const t = new Doc("t", { fs: nodeFs(), theme: T });
    t.h1("1. 要旨");
    t.table([["[会社名] の担当", "状態"]]);
    t.h1("2. 範囲");
    const d2 = new Doc("d", { fs: nodeFs(), theme: T });
    d2.h1("1. 要旨");
    d2.table([["Acme 様の担当", "状態"]]);
    d2.quote("<担当: SA>");
    d2.p("[氏名] が書く");
    const [hard, soft] = conform(d2, t);
    expect(hard.length).toBe(3);
    expect(hard[0]).toContain("2. 範囲");
    expect(hard[1]).toContain("Author note");
    expect(hard[2]).toContain("[氏名]");
    expect(soft).toEqual([]);
    d2.meta.omit = ["2. 範囲"];
    d2.blocks = d2.blocks.slice(0, 2);
    expect(conform(d2, t)).toEqual([[], ['Missing template section "2. 範囲" (listed in omit in doc.json)']]);
  });

  test("文字の強調タグと強調の書式を照合で区別する", () => {
    const d = new Doc("literal", { fs: nodeFs(), theme: T });
    d.p(String.raw`\<mark>example\</mark>`);
    const doc = {
      documentStyle: { pageSize: { width: mm(T.page[0]), height: mm(T.page[1]) }, marginTop: mm(T.marginTb), marginLeft: mm(T.marginLr) },
      namedStyles: { styles: Object.entries(T.styles).map(([namedStyleType, [size, bold, c]]) => ({ namedStyleType, textStyle: { ...font(T.font), fontSize: { magnitude: size }, bold, foregroundColor: color(c) } })) },
      body: { content: [para([run("<mark>example</mark>\n")])] },
    };
    expect(fidelity(d, doc)).toEqual([]);
    doc.body.content = [para([run("example\n", { bold: true, foregroundColor: color(T.red) })])];
    expect(fidelity(d, doc).length).toBeGreaterThan(0);
    doc.body.content = [para([run("\\"), run("example\\\n", { bold: true, foregroundColor: color(T.red) })])];
    expect(fidelity(d, doc).length).toBeGreaterThan(0);
    const literal = [0, 1, 2].map((n) => render([["\\".repeat(n) + "<mark>example</mark>", {}]]));
    expect(new Set([...literal, render(runs("<mark>example</mark>"))]).size).toBe(4);
    d.blocks = [{ kind: "code", text: "<mark>code</mark>" }, { kind: "cover", lines: ["<mark>title</mark>"], left: "<mark>caption</mark>", logo: null }];
    doc.body.content = [para([run("<mark>code</mark>\n")], { shading: { backgroundColor: color(T.panel) } }),
      para([run("<mark>title</mark>\n")], { namedStyleType: "TITLE" }), para([run("<mark>caption</mark>\n")], { alignment: "CENTER" })];
    expect(fidelity(d, doc)).toEqual([]);
  });

  test("比較用の書式の境界にあるリテラル記号も符号化する", () => {
    for (const [text, style] of [["**x**", { bold: true }], ["`x`", { code: true }], ["[x](https://a)", { link: { url: "https://a" } }]] as const)
      expect(render([[text, {}]])).not.toBe(render([["x", style]]));
    const d = { body: { content: [para([run("\\<mark> syntax\n")], { namedStyleType: "HEADING_1" })] } };
    expect(skeleton(d, T)).toEqual([["(cover)", "none"], ["\\<mark> syntax", "none"]]);
  });

  test("骨組みの比較", () => {
    const doc = { body: { content: [para([run("Intro\n")], { namedStyleType: "HEADING_2" }), { paragraph: { elements: [run("a\n")], paragraphStyle: {}, bullet: { listId: "x" } } },
      { table: { rows: 2, columns: 3 } }, para([run("Next\n")], { namedStyleType: "HEADING_2" })] } };
    const s = skeleton(doc, T);
    expect(s).toEqual([["(cover)", "none"], ["Intro", "List level 1: 1, Table 2×3: 1"], ["Next", "none"]]);
    expect(compareSkeleton(s, s.slice(0, 2))).toEqual([{ section: "(missing)", accepted: false, message: 'Section 2: original "Next" none / built (missing)' }]);
  });

  test("骨組みの承認先は理由の文字列によって変わらない", () => {
    const short = "Intro: Background", long = "Intro: Background: History";
    const original: [string, string][] = [[short, "none"], [long, "none"]], built: [string, string][] = [[short, "表 1×1 1"], [long, "表 1×1 1"]];
    expect(compareSkeleton(original, built, [{ section: short, reason: "History: approved" }]).map(({ accepted }) => accepted)).toEqual([true, false]);
    expect(compareSkeleton(original, built, [{ section: long, reason: "approved" }]).map(({ accepted }) => accepted)).toEqual([false, true]);
    expect(compareSkeleton(original, built, [{ section: "Unknown", reason: `${long}: approved` }]).map(({ accepted }) => accepted)).toEqual([false, false]);
  });

  test("差の形は difflib と同じ", () => {
    expect(unifiedDiff(["a", "b", "c"], ["a", "x", "c", "d"])).toEqual(["@@ -2 +2 @@", "-b", "+x", "@@ -3,0 +4 @@", "+d"]);
    expect(unifiedDiff(["a"], ["a"])).toEqual([]);
  });

  test("段落の文字とリンク・本文の指紋", () => {
    expect(mdText({ elements: [run("出典: "), run("docs", { link: { url: "https://d" } }), run("\n")] })).toBe("出典: [docs](https://d)\n");
    // キーを並べた JSON の sha1（キーの順によらない）
    expect(bodyHash({ content: [{ b: 1.5, a: "あ\v\"" , c: [1, true, null] }] })).toBe("4115271dd1257f637ab8a067c96175b2bbba6104");
    expect(bodyHash({ content: [{ c: [1, true, null], a: "あ\v\"", b: 1.5 }] })).toBe("4115271dd1257f637ab8a067c96175b2bbba6104");
  });
});

describe("lint", () => {
  const gp = (text: string, style = "NORMAL_TEXT", bullet: string | null = null, st: object = {}) =>
    ({ paragraph: { elements: [run(text + "\n", st)], paragraphStyle: { namedStyleType: style }, ...(bullet ? { bullet: { listId: bullet } } : {}) } });
  const cell = { content: [gp("a")] };
  const mk = (content: object[], page: [number, number] = [595.28, 841.89], left = 85) => ({
    documentId: "x", documentStyle: { pageSize: { width: { magnitude: page[0] }, height: { magnitude: page[1] } }, marginLeft: { magnitude: left }, marginRight: { magnitude: 85 } },
    namedStyles: { styles: [{ namedStyleType: "NORMAL_TEXT", textStyle: { weightedFontFamily: { fontFamily: FONT }, fontSize: { magnitude: 10.5 } } }] },
    inlineObjects: { i: { inlineObjectProperties: { embeddedObject: { size: { width: { magnitude: 600 } } } } } }, body: { content },
  });
  const img = { paragraph: { elements: [{ inlineObjectElement: { inlineObjectId: "i" } }], paragraphStyle: {} } };
  const content = [gp("Lakebase の検討について", "TITLE"), gp("1. 背景", "HEADING_1"), gp("1.1 細目", "HEADING_2"), gp("細かい", "HEADING_4"),
    gp("本文です。"), gp("本文である。"), gp("本文です。"), gp("2. 空の章", "HEADING_1"), gp("3. 次", "HEADING_1"),
    gp("売上は 30% 増えました。"), gp(""), gp(""), gp("小さい字です。", "NORMAL_TEXT", null, { fontSize: { magnitude: 8 } }),
    gp("Arial の字です。", "NORMAL_TEXT", null, { weightedFontFamily: { fontFamily: "Arial" } }), img, gp("説明です。"),
    gp("見出しもどき", "NORMAL_TEXT", null, { bold: true }), gp("続きの本文です。"), gp("次のとおりです："), gp("ひとつ", "NORMAL_TEXT", "L1"),
    { paragraph: { elements: [run("ラベル：", { bold: true }), run("説明です。\n")], paragraphStyle: { namedStyleType: "NORMAL_TEXT" }, bullet: { listId: "L2" } } }, gp("二つ目", "NORMAL_TEXT", "L2"),
    gp("題のない表"), { table: { tableRows: [{ tableCells: [cell] }] } },
    gp("4. 空の章", "HEADING_1"), gp("出典", "NORMAL_TEXT", null, { link: { url: "https://a.b/?utm_source=openai" } }), gp("出典：障害の情報", "NORMAL_TEXT", null, { link: { url: "https://a.b/rss/x.rss" } }),
    gp("おわりです。"), gp("まとめ", "HEADING_1"), gp("以上です。")];
  const rules = (r: ReturnType<typeof lintDoc>) => new Set(r.diagnostics.map((x) => x.rule));
  const count = (r: ReturnType<typeof lintDoc>, rule: string) => r.diagnostics.filter((x) => x.rule === rule).length;

  test("わざと欠陥を入れた文書で、規則がそれぞれ拾う", () => {
    const r = lintDoc(mk(content));
    for (const k of ["structure/head-skip", "structure/head-deep", "structure/only-child", "structure/empty-head", "text/mixed-style", "ref/no-citation", "structure/empty-paras", "layout/min-size", "layout/font",
      "structure/no-table-title", "structure/no-figure-title", "layout/wide-figure", "structure/title-about", "structure/no-summary", "structure/summary-end", "structure/head-dup", "structure/bold-head",
      "text/colon-end", "structure/one-item", "structure/bullet-period", "text/bold-colon", "ref/utm-link", "ref/feed-link"]) expect(rules(r)).toContain(k);
    expect(count(r, "text/mixed-style")).toBe(1);
    expect(rules(r)).not.toContain("layout/not-a4");
    expect(rules(r)).not.toContain("layout/line-chars");
    expect(RULES["layout/min-size"]!.severity).toBe("warn"); // 小さい字は要確認。表の中・注などで小さくてよいことがある
    expect(r.outline[0]).toBe("H1 1. 背景");
  });

  test("見出しの句点と「ください」", () => {
    const r = lintDoc(mk([gp("要旨", "HEADING_1"), gp("本文です。"), gp("移行の順をご確認ください", "HEADING_1"), gp("本文です。"), gp("移行は夜間にする。", "HEADING_1"), gp("本文です。")]));
    const hits = r.diagnostics.filter((x) => x.rule === "structure/head-polite" || x.rule === "structure/head-period");
    expect(new Set(hits.map((x) => x.rule))).toEqual(new Set(["structure/head-polite", "structure/head-period"]));
    expect(hits.some((x) => x.message.includes("要旨"))).toBe(false);
  });

  test("用紙とテーマの版面", () => {
    let r = lintDoc(mk(content, [595.28, 792], 40)); // A4 でも Letter でもない。1 行 49 字
    expect(rules(r)).toContain("layout/not-a4");
    expect(rules(r)).toContain("layout/line-chars");
    r = lintDoc(mk(content, [612, 792], 40)); // Letter も、テーマに書いていなければ A4 でない
    expect(rules(r)).toContain("layout/not-a4");
    r = lintDoc(mk(content, [612, 792], 40), { themePages: [[612, 792]] }); // テーマの用紙と版面なので通す
    expect(rules(r)).not.toContain("layout/not-a4");
    expect(rules(r)).not.toContain("layout/line-chars");
    r = lintDoc(mk(content, [595.28, 841.89], 40), { themePages: [[595.28, 841.89]] }); // A4 をテーマに書いても、1 行の字数は止めない
    expect(rules(r)).toContain("layout/line-chars");
    expect(rules(r)).not.toContain("layout/not-a4");
  });

  test("テンプレート・テーマの書体・表紙のロゴ", () => {
    expect(rules(lintDoc(mk(content), { template: true }))).not.toContain("structure/no-summary"); // 節の順はテンプレートが決める
    const r = lintDoc(mk(content), { font: "Arial", mono: "IBM Plex Mono" });
    const fonts = r.diagnostics.filter((x) => x.rule === "layout/font");
    expect(fonts.length).toBeGreaterThan(0);
    expect(fonts.every((x) => x.message.includes(FONT) && !x.message.includes("Arial"))).toBe(true); // 既定の書体の段落を出し、テーマの書体の段落は通す
    const br = { paragraph: { elements: [{ pageBreak: {} }, run("\n")], paragraphStyle: {} } };
    const i = content.indexOf(img);
    expect(rules(lintDoc(mk([...content.slice(0, i + 1), br, ...content.slice(i + 1)])))).not.toContain("structure/no-figure-title"); // すぐ後ろが改ページの図は表紙のロゴ
  });

  test("表記の決まりは段落ごと（スライドと同じ）", () => {
    const r = lintDoc(mk([gp("要旨", "HEADING_1"), gp("TODO を書く。シームレスに使える。")]));
    expect(r.diagnostics.filter((x) => ["text/leftover", "text/empty-phrase"].includes(x.rule)).map((x) => [x.rule, x.severity])).toEqual([["text/leftover", "error"], ["text/empty-phrase", "warn"]]);
  });

  test("組む前の Doc の表記を render で見る", () => {
    expect(render(runs("<mark>赤</mark> と **太**"))).toBe("<mark>赤</mark> と **太**");
  });
});
