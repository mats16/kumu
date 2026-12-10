import { expect, test } from "bun:test";
import { NUM_ALL } from "../src/textlint.ts";
import { validateReferences, validDate, type PageReferenceMeta } from "../src/references.ts";
import { findUnbackedNumbers, lintNonpublicLinks, lintReferences } from "../src/reference-lint.ts";
import { factSheet } from "../src/fact-sheet.ts";

test("台帳の型・未知キー・ID・実在日付・根拠の出典を検証する", () => {
  const refs = { S1: { title: "資料", checkedAt: "2024-02-29", public: true, note: "表 3 を使う" } };
  const facts = { F1: { claim: "3 倍", category: "number", basis: { refs: ["S1"] } }, F2: { claim: "6 倍", category: "computed", basis: { refs: ["S1"], note: "F1 の 2 倍" } } };
  expect(validateReferences({ references: refs, facts }).facts!.F2!.basis!.note).toBe("F1 の 2 倍");
  expect(validDate("2025-02-29")).toBe(false);
  expect(() => validateReferences({ references: { S1: { title: "a", checkedAt: "2025-02-29" } } })).toThrow("日付");
  expect(() => validateReferences({ references: { S1: { title: "a", titel: "b" } } })).toThrow("titel");
  expect(() => validateReferences({ references: { "bad id": { title: "a" } } })).toThrow("ID");
  expect(() => validateReferences({ references: refs, facts: { F1: { ...facts.F1, basis: { refs: ["missing"] } } } })).toThrow("references に ID「missing」がない");
  expect(() => validateReferences({ references: refs, facts: { F1: { ...facts.F1, basis: { refs: [] } } } })).toThrow("refs");
  expect(() => validateReferences({ references: refs, facts: { F1: { ...facts.F1, basis: { refs: ["S1"], sources: ["S1"] } } } })).toThrow("facts.F1.basis: 知らないキー sources");
  expect(() => validateReferences({ facts: null })).toThrow("定義マップ");
  expect(() => validateReferences({ references: { S1: { title: "資料", location: "https:example.com" } } })).toThrow("URL");
  expect(() => validateReferences({ facts: { H: { claim: "見立て", category: "hypothesis" } } })).not.toThrow();
});
test("数字は NFKC・桁区切り・末尾のゼロを正規化し、近似値を混同しない", () => {
  expect(findUnbackedNumbers("３.０倍 $1,000.00 3.24倍", [{ claim: "3倍 $1000", category: "number" }])).toEqual(["3.24倍"]);
});
const meta = (): PageReferenceMeta => ({
  scope: { references: { S1: { title: "記事", location: "https://example.com/a", category: "article", checkedAt: "2026-10-01", updatedAt: "2026-10-02" }, S2: { title: "公式", category: "official", public: true } }, facts: {
    F1: { claim: "3倍", category: "number", basis: { refs: ["S1"] } }, F2: { claim: "6倍", category: "computed", basis: { refs: ["S1"], note: "F1 の 2 倍" }, status: "checked" },
    F3: { claim: "4倍", category: "number", status: "verified" }, H: { claim: "予測", category: "hypothesis", status: "checked" },
  } }, factIds: ["F1", "F2", "F3", "H"],
});
test("ページの依存事実だけを点検し、6 規則を分離する。見立ては照合しない", () => {
  const m = meta(), ds = lintReferences(m, "5倍", { external: true, links: ["https://example.com/a#p2"] });
  expect(ds.map((d) => d.rule)).toEqual(["nonpublic-source", "unbacked-number", "weak-source", "unverified-fact", "sourceless-fact", "stale-source"]);
  expect(ds.find((d) => d.rule === "unverified-fact")!.message).not.toContain("H");
  expect(ds[0]!.message).toContain("S1（public が未指定）へのリンク");
  // 社内向け、またはページにその出典へのリンクがなければ出さない
  expect(lintReferences(m, "", { links: ["https://example.com/a"] }).some((d) => d.rule === "nonpublic-source")).toBe(false);
  expect(lintReferences(m, "", { external: true, links: ["https://example.com/b"] }).some((d) => d.rule === "nonpublic-source")).toBe(false);
  m.factIds = undefined;
  expect(lintReferences(m, "6倍")).toEqual([]);
});
test("公式の出典が 1 件あれば弱くなく、分類省略を弱いとみなさない", () => {
  const m = meta(); m.factIds = ["F1"]; m.scope.facts!.F1!.basis = { refs: ["S1", "S2"] };
  expect(lintReferences(m, "").some((d) => d.rule === "weak-source")).toBe(false);
  delete m.scope.references.S2!.category;
  expect(lintReferences(m, "").some((d) => d.rule === "weak-source")).toBe(false);
});

test("非公開の出典は URL の正規化と Google のファイル ID で照合する", () => {
  const googleId = "12345678901234567890";
  const check = (location: string, link: string) => lintReferences({ scope: validateReferences({ references: { S1: { title: "内部", location, public: false } } }) }, "", { external: true, links: [link] }).some((d) => d.rule === "nonpublic-source");
  for (const [location, link] of [
    ["https://example.com/Annual Report.pdf", "https://example.com/Annual%20Report.pdf"],
    ["https://EXAMPLE.com:443/a/../report/", "https://example.com/report#table"],
    ["https://example.com/report/?id=1", "https://example.com/report?id=1"],
    [`https://docs.google.com/document/d/${googleId}/edit`, `https://drive.google.com/open?id=${googleId}#page=2`],
  ]) expect(check(location!, link!)).toBe(true);
  expect(check(`https://docs.google.com/document/d/${googleId}/edit`, `https://example.com/docs.google.com/document/d/${googleId}/edit`)).toBe(false);
  expect(check("https://example.com/report", "http://[")).toBe(false);
  expect(check("https://example.com/report?file=/draft/", "https://example.com/report?file=/draft")).toBe(false);
});
test("鮮度は today なしで更新日だけ、14 日を超えたときだけ警告する", () => {
  const m = meta(); m.factIds = ["F1"]; delete m.scope.references.S1!.updatedAt;
  const stale = (today?: string) => lintReferences(m, "", { today }).some((d) => d.rule === "stale-source");
  expect(stale()).toBe(false); expect(stale("2026-10-15")).toBe(false); expect(stale("2026-10-16")).toBe(true);
});

test("複数台帳の非公開リンクは同じ出典 ID でも別々に点検し、同じ指摘を重ねない", () => {
  const scopes = ["a", "b"].map((name) => validateReferences({ references: { S1: { title: name, location: `https://example.com/${name}`, public: false } } }));
  const links = ["https://example.com/a", "https://example.com/b"];
  const ds = lintNonpublicLinks([...scopes, scopes[0]!], links);
  expect(ds).toHaveLength(1);
  for (const url of links) expect(ds[0]!.message.split(url)).toHaveLength(2);
  expect(lintNonpublicLinks([], links)).toEqual([]);
});


test("通貨の数値は文末の句読点を取り込まない", () => {
  expect(Array.from("Price is $10. Next is $0.25, then $1,000.00.".matchAll(NUM_ALL), (m) => m[0])).toEqual(["$10", "$0.25", "$1,000.00"]);
  expect(findUnbackedNumbers("Price is $10. Next is $0.25, then $1,000.00.", [{ claim: "$10 $0.25 $1000", category: "number" }])).toEqual([]);
});
test("事実照合は符号と万・億・兆の通貨単位を保持する", () => {
  for (const [text, claim] of [["-10%", "10%"], ["+10%", "10%"], ["−10%", "10%"], ["10億ドル", "10億円"], ["10万USD", "10万円"], ["10兆円", "10兆ドル"], ["-$10", "$10"], ["$-10", "$10"], ["$10M", "$10"], ["$10B", "$10M"], ["10M USD", "10M円"], ["$10億", "$10"]]) {
    expect(findUnbackedNumbers(text!, [{ claim: claim!, category: "number" }]), text).toEqual([text!.replace(/\s/g, "")]);
  }
  expect(findUnbackedNumbers("－１０.０％ ＄－１０.００ １０億 ドル", [{ claim: "-10% $-10 10億ドル", category: "number" }])).toEqual([]);
});

test("桁区切りの正規化は抽出した数量だけに行い、不正なカンマを別の値に変えない", () => {
  for (const [text, claim] of [["1,20%", "120%"], ["120%", "1,20%"], ["12,34倍", "1234倍"], ["$1,23,456", "$123456"], ["$1234,567", "$1234567"], ["1.2.0%", "1.2%"]]) {
    expect(findUnbackedNumbers(text!, [{ claim: claim!, category: "number" }]), text).toEqual([text!]);
  }
  expect(findUnbackedNumbers("＄１,２３４,５６７.００ 1,234.240%", [{ claim: "$1234567 1234.24%", category: "number" }])).toEqual([]);
});

test("照合の Markdown は事実・出典・書いたページ JSON を並べ、--pages で届く事実と出典に絞る", () => {
  const { scope } = meta(), ledgers = [{ scope }];
  const p1 = { title: "6倍", factIds: ["F2"], source: "[記事](https://example.com/a)", authorNotes: ["社内調査"], body: [{ type: "code", code: "```" }] };
  const input = [{ page: 1, file: "a.json", json: p1, factIds: ["F2"] },
    { page: 2, file: "s.json", json: { type: "spotlight", base: "b.json", text: "4倍", authorNotes: ["仮置き"] }, base: { file: "b.json", json: { title: "4倍", factIds: ["F3"] } }, factIds: ["F3"] }];
  const all = factSheet(input, { file: "deck.json", ledgers, today: "2026-12-10" });
  // 計算の事実は元の事実をたどらない。p1 が書いたのは F2 だけなので、F1 はどのページにも載らない
  expect(all).toContain('- F1 "3倍" — category: number・status: unverified・basis: S1・pages: なし・lint: ref/weak-source・ref/unverified-fact・ref/stale-source（S1）');
  expect(all).toContain('- F2 "6倍" — category: computed・status: checked・basis: S1・basis.note: "F1 の 2 倍"・pages: p1');
  // どのページも使わない事実も、--pages がなければ出す
  expect(all).toContain('- H "予測" — category: hypothesis・status: checked・basis: なし・pages: なし');
  expect(all).toContain("- S1 記事 <https://example.com/a> — category: article・checkedAt: 2026-10-01・updatedAt: 2026-10-02・facts: F1・F2・pages: p1・lint: ref/stale-source");
  // 中に ``` があっても囲みが閉じないよう、囲みを長くする
  expect(all).toContain(`### p1（a.json）\n\n\`\`\`\`json\n${JSON.stringify(p1, null, 2)}\n\`\`\`\``);
  // spotlight は自分の text・authorNotes と、事実を持つ元のページの両方を出す
  expect(all).toContain("### p2（s.json・spotlight）");
  expect(all).toContain('"authorNotes": [\n    "仮置き"');
  expect(all).toContain("覆う前の元のページ（b.json。factIds と source はこちら）");
  // URL でない場所はエスケープして、スキームのあるアプリのリンクは autolink で出す
  const where = factSheet([], { file: "deck.json", ledgers: [{ scope: { references: { M: { title: "定例", location: "dahlia://meetings/mtg_01" }, O: { title: "口頭", location: "ユーザー_12/10 の会話", note: "予算の話" } } } }] });
  expect(where).toContain("- M 定例 <dahlia://meetings/mtg_01> — ");
  expect(where).toContain("- O 口頭 — location: ユーザー\\_12/10 の会話・facts: なし・pages: なし・note: \"予算の話\"");
  const two = factSheet(input, { file: "deck.json", ledgers, pages: [2] });
  expect(two).toContain("- F3 ");
  expect(two).not.toContain("- F1 ");
  expect(two).not.toContain("- S1 ");
  expect(two).not.toContain("### p1");
  expect(() => factSheet(input, { file: "deck.json", ledgers: [...ledgers, { scope: { references: { S1: { title: "別の資料" } } } }] })).toThrow("S1");
  // Object.prototype にある名前の ID を、定義の衝突と取り違えない
  expect(factSheet([], { file: "deck.json", ledgers: [{ scope: { references: { constructor: { title: "資料" } } } }] })).toContain("- constructor 資料");
});

test("照合の Markdown を描画しても主張・出典名・ファイル名の記号を失わず、空白を含む URL を開ける", () => {
  const scope = validateReferences({ references: { S_1_x: { title: "<Widget> &amp; **資料**", location: "https://example.com/Annual Report.pdf" } },
    facts: { F_1_x: { claim: "All <Widget> &amp; **fast** _calls_ succeeded", category: "name", basis: { refs: ["S_1_x"] } } } });
  const sheet = factSheet([{ page: 1, file: "<page>.json", json: {}, factIds: ["F_1_x"] }], { file: "<deck>.json", ledgers: [{ scope }] });
  const html = Bun.markdown.html(sheet);
  expect(html).toContain("All &lt;Widget&gt; &amp;amp; **fast** _calls_ succeeded");
  expect(html).toContain("&lt;Widget&gt; &amp;amp; **資料**");
  expect(html).toContain("&lt;deck&gt;.json");
  expect(html).toContain("&lt;page&gt;.json");
  expect(html).toContain('href="https://example.com/Annual%20Report.pdf"');
  expect(html).toContain("F_1_x");
  expect(html).not.toContain("<strong>");
  expect(html).not.toContain("<em>");
});
