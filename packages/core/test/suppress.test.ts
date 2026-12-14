// 理由付き suppress の検証と適用ロジック（@kumu/core/suppress）。
import { describe, expect, test } from "bun:test";
import { KumuError } from "../src/errors.ts";
import { applySuppressions, suppressableRules, unusedSuppressMessage, validateSuppressions, type RuleInfo, type SuppressionEntry } from "../src/suppress.ts";

const RULES: Record<string, RuleInfo> = {
  "text/emoji": { severity: "error" },
  "structure/no-divider": { severity: "warn" },
  "text/ja-latin-space": { severity: "warn" },
  "layout/body-lines": { severity: "warn" },
  "google/edited-text": { severity: "warn" },
  "build/unused-suppress": { severity: "warn", suppressible: false },
};

describe("validateSuppressions", () => {
  test("有効な warn 規則と理由・任意 match を通し、前後空白を削る", () => {
    expect(validateSuppressions([
      { rule: " structure/no-divider ", reason: " スポットライト目次で区切っている " },
      { rule: "text/ja-latin-space", reason: "製品名の公式表記", match: " AIエージェント " },
    ], RULES, "deck.json.suppress")).toEqual([
      { rule: "structure/no-divider", reason: "スポットライト目次で区切っている" },
      { rule: "text/ja-latin-space", reason: "製品名の公式表記", match: "AIエージェント" },
    ]);
    expect(suppressableRules(RULES)).toEqual(["structure/no-divider", "text/ja-latin-space", "layout/body-lines", "google/edited-text"]);
  });

  test("理由の欠落・空白のみ・空 match は KumuError で止める", () => {
    expect(() => validateSuppressions([{ rule: "structure/no-divider" }], RULES, "p.json.suppress")).toThrow(KumuError);
    expect(() => validateSuppressions([{ rule: "structure/no-divider", reason: "   " }], RULES, "p.json.suppress")).toThrow("reason for suppression");
    expect(() => validateSuppressions([{ rule: "structure/no-divider", reason: "理由", match: "  " }], RULES, "p.json.suppress")).toThrow("substring to match");
  });

  test("未知の規則・カテゴリ誤り/省略・error 規則・unused-suppress は止める", () => {
    expect(() => validateSuppressions([{ rule: "structure/no-dividers", reason: "理由" }], RULES, "deck.suppress")).toThrow("did you mean structure/no-divider?");
    expect(() => validateSuppressions([{ rule: "no-divider", reason: "理由" }], RULES, "deck.suppress")).toThrow("did you mean structure/no-divider?");
    expect(() => validateSuppressions([{ rule: "json/no-divider", reason: "理由" }], RULES, "deck.suppress")).toThrow("did you mean structure/no-divider?");
    expect(() => validateSuppressions([{ rule: "text/emoji", reason: "絵文字を使いたい" }], RULES, "deck.suppress")).toThrow("Cannot suppress error rule");
    expect(() => validateSuppressions([{ rule: "build/unused-suppress", reason: "黙らせたい" }], RULES, "deck.suppress")).toThrow("Cannot suppress");
  });
});

describe("applySuppressions", () => {
  type D = { rule: string; severity: "error" | "warn"; page: number; sourcePage?: number; message: string; where?: string; origin?: { file?: string; pointer: string } };
  const makeUnused = (entry: SuppressionEntry): D => ({
    rule: "build/unused-suppress", severity: "warn", page: entry.page ?? 0, message: unusedSuppressMessage(entry), where: entry.where,
  });

  test("スコープ（deck / page / document）と match で抑制し、error は絶対に抑制しない", () => {
    const ds: D[] = [
      { rule: "text/emoji", severity: "error", page: 1, message: "絵文字がある「✅」" },
      { rule: "structure/no-divider", severity: "warn", page: 0, message: "14 枚あるのに章の扉がない" },
      { rule: "text/ja-latin-space", severity: "warn", page: 2, message: "「AIエージェント」", where: "p2.json.body[0]" },
      { rule: "text/ja-latin-space", severity: "warn", page: 2, message: "「2026年Q1」", where: "p2.json.body[1]" },
    ];
    const entries: SuppressionEntry[] = [
      { rule: "text/emoji", reason: "無理やり渡しても効かない", scope: "deck" },
      { rule: "structure/no-divider", reason: "スポットライト目次", scope: "deck", where: "deck.json.suppress[0]" },
      { rule: "text/ja-latin-space", reason: "固有名詞", match: "AIエージェント", scope: "page", page: 2, where: "p2.json.suppress[0]" },
      { rule: "layout/body-lines", reason: "もう直した", scope: "page", page: 2, where: "p2.json.suppress[1]" },
      { rule: "google/edited-text", reason: "ローカルでは未実行", scope: "deck", where: "deck.json.suppress[1]" },
    ];
    const r = applySuppressions(ds, entries, {
      active: (rule) => rule !== "google/edited-text" && rule !== "text/emoji",
      makeUnused,
    });
    expect(r.suppressed).toEqual([
      { rule: "structure/no-divider", severity: "warn", page: 0, message: "14 枚あるのに章の扉がない", reason: "スポットライト目次", scope: "deck" },
      { rule: "text/ja-latin-space", severity: "warn", page: 2, message: "「AIエージェント」", where: "p2.json.body[0]", reason: "固有名詞", scope: "page", match: "AIエージェント" },
    ]);
    expect(r.diagnostics.map((d) => [d.rule, d.page, d.where])).toEqual([
      ["text/emoji", 1, undefined],
      ["text/ja-latin-space", 2, "p2.json.body[1]"],
      ["build/unused-suppress", 2, "p2.json.suppress[1]"],
    ]);
  });

  test("子デッキのページなし指摘は同じソースの配下だけに適用する", () => {
    const entry: SuppressionEntry = { rule: "structure/no-divider", reason: "子の例外", scope: "deck", pages: new Set([2]), ownerOrigin: { file: "deck.json", pointer: "/pages/1" } };
    const origins = [
      { file: "deck.json", pointer: "/pages/1/references/S1" },
      { file: "deck.json", pointer: "/pages/1" },
      { file: "deck.json", pointer: "/pages/10/references/S1" },
      { file: "deck.json", pointer: "/references/S1" },
      { file: "other.json", pointer: "/pages/1/references/S1" },
      undefined,
    ];
    const ds: D[] = origins.map((origin, i) => ({ rule: entry.rule, severity: "warn" as const, page: 0, message: String(i), origin }));
    const r = applySuppressions(ds, [entry], { makeUnused });
    expect(r.suppressed.map((d) => d.message)).toEqual(["0", "1"]);
    expect(r.diagnostics.map((d) => d.message)).toEqual(["2", "3", "4", "5"]);
  });

  test("Google でページが並べ替わっても sourcePage で page スコープを照合する", () => {
    const ds: D[] = [{ rule: "layout/body-lines", severity: "warn", page: 4, sourcePage: 2, message: "本文が 9 行" }];
    const entries: SuppressionEntry[] = [{ rule: "layout/body-lines", reason: "比較表の補足", scope: "page", page: 2 }];
    const r = applySuppressions(ds, entries, { makeUnused });
    expect(r.diagnostics).toEqual([]);
    expect(r.suppressed).toHaveLength(1);
    expect(r.suppressed[0]!.page).toBe(4);
    expect(r.suppressed[0]!.reason).toBe("比較表の補足");
  });
});
