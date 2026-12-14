import { expect, test } from "bun:test";
import { memoryFs } from "@kumu/core/fs";
import { compileDocument } from "../src/compile-document.ts";
import { docSections } from "../src/sections.ts";
import { lintDocReferences } from "../src/lint.ts";

const ledger = JSON.stringify({ apiVersion: "refs/v1", kind: "refs",
  sources: { S1: { title: "公式", location: "https://example.com/doc", category: "official", public: false } },
  facts: {
    F1: { claim: "同じハードウェアで集計が最大 3.2倍", category: "number", basis: { refs: ["S1"] }, verifiedAt: "2026-12-01" },
    F2: { claim: "売上が 3.2倍", category: "number", basis: { refs: ["S1"] } },
  } });
const compile = (md: string | string[], doc: Record<string, unknown> = { refs: "refs.json" }, applyTheme = true) => {
  const bodies = Array.isArray(md) ? md : [md];
  return compileDocument("doc.json", { applyTheme, fs: memoryFs({
    "doc.json": JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: bodies.map((_, i) => `${i}.md`), ...doc }),
    "refs.json": ledger, ...Object.fromEntries(bodies.map((b, i) => [`${i}.md`, b])),
  }) });
};

test("節は見出しかファイルの先頭から次の見出しまで。子の見出しは親の facts を引き継がない", () => {
  const d = compile(["冒頭の 3.2倍。\n\n# 速さ\n<!-- facts: F1 -->\n\n最大 3.2倍。\n\n## 内訳\n\n3.2倍。\n", "<!-- facts: F2 -->\n売上は 3.2倍。\n"]);
  expect(docSections(d).map((s) => [s.title, s.factIds])).toEqual([["(opening)", undefined], ["速さ", ["F1"]], ["内訳", undefined], ["(opening)", ["F2"]]]);
  const ds = lintDocReferences(d, { today: "2026-12-02" });
  expect(ds.map((x) => [x.rule, x.message.split(":")[0]])).toEqual([["ref/no-facts", "(opening)"], ["ref/no-facts", "内訳"], ["ref/unverified-fact", "(opening)"]]);
  // 候補は数字が同じ事実をすべて出し、選び方を案内する
  expect(ds[1]!.message).toContain('Candidates for "3.2倍": F1 "同じハードウェアで集計が最大 3.2倍" (公式), F2 "売上が 3.2倍" (公式)');
  expect(ds[1]!.message).toContain("the section's <!-- facts: … -->");
  expect(ds[1]!.origin).toEqual({ file: "0.md", pointer: "", line: 8 });
});

test("社外向けでは公開でない出典へのリンクを止める", () => {
  const d = compile("# 速さ\n<!-- facts: F1 -->\n\n最大 3.2倍（[公式](https://example.com/doc#p2)）。\n");
  expect(lintDocReferences(d).some((x) => x.rule === "ref/nonpublic-source")).toBe(false);
  expect(lintDocReferences(d, { external: true }).find((x) => x.rule === "ref/nonpublic-source")?.severity).toBe("error");
});

test("facts のコメントの書き損じ・置き場所・未知の ID・台帳のない文書は止める", () => {
  for (const [md, message] of [
    ["# 速さ\n<!-- fact: F1 -->\n", "Invalid fact binding"],
    ["# 速さ\n<!-- facts F1 -->\n", "Invalid fact binding"],
    ["# 速さ\n<!-- Facts: F1 -->\n", "Invalid fact binding"],
    ["# 速さ\n<!-- facts: F1 --> 本文\n", "Invalid fact binding"],
    ["# 速さ\n\n本文。\n\n<!-- facts: F1 -->\n", "Misplaced fact binding"],
    ["# 速さ\n<!-- facts: F1 -->\n<!-- facts: F2 -->\n", "Misplaced fact binding"],
    ["# 速さ\n<!-- facts: F1 F1 -->\n", "Duplicate ID"],
    ["<!-- facts: F1 -->\n# 速さ\n", "No body text precedes the first heading"],
    ["# 速さ\n<!-- facts: F9 -->\n", 'Unknown ID "F9" in facts'],
    ["# 速さ\n<!-- facts: F1\n\n製品を提供。\n", "Unclosed comment"],
  ] as const) expect(() => compile(md), md).toThrow(message);
  expect(() => compile("# 速さ\n<!-- facts: F1 -->\n", {})).toThrow("Missing refs in doc.json");
  // 普通のコメントは今までどおり読み飛ばす
  expect(() => compile("# 速さ\n<!-- factory の話 -->\n<!-- メモ -->\n")).not.toThrow();
  // コードの中の facts のコメントは見本の文字で、紐付けではない
  const code = compile("# 例\n\n```html\n<!-- facts: F1 -->\n```\n");
  expect(code.factBindings).toEqual([]);
});

test("doc.json の古い名前は新しい名前を示して止める。台帳のない文書は ref の点検をしない", () => {
  expect(() => compile("# 題\n", { source: "https://docs.google.com/document/d/x" })).toThrow("Did you mean original?");
  expect(() => compile("# 題\n", { references_file: "refs.json" })).toThrow("Did you mean refs?");
  expect(lintDocReferences(compile("# 速さ\n\n3.2倍。\n", {}))).toEqual([]);
  expect(compile("# 題\n").readFiles.some((f) => f.endsWith("refs.json"))).toBe(true);
});

test("通常のコメントの中のコード囲みや facts は、本文の紐付けの解釈を変えない", () => {
  const note = "<!--\n```markdown\nメモ\n-->\n";
  const d = compile(`${note}# 提供状況\n<!-- facts: F2 -->\n製品を提供。\n`);
  expect(d.factBindings.map((b) => b.ids)).toEqual([["F2"]]);
  expect(lintDocReferences(d).map((x) => x.rule)).toContain("ref/unverified-fact");
  expect(() => compile(`${note}# 提供状況\n<!-- facts: F9 -->\n製品を提供。\n`)).toThrow('Unknown ID "F9" in facts');
  expect(() => compile(`${note}# 提供状況\n<!-- facts: F2\n製品を提供。\n`)).toThrow("Unclosed comment");
  expect(compile("<!-- メモ\n<!-- facts: F9 -->\n# 題\n本文。\n").factBindings).toEqual([]);
});

test("図を省くテンプレートの読み方でも冒頭節の事実を検証し、次の節へ紐付けを移さない", () => {
  const diagram = "<!-- facts: F1 -->\n\n```mermaid\nflowchart LR; A --> B\n```\n";
  expect(compile(diagram, { refs: "refs.json" }, false).blocks).toEqual([]);
  const next = "# 次の節\n<!-- facts: F2 -->\n本文。\n";
  for (const bodies of [diagram + next, [diagram, next]]) {
    const d = compile(bodies, { refs: "refs.json" }, false);
    expect(docSections(d).map((s) => [s.title, s.factIds])).toEqual([["次の節", ["F2"]]]);
  }
  expect(() => compile(diagram.replace("F1", "F9"), { refs: "refs.json" }, false)).toThrow('Unknown ID "F9" in facts');
  expect(() => compile(diagram, {}, false)).toThrow("Missing refs in doc.json");
  expect(docSections(compile(diagram + "\n本文。\n", { refs: "refs.json" }, false)).map((s) => s.factIds)).toEqual([["F1"]]);
});


test("コード内の閉じていない HTML コメントは後続の節や facts を飲み込まない", () => {
  const example = "```html\n<!--\n```\n\n";
  const d = compile(example + "# 提供状況\n<!-- facts: F2 -->\n製品を提供。\n");
  expect(docSections(d).map((s) => [s.title, s.factIds])).toEqual([["(opening)", undefined], ["提供状況", ["F2"]]]);
  expect(d.blocks[0]).toMatchObject({ kind: "code", text: "<!--" });
  expect(d.factBindings[0]!.origin.line).toBe(6);
  expect(lintDocReferences(d).map((x) => x.rule)).toContain("ref/unverified-fact");
  expect(() => compile(example + "# 題\n<!-- facts: F9 -->\n本文。\n")).toThrow('Unknown ID "F9" in facts');
  expect(() => compile(example + "# 題\n<!-- facts: F2\n本文。\n")).toThrow("Unclosed comment");
  expect(compile("# 例\n```html\n<!-- facts: F9 -->\n```\n").blocks[1]).toMatchObject({ kind: "code", text: "<!-- facts: F9 -->" });
});


test("通常コメントの閉じ忘れは開始行で止まり、コード本文内の文字は保つ", () => {
  for (const note of ["<!-- editor note", "本文 <!-- editor note"]) {
    let error: unknown;
    try { compile("# 題\n" + note + "\n# 結論\n残す本文。\n"); } catch (e) { error = e; }
    expect(error).toMatchObject({ message: expect.stringContaining("Unclosed comment"), origin: { file: "0.md", pointer: "", line: 2 } });
  }
  expect(compile("```html\n<!-- editor note\n```\n# 結論\n残す本文。\n").blocks[0]).toMatchObject({ kind: "code", text: "<!-- editor note" });
});

test("開始フェンスの注記はコード本文と区別し、Mermaid と図の題を保つ", () => {
  for (const opener of ["```mermaid <!-- diagram note -->", "<!-- note --> ```mermaid", "`<!-- note -->``mermaid"]) {
    const d = compile("図: 提供構成\n" + opener + "\nflowchart LR; A --> B\n```\n");
    expect(d.blocks).toMatchObject([{ kind: "image", diagram: true, caption: "図 1　提供構成" }]);
  }
});


test("インラインコードとエスケープのコメント記号は文字として残し、節を越えて注記を隠さない", () => {
  for (const body of ["Use `<!--` to start a comment.", "**Use `<!-- facts: F9 -->` here.**", "Use `<!--\neditor note` here.", "> Use `<!--\n> editor note` here.", "- Use `<!--\n  editor note` here.", "| `<!--` | 値 |\n|---|---|", String.raw`Use \<!-- to start a comment.`]) {
    const d = compile(body + "\n\n# 次の節\n<!-- facts: F2 -->\n本文。\n");
    expect(d.factBindings.map((b) => b.ids), body).toEqual([["F2"]]);
    expect(JSON.stringify(d.blocks), body).toContain("<!--");
  }
  for (const [body, error] of [
    ["Use ` unmatched.\n\n# 次の節\n<!-- facts: F9 -->\n` tail.", 'Unknown ID "F9" in facts'],
    ["| ` unmatched | <!-- editor note |\n|---|---|\n` tail.", "Unclosed comment"],
    ["Use \\`<!-- editor note", "Unclosed comment"],
  ]) expect(() => compile(body!)).toThrow(error!);
});


test("独立した編集注記や注記付き見出しは前の行の未閉じコードを閉じない", () => {
  const note = compile("本文の末尾 `\n<!-- INTERNAL `editor note` -->\n\n# 結論\n<!-- facts: F2 -->\n本文。\n");
  expect(JSON.stringify(note.blocks)).not.toContain("INTERNAL");
  expect(note.factBindings.map((b) => b.ids)).toEqual([["F2"]]);
  const heading = compile("本文の末尾 `\n<!-- 見出しの注記 --> # 結論\n<!-- facts: F2 -->\n本文のコード `tail`。\n");
  expect(docSections(heading).map((s) => [s.title, s.factIds])).toEqual([["(opening)", undefined], ["結論", ["F2"]]]);
  expect(() => compile("本文の末尾 `\n<!-- 見出しの注記 --> # 結論\n<!-- facts: F9 -->\n本文のコード `tail`。\n")).toThrow('Unknown ID "F9" in facts');
});

test("後続行の注記は引用・箇条書き・複数行注記でも先に取り除き、元の行番号を保つ", () => {
  for (const body of [
    "> 未閉じ `\n> <!-- INTERNAL `note` -->\n> 引用。\n",
    "- 未閉じ `\n  <!-- INTERNAL `note` -->\n  続き。\n",
    "未閉じ `\n続き <!-- INTERNAL `note` -->\n続き。\n",
  ]) {
    const d = compile(body + "# 結論\n<!-- facts: F2 -->\n本文。\n");
    expect(JSON.stringify(d.blocks), body).not.toContain("INTERNAL");
    expect(docSections(d).at(-1)?.factIds, body).toEqual(["F2"]);
  }
  for (const prefix of ["<!-- 注記 --> <!-- 別の注記 -->", "<!-- 複数行\nINTERNAL `note`\n-->"]) {
    const d = compile("未閉じ `\n" + prefix + " # 結論\n<!-- facts: F2 -->\n本文の `code`。\n");
    expect(docSections(d).map((s) => s.title)).toEqual(["(opening)", "結論"]);
    expect(d.factBindings[0]!.origin.line).toBe(prefix.split("\n").length + 2);
    expect(JSON.stringify(d.blocks)).not.toContain("INTERNAL");
  }
  expect(() => compile("未閉じ `\n<!-- 未閉じ注記\n次の `code`。\n")).toThrow("Unclosed comment on line 2");
});

test("複数行コードの閉じ記号の後にある注記はコードを壊さず、分断されたフェンスは前のコードを閉じない", () => {
  const d = compile("Use `<!--\nend` <!-- INTERNAL `note` -->\n");
  expect(JSON.stringify(d.blocks)).toContain("<!--");
  expect(JSON.stringify(d.blocks)).not.toContain("INTERNAL");
  const fence = compile("未閉じ `\n`<!-- 注記 -->``html\n<!-- literal\n```\n# 結論\n<!-- facts: F2 -->\n本文。\n");
  expect(fence.blocks[1]).toMatchObject({ kind: "code", text: "<!-- literal" });
  expect(fence.factBindings.map((b) => b.ids)).toEqual([["F2"]]);
});

test("長いコード行のコメント開始記号は文字のまま保ち、注記を挟んだフェンスも読む", () => {
  const literal = 'const text = "' + "<!--".repeat(16_000) + '";';
  const d = compile("```js\n" + literal + "\n```\n# 結論\n<!-- facts: F2 -->\n本文。\n");
  expect(d.blocks[0]).toMatchObject({ kind: "code", text: literal });
  expect(d.factBindings.map((b) => b.ids)).toEqual([["F2"]]);
  const notes = "<!-- 注記 -->".repeat(100);
  for (const opener of [notes + " ```js", "`" + notes + "`<!-- 注記 -->`js", " \t\u3000" + notes + "```js"]) {
    expect(compile(opener + "\n" + literal + "\n```\n").blocks[0]).toMatchObject({ kind: "code", text: literal });
  }
  expect(() => compile("<!--".repeat(16_000))).toThrow("Unclosed comment on line 1");
});
