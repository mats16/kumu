import { afterEach, expect, test } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareDeck } from "@kumu/slides-google/prepare-deck";
import { applyVariantPatch, inspectTarget, resolveTargetSpec } from "../src/variants/target.ts";
import { evaluateVariants } from "../src/variants/evaluate.ts";

const print = console.log;
afterEach(() => { console.log = print; });

function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "kumu-variants-"));
  return fn(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

function writeSampleDeck(dir: string) {
  const deck = join(dir, "deck.json");
  const p1 = join(dir, "p01.json");
  const theme = join(dir, "custom-theme.json");
  writeFileSync(theme, JSON.stringify({ apiVersion: "slides/v1", kind: "theme", colors: { ACCENT: "0055CC" } }, null, 2) + "\n");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "比較試験", theme_file: "./custom-theme.json", pages: ["p01.json"] }, null, 2) + "\n");
  writeFileSync(p1, JSON.stringify({
    apiVersion: "slides/v1",
    kind: "page",
    title: "導入効果の比較",
    body: [
      {
        type: "row",
        items: [
          { type: "card", title: "99.9%", text: "稼働率\n年間 SLA 実績" },
          { type: "card", title: "3.2x", text: "処理速度\n従来比の改善" },
          { type: "card", title: "45 件", text: "導入企業\n本番運用中" },
        ],
      },
    ],
  }, null, 2) + "\n");
  return { deck, p1, theme };
}

test("比較の lint 件数はデッキの理由付き suppress を適用する", () => withTmp(async (dir) => {
  const { deck, p1 } = writeSampleDeck(dir);
  const page = JSON.parse(readFileSync(p1, "utf8"));
  page.body = [{ type: "text", text: "AIエージェントで運用する" }];
  writeFileSync(p1, JSON.stringify(page));
  const opts = { copyright: "© Example" };
  const evaluate = () => evaluateVariants(deck, inspectTarget(deck, p1, "/body/0", prepareDeck(deck, opts), 1),
    [{ label: "別案", value: { type: "text", text: "AIエージェントで構築する" } }], { loadOpts: opts });
  expect((await evaluate()).original.diagnostics.some((d) => d.rule === "text/ja-latin-space")).toBe(true);
  page.suppress = [{ rule: "text/ja-latin-space", reason: "製品名の公式表記" }];
  writeFileSync(p1, JSON.stringify(page));
  const suppressed = await evaluate();
  expect(suppressed.original.diagnostics.some((d) => d.rule === "text/ja-latin-space")).toBe(false);
  expect(suppressed.variants[0]!.diagnostics.some((d) => d.rule === "text/ja-latin-space")).toBe(false);
}), 15_000);

test("リンクの後の .. は実ファイルとして解決し、比較・検証・保存で同じ実体だけを扱う", () => withTmp(async (dir) => {
  mkdirSync(join(dir, "real/sub"), { recursive: true });
  symlinkSync(join(dir, "real/sub"), join(dir, "link"), "dir");
  const actual = join(dir, "real/page.json"), unrelated = join(dir, "page.json"), deck = join(dir, "deck.json");
  const reference = `${dir}/link/../page.json`;
  const page = (text: string) => JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "リンクの検証", body: [{ type: "text", text }] }) + "\n";
  writeFileSync(actual, page("実体本文"));
  const untouched = page("別のファイル");
  writeFileSync(unrelated, untouched);
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "リンク", pages: [reference] }));
  const opts = { copyright: "© Example", logWarnings: false };
  const prepared = prepareDeck(deck, opts);
  const target = inspectTarget(deck, reference, "/body/0", prepared);
  expect(target.editable).toBe(true);
  expect(target.element).toEqual({ type: "text", text: "実体本文" });
  expect(inspectTarget(deck, unrelated, "/body/0", prepared).editable).toBe(false);
  for (const path of [reference, "link/../page.json"]) {
    const spec = resolveTargetSpec(deck, `${path}#/body/0`, prepared);
    expect(realpathSync.native(spec.file)).toBe(realpathSync.native(actual));
  }

  const next = { type: "text", text: "候補本文" };
  const result = await evaluateVariants(deck, target, [{ id: "next", label: "次", value: next }], { loadOpts: opts });
  expect(result.original.svg).toContain("実体本文");
  expect(result.variants[0]!.svg).toContain("候補本文");
  expect(readFileSync(actual, "utf8")).toBe(page("実体本文"));
  expect(readFileSync(unrelated, "utf8")).toBe(untouched);

  expect(() => applyVariantPatch(deck, { file: reference, pointer: target.pointer, baseHash: target.baseHash, value: { type: "unknown-element" } }, opts)).toThrow();
  expect(readFileSync(actual, "utf8")).toBe(page("実体本文"));
  const applied = applyVariantPatch(deck, { file: reference, pointer: target.pointer, baseHash: target.baseHash, value: next }, opts);
  expect(applied.file).toBe(realpathSync.native(actual));
  expect(JSON.parse(readFileSync(actual, "utf8")).body[0]).toEqual(next);
  expect(readFileSync(unrelated, "utf8")).toBe(untouched);

  const alias = join(dir, "alias.json");
  symlinkSync(actual, alias);
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "リンク", pages: [alias] }));
  const linked = inspectTarget(deck, alias, "/body/0", prepareDeck(deck, opts));
  applyVariantPatch(deck, { file: alias, pointer: linked.pointer, baseHash: linked.baseHash, value: { type: "text", text: "再編集" } }, opts);
  expect(lstatSync(alias).isSymbolicLink()).toBe(true);
  expect(JSON.parse(readFileSync(actual, "utf8")).body[0].text).toBe("再編集");
  expect(readFileSync(unrelated, "utf8")).toBe(untouched);
}));
