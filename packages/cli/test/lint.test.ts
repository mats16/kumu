// lint（#7）。規則ごとに指摘のページを期待値（fixtures/lint/expected。KUMU_WRITE_FIXTURES=1 で書き直す）と比べる。
// 見本は正常（fixtures/python/<テーマ>/local.json）と異常（fixtures/lint/cases.json・chapters.json）。字幅の見積もり（metrics なし）で見る。
import { describe, expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { Faces, resolveTextLayout } from "@kumu/core/scene";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { main } from "../src/slides.ts";
import { GoogleClient } from "@kumu/google";
import { fetchFonts, fontMetrics } from "@kumu/render/raster";
import { join } from "node:path";
import { fromGooglePresentation } from "@kumu/slides-google/presentation/decode";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { makeDeck } from "@kumu/slides-google/presentation/deck";
import { deckContext } from "@kumu/slides-core/theme";
import { loadTheme } from "@kumu/elements/theme";
import { resolveRequests, resolveBuild } from "@kumu/slides-google/presentation/theme";
import { structureDiff } from "@kumu/slides-google/compare/structure";
import { indexPageRequests, pageKey } from "@kumu/slides-google/presentation/page-identity";
import { breakLines, loadDeck, presentationOf } from "@kumu/slides-google/prepare-deck";
import { sceneDiagnostics } from "@kumu/slides-google/lint-deck";
import { toHtml } from "@kumu/render/html";
import { lint, locate, RULES, type Diagnostic, type RuleId } from "@kumu/slides-google/lint";
import { matchFx } from "../../../tools/fixtures.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const read = (f: string) => JSON.parse(readFileSync(join(ROOT, f), "utf8"));
const FIXTURES: [string, string][] = [["cases", "fixtures/lint/cases.json"], ["chapters", "fixtures/lint/chapters.json"],
  ...["navy", "white", "blue"].map((t): [string, string] => [t, `fixtures/python/${t}/local.json`])];
const OPTS = { copyright: "© Example", company: "Example", assetsDirs: [join(ROOT, "fixtures/assets")] };

test("保存済みの目印の等幅書体が許可リストになくても調べ、和文を検出する", async () => {
  for (const mono of ["Courier New", "Consolas", "Unknown Mono"]) {
    const p = {
      masters: [{ pageElements: [{ description: `kumu theme=navy ${JSON.stringify({ mono })}` }] }],
      slides: [{ objectId: "legacy", pageElements: [] as any[] }],
    };
    expect(Array.isArray(await lint(p))).toBe(true);
    p.slides[0]!.pageElements.push({ objectId: "code", shape: { shapeType: "TEXT_BOX", text: { textElements: [
      { paragraphMarker: { style: {} } }, { textRun: { content: "和文\n", style: { fontFamily: mono } } },
    ] } } });
    expect((await lint(p)).some((d) => d.rule === "layout/mono-ja")).toBe(true);
  }
});

describe("見本ごとに、規則ごとの指摘のページが期待値（fixtures/lint/expected）と同じ", () => {
  for (const [name, file] of FIXTURES)
    test(name, async () => {
      const ds = await lint(read(file), { copyright: "© Example" });
      const pages = Object.fromEntries(Object.keys(RULES).map((id) => [id, ds.filter((d) => d.rule === id && id !== "layout/contrast").map((d) => d.page)]).filter(([, ps]) => ps.length));
      // コントラストは、デッキ全体で色の組ごとに数える
      const contrast: Record<string, number> = {};
      for (const d of ds.filter((d) => d.rule === "layout/contrast")) {
        const m = /(\w{6}) \/ (\w{6}), ratio [\d.]+ \(minimum ([\d.]+)\), (\d+) occurrences/u.exec(d.message)!;
        const k = `${m[1]} ${m[2]} ${m[3]}`;
        contrast[k] = (contrast[k] ?? 0) + Number(m[4]);
      }
      matchFx(`lint/expected/${name}.json`, { pages, contrast, error: ds.some((d) => d.severity === "error") });
    });

  test("指摘の文は、何が問題かを先に言い、Python 版の前提（濃紺の地・ai-desktools の決まりの ID）を書かない", async () => {
    const ds = [...await lint(read("fixtures/lint/cases.json")), ...await lint(read("fixtures/lint/chapters.json"))];
    expect(new Set(ds.map((d) => d.rule)).size).toBeGreaterThan(30);
    expect(ds.filter((d) => /^「|濃紺|dark navy|deck-(content|writing|lint)|slides-lint/u.test(d.message)).map((d) => d.message)).toEqual([]);
    expect(ds.find((d) => d.rule === "text/emoji")?.message).toBe('Emoji "できた✅". Use words or an icon element');
    expect(ds.find((d) => d.rule === "structure/no-cover")?.message).toBe("Missing cover. Start pages with a type: cover page, even for recurring presentations");
    expect(ds.find((d) => d.rule === "layout/font")?.message).toContain("Undo manual font changes");
    expect(ds.find((d) => d.rule === "layout/font")?.message).not.toContain("raw");
    for (const [rule, key] of [["layout/min-size", "fontSize"], ["layout/box-padding", "padding"], ["text/number-unit", "caption"]])
      expect(ds.find((d) => d.rule === rule)?.message).toContain(key!);
  });

  test("はみ出しの規則は、異常の見本で出る", async () => {
    const ds = await lint(read("fixtures/lint/cases.json"));
    expect(ds.filter((d) => d.rule === "layout/off-page" || d.rule === "layout/text-overflow").map((d) => [d.rule, d.page])).toEqual([["layout/text-overflow", 10], ["layout/off-page", 10]]);
  });
});

test("出典のリンクは指摘された本文に付けるか、本文から citation に移すと解消する", async () => {
  const check = async (text: string | null, citation = "") => {
    const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "資料", citation,
      body: text ? [{ type: "text", text }] : [] }, OPTS);
    return locate((await lint(presentationOf(l))).filter((d) => d.rule === "ref/citation-link"), l.deck);
  };
  const link = "[Example](https://example.com)";
  const flagged = await check("出典: Example", link);
  expect(flagged).toHaveLength(1);
  expect(flagged[0]!.where).toContain("body[0]");
  expect(flagged[0]!.message).toContain("Use [name](URL) or move the linked source from the body to the page's citation");
  expect(await check(`出典: ${link}`)).toEqual([]);
  expect(await check(null, link)).toEqual([]);
});

test("和文を含む code は本文の行数に数えず、8 行を超える本文は数える（手元と保存済みの Google）", async () => {
  const lines = (n: number, s: string) => Array.from({ length: n }, (_, k) => `${s}${k}`).join("\n");
  const body = [{ type: "code", code: lines(12, "{\"title\": \"見出し") }, { type: "code", code: lines(12, "和文だけの行") }];
  const pages = [{ type: "page", title: "コード", body }, { type: "page", title: "本文", lead: "リード", body: [{ type: "text", text: lines(12, "本文の行") }] }];
  const load = (run: string) => loadDeck(pages, { ...OPTS, run });
  const l = await load("r0"), p = presentationOf(l), g = presentationOf(await load("r1"));
  const hashes = Object.fromEntries(p.slides.map((s: { objectId: string }, k: number) => [s.objectId, `${k}123456789abcdef`]));
  g.slides.forEach((s: { objectId: string }, k: number) => { s.objectId += `h${k}123456789abcdef`; });
  const bodyLinePages = (ds: Diagnostic[]) => ds.filter((d) => d.rule === "layout/body-lines").map((d) => d.page);
  expect(bodyLinePages(await lint(p, { codeIds: l.deck.codeIds }))).toEqual([2]);
  expect(bodyLinePages(await lint(g, { codeIds: l.deck.codeIds, local: { deck: p, hashes } }))).toEqual([2]);
  expect(bodyLinePages(await lint(p))).toEqual([1, 1, 2]); // 印がなければ書体で見分ける（和文を含む code は本文に見える）
});

test("社外秘の表示は、右上の札と著作権表示のものをデッキで 1 つにまとめて知らせ、デッキの名前からは付けない", async () => {
  const check = async (name: string, copyright = "© Example", badges?: object[]) => {
    const file = join(ROOT, "lint-footer.json"), file2 = join(ROOT, "lint-footer-2.json");
    const page = (n: number) => JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: `資料 ${n}`, body: [], ...(badges ? { badges } : {}) });
    const l = await loadDeck({ apiVersion: "slides/v1", kind: "deck", name, pages: [file, file2] }, {
      ...OPTS, copyright, files: { [file]: page(1), [file2]: page(2) },
    });
    return (await lint(presentationOf(l))).filter((d) => d.rule === "text/confidential");
  };
  for (const name of ["例｜Confidential", "例|Internal Only"]) expect(await check(name)).toEqual([]); // 名前はただの名前
  const foot = await check("例", "© Example｜Confidential");
  expect(foot.map((d) => d.message)).toEqual([expect.stringContaining("Confidentiality notice in the footer on 2 pages (p1–p2). For customer presentations, remove it from --copyright or the theme's copyright")]);
  const badge = await check("例", "© Example", [{ text: "Beta", backgroundColor: "STAGE_PREVIEW" }, { text: "Confidential" }]);
  expect(badge.map((d) => d.message)).toEqual(["Confidentiality badge in the top right on 2 pages (p1–p2). Keep it for internal use only. Remove it from customer presentations"]);
  expect(await check("例", "© Example", [{ text: "Beta" }])).toEqual([]);
});

test("Google と手元の形が同じでも、両方に共通の配置不良を出す", async () => {
  const p = read("fixtures/lint/cases.json");
  const page = p.slides[9];
  expect(structureDiff(page, page, [960, 540]).filter((f) => f.kind !== "off-page")).toEqual([]); // 画像と形を比べても差はない
  expect((await lint(p)).filter((d) => d.page === 10 && d.layer === "layout").map((d) => d.rule)).toContain("layout/text-overflow");
});

describe("元の JSON の場所と、CLI と viewer の同じデータ", () => {
  test("図形の ID から、ページのファイルと部品の場所を引く", async () => {
    const l = await loadDeck(join(ROOT, "fixtures/samples/deck.json"), OPTS);
    const ds = locate(await lint(presentationOf(l), { copyright: "© Example", warnings: l.deck.warningSources }), l.deck);
    expect(ds.filter((d) => d.page === 17).map((d) => [d.rule, d.where])).toEqual([["ref/no-citation", "bars_max.json.body[0].items[0].value"]]); // 数字を書いた図形から
    const dir = mkdtempSync(join(tmpdir(), "odo_locate_"));
    try {
      writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "見出しの文",
        body: ["**取り込み**<br>1 日 1 回", "取り込み1 日 1 回", "（<br>補足）", "補足<br>、続き", "（ 補足）", "補足 、続き",
          "取り込み ・ 集計", "データ (CSV) を取り込む", "`len(x)` を呼ぶ", "Python (3.12) と SQL", "データ（CSV）を取り込む", "Python (3.12)",
          "`parse(入力)` を呼ぶ", "api.parse(入力) を呼ぶ", "`parse(inner(入力))` を呼ぶ", "(補足)"].map((text) => ({ type: "text", text })) }));
      writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "例", pages: ["p.json"] }));
      const m = await loadDeck(join(dir, "deck.json"), OPTS);
      const es = locate(await lint(presentationOf(m), { copyright: "© Example" }), m.deck);
      // 図形の ID から引く。<br> の前後は別の行なので、和欧の間の空きを見ない
      expect(es.filter((d) => d.rule === "text/ja-latin-space").map((d) => d.where)).toEqual(["p.json.body[1]"]);
      expect(es.filter((d) => d.rule === "text/punct-space").map((d) => d.where)).toEqual(["p.json.body[4]", "p.json.body[5]", "p.json.body[6]"]);
      // 語の直後の括弧（呼び出し）と、和文に接しない括弧は数えない
      expect(es.filter((d) => d.rule === "text/halfwidth-paren").map((d) => [d.where, d.message])).toEqual([
        ["p.json.body[7]", 'Half-width parentheses in Japanese text "データ (CSV) を取り込む". Use full-width parentheses （）'],
        ["p.json.body[9]", 'Half-width parentheses in Japanese text "Python (3.12) と SQL". Use full-width parentheses （）'],
        ["p.json.body[15]", 'Half-width parentheses in Japanese text "(補足)". Use full-width parentheses （）']]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const { scene } = await import("@kumu/slides-core/layout/compile-scene").then((m) => m.compileToSceneDetailed(join(ROOT, "fixtures/samples/deck.json"), { ...OPTS, fs: nodeFs() }));
    const html = toHtml(scene, { fonts: [], diagnostics: ds });
    const data = JSON.parse(/<script type="application\/json" id="kumu-data">([^]*?)<\/script>/u.exec(html)![1]!);
    expect(data.diagnostics).toEqual(JSON.parse(JSON.stringify(ds)));
  });

  test("組むときの警告もページの指摘にする", async () => {
    const ds = await lint({ slides: [] }, { warnings: [{ page: 3, message: "見出しを 20pt に縮めた「長い見出し」", where: "a.json.title" }, { page: 0, message: "全体の警告", where: null }] });
    expect(ds.map((d) => [d.rule, d.page, d.message, d.where])).toEqual([["build/warning", 3, "見出しを 20pt に縮めた「長い見出し」", "a.json.title"], ["build/warning", 0, "全体の警告", undefined]]);
  });
});

test("Google の層: 画面で足したページと要素、直した文字、kumu の使わないレイアウト・プレースホルダー、テーマの目印", async () => {
  const l = await loadDeck(join(ROOT, "fixtures/samples/deck.json"), OPTS);
  const local = presentationOf(l), { hashes: h } = indexPageRequests(l.deck, l.requests);
  const g = JSON.parse(JSON.stringify(local).replaceAll(l.deck.run, "rGOOGLE")); // 前の回に組んだもの（ID の先頭が違い、ページの ID に中身のハッシュが付く）
  g.slides.forEach((s: { objectId: string }, i: number) => { s.objectId += `h${h[l.deck.slides[i]!]}`; });
  const s = g.slides[2], text = s.pageElements.find((e: { shape?: { text?: unknown } }) => e.shape?.text);
  text.shape.text.textElements.find((t: { textRun?: unknown }) => t.textRun).textRun.content = "画面で直した\n";
  s.pageElements.push({ objectId: "g2f1_0_1", shape: { shapeType: "TEXT_BOX", text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: "足した\n" } }] } } });
  s.pageElements.push({ objectId: "rGOOGLE_9999", shape: { shapeType: "TEXT_BOX", placeholder: { type: "TITLE" }, text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: "題\n" } }] } } });
  g.slides.push({ objectId: "g2f1_0_0", pageElements: [], slideProperties: { layoutObjectId: g.layouts[0].objectId } });
  g.layouts.push({ objectId: "Lx", layoutProperties: { displayName: "Title and body" }, pageElements: [{ shape: { placeholder: { type: "TITLE" } } }] });
  g.slides[4].slideProperties.layoutObjectId = "Lx";
  for (const m of g.masters) for (const e of m.pageElements ?? []) delete e.description;
  for (const x of g.layouts) for (const e of x.pageElements ?? []) delete e.description;
  const ds = (await lint(g, { copyright: "© Example", local: { deck: local, hashes: Object.fromEntries(l.deck.slides.map((s) => [s, h[s]!])) } })).filter((d) => d.layer === "google");
  expect(ds.map((d) => [d.rule, d.page])).toEqual([
    ["google/theme-mark", 0], ["google/added-element", 3], ["google/placeholder", 3], ["google/edited-text", 3], ["google/layout", 5], ["google/added-page", 23],
  ]);
  expect(ds[3]!.message).toStartWith('Saved text "画面で直した" differs from JSON');
  expect((await lint(local, { copyright: "© Example" })).some((d) => d.layer === "google")).toBe(false); // 手元のデッキには Google の層をかけない
});

test("表の境界は名目の正方形でなく、列幅と行高で点検する", async () => {
  const table = (objectId: string, width: number, height: number) => ({
    objectId,
    size: { width: { magnitude: 3000000, unit: "EMU" }, height: { magnitude: 3000000, unit: "EMU" } },
    transform: { scaleX: 1, scaleY: 1, translateX: 756, translateY: 144, unit: "PT" },
    table: { tableColumns: [{ columnWidth: { magnitude: width, unit: "PT" } }], tableRows: [{ tableRowProperties: { minRowHeight: { magnitude: height, unit: "PT" } } }] },
  });
  const p = { pageSize: { width: { magnitude: 960, unit: "PT" }, height: { magnitude: 540, unit: "PT" } },
    slides: [{ objectId: "page", pageElements: [table("fit", 144, 72), table("wide", 288, 72), table("tall", 144, 400)] }] };
  expect((await lint(p)).filter((d) => d.rule === "layout/off-page").map((d) => d.objectId)).toEqual(["wide", "tall"]);
});

test("PT の移動と、単位の違うグループの変形を合成して境界を点検する", async () => {
  const rect = (objectId: string, x: number) => ({ objectId,
    size: { width: { magnitude: 72, unit: "PT" }, height: { magnitude: 72, unit: "PT" } },
    transform: { scaleX: 1, scaleY: 1, translateX: x, translateY: 72, unit: "PT" }, shape: { shapeType: "RECTANGLE" } });
  const p = { slides: [{ objectId: "page", pageElements: [rect("inside", 72), rect("outside", 1000),
    { objectId: "group", transform: { scaleX: 2, scaleY: 1, translateX: 900 * 12700, unit: "EMU" }, elementGroup: { children: [rect("child", 10)] } }] }] };
  expect((await lint(p)).filter((d) => d.rule === "layout/off-page").map((d) => d.objectId)).toEqual(["outside", "child"]);
});

test("後のページの部品が増えても、前のページのフッターの手直しを見つける", async () => {
  const build = async (extra: boolean, run: string) => {
    const [, , pages, theme] = deckContext({ theme_name: "navy" }, { fs: nodeFs(), copyright: "© Example", company: "Example" });
    const deck = makeDeck((d) => {
      d.page({ title: "前のページ" });
      const sid = d.page({ title: "後のページ" });
      if (extra) d.text(sid, { x: 1, y: 2, w: 3, h: 1, parts: "追加" });
    }, "lint", { run, theme });
    return { deck, pages, requests: resolveRequests(deck, pages), theme: "navy" };
  };
  const old = await build(false, "old"), current = await build(true, "current");
  const { hashes: oldHashes } = indexPageRequests(old.deck, old.requests);
  const { hashes } = indexPageRequests(current.deck, current.requests);
  expect(oldHashes[old.deck.slides[0]!]).toBe(hashes[current.deck.slides[0]!]);
  const google = presentationOf(old), local = presentationOf(current);
  google.slides.forEach((s: { objectId: string }) => { s.objectId += `h${oldHashes[s.objectId]}`; });
  const footer = google.slides[0].pageElements.find((e: any) => JSON.stringify(e.shape?.text ?? {}).includes("© Example"));
  footer.shape.text.textElements.find((t: any) => t.textRun).textRun.content = "画面で変えた著作権\n";
  const opts = { local: { deck: local, hashes: Object.fromEntries(current.deck.slides.map((s: string) => [s, hashes[s]!])) } };
  const edits = (await lint(google, opts)).filter((d) => d.rule === "google/edited-text");
  expect(edits.map((d) => [d.page, d.objectId])).toEqual([[1, footer.objectId]]);
  // 同じ形が複数あれば、曖昧な対応で別の文字と比べない。
  local.slides[0].pageElements.push({ ...structuredClone(local.slides[0].pageElements.find((e: any) => JSON.stringify(e.shape?.text ?? {}).includes("© Example"))), objectId: "current_9999" });
  expect((await lint(google, opts)).filter((d) => d.rule === "google/edited-text")).toEqual([]);
});

test("楕円の内接する文字領域で行を決め、実際に描く下端のはみ出しを見つける", async () => {
  const ellipse = (objectId: string, alignment: string) => ({ objectId,
    size: { width: { magnitude: 200, unit: "PT" }, height: { magnitude: 80, unit: "PT" } },
    transform: { scaleX: 1, scaleY: 1, translateX: 72, translateY: 144, unit: "PT" },
    shape: { shapeType: "ELLIPSE", shapeProperties: { contentAlignment: alignment, shapeBackgroundFill: { solidFill: { color: { rgbColor: { red: 1 } } } } },
      text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: "あいうえおかきくけこさしすせ\n", style: { fontFamily: "Noto Sans JP", fontSize: { magnitude: 20, unit: "PT" } } } }] } },
  });
  const p = { slides: [{ objectId: "page", pageElements: [ellipse("top", "TOP"), ellipse("middle", "MIDDLE")] }] };
  const svg = renderScenePageToSvg(fromGooglePresentation(p), 0);
  expect((svg.match(/data-kumu-w=/g) ?? []).length).toBe(6);
  const ds = (await lint(p)).filter((d) => d.rule === "layout/text-overflow");
  expect(ds.map((d) => d.objectId)).toEqual(["top"]);
  const rect = ellipse("rectangle", "TOP");
  rect.shape.shapeType = "RECTANGLE";
  expect((await lint({ slides: [{ objectId: "page", pageElements: [rect] }] })).filter((d) => d.rule === "layout/text-overflow")).toEqual([]);
});

test("CLI の Google lint は保存先のテーマ・レイアウトで照合し、並べ替えと全文置換のあとも元の場所を返す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-lint-target-"));
  const print = console.log, printErr = console.error, exitCode = process.exitCode;
  try {
    const file = join(dir, "deck.json");
    await fetchFonts(join(process.env.KUMU_HOME!, "cache/fonts"));
    writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "点検", pages: ["first.json", "second.json"] }));
    for (const [name, title, text] of [["first", "長い見出し".repeat(20), "元の本文"], ["second", "後のページ", "別の本文"]])
      writeFileSync(join(dir, `${name}.json`), JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "page", title, body: [{ type: "text", text }] }));
    for (const theme of ["blue", "navy"] as const) {
      const l = await loadDeck(file, { ...OPTS, themeName: theme, run: "saved" });
      const target = structuredClone(l.pages);
      const blank = target.layouts.find((x: any) => x.layoutProperties.displayName === "Content E - Blank");
      expect(blank).toBeDefined();
      blank!.objectId = "copied_blank";
      const { reqs } = resolveBuild(l.deck, target, [theme, loadTheme(theme, [], nodeFs())!]);
      const { hashes } = indexPageRequests(l.deck, reqs);
      const { hashes: localHashes } = indexPageRequests(l.deck, l.requests);
      expect(hashes[l.deck.slides[0]!]).not.toBe(localHashes[l.deck.slides[0]!]);
      const google = presentationOf({ ...l, pages: target, requests: reqs });
      google.slides.forEach((s: any) => { s.objectId += `h${hashes[s.objectId]}`; });
      const changed = google.slides[0].pageElements.find((e: any) => l.deck.specLocs[e.objectId] === "first.json.body[0]");
      expect(changed).toBeDefined();
      changed.shape.text.textElements.find((t: any) => t.textRun).textRun.content = "要確認 全面的に書き換えた文章\n";
      google.slides.reverse();
      const calls: string[] = [], logs: string[] = [], errs: string[] = [];
      const client = new GoogleClient({
        token: "test",
        fetch: async (url, init) => {
          calls.push(url);
          expect(init.method).toBe("GET");
          return Response.json(google);
        },
      });
      console.log = (s: string) => { logs.push(s); };
      console.error = (...args: unknown[]) => { errs.push(args.join(" ")); };
      await main(["lint", file, "--presentation", "target_deck", "--copyright", "© Example", "--company", "Example"], client);
      console.log = print;
      expect(calls).toEqual(["https://slides.googleapis.com/v1/presentations/target_deck"]);
      const ds: Diagnostic[] = JSON.parse(logs.join("\n")).diagnostics;
      expect(errs).toEqual([]);
      const edits = ds.filter((d) => d.rule === "google/edited-text");
      expect(edits.map((d) => [d.page, d.objectId, d.sourcePage, d.where])).toEqual([[2, changed.objectId, 1, "first.json.body[0]"]]);
      expect(edits[0]!.sourceObjectId).toBeTruthy();
      expect(ds.find((d) => d.rule === "text/tbd" && d.objectId === changed.objectId)?.where).toBe("first.json.body[0]");
      const build = ds.find((d) => d.rule === "build/warning" && d.message.startsWith("Reduced heading to"));
      expect(build).toBeDefined();
      expect([build!.page, build!.sourcePage, build!.where]).toEqual([2, 1, "first.json.title"]);
      for (const page of [1, 2]) {
        logs.length = 0;
        errs.length = 0;
        console.log = (s: string) => { logs.push(s); };
        await main(["lint", file, "--presentation", "target_deck", "--copyright", "© Example", "--company", "Example", "--pages", String(page), "--brief"], client);
        console.log = print;
        expect(logs.join("\n").includes(build!.message)).toBe(page === 2);
        expect(errs.join("\n")).not.toContain("Warning:");
      }
      google.slides.push({ objectId: "added_page", pageElements: [] });
      logs.length = 0;
      console.log = (s: string) => { logs.push(s); };
      await main(["lint", file, "--presentation", "target_deck", "--copyright", "© Example", "--company", "Example", "--pages", "3"], client);
      console.log = print;
      const selected = JSON.parse(logs.join("\n"));
      expect([selected.slides, selected.pages]).toEqual([3, [3]]);
      expect(selected.diagnostics.some((d: Diagnostic) => d.rule === "google/added-page" && d.page === 3)).toBe(true);
      google.slides.pop();
      if (theme === "navy") {
        // apply できない保存先も、読み取りだけの点検は続ける。
        for (const m of google.masters) for (const e of m.pageElements ?? []) delete e.description;
        google.layouts = [];
        for (const marker of [null, "kumu theme=unknown-for-lint"]) {
          google.masters[0].pageElements[0].description = marker;
          logs.length = 0;
          console.log = (s: string) => { logs.push(s); };
          await main(["lint", file, "--presentation", "target_deck", "--copyright", "© Example", "--company", "Example"], client);
          console.log = print;
          const ds: Diagnostic[] = JSON.parse(logs.join("\n")).diagnostics;
          expect(ds.some((d) => d.rule === "google/theme-mark")).toBe(marker === null);
          expect(ds.some((d) => d.rule === "text/tbd")).toBe(true);
          expect(ds.find((d) => d.rule === "text/tbd")?.where).toBeUndefined();
        }
      }
    }
  } finally {
    console.log = print;
    console.error = printErr;
    process.exitCode = exitCode;
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

test("保存先の複製には各ページの組版警告を出し、対応先のない警告は出典を保ってデッキ全体に出す", async () => {
  const local = { deck: { slides: [{ objectId: "first", pageElements: [] }] }, hashes: { first: "0123456789abcdef" } };
  const warnings = [{ page: 1, message: "元ページの警告", where: null }, { page: 0, message: "デッキ全体の警告", where: null }];
  const google = { slides: [{ objectId: "a_h0123456789abcdef", pageElements: [] }, { objectId: "b_h0123456789abcdef", pageElements: [] }] };
  const builds = async (p: typeof google) => (await lint(p, { local, warnings })).filter((d) => d.rule === "build/warning");
  expect((await builds(google)).map((d) => [d.page, d.sourcePage])).toEqual([[1, 1], [2, 1], [0, undefined]]);
  expect((await builds({ slides: [] })).map((d) => [d.page, d.sourcePage])).toEqual([[0, 1], [0, undefined]]);
  expect((await lint(local.deck, { warnings })).filter((d) => d.rule === "build/warning").map((d) => [d.page, d.sourcePage])).toEqual([[1, undefined], [0, undefined]]);
});

test("同じ中身でもファイル名キーで元ページを区別し、一意でなければ元の場所を推測しない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-lint-identity-"));
  try {
    const file = join(dir, "deck.json");
    writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "点検", pages: ["first.json", "second.json"] }));
    for (const name of ["first", "second"])
      writeFileSync(join(dir, `${name}.json`), JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "blank", footer: false, body: [{ type: "text", text: "同じ本文" }] }));
    const l = await loadDeck(file, { ...OPTS, run: "same" }), local = presentationOf(l);
    const { hashes } = indexPageRequests(l.deck, l.requests);
    const [first, second] = l.deck.slides as [string, string];
    expect(hashes[first]).toBe(hashes[second]);
    const opts = { local: { deck: local, hashes: Object.fromEntries(l.deck.slides.map((s) => [s, hashes[s]!])), pageNames: l.deck.pageNames } };
    for (const hash of [hashes[first]]) {
      const g = structuredClone(local);
      const changed = g.slides[0].pageElements.find((e: any) => l.deck.specLocs[e.objectId] === "first.json.body[0]");
      changed.shape.text.textElements.find((t: any) => t.textRun).textRun.content = "要確認 全面置換\n";
      g.slides.forEach((s: any, i: number) => { s.objectId += `k${pageKey(i ? "second" : "first")}h${hash}`; });
      g.slides.reverse();
      const run = () => lint(g, opts).then((ds) => locate(ds, l.deck));
      const ds = await run();
      expect(ds.filter((d) => d.rule === "google/edited-text").map((d) => [d.page, d.sourcePage, d.where])).toEqual([[2, 1, "first.json.body[0]"]]);
      expect(ds.find((d) => d.rule === "text/tbd" && d.objectId === changed.objectId)?.where).toBe("first.json.body[0]");
      const { pageNames, ...withoutNames } = opts.local;
      const ambiguous = locate(await lint(g, { local: withoutNames }), l.deck);
      expect(ambiguous.some((d) => d.rule === "google/edited-text")).toBe(false);
      expect(ambiguous.find((d) => d.rule === "text/tbd")?.where).toBeUndefined();
      for (const key of ["", `k${pageKey("unknown")}`]) {
        g.slides.forEach((s: any) => { s.objectId = s.objectId.replace(/(?:k[0-9a-f]{8})?h[0-9a-f]{16}$/, `${key}h${hash}`); });
        // 同じ run の図形 ID でも、曖昧なページの出典として流用しない。
        const ds = await run(), tbd = ds.find((d) => d.rule === "text/tbd" && d.objectId === changed.objectId)!;
        expect(tbd).toBeDefined();
        expect([tbd.sourcePage, tbd.sourceObjectId, tbd.where]).toEqual([0, undefined, undefined]);
        expect(ds.some((d) => d.rule === "google/edited-text")).toBe(false);
      }
      // キーのない旧形式も、ハッシュの候補が 1 枚だけなら引ける。
      opts.local.deck = { ...local, slides: [local.slides[0]] };
      g.slides[1].objectId = `${first}h${hash}`;
      expect((await run()).find((d) => d.rule === "google/edited-text")?.where).toBe("first.json.body[0]");
      g.slides[1].objectId = `${first}k${pageKey("unknown")}h${hash}`;
      expect((await run()).some((d) => d.rule === "google/edited-text")).toBe(false);
      // 任意のメタデータの省略は矛盾でない。渡した空・部分マップは照合条件になる。
      const { pageNames: names, ...uniqueWithoutNames } = opts.local;
      const unique = locate(await lint(g, { local: uniqueWithoutNames }), l.deck);
      expect(unique.filter((d) => d.rule === "google/edited-text").map((d) => [d.page, d.where])).toEqual([[2, "first.json.body[0]"]]);
      expect(unique.find((d) => d.rule === "text/tbd")?.where).toBe("first.json.body[0]");
      g.slides[1].objectId = `${first}k${pageKey("first")}h${hash}`;
      for (const pageNames of [{}, { second }] as Record<string, string>[])
        expect((await lint(g, { local: { ...opts.local, pageNames } })).some((d) => d.rule === "google/edited-text")).toBe(false);
      opts.local.deck = local;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI の lint --pages は全ページを点検して出すものだけを絞り、--brief は 1 件 1 行で出す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-lint-pages-"));
  const print = console.log, printErr = console.error, exitCode = process.exitCode;
  const run = async (...args: string[]) => {
    const logs: string[] = [], errs: string[] = [];
    console.log = (s: string) => { logs.push(s); };
    console.error = (...args: unknown[]) => { errs.push(args.join(" ")); };
    process.exitCode = 0;
    try { await main(["lint", file, "--copyright", "© Example Confidential", ...args]); } finally { console.log = print; console.error = printErr; }
    return { out: logs.join("\n"), err: errs.join("\n"), code: process.exitCode };
  };
  const file = join(dir, "deck.json");
  try {
    await fetchFonts(join(process.env.KUMU_HOME!, "cache/fonts"));
    writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "点検", pages: ["a.json", "b.json", "c.json"] }));
    for (const [name, title] of [["a", "長い見出し".repeat(20) + "。"], ["b", "直したページ"], ["c", "もう一つの見出し。"]])
      writeFileSync(join(dir, `${name}.json`), JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "page", title, body: [{ type: "text", text: "本文" }] }));
    const all = await run();
    const ds: Diagnostic[] = JSON.parse(all.out).diagnostics;
    expect(ds.filter((d) => d.rule === "structure/head-period").map((d) => d.page)).toEqual([1, 3]);
    expect(JSON.parse(all.out).pages).toBeUndefined();
    expect(all.code).toBe(1);
    expect(all.err).toBe("");
    expect(ds.some((d) => d.rule === "build/warning" && d.page === 1)).toBe(true);

    const two = await run("--pages", "2");
    const shown: Diagnostic[] = JSON.parse(two.out).diagnostics;
    expect(JSON.parse(two.out).pages).toEqual([2]);
    expect(shown).toEqual(ds.filter((d) => d.page === 0 || d.page === 2));
    expect(shown.some((d) => d.page === 0)).toBe(true); // デッキ全体の指摘（フッターの社外秘）は絞っても出す
    expect(two.err).toBe("2 errors on other pages (p1, p3). Omit --pages to see them.");
    expect(two.code).toBe(0);

    const one = await run("--pages", "1", "--brief");
    expect(one.code).toBe(1);
    expect(one.err).toBe("1 error on other pages (p3). Omit --pages to see them.");
    const lines = one.out.split("\n");
    expect(lines.map((s) => s.split(/ {2,}/)[0])).toEqual([...ds.filter((d) => d.page === 0).map(() => "deck"), ...ds.filter((d) => d.page === 1).map(() => "p1")]);
    const p1 = lines.filter((s) => s.startsWith("p1"));
    expect(p1[0]!.split(/ +/).slice(0, 3)).toEqual(["p1", "error", "structure/head-period"]);
    expect(p1[0]).toContain("a.json.title");
    expect(new Set(lines.map((s) => s.indexOf(s.split(/ {2,}/)[4]!))).size).toBe(1); // where のない指摘も - で列をそろえる

    await expect(run("--pages", "4")).rejects.toThrow("--pages 4: the deck has 3 pages");
  } finally {
    process.exitCode = exitCode;
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

test("出典と事実の 6 規則は同じ fixtures から再現できる", async () => {
  const l = await loadDeck(join(ROOT, "fixtures/lint/reference-deck.json"), OPTS);
  const rules: RuleId[] = ["ref/nonpublic-source", "ref/unbacked-number", "ref/weak-source", "ref/unverified-fact", "ref/sourceless-fact", "ref/stale-source"]; // F3 は verifiedAt があり、F1・F2 は未照合
  const ds = await lint(presentationOf(l), { external: true, referenceMeta: l.deck.referenceMeta, today: "2026-10-16" });
  const got = ds.filter((d) => rules.includes(d.rule)).map(({ rule, severity, page, message }) => ({ rule, severity, page, message }));
  expect(got.map((d) => d.rule).sort()).toEqual(rules.sort());
  matchFx("lint/expected/references.json", got);
});

describe("スライド向け slop 検出ルール（最終行孤立・中ほどの空き・強調過多・単調連続・結論バンド・文字数）", () => {
  const check = async (pages: Record<string, unknown>[], extra: Parameters<typeof lint>[1] = {}) => {
    const l = await loadDeck(pages, { ...OPTS, logWarnings: false });
    const p = presentationOf(l);
    const ds = locate(await lint(p, { copyright: "© Example", warnings: l.deck.warningSources, codeIds: l.deck.codeIds, pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs, specLocs: l.deck.specLocs,
      textSource: { deck: p, paragraphs: l.deck.textSources }, ...extra }), l.deck);
    return ds;
  };

  test("layout/orphan-line: 折り返した最終行が 1〜2 字の図形と表セルを検出し、意図的な <br> と二重警告を避ける", async () => {
    // 18pt 相当の狭い枠で 12 文字＋2 文字に折り返す段落（<br> による短い 2 行目は対象外）
    const p = {
      slides: [{
        objectId: "s1",
        pageElements: [
          {
            objectId: "orphan_box",
            size: { width: { magnitude: 160, unit: "PT" }, height: { magnitude: 80, unit: "PT" } },
            transform: { scaleX: 1, scaleY: 1, translateX: 72, translateY: 144, unit: "PT" },
            shape: {
              shapeType: "TEXT_BOX",
              text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: "ああああああああああいい\n", style: { fontFamily: "Noto Sans JP", fontSize: { magnitude: 14, unit: "PT" } } } }] },
            },
          },
          {
            objectId: "manual_br",
            size: { width: { magnitude: 300, unit: "PT" }, height: { magnitude: 80, unit: "PT" } },
            transform: { scaleX: 1, scaleY: 1, translateX: 72, translateY: 240, unit: "PT" },
            shape: {
              shapeType: "TEXT_BOX",
              text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: "見出し\v完了\n", style: { fontFamily: "Noto Sans JP", fontSize: { magnitude: 14, unit: "PT" } } } }] },
            },
          },
          {
            objectId: "manual_full_br",
            size: { width: { magnitude: 160, unit: "PT" }, height: { magnitude: 80, unit: "PT" } },
            transform: { scaleX: 1, scaleY: 1, translateX: 72, translateY: 320, unit: "PT" },
            shape: {
              shapeType: "TEXT_BOX",
              text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: "ああああああああああ\vいい\n", style: { fontFamily: "Noto Sans JP", fontSize: { magnitude: 14, unit: "PT" } } } }] },
            },
          },
          {
            objectId: "orphan_table",
            size: { width: { magnitude: 160, unit: "PT" }, height: { magnitude: 80, unit: "PT" } },
            transform: { scaleX: 1, scaleY: 1, translateX: 300, translateY: 144, unit: "PT" },
            table: {
              columns: 1,
              tableColumns: [{ columnWidth: { magnitude: 160, unit: "PT" } }],
              tableRows: [{
                tableCells: [{
                  location: { rowIndex: 0, columnIndex: 0 },
                  text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: "ああああああああああうう\n", style: { fontFamily: "Noto Sans JP", fontSize: { magnitude: 14, unit: "PT" } } } }] },
                }],
              }],
            },
          },
        ],
      }],
    };
    const ds = await lint(p, {
      specLocs: { orphan_box: "p1.body[0]" },
      warnings: [{ page: 1, message: 'Last wrapped line may contain only one or two characters: "ああああああああああいい" (2 lines. Rephrase or use <br> to set line breaks.)', where: "p1.body[0]" }],
    });
    const orphans = ds.filter((d) => d.rule === "layout/orphan-line");
    expect(orphans.map((d) => [d.objectId, d.estimate])).toEqual([["orphan_box", true], ["orphan_table", true]]);
    expect(orphans[0]!.message).toContain('last line: "いい"');
    expect(orphans[1]!.message).toContain("Table row 1, column 1");
    expect(ds.filter((d) => d.rule === "build/warning")).toEqual([]);
  });

  test("layout/mid-gap: 本文の中ほどの大きな空きを検出し、valign: middle や takeaway 削除で解消する", async () => {
    const gapPage = {
      type: "page", title: "中ほどが空く例",
      body: [{ type: "row", items: [{ type: "card", title: "A", text: "短い説明" }, { type: "card", title: "B", text: "短い説明" }] }],
      takeaway: "結論の帯",
    };
    expect((await check([gapPage])).filter((d) => d.rule === "layout/mid-gap")).toHaveLength(1);
    const noTakeaway = { type: "page", title: "空きがない例", body: gapPage.body };
    expect((await check([noTakeaway])).filter((d) => d.rule === "layout/mid-gap")).toEqual([]);
    const centered = {
      type: "page", title: "中央寄せの例",
      body: [{ type: "row", valign: "middle", items: [{ type: "card", title: "A", text: "短い説明" }, { type: "card", title: "B", text: "短い説明" }] }],
    };
    expect((await check([centered])).filter((d) => d.rule === "layout/mid-gap")).toEqual([]);
  });

  test("layout/orphan-line: 元段落の改行位置を CLI と HTML で照合し、手動改行では出さない", async () => {
    const make = async (text: string, w: number) => {
      const l = await loadDeck([{ type: "page", title: "改行", body: [{ type: "frame", h: 2,
        items: [{ type: "text", x: 0, y: 0, w, h: 1, fontSize: 14, text }] }] }], { ...OPTS, logWarnings: false });
      breakLines(l, []);
      return l;
    };
    const auto = await make("ああああああああ", 1.5);
    const p = presentationOf(auto);
    const options = { warnings: auto.deck.warningSources, specLocs: auto.deck.specLocs, textSource: { deck: p, paragraphs: auto.deck.textSources } };
    const ds = await lint(p, options);
    expect(ds.filter((d) => d.rule === "layout/orphan-line")).toHaveLength(1);
    expect(ds.filter((d) => d.rule === "build/warning")).toEqual([]);
    expect(((await sceneDiagnostics(auto, [], "© Example")).diagnostics).filter((d) => d.rule === "layout/orphan-line")).toHaveLength(1);
    const manual = await make("ああああああああああ<br>いい", 2.22);
    const mp = presentationOf(manual);
    expect((await lint(mp, { warnings: manual.deck.warningSources, textSource: { deck: mp, paragraphs: manual.deck.textSources } })).filter((d) => d.rule === "layout/orphan-line")).toEqual([]);
  });

  test("layout/orphan-line: 実測書体で表の自動改行を復元し、手動改行と段落を尊重する", async () => {
    const fonts = await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP", "Cascadia Mono"]);
    const metrics = fontMetrics(fonts);
    for (const [text, tail] of [["あ".repeat(7), "あ"], ["あ".repeat(8), "ああ"],
      ["あ".repeat(6) + "<br>ああ", null], ["あ".repeat(6) + "\nああ", null]] as const) {
      const l = await loadDeck([{ type: "page", title: "表の改行", body: [
        { type: "table", w: 1.5, fontSize: 14, headerRows: 0, rows: [[text]] },
      ] }], { ...OPTS, logWarnings: false });
      breakLines(l, metrics);
      const p = presentationOf(l);
      const table = p.slides[0].pageElements.find((e: any) => e.table).table;
      const content = table.tableRows[0].tableCells[0].text.textElements.map((e: any) => e.textRun?.content ?? "").join("");
      expect(content).toContain(tail === null && text.includes("\n") ? "\n" : "\v");
      const ds = await lint(p, { metrics, warnings: l.deck.warningSources, textSource: { deck: p, paragraphs: l.deck.textSources } });
      const htmlDs = (await sceneDiagnostics(l, metrics, "© Example")).diagnostics;
      for (const diagnostics of [ds, htmlDs]) {
        const orphans = diagnostics.filter((d) => d.rule === "layout/orphan-line");
        expect(orphans).toHaveLength(tail === null ? 0 : 1);
        if (tail) expect(orphans[0]!.message).toContain(`last line: "${tail}"`);
      }
    }
  });

  test("layout/orphan-line: Google の文字・書式・幅が変わった要素だけ元段落の利用を止める", async () => {
    const l = await loadDeck([{ type: "page", title: "編集後の改行", body: [{ type: "frame", h: 3, items: [
      { type: "text", x: 0, y: 0, w: 1.5, h: 1, fontSize: 14, text: "あ".repeat(8) },
      { type: "text", x: 2, y: 0, w: 1.5, h: 1, fontSize: 14, text: "い".repeat(8) },
      { type: "table", x: 0, y: 1.2, w: 1.5, fontSize: 14, headerRows: 0, rows: [["う".repeat(8)], ["え".repeat(8)]] },
    ] }] }], { ...OPTS, logWarnings: false });
    breakLines(l, []);
    const p = presentationOf(l), { hashes } = indexPageRequests(l.deck, l.requests);
    const options = { warnings: l.deck.warningSources, local: { deck: p, hashes }, textSource: { deck: p, paragraphs: l.deck.textSources } };
    const remote = () => {
      const g = JSON.parse(JSON.stringify(p).replaceAll(l.deck.run, "remote"));
      g.slides[0].objectId += `h${hashes[l.deck.slides[0]!]}`;
      return g;
    };
    const target = (g: any) => g.slides[0].pageElements.find((e: any) => e.shape?.text?.textElements.some((t: any) => t.textRun?.content.includes("あ")));
    expect((await lint(remote(), options)).filter((d) => d.rule === "layout/orphan-line")).toHaveLength(4);
    for (const edit of [
      (e: any) => { e.shape.text.textElements = [{ paragraphMarker: {} }, { textRun: { content: "短い\n", style: { fontFamily: "Noto Sans JP", fontSize: { magnitude: 14, unit: "PT" } } } }]; },
      (e: any) => { e.shape.text.textElements.forEach((t: any) => { if (t.textRun) t.textRun.style.fontSize = { magnitude: 10, unit: "PT" }; }); },
      (e: any) => { e.size.width.magnitude *= 2; },
    ]) {
      const g = remote(), e = target(g);
      edit(e);
      const ds = await lint(g, options), orphans = ds.filter((d) => d.rule === "layout/orphan-line");
      expect(orphans).toHaveLength(3);
      expect(orphans.some((d) => d.objectId === e.objectId)).toBe(false);
      expect(ds.some((d) => d.rule === "build/warning" && d.message.includes("ああああああああ") && d.sourcePage === 1)).toBe(true);
      if (e.shape.text.textElements.some((t: any) => t.textRun?.content === "短い\n"))
        expect(ds.some((d) => d.rule === "google/edited-text" && d.objectId === e.objectId)).toBe(true);
    }
    const g = remote(), e = target(g);
    e.shape.text.textElements = e.shape.text.textElements.flatMap((t: any) => t.textRun
      ? [...t.textRun.content].map((c: string) => ({ textRun: { content: c, style: { ...t.textRun.style, bold: !!t.textRun.style.bold } } })) : [t]);
    expect((await lint(g, options)).filter((d) => d.rule === "layout/orphan-line")).toHaveLength(4);
    const editedCell = g.slides[0].pageElements.find((e: any) => e.table).table.tableRows[0].tableCells[0];
    editedCell.text.textElements = [{ paragraphMarker: {} }, { textRun: { content: "短い\n", style: { fontSize: { magnitude: 14, unit: "PT" } } } }];
    expect((await lint(g, options)).filter((d) => d.rule === "layout/orphan-line")).toHaveLength(3);
  });

  test("layout/orphan-line: 文節改行を保った出力の最終行を調べ、元段落を組み直さない", async () => {
    const fonts = await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP", "Cascadia Mono"]);
    const metrics = fontMetrics(fonts), text = "この施策について、次回までに確認してください。";
    for (const table of [false, true]) {
      const item = table ? { type: "table", w: 1.5, fontSize: 14, headerRows: 0, rows: [[text]] }
        : { type: "frame", h: 2, items: [{ type: "text", x: 0, y: 0, w: 1.5, h: 1, fontSize: 14, text }] };
      const l = await loadDeck([{ type: "page", title: "文節の改行", body: [item] }], { ...OPTS, logWarnings: false });
      breakLines(l, metrics);
      const p = presentationOf(l);
      const e = p.slides[0].pageElements.find((e: any) => table ? e.table : e.shape?.text?.textElements.some((t: any) => t.textRun?.content.includes("この施策")));
      const encoded = table ? e.table.tableRows[0].tableCells[0].text : e.shape.text;
      const lines = encoded.textElements.map((t: any) => t.textRun?.content ?? "").join("").trimEnd().split(/[\v\n]/);
      expect(lines.at(-1)).toBe(table ? "い。" : "してください。");
      const rendered = resolveTextLayout(l.deck.scene, new Faces(metrics)).pages[0]!.nodes
        .flatMap((n) => n.kind === "text" ? [n.lines] : n.kind === "table" ? n.cells.map((c) => c.lines) : [])
        .find((lines) => lines[0]?.pieces.map((p) => p.text).join("").startsWith("この施策"));
      expect(rendered?.at(-1)?.pieces.map((p) => p.text).join("")).toBe(lines.at(-1));
      const diagnostics = await lint(p, { metrics, warnings: l.deck.warningSources, specLocs: l.deck.specLocs,
        textSource: { deck: p, paragraphs: l.deck.textSources } });
      for (const ds of [diagnostics, (await sceneDiagnostics(l, metrics, "© Example")).diagnostics]) {
        const orphans = ds.filter((d) => d.rule === "layout/orphan-line");
        expect(orphans).toHaveLength(table ? 1 : 0);
        if (table) expect(orphans[0]!.message).toContain(`last line: "${lines.at(-1)}"`);
      }
    }
  });

  test("layout/orphan-line: 同文の箱を片方だけ編集しても、別の出典の組版警告を消さない", async () => {
    const text = "あ".repeat(8);
    const l = await loadDeck([{ type: "page", title: "同文の箱", body: [{ type: "frame", h: 2, items: [
      { type: "text", x: 0, y: 0, w: 1.5, h: 1, fontSize: 14, text },
      { type: "text", x: 2, y: 0, w: 1.5, h: 1, fontSize: 14, text },
    ] }] }], { ...OPTS, logWarnings: false });
    breakLines(l, []);
    const p = presentationOf(l), { hashes } = indexPageRequests(l.deck, l.requests);
    const g = JSON.parse(JSON.stringify(p).replaceAll(l.deck.run, "remote"));
    g.slides[0].objectId += `h${hashes[l.deck.slides[0]!]}`;
    const e = g.slides[0].pageElements.find((e: any) => e.shape?.text?.textElements.some((t: any) => t.textRun?.content.includes("あ")));
    e.shape.text.textElements[1].textRun.content = "短い\n";
    const options = { warnings: l.deck.warningSources, specLocs: l.deck.specLocs, local: { deck: p, hashes }, textSource: { deck: p, paragraphs: l.deck.textSources } };
    const ds = await lint(g, options);
    expect(ds.filter((d) => d.rule === "layout/orphan-line")).toHaveLength(1);
    const build = ds.filter((d) => d.rule === "build/warning");
    expect(build).toHaveLength(1);
    expect(build[0]!.where).toBe(l.deck.warningSources[0]!.where!);
    expect(build[0]!.sourcePage).toBe(1);
    expect(ds.some((d) => d.rule === "google/edited-text" && d.objectId === e.objectId)).toBe(true);
    expect((await lint(g, { ...options, specLocs: undefined })).filter((d) => d.rule === "build/warning")).toHaveLength(2);
    const shared = Object.fromEntries(Object.keys(l.deck.specLocs).map((id) => [id, "shared"]));
    const warnings = l.deck.warningSources.map((w) => ({ ...w, where: "shared" }));
    expect((await lint(g, { ...options, specLocs: shared, warnings })).filter((d) => d.rule === "build/warning")).toHaveLength(2);
  });

  test("layout/orphan-line: 英単語内の自動改行で空白を足さず、組版警告とまとめる", async () => {
    const fonts = await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP", "Cascadia Mono"]);
    const metrics = fontMetrics(fonts);
    const l = await loadDeck([{ type: "page", title: "英単語の改行", body: [{ type: "frame", h: 2, items: [
      { type: "text", x: 0, y: 0, w: 1.3, h: 1, fontSize: 14, text: "ABCDEFGHIJKLM" },
    ] }] }], { ...OPTS, logWarnings: false });
    breakLines(l, metrics);
    const p = presentationOf(l);
    const shape = p.slides[0].pageElements.find((e: any) => e.shape?.text?.textElements.some((t: any) => t.textRun?.content.includes("ABC"))).shape;
    expect(shape.text.textElements.map((t: any) => t.textRun?.content ?? "").join("")).toBe("ABCDEFGHIJK\vLM\n");
    expect(l.deck.warningSources.some((w) => w.message.includes("ABCDEFGHIJKLM"))).toBe(true);
    const ds = await lint(p, { metrics, warnings: l.deck.warningSources, specLocs: l.deck.specLocs,
      textSource: { deck: p, paragraphs: l.deck.textSources } });
    for (const diagnostics of [ds, (await sceneDiagnostics(l, metrics, "© Example")).diagnostics]) {
      expect(diagnostics.filter((d) => d.rule === "layout/orphan-line")).toHaveLength(1);
      expect(diagnostics.some((d) => d.rule === "layout/orphan-line" && d.message.includes('last line: "LM"'))).toBe(true);
      expect(diagnostics.filter((d) => d.rule === "build/warning")).toEqual([]);
    }
  });

  test("layout/accent-overuse: 強調色 4 か所以上を検出し、連番の num や 2〜3 か所では出さない", async () => {
    const overuse = {
      type: "page", title: "強調の多すぎる例",
      body: [{
        type: "text",
        text: "<mark>強調 1</mark> の文と <mark>強調 2</mark> の文。\n<mark>強調 3</mark> の文と <mark>強調 4</mark> の文。",
      }],
    };
    expect((await check([overuse])).filter((d) => d.rule === "layout/accent-overuse")).toHaveLength(1);
    const okMarks = {
      type: "page", title: "強調を絞った例",
      body: [{ type: "text", text: "<mark>強調 1</mark> の文と <mark>強調 2</mark> の文。" }],
    };
    expect((await check([okMarks])).filter((d) => d.rule === "layout/accent-overuse")).toEqual([]);
    const numberedList = {
      type: "page", title: "連番のリスト",
      body: [{
        type: "list",
        items: [1, 2, 3, 4, 5].map((n) => ({ title: `手順 ${n}`, text: `説明 ${n}` })),
      }],
    };
    expect((await check([numberedList])).filter((d) => d.rule === "layout/accent-overuse")).toEqual([]);
  });

  test("layout/monotone-pages: 同一カード構成の 3 枚連続とテキストの 4 枚連続を検出し、扉や別構成で区切る", async () => {
    const cards3 = (n: number) => ({
      type: "page", title: `カード ${n}`,
      body: [{ type: "row", items: [1, 2, 3].map((k) => ({ type: "card", title: `項目 ${k}`, text: "短い説明" })) }],
    });
    const stat3 = {
      type: "page", title: "数字のページ",
      body: [{ type: "row", items: [1, 2, 3].map((k) => ({ type: "stat", value: `${k}0`, unit: "件", caption: `指標 ${k}` })) }],
      citation: "[Example](https://example.com)",
    };
    const cover = { type: "cover", kicker: "見本", title: "表紙" };
    const divider = { type: "divider", num: "01", title: "章の扉" };
    const textPage = (n: number) => ({ type: "page", title: `本文 ${n}`, body: [{ type: "text", text: `説明の文 ${n}` }] });

    expect((await check([cover, cards3(1), cards3(2), cards3(3)])).filter((d) => d.rule === "layout/monotone-pages")).toHaveLength(1);
    expect((await check([cover, cards3(1), cards3(2), divider, cards3(3)])).filter((d) => d.rule === "layout/monotone-pages")).toEqual([]);
    expect((await check([cover, cards3(1), stat3, cards3(2)])).filter((d) => d.rule === "layout/monotone-pages")).toEqual([]);
    expect((await check([cover, textPage(1), textPage(2), textPage(3)])).filter((d) => d.rule === "layout/monotone-pages")).toEqual([]);
    expect((await check([cover, textPage(1), textPage(2), textPage(3), textPage(4)])).filter((d) => d.rule === "layout/monotone-pages")).toHaveLength(1);
  });

  test("layout/monotone-pages: 番号・アイコンのリストや箇条書きと本文だけの構成を区別する", async () => {
    const plain = { type: "page", title: "本文", body: [{ type: "text", text: "説明の文" }] };
    const lists = [
      { type: "list", items: ["項目一", "項目二", "項目三"] },
      { type: "list", icon: "lucide:check", items: ["項目一", "項目二", "項目三"] },
      { type: "list", items: ["項目一", "項目二", "項目三"].map((text) => ({ image: "fixtures/assets/gcp/bigquery.png", text })) },
      { type: "text", text: "- 項目一\n- 項目二\n- 項目三" },
    ];
    for (const body of lists) {
      const list = { type: "page", title: "項目", body: [body] };
      expect((await check([plain, list, plain, list])).filter((d) => d.rule === "layout/monotone-pages")).toEqual([]);
      expect((await check([list, list, list, list])).filter((d) => d.rule === "layout/monotone-pages")).toHaveLength(1);
    }
  });

  test("layout/monotone-pages: 小さいコード枠・画像・塗りの箱も本文だけの構成と区別する", async () => {
    const plain = { type: "page", title: "本文", body: [{ type: "text", text: "説明の文" }] };
    const bodies = [
      [{ type: "code", code: "const value = 1;" }],
      [{ type: "image", src: "fixtures/assets/gcp/bigquery.png", w: 1, h: 1 }, ...plain.body],
      [{ type: "box", h: 0.3, backgroundColor: "PANEL" }, ...plain.body],
    ];
    for (const body of bodies) {
      const decorated = { type: "page", title: "部品のある本文", body };
      expect((await check([plain, decorated, plain, decorated])).filter((d) => d.rule === "layout/monotone-pages")).toEqual([]);
      expect((await check([decorated, decorated, decorated, decorated])).filter((d) => d.rule === "layout/monotone-pages")).toHaveLength(1);
    }
  });

  test("layout/monotone-pages: 同じ要素数でも横並びと縦積みを区別し、未知の図形で連続を切る", async () => {
    const text = { type: "text", text: "説明の文" };
    const row = { type: "page", title: "横並び", body: [{ type: "row", items: [text, text] }] };
    const stack = { type: "page", title: "縦積み", body: [text, text] };
    expect((await check([row, stack, row, stack])).filter((d) => d.rule === "layout/monotone-pages")).toEqual([]);
    expect((await check([row, row, row, row])).filter((d) => d.rule === "layout/monotone-pages")).toHaveLength(1);
    expect((await check([stack, stack, stack, stack])).filter((d) => d.rule === "layout/monotone-pages")).toHaveLength(1);
    const l = await loadDeck([row, row, row, row], { ...OPTS, logWarnings: false });
    const p = presentationOf(l);
    p.slides[2].pageElements.push({ objectId: "unknown", size: { width: { magnitude: 72, unit: "PT" }, height: { magnitude: 72, unit: "PT" } },
      transform: { scaleX: 1, scaleY: 1, translateX: 72, translateY: 144, unit: "PT" }, video: {} });
    expect((await lint(p)).filter((d) => d.rule === "layout/monotone-pages")).toEqual([]);
  });

  test("structure/takeaway-repeat と structure/takeaway-overuse: 言い直しと多すぎを検出する", async () => {
    const cover = { type: "cover", kicker: "見本", title: "表紙" };
    const repeat = {
      type: "page", title: "夜間の処理時間を 3 分の 1 に短縮した",
      body: [{ type: "text", text: "詳細の説明" }],
      takeaway: "夜間の処理時間は 3 分の 1 に短縮できた",
    };
    const distinct = {
      type: "page", title: "印のあるカードを並べる",
      body: [{ type: "text", text: "詳細の説明" }],
      takeaway: "印のあるカードは、見出しと本文を印の横にそろえる",
    };
    const dsRepeat = await check([cover, repeat, distinct]);
    const reps = dsRepeat.filter((d) => d.rule === "structure/takeaway-repeat");
    expect(reps.map((d) => d.page)).toEqual([2]);
    expect(reps[0]!.where).toContain(".takeaway");

    const mkBody = (n: number, withTakeaway: boolean) => ({
      type: "page", title: `論点 ${n}`,
      body: [{ type: "text", text: `中身 ${n}` }],
      ...(withTakeaway ? { takeaway: `別の角度から見た結論 ${n}` } : {}),
    });
    const many = [cover, ...[1, 2, 3, 4, 5].map((n) => mkBody(n, true)), mkBody(6, false)];
    expect((await check(many)).filter((d) => d.rule === "structure/takeaway-overuse")).toHaveLength(1);
    const moderate = [cover, ...[1, 2, 3, 4].map((n) => mkBody(n, true)), mkBody(5, false), mkBody(6, false)];
    expect((await check(moderate)).filter((d) => d.rule === "structure/takeaway-overuse")).toEqual([]);
  });

  test("結論バンドは元の部品で識別し、本文下部の INVERSE カードや出典不明の帯と取り違えない", async () => {
    const title = "詳細をまとめた結論";
    const card = { type: "page", title, body: [{ type: "frame", h: 5,
      items: [{ type: "card", x: 0, y: 3.8, w: 12, h: 1, title, text: "詳細の説明", backgroundColor: "INVERSE" }] }] };
    const pages = [card, card, card, card, card, card];
    const l = await loadDeck(pages, { ...OPTS, logWarnings: false });
    const p = presentationOf(l);
    const takeaway = (ds: Diagnostic[]) => ds.filter((d) => d.rule.startsWith("structure/takeaway-"));
    expect(takeaway(await lint(p, { specLocs: l.deck.specLocs }))).toEqual([]);
    expect(takeaway(await lint(p))).toEqual([]);
    expect((await lint(p, { specLocs: l.deck.specLocs })).some((d) => d.rule === "layout/monotone-pages")).toBe(true);
    const band = await loadDeck([{ type: "page", title, takeaway: title }], { ...OPTS, logWarnings: false });
    const local = presentationOf(band);
    expect(takeaway(await lint(local))).toEqual([]);
    expect(takeaway(await lint(local, { specLocs: band.deck.specLocs }))).toHaveLength(1);
    expect(((await sceneDiagnostics(band, [], "© Example")).diagnostics).some((d) => d.rule === "structure/takeaway-repeat")).toBe(true);
    const { hashes } = indexPageRequests(band.deck, band.requests);
    const google = JSON.parse(JSON.stringify(local).replaceAll(band.deck.run, "remote"));
    google.slides[0].objectId += `h${hashes[band.deck.slides[0]!]}`;
    const options = { specLocs: band.deck.specLocs, local: { deck: local, hashes } };
    expect(takeaway(await lint(google, options))).toHaveLength(1);
    google.slides[0].objectId = "unmatched";
    expect(takeaway(await lint(google, options))).toEqual([]);
  });

  test("structure/kicker-overuse: 本文の半分を超えるキッカーを出し、章の名前・番号違いの連番・Appendix は数えない", async () => {
    const cover = { type: "cover", kicker: "見本", title: "表紙" };
    const pages = (kickers: (string | null)[]) => [cover, ...kickers.map((k, n) => ({ type: "page", title: `論点 ${n + 1}`, ...(k ? { kicker: k } : {}), body: [{ type: "text", text: `中身 ${n + 1}` }] }))];
    const hits = async (ps: Record<string, unknown>[]) => (await check(ps)).filter((d) => d.rule === "structure/kicker-overuse");
    const many = await hits(pages(["背景", "取り決め", "各自がすること", "進め方", "比べる数字"]));
    expect(many.map((d) => d.page)).toEqual([0]);
    expect(many[0]!.message).toContain("p2, p3, p4, p5, p6");
    expect(await hits(pages(["背景", "取り決め", null, null, null]))).toEqual([]);
    expect(await hits(pages(["取り決め 1", "取り決め 2", "取り決め 3", "進め方", "参考"]))).toEqual([]);
    expect(await hits(pages(["設計", "設計", "運用", "運用", "Appendix"]))).toEqual([]);
    const divided = [cover, { type: "divider", num: "01", title: "背景と課題" }, ...pages(["背景", "課題", "取り決め", "進め方", "比べる数字"]).slice(1)];
    expect((await hits(divided)).map((d) => d.message.match(/Kickers appear on (\d+) of/u)?.[1])).toEqual(["3"]);
  });

  test("layout/bottom-gap と layout/box-bottom-gap: 本文の下と、塗りの箱の中の下の空きを出す", async () => {
    const rules = async (pg: Record<string, unknown>) => (await check([pg])).filter((d) => d.rule === "layout/bottom-gap" || d.rule === "layout/box-bottom-gap").map((d) => d.rule);
    expect(await rules({ type: "page", title: "中身の少ないページ", body: [{ type: "text", text: "短い説明" }] })).toEqual(["layout/bottom-gap"]);
    expect(await rules({ type: "page", title: "埋まったページ", body: [{ type: "frame", h: 4.8, items: [{ type: "text", x: 0, y: 4.2, w: 6, h: 0.5, text: "下の説明" }, { type: "text", x: 0, y: 0, w: 6, h: 0.5, text: "上の説明" }] }] })).toEqual([]);
    // 結論バンドの上の空きは mid-gap が出すので重ねない
    const band = (await check([{ type: "page", title: "バンドの上が空く", body: [{ type: "text", text: "短い説明" }], takeaway: "結論の帯" }])).map((d) => d.rule);
    expect(band).toContain("layout/mid-gap");
    expect(band).not.toContain("layout/bottom-gap");
    const tall = { type: "page", title: "大きすぎる箱", body: [{ type: "frame", h: 4.8, items: [
      { type: "text", x: 0, y: 0, w: 5, h: 3, valign: "top", backgroundColor: "PANEL", text: "短い説明" },
      { type: "text", x: 0, y: 4.3, w: 5, h: 0.4, text: "下の説明" }] }] };
    expect(await rules(tall)).toEqual(["layout/box-bottom-gap"]);
    // row が高さをそろえたカードは、中身の多いカードが埋まっていれば出さない
    const row = { type: "page", title: "高さのそろったカード", body: [{ type: "frame", h: 4.8, items: [
      { type: "row", x: 0, y: 0, w: 12, items: [{ type: "card", title: "A", text: "短い" }, { type: "card", title: "B", text: Array(6).fill("- 長い説明の行").join("\n") }] },
      { type: "text", x: 0, y: 4.3, w: 5, h: 0.4, text: "下の説明" }] }] };
    expect(await rules(row)).toEqual([]);
  });

  test("layout/column-misalign と layout/line-grid: 列の箱の端のずれと、線で組んだ格子を出す", async () => {
    const page = (items: unknown[]) => ({ type: "page", title: "図", body: [{ type: "frame", h: 4.5, items }] });
    const card = (x: number, y: number, h: number) => ({ type: "card", x, y, w: 5, h, title: "見出し", text: "説明" });
    const rules = async (pg: Record<string, unknown>, rule: string) => (await check([pg])).filter((d) => d.rule === rule).map((d) => d.message);
    const shifted = await rules(page([card(0, 0, 2), card(6, 0.2, 2)]), "layout/column-misalign");
    expect(shifted).toHaveLength(2);
    expect(shifted[0]).toContain("top edges differ by 0.20 in");
    expect(await rules(page([card(0, 0, 2), card(6, 0, 2)]), "layout/column-misalign")).toEqual([]);
    expect(await rules(page([card(0, 0, 2), card(6, 1.5, 2)]), "layout/column-misalign")).toEqual([]); // 1 in を超えるずれは中身の量の違い
    const line = (x: number, arrowhead: boolean) => ({ type: "arrow", from: [x, 0], to: [x, 3], arrowhead });
    expect(await rules(page([1, 3, 5].map((x) => line(x, false))), "layout/line-grid")).toHaveLength(1);
    expect(await rules(page([1, 3, 5].map((x) => line(x, true))), "layout/line-grid")).toEqual([]);
    expect(await rules(page([1, 3].map((x) => line(x, false))), "layout/line-grid")).toEqual([]);
  });

  test("structure/panel-band-overuse: 本文の下の淡色の帯が本文の半分を超えるデッキを出す", async () => {
    const cover = { type: "cover", kicker: "見本", title: "表紙" };
    const page = (n: number, band: boolean) => ({ type: "page", title: `論点 ${n}`, body: [{ type: "frame", h: 4.98, items: [
      { type: "text", x: 0, y: 0, w: 6, h: 3.8, text: `中身 ${n}` },
      ...(band ? [{ type: "text", x: 0, y: 4.2, w: 12.13, h: 0.6, backgroundColor: "PANEL", text: `注意 ${n}` }] : [])] }] });
    const hits = async (bands: boolean[]) => (await check([cover, ...bands.map((b, n) => page(n + 1, b))])).filter((d) => d.rule === "structure/panel-band-overuse");
    expect(await hits([true, true, true, false, false])).toHaveLength(1);
    expect(await hits([true, true, false, false, false])).toEqual([]);
  });

  test("structure/takeaway-repeat: リードの言い直しも出す", async () => {
    const pg = { type: "page", title: "取り込みの流れ", lead: "夜間の処理時間を 3 分の 1 に短縮した",
      body: [{ type: "text", text: "詳細の説明" }], takeaway: "夜間の処理時間は 3 分の 1 に短縮できた" };
    expect((await check([pg])).filter((d) => d.rule === "structure/takeaway-repeat").map((d) => d.page)).toEqual([1]);
  });

  test("layout/size-step: 太さと色の同じ文字の近い大きさを、ページの中とページをまたいで出す", async () => {
    const page = (title: string, ...items: Record<string, unknown>[]) => ({ type: "page", title, body: [{ type: "frame", h: 3, items: items.map((t, n) => ({ type: "text", x: 0, y: n, w: 6, h: 0.8, text: `説明 ${n + 1}`, ...t })) }] });
    const steps = async (ps: Record<string, unknown>[]) => (await check(ps)).filter((d) => d.rule === "layout/size-step").map((d) => d.page);
    expect(await steps([page("近い", { fontSize: 14 }, { fontSize: 16 })])).toEqual([1]);
    expect(await steps([page("離れた", { fontSize: 14 }, { fontSize: 18 })])).toEqual([]);
    expect(await steps([page("太さが違う", { fontSize: 14, bold: true }, { fontSize: 16 })])).toEqual([]);
    expect(await steps([page("本文の帯", { fontSize: 11 }, { fontSize: 12 })])).toEqual([]); // 12pt 以下の組は既定の部品が使う
    expect(await steps([page("前", { fontSize: 20 }), page("後", { fontSize: 22 })])).toEqual([0]);
    expect(await steps([page("前", { fontSize: 20 }), page("後", { fontSize: 32 })])).toEqual([]);
    expect(await steps([page("同じ段落", { text: "{20:同じ役割の見出し} {22:隣の見出し}" })])).toEqual([1]);
    expect(await steps([page("同じ段落で太さが違う", { text: "{20:同じ役割の見出し} **{22:隣の見出し}**" })])).toEqual([]);
    expect(await steps([page("前", { text: "{20:説明の見出し} {32:主役の言葉}" }), page("後", { fontSize: 22 })])).toEqual([0]);
    for (const [a, b] of [["AI", "LLM"], ["X", "Y"], ["1", "2"]]) {
      expect(await steps([page("別の要素", { fontSize: 20, text: a }, { fontSize: 22, text: b })])).toEqual([1]);
      for (const gap of [" ", "<br>", "\n"])
        expect(await steps([page("同じ要素", { text: `{20:${a}}${gap}{22:${b}}` })])).toEqual([1]);
      expect(await steps([page("前", { fontSize: 20, text: a }), page("後", { fontSize: 22, text: b })])).toEqual([0]);
    }
  });

  test("layout/size-step: Google の weightedFontFamily の太さを、ページ内とデッキ全体で比べる", async () => {
    for (const across of [false, true]) {
      const text = (fontSize: number, content: string) => ({ type: "text", fontSize, text: content });
      const items = [text(20, "太字の見出し"), text(22, "隣の見出し")];
      const pages = (across ? items.map((item) => [item]) : [items]).map((body) => ({ type: "page", title: "書式の比較", body }));
      const l = await loadDeck(pages, { ...OPTS, logWarnings: false });
      const p = presentationOf(l);
      const runs = p.slides.flatMap((s: any) => s.pageElements.flatMap((e: any) => e.shape?.text?.textElements ?? [])).flatMap((t: any) => t.textRun ? [t.textRun] : []);
      const first = runs.find((r: any) => r.content.includes("太字の見出し"));
      first.style.weightedFontFamily = { fontFamily: first.style.fontFamily, weight: 700 };
      first.style.bold = false;
      const hits = async () => (await lint(p)).filter((d) => d.rule === "layout/size-step").map((d) => d.page);
      expect(await hits()).toEqual([]);
      const second = runs.find((r: any) => r.content.includes("隣の見出し"));
      second.style.weightedFontFamily = { fontFamily: second.style.fontFamily, weight: 700 };
      second.style.bold = false;
      expect(await hits()).toEqual([across ? 0 : 1]);
    }
  });

  test("layout/size-step: 継承サイズを補完値で比べず、既知のサイズ同士は同じページでもページ間でも比べる", async () => {
    for (const across of [false, true]) {
      const items = [{ type: "text", fontSize: 20, text: "継承する見出し" }, { type: "text", fontSize: 16, text: "明示した説明" }];
      const pages = (across ? items.map((item) => [item]) : [items]).map((body) => ({ type: "page", title: "サイズの継承", body }));
      const l = await loadDeck(pages, { ...OPTS, logWarnings: false });
      const p = presentationOf(l);
      const shape = p.slides[0].pageElements.find((e: any) => e.shape?.text?.textElements.some((t: any) => t.textRun?.content.includes("継承する見出し"))).shape;
      shape.placeholder = { type: "BODY" };
      const run = shape.text.textElements.find((t: any) => t.textRun?.content.includes("継承する見出し")).textRun;
      delete run.style.fontSize;
      const hits = async () => (await lint(p)).filter((d) => d.rule === "layout/size-step").map((d) => d.page);
      expect(await hits()).toEqual([]);
      run.style.fontSize = { magnitude: 14 * 12700, unit: "EMU" };
      expect(await hits()).toEqual([across ? 0 : 1]);
    }
    for (const kind of ["text", "table", "autoText"]) {
      const text = "{20:継承する文字}<br>{14:明示する見出し}<br>{16:明示する説明}";
      const body = [kind === "table" ? { type: "table", headerRows: 0, rows: [[text]] } : { type: "text", text }];
      const l = await loadDeck([{ type: "page", title: "一部だけサイズを継承", body }], { ...OPTS, logWarnings: false });
      const p = presentationOf(l);
      const element = p.slides[0].pageElements.find((e: any) => kind === "table" ? e.table : e.shape?.text?.textElements.some((t: any) => t.textRun?.content.includes("継承する文字")));
      const content = kind === "table" ? element.table.tableRows[0].tableCells[0].text : element.shape.text;
      const te = content.textElements.find((t: any) => t.textRun?.content.includes("継承する文字"));
      delete te.textRun.style.fontSize;
      if (kind === "autoText") { te.autoText = te.textRun; delete te.textRun; }
      const ds = (await lint(p)).filter((d) => d.rule === "layout/size-step");
      expect(ds.map((d) => d.page)).toEqual([1]);
      expect(ds[0]!.message).not.toContain("継承する文字");
    }
  });

  test("layout/line-length と layout/large-text-wrap: 長すぎる行と、折り返す大きな文字を出す", async () => {
    const long = "取り込みと整形と集計を夜のうちに済ませて、朝の会議の前に数字を見られるようにする。".repeat(3);
    const rule = async (t: Record<string, unknown>, id: string) => (await check([{ type: "page", title: "行", body: [{ type: "frame", h: 3, items: [{ type: "text", x: 0, y: 0, h: 2, ...t }] }] }])).filter((d) => d.rule === id);
    expect(await rule({ w: 12, text: long }, "layout/line-length")).toHaveLength(1);
    expect(await rule({ w: 5, text: long }, "layout/line-length")).toEqual([]);
    expect(await rule({ w: 4, fontSize: 24, text: "夜のうちに集計を済ませて朝に見る" }, "layout/large-text-wrap")).toHaveLength(1);
    expect(await rule({ w: 4, fontSize: 24, text: "朝に見る" }, "layout/large-text-wrap")).toEqual([]);
    expect(await rule({ w: 6, text: "{32:主役の言葉}<br>小さな補足の説明" }, "layout/large-text-wrap")).toEqual([]);
    expect(await rule({ w: 6, text: "小さな補足の説明<br>{32:主役の言葉}" }, "layout/large-text-wrap")).toEqual([]);
    for (const gap of ["<br>", "{32:　}", "{32: }"])
      expect(await rule({ w: 6, text: `{32:主役の言葉}<br>${gap}小さな補足の説明` }, "layout/large-text-wrap")).toEqual([]);
    const table = async (text: string, w = 4, fontSize = 24, id = "layout/large-text-wrap") => (await check([{ type: "page", title: "表の折り返し", body: [
      { type: "table", w, headerRows: 0, fontSize, rows: [[text]] },
    ] }])).filter((d) => d.rule === id);
    expect(await table("夜のうちに集計を済ませて朝に見る")).toHaveLength(1);
    expect(await table("朝に見る")).toEqual([]);
    expect(await table("{24:朝に見る}<br>{11:小さな補足の説明}")).toEqual([]);
    expect(await table(long, 12, 11, "layout/line-length")).toHaveLength(1);
  });

  test("表の折り返しと長い行の警告には、同じ文字でもセルの行と列を出す", async () => {
    for (const [id, w, fontSize, text, columns, positions] of [
      ["layout/large-text-wrap", 8, 24, "夜のうちに集計を済ませて朝に見る", 2, ["row 1, column 1", "row 1, column 2", "row 2, column 1", "row 2, column 2"]],
      ["layout/line-length", 12, 11, "取り込みと整形と集計を夜のうちに済ませて、朝の会議の前に数字を見られるようにする。".repeat(3), 1, ["row 1, column 1", "row 2, column 1"]],
    ] as const) {
      const ds = (await check([{ type: "page", title: "表の文字", body: [
        { type: "table", w, fontSize, headerRows: 0, rows: Array.from({ length: 2 }, () => Array(columns).fill(text)) },
      ] }])).filter((d) => d.rule === id);
      expect(ds.map((d) => d.message.match(/^Table (.+?): /)?.[1])).toEqual([...positions]);
    }
  });

  test("layout/large-text-wrap: 表の結合セルの幅を使い、継承サイズを推測しない", async () => {
    const l = await loadDeck([{ type: "page", title: "表の幅", body: [
      { type: "table", w: 4, headerRows: 0, fontSize: 24, rows: [["夜に集計し朝に見る", ""]] },
    ] }], { ...OPTS, logWarnings: false });
    const p = presentationOf(l);
    const t = p.slides[0].pageElements.find((e: any) => e.table).table;
    const cell = t.tableRows[0].tableCells[0];
    const hits = async () => (await lint(p)).filter((d) => d.rule === "layout/large-text-wrap");
    expect(await hits()).toHaveLength(1);
    cell.columnSpan = 2;
    expect(await hits()).toEqual([]);
    cell.columnSpan = 1;
    for (const te of cell.text.textElements) if (te.textRun) delete te.textRun.style.fontSize;
    expect(await hits()).toEqual([]);
  });

  test("text/repeated-label と structure/kicker-repeat: 同じ文のくり返しと、見出しを言い直すキッカーを出す", async () => {
    const table = (n: number) => ({ type: "page", title: "比べる", body: [{ type: "table", rows: [["項目", "1 月"], ...Array.from({ length: n }, (_, k) => [`数字 ${k}`, "1 月に測る"])] }] });
    const repeated = async (n: number) => (await check([table(n)])).filter((d) => d.rule === "text/repeated-label");
    expect(await repeated(3)).toHaveLength(1);
    expect(await repeated(2)).toEqual([]);
    const kicker = async (k: string, title: string) => (await check([{ type: "page", kicker: k, title, body: [{ type: "text", text: "説明" }] }])).filter((d) => d.rule === "structure/kicker-repeat").map((d) => d.where);
    expect(await kicker("背景", "背景にある会議の多さ")).toEqual(["spec[0].kicker"]);
    expect(await kicker("背景", "会議は週に 14 時間")).toEqual([]);
    expect(await kicker("AI", "PAID PLAN")).toEqual([]);
    expect(await kicker("AI", "AI を活用する")).toEqual(["spec[0].kicker"]);
    expect(await kicker("AI", "ai の利用を広げる")).toEqual(["spec[0].kicker"]);
    expect(await kicker("AI 活用", "PAID PLAN を使う")).toEqual([]);
  });

  test("layout/body-chars: カード分割で body-lines を抜ける過密テキストを検出し、コードは数えない", async () => {
    const dense = {
      type: "page", title: "文字を詰め込んだページ",
      body: [{
        type: "row",
        items: [1, 2, 3].map((n) => ({ type: "card", title: `観点 ${n}`, text: "あいうえおかきくけこ".repeat(11) })),
      }],
    };
    const dsDense = await check([dense]);
    expect(dsDense.filter((d) => d.rule === "layout/body-chars")).toHaveLength(1);
    expect(dsDense.filter((d) => d.rule === "layout/body-lines")).toEqual([]);

    const codeOnly = {
      type: "page", title: "コードのページ",
      body: [{ type: "code", code: "const value = 1234567890;\n".repeat(18) }],
    };
    expect((await check([codeOnly])).filter((d) => d.rule === "layout/body-chars")).toEqual([]);
  });
});
