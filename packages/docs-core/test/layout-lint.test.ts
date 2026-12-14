import { lintDocument, lintParagraphs } from "../src/lint.ts";
import { expect, test } from "bun:test";
import type { SceneDeck } from "@kumu/core/scene";
import { Doc } from "../src/doc.ts";
import { defaultTheme } from "../src/theme.ts";
import { paginateDocument } from "../src/paginate.ts";
import { lintDocumentLayout } from "../src/layout-lint.ts";
import { compileDocument } from "../src/compile-document.ts";
import { memoryFs } from "@kumu/core/fs";
import { conform } from "../src/conform.ts";

test("配置 lint は警告のみで、孤立見出し・はみ出し・大空きを原稿位置付きで返す", () => {
  const d = new Doc("題", { theme: defaultTheme() }); d.origin = { file: "body.md", pointer: "", line: 3 }; d.h1("孤立見出し"); d.pagebreak(); d.p("本文。");
  const base = paginateDocument(d), first = base.pages[0]!, heading = first.nodes[0]!;
  const scene: SceneDeck<"resolved"> = { ...base, pages: [{ ...first, pageLayout: "document", nodes: [heading, { kind: "shape", id: "overflow", rect: { x: 0, y: 20, w: 40, h: 40 }, shapeType: "RECTANGLE", origin: heading.origin }] }, base.pages[1]!] };
  const ds = lintDocumentLayout(scene, { tb: 70, lr: 85 });
  expect(ds.some((d) => d.rule === "layout/page-overflow")).toBe(true);
  expect(ds.some((d) => d.rule === "layout/page-gap")).toBe(true);
  expect(ds.every((d) => d.severity === "warn" && d.origin?.file === "body.md" && d.page === 1)).toBe(true);
  expect(lintDocumentLayout(base, { tb: 70, lr: 85 }).map((d) => d.rule)).toContain("layout/page-heading");
  expect(lintDocumentLayout(base, { tb: 70, lr: 85 }).map((d) => d.rule)).not.toContain("layout/page-gap");
});

test("図の題は文書の言語に従い、幅の指摘は同じ規則 ID と英語で出す", () => {
  for (const lang of ["ja", "en"]) {
    const d = new Doc("題", { theme: defaultTheme(), lang });
    d.image("https://example.com/figure.png", "構成", 200);
    expect(d.blocks[0]).toHaveProperty("caption", lang === "ja" ? "図 1　構成" : "Figure 1. 構成");
    expect(lintDocument(d).diagnostics).toContainEqual(expect.objectContaining({
      rule: "layout/wide-figure", label: "Figure exceeds text width", message: "Figure width 200 mm exceeds the text width of 150 mm. Reduced to 150 mm.",
    }));
  }
});

test("テンプレート照合は環境非依存の原稿だけで動く", () => {
  const source = (body: string) => compileDocument("doc.json", { fs: memoryFs({ "doc.json": JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["body.md"] }), "body.md": body }) });
  const tpl = source("# 要旨\n\n# 対応\n\n本文\n");
  expect(conform(source("# 要旨\n\n本文\n"), tpl)[0]).toContain('Missing template section "対応". To intentionally omit it, list it in omit in doc.json.');
});

test("省略する節と表の列は、比較用の符号化や書式を除いた表示文字で照合する", () => {
  for (const [heading, name] of [[String.raw`\<mark> syntax`, "<mark> syntax"], ["**太字**", "太字"], ["`code`", "code"], ["[リンク](https://a)", "リンク"]]) {
    const source = new Doc("原稿", { theme: defaultTheme() }), template = new Doc("型", { theme: defaultTheme() });
    template.h1(heading!);
    source.meta.omit = [name!];
    expect(conform(source, template)).toEqual([[], [`Missing template section "${name}" (listed in omit in doc.json)`]]);
  }
  const source = new Doc("原稿", { theme: defaultTheme() }), template = new Doc("型", { theme: defaultTheme() });
  template.h1("**節**"); template.table([["[会社名]"]]);
  source.h1("節"); source.table([["<mark>Acme</mark>"]]);
  expect(conform(source, template)[0]).toEqual([]);
});

test("札と書き手への注記は表示文字で検出し、リンク内の角括弧は札に数えない", () => {
  const source = new Doc("原稿", { theme: defaultTheme() }), template = new Doc("型", { theme: defaultTheme() });
  source.p(String.raw`[\[完了\]](https://a)`);
  expect(conform(source, template)[0]).toEqual([]);
  source.p("[**会社名**]"); source.quote("**<担当: SA>**");
  const errors = conform(source, template)[0];
  expect(errors.some((s) => s.startsWith("Unreplaced template placeholder [会社名]"))).toBe(true);
  expect(errors.some((s) => s.startsWith("Author note left in the document: <担当: SA>"))).toBe(true);
});

test("表の見出しの札は改行を含む空でない値に合い、固定部分は一致させる", () => {
  const source = (header: string) => compileDocument("doc.json", { fs: memoryFs({ "doc.json": JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["body.md"] }), "body.md": `# 節\n\n| ${header} |\n|---|\n` }) });
  for (const [template, header, matches] of [
    ["[Company]", "Acme<br>Japan", true],
    ["Company ([Company]).", "Company (Acme<br>Japan).", true],
    ["[Company] / [Region]", "Acme<br>Inc / Japan<br>Tokyo", true],
    ["Acme<br>Japan", "Acme<br>Japan", true],
    ["Company ([Company]).", "Other (Acme<br>Japan).", false],
    ["Company ([Company]).", "Company (Acme<br>Japan)!", false],
    ["Acme<br>Japan", "Acme Japan", false],
    ["[Company]", "", false],
  ] as const) expect(conform(source(header), source(template))[0].length).toBe(matches ? 0 : 1);
});


test("文書の出典検出も和文直後と通貨を拾い、識別子の数字を除く", () => {
  const check = (text: string) => lintParagraphs([{ runs: [{ text }], style: "NORMAL_TEXT" }], 450, 11).diagnostics.some((d) => d.rule === "ref/no-citation");
  expect(check("約3倍")).toBe(true);
  expect(check("３倍")).toBe(true);
  expect(check("$0.25 と $10")).toBe(true);
  expect(check("M2M")).toBe(false);
});
