import { documentSource, frontmatter } from "@kumu/docs-core/frontmatter";
// Slides・Docs の理由付き suppress と --no-suppress の結合試験。
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileDocument } from "@kumu/docs-core/compile-document";
import { nodeFs } from "@kumu/core/fs-node";
import { documentPreview } from "../src/document-preview.ts";
import { KumuError } from "@kumu/core/errors";
import { loadDeck, presentationOf } from "@kumu/slides-google/prepare-deck";
import { indexPageRequests } from "@kumu/slides-google/presentation/page-identity";
import { htmlLoaded } from "@kumu/slides-google/html-deck";
import { sceneDiagnostics } from "@kumu/slides-google/lint-deck";
import { lint, locate, suppressDiagnostics } from "@kumu/slides-google/lint";
import { main as kumu } from "../src/cli.ts";
import { main as slidesMain } from "../src/slides.ts";
import { main as docsMain } from "../src/docs.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const FONTS = join(ROOT, "tmp/fonts");
const OPTS = { copyright: "© Example", company: "Example", logWarnings: false };

const origLog = console.log;
const origWrite = process.stdout.write;
const origExit = process.exitCode;
afterEach(() => {
  console.log = origLog;
  process.stdout.write = origWrite;
  process.exitCode = origExit;
});

function captureSlides(argv: string[]) {
  const out: string[] = [];
  console.log = (s: unknown) => out.push(String(s));
  return slidesMain(argv).then(() => out.join("\n"));
}

function captureDocs(argv: string[]) {
  const out: string[] = [];
  process.stdout.write = ((s: string) => { out.push(s); return true; }) as typeof process.stdout.write;
  return docsMain(argv).then((code) => ({ code, out: out.join("") }));
}

describe("Slides の理由付き suppress", () => {
  test("deck / page の suppress・match・--brief・--no-suppress・unused-suppress が通り、ページハッシュを変えない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-suppress-slides-"));
    try {
      const write = (name: string, o: object) => writeFileSync(join(dir, name), JSON.stringify(o));
      write("01-cover.json", { apiVersion: "slides/v1", kind: "page", type: "cover", kicker: "資料", title: "表紙" });
      write("02-body.json", {
        apiVersion: "slides/v1", kind: "page", title: "本文ページ",
        body: [
          { type: "text", id: "t1", text: "AIエージェントで運用する" },
          { type: "text", id: "t2", text: "2026年Q1の実績" },
        ],
        suppress: [
          { rule: "text/ja-latin-space", match: "AIエージェント", reason: "製品名の公式表記" },
          { rule: "text/desu-masu", reason: "もう言い切りに直した" },
        ],
      });
      write("03-spot.json", {
        apiVersion: "slides/v1", kind: "page", type: "spotlight", base: "02-body.json", focus: ["t1"],
        suppress: [{ rule: "text/ja-latin-space", match: "2026年Q1", reason: "スポットライト側だけ明示的に残す" }],
      });
      // 13 枚以上にして structure/no-divider を発火させる
      const extra: string[] = [];
      for (let i = 4; i <= 14; i++) {
        const f = `${String(i).padStart(2, "0")}-p.json`;
        write(f, { apiVersion: "slides/v1", kind: "page", title: `ページ ${i}`, body: [{ type: "text", text: "本文" }] });
        extra.push(f);
      }
      const deckFile = join(dir, "deck.json");
      const deckBase = {
        apiVersion: "slides/v1", kind: "deck", name: "抑制テスト",
        pages: ["01-cover.json", "02-body.json", "03-spot.json", ...extra],
      };
      write("deck.json", deckBase);
      const before = await loadDeck(deckFile, OPTS);
      const { hashes: hashesBefore } = indexPageRequests(before.deck, before.requests);

      write("deck.json", {
        ...deckBase,
        suppress: [
          { rule: "structure/no-divider", reason: "スポットライト目次で章を区切っている" },
          { rule: "google/edited-text", reason: "Google 側だけで確認する例外" },
        ],
      });
      const after = await loadDeck(deckFile, OPTS);
      const { hashes: hashesAfter } = indexPageRequests(after.deck, after.requests);
      // suppress を足してもページハッシュは一切変わらない
      expect(after.deck.slides.map((s) => hashesAfter[s])).toEqual(before.deck.slides.map((s) => hashesBefore[s]));

      // CLI lint JSON
      const jsonOut = JSON.parse(await captureSlides(["lint", deckFile, "--copyright", "© Example"]));
      expect(jsonOut.diagnostics.some((d: any) => d.rule === "structure/no-divider")).toBe(false);
      // 02-body.json の AIエージェントは抑制され、2026年Q1 はアクティブに残る
      expect(jsonOut.diagnostics.filter((d: any) => d.rule === "text/ja-latin-space" && d.page === 2)).toHaveLength(1);
      // 03-spot.json は base の suppress を引き継ぎ、自身の suppress も効くので text/ja-latin-space が 0 件
      expect(jsonOut.diagnostics.filter((d: any) => d.rule === "text/ja-latin-space" && d.page === 3)).toHaveLength(0);
      // 未使用の text/desu-masu は build/unused-suppress になり、未実行の google 層（google/edited-text）はならない
      const unused = jsonOut.diagnostics.filter((d: any) => d.rule === "build/unused-suppress");
      expect(unused).toHaveLength(1);
      expect(unused[0].page).toBe(2);
      expect(unused[0].where).toBe("02-body.json.suppress[1]");
      // suppressed に理由付きで残る
      expect(jsonOut.suppressed.some((d: any) => d.rule === "structure/no-divider" && d.scope === "deck" && d.reason === "スポットライト目次で章を区切っている")).toBe(true);
      expect(jsonOut.suppressed.filter((d: any) => d.rule === "text/ja-latin-space" && d.page === 2).map((d: any) => d.reason)).toEqual(["製品名の公式表記"]);
      expect(jsonOut.suppressed.filter((d: any) => d.rule === "text/ja-latin-space" && d.page === 3).map((d: any) => d.reason).sort()).toEqual(["スポットライト側だけ明示的に残す", "製品名の公式表記"]);

      // CLI lint --brief でも理由付きで出る
      const brief = await captureSlides(["lint", deckFile, "--copyright", "© Example", "--brief"]);
      expect(brief).toContain("-- Suppressed: ");
      expect(brief).toContain("スポットライト目次で章を区切っている");
      expect(brief).toContain("製品名の公式表記");

      // --no-suppress で全件が diagnostics に戻り、suppressed は空・build/unused-suppress も出ない
      const strict = JSON.parse(await captureSlides(["lint", deckFile, "--copyright", "© Example", "--no-suppress"]));
      expect(strict.suppressed).toEqual([]);
      expect(strict.diagnostics.some((d: any) => d.rule === "structure/no-divider")).toBe(true);
      expect(strict.diagnostics.some((d: any) => d.rule === "build/unused-suppress")).toBe(false);

      // HTML のデータにも suppressed が埋め込まれる
      const html = await htmlLoaded(after, { fontsDir: FONTS, copyright: "© Example" });
      const data = JSON.parse(/<script type="application\/json" id="kumu-data">([^]*?)<\/script>/u.exec(html)![1]!);
      expect(data.suppressed.some((d: any) => d.rule === "structure/no-divider" && d.reason === "スポットライト目次で章を区切っている")).toBe(true);
      expect(data.diagnostics.some((d: any) => d.rule === "structure/no-divider")).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("親に suppress がなくても内側のデッキの例外を兄弟ページへ広げない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-suppress-nested-"));
    try {
      const write = (name: string, value: object) => writeFileSync(join(dir, name), JSON.stringify({ apiVersion: "slides/v1", ...value }));
      write("inside.json", { kind: "page", title: "内側", body: [{ type: "text", text: "AIエージェント" }] });
      write("outside.json", { kind: "page", title: "外側", body: [{ type: "text", text: "AIエージェント" }] });
      write("nested.json", { kind: "deck", name: "内側", pages: ["inside.json"], suppress: [{ rule: "text/ja-latin-space", reason: "内側だけ公式表記" }] });
      write("deck.json", { kind: "deck", name: "外側", pages: ["nested.json", "outside.json"] });
      const loaded = await loadDeck(join(dir, "deck.json"), OPTS);
      const ds = [1, 2].map((page) => ({ rule: "text/ja-latin-space" as const, layer: "json" as const, severity: "warn" as const, page, message: "AIエージェント" }));
      const result = suppressDiagnostics(ds, loaded.deck);
      expect(result.suppressed.map((d) => d.page)).toEqual([1]);
      const arrayInput = await loadDeck([join(dir, "nested.json"), join(dir, "outside.json")], OPTS);
      expect(suppressDiagnostics(ds, arrayInput.deck).suppressed.map((d) => d.page)).toEqual([1]);
      expect(result.diagnostics.filter((d) => d.rule === "text/ja-latin-space").map((d) => d.page)).toEqual([2]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("子デッキ自身の警告だけを抑制し、兄弟の警告は残す", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-suppress-owner-"));
    try {
      const write = (name: string, value: object) => writeFileSync(join(dir, name), JSON.stringify({ apiVersion: "slides/v1", ...value }));
      write("p.json", { kind: "page", title: "本文", body: [{ type: "text", text: "本文" }] });
      // 内側のデッキの読めないテーマは、そのデッキの警告になる
      const theme = { theme_name: "no-such-theme" };
      write("child.json", { kind: "deck", name: "子", pages: ["p.json"], ...theme, suppress: [{ rule: "build/warning", reason: "子のテーマは外側に合わせる" }] });
      write("q.json", { kind: "page", title: "兄弟の本文", body: [{ type: "text", text: "本文" }] });
      write("sibling.json", { kind: "deck", name: "兄弟", pages: ["q.json"], ...theme });
      write("deck.json", { kind: "deck", name: "親", pages: ["child.json", "sibling.json"] });
      const l = await loadDeck(join(dir, "deck.json"), OPTS);
      const ds = locate(await lint(presentationOf(l), { copyright: "© Example", warnings: l.deck.warningSources }), l.deck);
      const r = suppressDiagnostics(ds, l.deck);
      expect(r.suppressed.filter((d) => d.rule === "build/warning").map((d) => d.origin?.file)).toEqual([join(dir, "child.json")]);
      expect(r.diagnostics.filter((d) => d.rule === "build/warning").map((d) => d.origin?.file)).toEqual([join(dir, "sibling.json")]);
      expect(r.diagnostics.some((d) => d.rule === "build/unused-suppress")).toBe(false);
      const html = await sceneDiagnostics(l, [], "© Example");
      expect(html.suppressed.filter((d) => d.rule === "build/warning")).toHaveLength(1);
      expect(html.diagnostics.filter((d) => d.rule === "build/warning")).toHaveLength(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("一覧にない同じ base を使う spotlight は例外の使用状況を共有する", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-suppress-shared-"));
    try {
      const write = (name: string, value: object) => writeFileSync(join(dir, name), JSON.stringify({ apiVersion: "slides/v1", ...value }));
      write("base.json", { kind: "page", title: "本文", body: [{ type: "text", id: "t", text: "本文" }], suppress: [{ rule: "text/ja-latin-space", reason: "共有した表記" }] });
      symlinkSync("base.json", join(dir, "alias.json"));
      for (const name of ["a", "b"]) write(`${name}.json`, { kind: "page", type: "spotlight", base: name === "a" ? "base.json" : "alias.json", focus: ["t"], suppress: [{ rule: "text/desu-masu", reason: `${name}だけの例外` }] });
      write("deck.json", { kind: "deck", name: "共有", pages: ["a.json", "b.json"] });
      const l = await loadDeck(join(dir, "deck.json"), OPTS);
      const ds = [{ rule: "text/ja-latin-space" as const, layer: "json" as const, severity: "warn" as const, page: 2, message: "AIエージェント" }];
      const r = suppressDiagnostics(ds, l.deck);
      expect(r.suppressed.map((d) => d.reason)).toEqual(["共有した表記"]);
      const unused = r.diagnostics.filter((d) => d.rule === "build/unused-suppress");
      expect(unused).toHaveLength(2);
      expect(unused.map((d) => d.page)).toEqual([1, 2]);
      expect(unused.every((d) => !d.where?.includes("base.json"))).toBe(true);
      expect(l.deck.suppressions?.filter((e) => e.rule === "text/ja-latin-space")).toHaveLength(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("ブラウザーだけで出る指摘は suppress に書くと止める", async () => {
    for (const rule of ["layout/render-warning", "layout/font-missing", "layout/width-drift"]) {
      await expect(loadDeck({ title: "本文", suppress: [{ rule, reason: "例外" }] }, OPTS)).rejects.toThrow("Cannot suppress");
    }
  });

  test("error 規則・未知規則・空の理由を suppress に書くと KumuError で止める", async () => {
    for (const [suppress, expected] of [
      [[{ rule: "text/emoji", reason: "使いたい" }], "Cannot suppress error rule"],
      [[{ rule: "json/no-divider", reason: "旧形式" }], "did you mean structure/no-divider?"],
      [[{ rule: "no-divider", reason: "プレフィックス省略" }], "did you mean structure/no-divider?"],
      [[{ rule: "structure/no-divider", reason: "" }], "reason for suppression"],
      [[{ rule: "build/unused-suppress", reason: "消したい" }], "Cannot suppress"],
    ] as [object[], string][]) {
      const e = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "テスト", suppress }, OPTS).catch((x) => x);
      expect(e).toBeInstanceOf(KumuError);
      expect((e as Error).message).toContain(expected);
    }
  });

  test("アクティブ指摘が 0 件でも、抑制があれば --brief は理由つきで表示する", async () => {
    const l = await loadDeck({
      apiVersion: "slides/v1", kind: "page", type: "cover", kicker: "資料", title: "表紙",
      subtitle: "ご案内します。",
      suppress: [{ rule: "text/desu-masu", reason: "挨拶文のため敬体を残す" }],
    }, OPTS);
    const located = locate(await lint(presentationOf(l), { copyright: "© Example" }), l.deck);
    const { diagnostics, suppressed } = suppressDiagnostics(located, l.deck);
    expect(diagnostics).toEqual([]);
    expect(suppressed).toHaveLength(1);
    const { lintLines } = await import("../src/slide-lint.ts");
    const brief = lintLines(diagnostics, suppressed);
    expect(brief).toContain("No findings");
    expect(brief).toContain("-- Suppressed: 1 --");
    expect(brief).toContain("挨拶文のため敬体を残す");
  });

  test("sceneDiagnostics は build/warning の suppress も適用する", async () => {
    const l = await loadDeck({
      apiVersion: "slides/v1", kind: "page", title: "角張り",
      body: [{ type: "box", backgroundColor: "PANEL", shape: "rectangle", h: 1 }],
      suppress: [{ rule: "build/warning", match: "square-box", reason: "この 1 枚だけ四角の枠にする" }],
    }, OPTS);
    const res = await sceneDiagnostics(l, [], "© Example");
    expect(res.diagnostics.some((d) => d.rule === "build/warning")).toBe(false);
    expect(res.suppressed.some((d) => d.rule === "build/warning" && d.reason === "この 1 枚だけ四角の枠にする")).toBe(true);
  });
});

describe("Docs の理由付き suppress", () => {
  test("doc.md の suppress・match・--brief・--no-suppress・unused-suppress・copy-template での除外が動く", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-suppress-docs-"));
    try {
      const text = "# 背景\n\nこの文書は AIエージェントについて説明する。\n";
      const docFile = join(dir, "doc.md");
      writeFileSync(docFile, documentSource({
        apiVersion: "docs/v1", kind: "document", name: "抑制テスト",
        suppress: [
          { rule: "structure/no-summary", reason: "調査メモのため背景から始める" },
          { rule: "text/ja-latin-space", match: "AIエージェント", reason: "公式表記に合わせる" },
          { rule: "text/bold-many", reason: "太字を削ったので不要になった" },
        ],
      }, text));

      const res = await captureDocs(["lint", docFile]);
      expect(res.code).toBe(0);
      const parsed = JSON.parse(res.out);
      expect(parsed.diagnostics.some((d: any) => d.rule === "structure/no-summary")).toBe(false);
      expect(parsed.diagnostics.some((d: any) => d.rule === "text/ja-latin-space")).toBe(false);
      expect(parsed.diagnostics.filter((d: any) => d.rule === "build/unused-suppress")).toHaveLength(1);
      expect(parsed.suppressed.map((d: any) => [d.rule, d.reason])).toEqual([
        ["text/ja-latin-space", "公式表記に合わせる"],
        ["structure/no-summary", "調査メモのため背景から始める"],
      ]);

      const preview = await documentPreview(compileDocument(docFile, { fs: nodeFs() }), { fontsDir: FONTS });
      const data = JSON.parse(/<script type="application\/json" id="kumu-data">([^]*?)<\/script>/u.exec(preview.html())![1]!);
      expect(data.suppressed.map((d: any) => [d.rule, d.reason])).toEqual(parsed.suppressed.map((d: any) => [d.rule, d.reason]));
      expect(data.diagnostics.filter((d: any) => d.rule === "build/unused-suppress")).toHaveLength(1);

      const brief = await captureDocs(["lint", docFile, "--brief"]);
      expect(brief.code).toBe(0);
      expect(brief.out).toContain("-- Suppressed: 2 --");
      expect(brief.out).toContain("調査メモのため背景から始める");

      const strict = await captureDocs(["lint", docFile, "--no-suppress"]);
      expect(strict.code).toBe(0);
      const strictParsed = JSON.parse(strict.out);
      expect(strictParsed.suppressed).toEqual([]);
      expect(strictParsed.diagnostics.some((d: any) => d.rule === "structure/no-summary")).toBe(true);
      expect(strictParsed.diagnostics.some((d: any) => d.rule === "build/unused-suppress")).toBe(false);

      // テンプレートの suppress は複製先に持ち越さない
      const outDir = join(dir, "copied");
      await kumu(["copy-template", docFile, "--out", outDir]);
      expect(frontmatter(readFileSync(join(outDir, "doc.md"), "utf8"), "doc.md").data.suppress).toBeUndefined();

      // error 規則の抑制はスキーマ検証で止める
      writeFileSync(docFile, documentSource({
        apiVersion: "docs/v1", kind: "document", name: "誤り",
        suppress: [{ rule: "structure/head-period", reason: "見出しに句点を付けたい" }],
      }, text));
      await expect(captureDocs(["lint", docFile])).rejects.toThrow("Cannot suppress error rule");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
