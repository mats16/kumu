import { expect, test } from "bun:test";
import { NUM_ALL } from "../src/textlint.ts";
import { validateReferences, validDate, type PageReferenceMeta } from "../src/references.ts";
import { findUnbackedNumbers, lintLedger, lintNonpublicLinks, lintReferences } from "../src/reference-lint.ts";
import { refsMerge, type MergeLocate } from "../src/refs-merge.ts";
import { refsDump } from "../src/refs-dump.ts";

const ledger = (sources: object, facts?: object) => ({ apiVersion: "refs/v1", kind: "refs", sources, ...(facts ? { facts } : {}) });
test("台帳の型・未知キー・ID・実在日付・根拠の出典・quotes のキーを検証する", () => {
  const refs = { S1: { title: "資料", checkedAt: "2024-02-29", public: true, note: "表 3 を使う" } };
  const facts = { F1: { claim: "3 倍", category: "number", basis: { refs: ["S1"], quotes: { S1: "3x" } } }, F2: { claim: "6 倍", category: "computed", basis: { refs: ["S1"], note: "F1 の 2 倍" }, verifiedAt: "2024-03-01" } };
  expect(validateReferences(ledger(refs, facts)).facts!.F2!.basis!.note).toBe("F1 の 2 倍");
  expect(validDate("2025-02-29")).toBe(false);
  expect(() => validateReferences(ledger({ S1: { title: "a", checkedAt: "2025-02-29" } }))).toThrow("YYYY-MM-DD date");
  expect(() => validateReferences(ledger({ S1: { title: "a", titel: "b" } }))).toThrow("titel");
  expect(() => validateReferences(ledger({ "bad id": { title: "a" } }))).toThrow("ID");
  expect(() => validateReferences(ledger(refs, { F1: { ...facts.F1, basis: { refs: ["missing"] } } }))).toThrow('Unknown ID "missing" in sources');
  expect(() => validateReferences(ledger(refs, { F1: { ...facts.F1, basis: { refs: [] } } }))).toThrow("refs");
  expect(() => validateReferences(ledger(refs, { F1: { ...facts.F1, basis: { refs: ["S1"], quotes: { S2: "x" } } } }))).toThrow('quotes: "S2" is missing from basis.refs');
  expect(() => validateReferences(ledger(refs, { F1: { ...facts.F1, basis: { refs: ["S1"], quotes: { S1: "" } } } }))).toThrow("quotes");
  expect(() => validateReferences(ledger(refs, { F1: { ...facts.F1, basis: { refs: ["S1"], sources: ["S1"] } } }))).toThrow("facts.F1.basis: Unknown key sources");
  expect(() => validateReferences({ ...ledger(refs), facts: null })).toThrow("map of definitions");
  expect(() => validateReferences(ledger({ S1: { title: "資料", location: "https:example.com" } }))).toThrow("URL");
  expect(() => validateReferences(ledger({}, { H: { claim: "見立て", category: "hypothesis" } }))).not.toThrow();
  // 古い名前は、新しい名前を示して止める
  expect(() => validateReferences({ apiVersion: "refs/v1", kind: "refs", references: refs })).toThrow("Did you mean sources?");
  expect(() => validateReferences(ledger(refs, { F1: { claim: "3 倍", category: "number", status: "verified" } }))).toThrow("Did you mean verifiedAt?");
  expect(() => validateReferences({ apiVersion: "references/v1", kind: "references", sources: refs })).toThrow("refs/v1");
});
test("数字は NFKC・桁区切り・末尾のゼロを正規化し、近似値を混同しない", () => {
  expect(findUnbackedNumbers("３.０倍 $1,000.00 3.24倍", [{ claim: "3倍 $1000", category: "number" }])).toEqual(["3.24倍"]);
});
const meta = (): PageReferenceMeta => ({
  scope: { sources: { S1: { title: "記事", location: "https://example.com/a", category: "article", checkedAt: "2026-10-01", updatedAt: "2026-10-02" }, S2: { title: "公式", category: "official", public: true } }, facts: {
    F1: { claim: "3倍", category: "number", basis: { refs: ["S1"] } }, F2: { claim: "6倍", category: "computed", basis: { refs: ["S1"], note: "F1 の 2 倍" }, verifiedAt: "2026-10-05" },
    F3: { claim: "4倍", category: "number", verifiedAt: "2026-10-05" }, H: { claim: "予測", category: "hypothesis", verifiedAt: "2026-10-05" },
  } }, factIds: ["F1", "F2", "F3", "H"],
});
test("ページの依存事実だけを点検し、6 規則を分離する。見立ては照合しない", () => {
  const m = meta(), ds = lintReferences(m, "5倍", { external: true, links: ["https://example.com/a#p2"] });
  expect(ds.map((d) => d.rule)).toEqual(["nonpublic-source", "unbacked-number", "weak-source", "unverified-fact", "sourceless-fact", "stale-source"]);
  expect(ds.find((d) => d.rule === "unverified-fact")!.message).not.toContain("H");
  expect(ds[0]!.message).toContain("Link to S1 (public unset)");
  // 社内向け、またはページにその出典へのリンクがなければ出さない
  expect(lintReferences(m, "", { links: ["https://example.com/a"] }).some((d) => d.rule === "nonpublic-source")).toBe(false);
  expect(lintReferences(m, "", { external: true, links: ["https://example.com/b"] }).some((d) => d.rule === "nonpublic-source")).toBe(false);
});
test("紐付けのないページは、数字があれば ref/no-facts で候補を出し、数字がなければ黙る", () => {
  const m = meta(); m.factIds = undefined;
  expect(lintReferences(m, "提供中")).toEqual([]);
  const [d] = lintReferences(m, "6倍と9倍");
  expect(d!.rule).toBe("no-facts");
  expect(d!.message).toContain('Candidates for "6倍": F2 "6倍" (記事)');
  expect(d!.message).toContain('"9倍" (missing from ledger)');
  expect(d!.message).toContain("claim matches the subject and conditions");
  // 照合に関わる規則は、紐付けがなければ出さない（どの事実に頼るか分からない）
  expect(lintReferences(m, "6倍").map((x) => x.rule)).toEqual(["no-facts"]);
});
test("紐付けた事実にない数字は、ほかの事実の候補を数字ごとに上限付きで出す", () => {
  const m = meta();
  m.scope.facts = { ...m.scope.facts, A: { claim: "売上が 6倍", category: "number" }, B: { claim: "利用者が 6倍", category: "number" }, C: { claim: "費用が 6倍", category: "number" } };
  m.factIds = ["F1"];
  const d = lintReferences(m, "6倍").find((x) => x.rule === "unbacked-number")!;
  expect(d.message).toContain('Candidates for "6倍": F2 "6倍" (記事), A "売上が 6倍" (no sources), B "利用者が 6倍" (no sources) and 1 more');
  expect(d.message).not.toContain("F1「");
});
test("verifiedAt が出典の checkedAt より古ければ、照合し直していないとみなす", () => {
  const m = meta(); m.factIds = ["F2"];
  expect(lintReferences(m, "6倍").some((d) => d.rule === "unverified-fact")).toBe(false);
  m.scope.sources.S1!.checkedAt = "2026-10-06";
  const d = lintReferences(m, "6倍").find((x) => x.rule === "unverified-fact")!;
  expect(d.message).toContain("F2 (not verified since rechecking S1)");
  expect(lintLedger(m.scope).find((x) => x.id === "F2" && x.rule === "unverified-fact")!.message).toContain("not verified since rechecking S1");
});
test("公式の出典が 1 件あれば弱くなく、分類省略を弱いとみなさない", () => {
  const m = meta(); m.factIds = ["F1"]; m.scope.facts!.F1!.basis = { refs: ["S1", "S2"] };
  expect(lintReferences(m, "").some((d) => d.rule === "weak-source")).toBe(false);
  delete m.scope.sources.S2!.category;
  expect(lintReferences(m, "").some((d) => d.rule === "weak-source")).toBe(false);
});

test("非公開の出典は URL の正規化と Google のファイル ID で照合する", () => {
  const googleId = "12345678901234567890";
  const check = (location: string, link: string) => lintReferences({ scope: validateReferences(ledger({ S1: { title: "内部", location, public: false } })) }, "", { external: true, links: [link] }).some((d) => d.rule === "nonpublic-source");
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
  const m = meta(); m.factIds = ["F1"]; delete m.scope.sources.S1!.updatedAt;
  const stale = (today?: string) => lintReferences(m, "", { today }).some((d) => d.rule === "stale-source");
  expect(stale()).toBe(false); expect(stale("2026-10-15")).toBe(false); expect(stale("2026-10-16")).toBe(true);
});

test("複数台帳の非公開リンクは同じ出典 ID でも別々に点検し、同じ指摘を重ねない", () => {
  const scopes = ["a", "b"].map((name) => validateReferences(ledger({ S1: { title: name, location: `https://example.com/${name}`, public: false } })));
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

const unit = (name: string, title: string, factIds: string[], json: object, base?: object) => ({ name, title, factIds,
  parts: [{ lang: "json", text: JSON.stringify(json, null, 2) }, ...(base ? [{ label: "覆う前の元のページ（b.json。factIds と citation はこちら）:", lang: "json", text: JSON.stringify(base, null, 2) }] : [])] });
test("照合の Markdown は事実・quotes・出典・書いたページを並べ、絞ったら届く事実と出典だけにする", () => {
  const { scope } = meta(), ledgers = [{ scope }];
  scope.facts!.F2!.basis!.quotes = { S1: "six times" };
  const p1 = { title: "6倍", factIds: ["F2"], citation: "[記事](https://example.com/a)", authorNotes: ["社内調査"], body: [{ type: "code", code: "```" }] };
  const input = [unit("p1", "a.json", ["F2"], p1), unit("p2", "s.json・spotlight", ["F3"], { type: "spotlight", base: "b.json", text: "4倍", authorNotes: ["仮置き"] }, { title: "4倍", factIds: ["F3"] })];
  const all = refsDump(input, { file: "deck.json", ledgers, today: "2026-12-10" });
  // 計算の事実は元の事実をたどらない。p1 が書いたのは F2 だけなので、F1 はどのページにも載らない
  expect(all).toContain('- F1 "3倍" — category: number, verifiedAt: none, basis: S1, pages: none, lint: ref/weak-source, ref/unverified-fact, ref/stale-source (S1)');
  expect(all).toContain('- F2 "6倍" — category: computed, verifiedAt: 2026-10-05, basis: S1, basis.note: "F1 の 2 倍", pages: p1\n  - Quote from S1: "six times"');
  // どのページも使わない事実も、絞らなければ出す
  expect(all).toContain('- H "予測" — category: hypothesis, verifiedAt: 2026-10-05, basis: none, pages: none');
  expect(all).toContain("- S1 記事 <https://example.com/a> — category: article, checkedAt: 2026-10-01, updatedAt: 2026-10-02, facts: F1, F2, pages: p1, lint: ref/stale-source");
  // 中に ``` があっても囲みが閉じないよう、囲みを長くする
  expect(all).toContain(`### p1 (a.json)\n\n\`\`\`\`json\n${JSON.stringify(p1, null, 2)}\n\`\`\`\``);
  expect(all).toContain("### p2 (s.json・spotlight)");
  expect(all).toContain('"authorNotes": [\n    "仮置き"');
  expect(all).toContain("覆う前の元のページ（b.json。factIds と citation はこちら）");
  // URL でない場所はエスケープして、スキームのあるアプリのリンクは autolink で出す
  const where = refsDump([], { file: "deck.json", ledgers: [{ scope: { sources: { M: { title: "定例", location: "dahlia://meetings/mtg_01" }, O: { title: "口頭", location: "ユーザー_12/10 の会話", note: "予算の話" } } } }] });
  expect(where).toContain("- M 定例 <dahlia://meetings/mtg_01> — ");
  expect(where).toContain("- O 口頭 — location: ユーザー\\_12/10 の会話, facts: none, pages: none, note: \"予算の話\"");
  const two = refsDump([input[1]!], { file: "deck.json", ledgers, filtered: true });
  expect(two).toContain("- F3 ");
  expect(two).not.toContain("- F1 ");
  expect(two).not.toContain("- S1 ");
  expect(two).not.toContain("### p1");
  expect(() => refsDump(input, { file: "deck.json", ledgers: [...ledgers, { scope: { sources: { S1: { title: "別の資料" } } } }] })).toThrow("S1");
  // Object.prototype にある名前の ID を、定義の衝突と取り違えない
  expect(refsDump([], { file: "deck.json", ledgers: [{ scope: { sources: { constructor: { title: "資料" } } } }] })).toContain("- constructor 資料");
  // 台帳だけなら、ページの欄を出さない
  const only = refsDump(null, { file: "refs.json", ledgers });
  expect(only).not.toContain("pages");
  expect(only).toContain('- F2 "6倍" — category: computed, verifiedAt: 2026-10-05, basis: S1, basis.note: "F1 の 2 倍"\n  - Quote from S1: "six times"');
});

test("照合の Markdown を描画しても主張・出典名・ファイル名の記号を失わず、空白を含む URL を開ける", () => {
  const scope = validateReferences(ledger({ S_1_x: { title: "<Widget> &amp; **資料**", location: "https://example.com/Annual Report.pdf" } },
    { F_1_x: { claim: "All <Widget> &amp; **fast** _calls_ succeeded", category: "name", basis: { refs: ["S_1_x"] } } }));
  const dump = refsDump([{ name: "p1", title: "<page>.json", parts: [{ lang: "json", text: "{}" }], factIds: ["F_1_x"] }], { file: "<deck>.json", ledgers: [{ scope }] });
  const html = Bun.markdown.html(dump);
  expect(html).toContain("All &lt;Widget&gt; &amp;amp; **fast** _calls_ succeeded");
  expect(html).toContain("&lt;Widget&gt; &amp;amp; **資料**");
  expect(html).toContain("&lt;deck&gt;.json");
  expect(html).toContain("&lt;page&gt;.json");
  expect(html).toContain('href="https://example.com/Annual%20Report.pdf"');
  expect(html).toContain("F_1_x");
  expect(html).not.toContain("<strong>");
  expect(html).not.toContain("<em>");
});

// 呼び出し側（CLI）の代わり: a/ と b/ の report.pdf は別のファイル、x.pdf は ../shared/x.pdf を指す
const locate: MergeLocate = (location, ledger) => /^https?:/.test(location) ? { location, key: `url:${location}` }
  : location.endsWith(".pdf") ? { location: `${ledger.split("/")[0]}/${location}`, key: `file:/ws/${ledger.split("/")[0]}/${location}` }
  : { location, key: `text:${location}`, unresolved: location.includes("/") };
test("台帳をまとめる: 同じ ID で同じ中身は 1 つ、違えば場所と直し方を示して止める", () => {
  const a = { file: "a/refs.json", scope: { sources: { S1: { title: "公式", location: "https://example.com" }, M: { title: "定例", location: "Interview: weekly sync" } }, facts: { F1: { claim: "3倍", category: "number" as const, basis: { refs: ["S1"] } } } } };
  const b = { file: "b/refs.json", scope: { sources: { S1: { title: "公式", location: "https://example.com" }, M: { title: "定例", location: "Interview: weekly sync" }, S2: { title: "PDF", location: "report.pdf" } }, facts: { F2: { claim: "4倍", category: "number" as const, basis: { refs: ["S2"] } } } } };
  const { refs, warnings } = refsMerge([a, b], locate);
  expect(Object.keys(refs.sources)).toEqual(["S1", "M", "S2"]);
  expect(Object.keys(refs.facts!)).toEqual(["F1", "F2"]);
  // 相対パスは出力先から見た形に書き直す
  expect(refs.sources.S2!.location).toBe("b/report.pdf");
  expect(warnings).toEqual([]);
  // 同じ ID・同じ文字の report.pdf でも、別のフォルダーなら別の文書
  const c = { file: "c/refs.json", scope: { sources: { S2: { title: "PDF", location: "report.pdf" } }, facts: { F3: { claim: "5倍", category: "number" as const, basis: { refs: ["S2"] } } } } };
  expect(() => refsMerge([b, c], locate)).toThrow(/Conflicting definitions for source ID "S2" in b\/refs.json and c\/refs.json.*different keys: location.*Facts using this ID in c\/refs.json: F3.*Prefix/);
  // 古い部分ファイルを正本と一緒に渡すと、照合の日付の違いで止まり、正本を示す
  const merged = { file: "refs.json", scope: { sources: refs.sources, facts: { ...refs.facts, F1: { ...refs.facts!.F1!, verifiedAt: "2026-12-10" } } } };
  expect(() => refsMerge([merged, a], (l) => ({ location: l, key: `text:${l}` }))).toThrow(/fact ID "F1".*different keys: verifiedAt.*keep that copy/);
});
test("台帳をまとめる: 同じ文書の別 ID と、辿れない相対パスを警告する", () => {
  const a = { file: "a/refs.json", scope: { sources: { S1: { title: "公式", location: "https://example.com" }, N: { title: "メモ", location: "notes/x.txt" } } } };
  const b = { file: "b/refs.json", scope: { sources: { P1: { title: "公式（再掲）", location: "https://example.com" } } } };
  const { warnings } = refsMerge([a, b], locate);
  expect(warnings.some((w) => w.includes("Multiple source IDs for the same document") && w.includes("S1 (a/refs.json), P1 (b/refs.json)"))).toBe(true);
  expect(warnings.some((w) => w.includes('location "notes/x.txt"') && w.includes("unchanged"))).toBe(true);
});

test("台帳の改名は後続入力の ID を残し、欠番があっても既存の出典と事実を再利用する", () => {
  const ledger = (file: string, suffix = "") => ({ file, scope: {
    sources: { ["S" + suffix]: { title: file } },
    facts: { ["F" + suffix]: { claim: file, category: "name" as const, basis: { refs: ["S" + suffix] } } },
  } });
  const a = ledger("a"), b = ledger("b"), c = ledger("c", "-2");
  const { refs } = refsMerge([a, b, c], locate, true);
  expect(refs.sources["S-2"]).toEqual({ title: "c" });
  expect(refs.facts!["F-3"]).toMatchObject({ claim: "b", basis: { refs: ["S-3"] } });
  delete refs.sources["S-2"];
  delete refs.facts!["F-2"];
  const retry = refsMerge([{ file: "merged", scope: refs }, b], locate, true);
  expect(retry.refs).toEqual(refs);
  expect(retry.renamed.map(r => r.to)).toEqual(["S-3", "F-3"]);
});

test("取り込み範囲を広げても既存の改名先を再利用し、新しい出典と事実だけ改名する", () => {
  const item = (id: string, title: string) => ({
    sources: { ["S" + id]: { title } },
    facts: { ["F" + id]: { claim: title, category: "name" as const, basis: { refs: ["S" + id], quotes: { ["S" + id]: title } } } },
  });
  const first = item("1", "既存"), next = item("1-2", "追加");
  const base = { file: "base", scope: refsMerge([{ file: "base", scope: item("1", "元") }, { file: "part", scope: first }], locate, true).refs };
  for (const [a, b] of [[first, next], [next, first]] as const) {
    const expanded = { file: "part", scope: { sources: { ...a.sources, ...b.sources }, facts: { ...a.facts, ...b.facts } } };
    const { refs } = refsMerge([base, expanded], locate, true);
    const added = item("1-2-2", "追加");
    expect(refs.sources).toEqual({ ...base.scope.sources, ...added.sources });
    expect(refs.facts).toEqual({ ...base.scope.facts, ...added.facts });
    expect(refsMerge([{ ...base, scope: refs }, expanded], locate, true).refs).toEqual(refs);
  }
});

test("同一の出典を指す別 ID の引用は改名後も混ぜない", () => {
  const source = { title: "出典" };
  const base = { file: "base", scope: { sources: { S: { title: "元" }, "S-2": source } } };
  const incoming = { file: "part", scope: { sources: { S: source, "S-2": source },
    facts: { F: { claim: "数値", category: "number" as const, basis: { refs: ["S", "S-2"], quotes: { S: "別の箇所", "S-2": "元の箇所" } } } } } };
  expect(refsMerge([base, incoming], locate, true).refs.facts!.F!.basis?.quotes).toEqual({ "S-3": "別の箇所", "S-2": "元の箇所" });
});
