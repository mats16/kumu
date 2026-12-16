import { documentSource } from "../src/frontmatter.ts";
import { expect, test } from "bun:test";
import { KumuError } from "@kumu/core/errors";
import { memoryFs } from "@kumu/core/fs";
import { compileDocument } from "../src/compile-document.ts";
import { runs } from "../src/doc.ts";
import { render } from "../src/format.ts";

test("強調と太字・リンク・コードの入れ子を正規化する", () => {
  const emph = { bold: true, red: true } as const;
  expect(runs("a<mark>強調</mark>b")).toEqual([["a", {}], ["強調", emph], ["b", {}]]);
  for (const text of ["**<mark>強調</mark>**", "<mark>**強調**</mark>"])
    expect(runs(text)).toEqual([["強調", emph]]);
  expect(runs("**太字と<mark>強調</mark>の混在**")).toEqual([["太字と", { bold: true }], ["強調", emph], ["の混在", { bold: true }]]);
  expect(runs("<mark>[a](https://a) `code`</mark>")).toEqual([
    ["a", { ...emph, link: { url: "https://a" } }], [" ", emph], ["code", { ...emph, code: true }],
  ]);
  expect(render(runs("<mark>強調</mark> **太字**"))).toBe("<mark>強調</mark> **太字**");
});

test("エスケープ・コードスパン・プレースホルダは文字のまま通す", () => {
  expect(runs(String.raw`\<mark>literal\</mark> \> \*literal\*`)).toEqual([["<mark>literal</mark> > *literal*", {}]]);
  for (const text of ["<mark>", "<b>x</b>", "<br/>"])
    expect(runs("`" + text + "`")).toEqual([[text, { code: true }]]);
  const text = "<title> <label> <source> <data> <time> <output> <URL> <Drive のフォルダ> a < b <marking> <spanish>";
  expect(runs(text)).toEqual([[text, {}]]);
});

test("壊れた強調・未対応のタグを止める", () => {
  const invalid = ["<mark>x", "x</mark>", "<mark></mark>", "<mark>a<mark>b</mark>c</mark>",
    '<mark class="a">x</mark>', "<mark>a\nb</mark>", "<MARK>x</MARK>", "<br/>", "<br />"];
  for (const tag of ["span", "b", "strong", "i", "em", "u", "s", "del", "ins", "font", "sup", "sub", "small", "big", "code", "kbd", "a", "p", "div"])
    invalid.push(`<${tag}>x`, `x</${tag}>`, `<${tag.toUpperCase()} class="a">x`);
  for (const tag of ["mark", "span"]) for (const attr of ["**text**", "`text`", "[text](https://a)"])
    invalid.push(`<${tag} title="${attr}">example`, `**<${tag} title="${attr}">example**`);
  for (const text of invalid) expect(() => runs(text)).toThrow(KumuError);
  expect(() => runs("<mark><b>x</b></mark>")).toThrow("Unsupported markup <b>");
});

test("強調の外側の書式もコード・エスケープ・入れ子を途中で閉じない", () => {
  const emph = { bold: true, red: true } as const;
  expect(runs("**<mark>Use `**` here</mark>**")).toEqual([["Use ", emph], ["**", { ...emph, code: true }], [" here", emph]]);
  expect(runs(String.raw`**<mark>Use \*\* here</mark>**`)).toEqual([["Use ** here", emph]]);
  expect(runs("[<mark>Use `]` here</mark>](https://a)")).toEqual([
    ["Use ", { ...emph, link: { url: "https://a" } }], ["]", { ...emph, code: true, link: { url: "https://a" } }], [" here", { ...emph, link: { url: "https://a" } }],
  ]);
  expect(runs("**<mark>**nested**</mark>**")).toEqual([["nested", emph]]);
  for (const text of ["**<mark>Use `**` here**", "<mark>**<mark>x</mark>**</mark>"])
    expect(() => runs(text)).toThrow(KumuError);
});

test("強調内のコードとエスケープの閉じタグを文字として読む", () => {
  const emph = { bold: true, red: true } as const;
  for (const text of ["</mark>", "<mark>", "<mark>x</mark>"])
    expect(runs("<mark>タグは `" + text + "` です</mark>後")).toEqual([
      ["タグは ", emph], [text, { ...emph, code: true }], [" です", emph], ["後", {}],
    ]);
  expect(runs(String.raw`<mark>literal \</mark> tail</mark>after`)).toEqual([["literal </mark> tail", emph], ["after", {}]]);
  expect(runs(String.raw`<mark>literal \<mark> tail</mark>`)).toEqual([["literal <mark> tail", emph]]);
  expect(runs(String.raw`<mark>slash \\</mark>after`)).toEqual([["slash \\", emph], ["after", {}]]);
  expect(runs("<mark>tick ` and slash \\q</mark>")).toEqual([["tick ` and slash \\q", emph]]);
});

const compile = (body: string) => compileDocument("doc.md", { fs: memoryFs({
  "doc.md": documentSource({ apiVersion: "docs/v1", kind: "document", name: "題" }, body),
}) });

test("Markdown の見出し・本文・箇条書き・表にも強調と段落内改行を反映する", () => {
  const d = compile("# <mark>見出し</mark>\n\n<mark>本文<br>次</mark>\n\n- <mark>項目</mark>\n\n| <mark>セル</mark> |\n|---|\n");
  expect(d.blocks).toMatchObject([
    { kind: "heading", runs: [["見出し", { bold: true, red: true }]] },
    { kind: "paragraph", runs: [["本文\v次", { bold: true, red: true }]] },
    { kind: "list", items: [{ runs: [["項目", { bold: true, red: true }]] }] },
    { kind: "table", rows: [[[["セル", { bold: true, red: true }]]]] },
  ]);
  expect(compile("```\n<mark> <span>\n```\n").blocks[0]).toMatchObject({ kind: "code", text: "<mark> <span>" });
});

test("記法のエラーに本文のファイルと行を付ける", () => {
  for (const body of ["<mark>未閉じ", "- <b>項目</b>", "| <mark>未閉じ |\n|---|", "<mark>段落\n\n次</mark>"]) {
    let error: unknown;
    try { compile(body); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(KumuError);
    expect((error as KumuError).origin).toMatchObject({ file: "doc.md", line: 6 });
  }
});
