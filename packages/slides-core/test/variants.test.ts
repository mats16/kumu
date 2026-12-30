import { expect, test } from "bun:test";
import { compileDeck } from "../src/compile-deck.ts";
import { generateVariants } from "../src/variants.ts";

async function compileEl(el: Record<string, unknown>) {
  return compileDeck({ title: "比較", body: [el] }, { copyright: "© Example", logWarnings: false });
}

const DISPLAY = new Set(["backgroundColor", "borderColor", "color", "accentBar", "shape", "align", "columns", "itemRatios", "gap", "borders", "zebra", "ticks", "horizontal"]);
function content(v: unknown): unknown {
  if (!v || typeof v !== "object" || Array.isArray(v) || !("type" in v)) return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !DISPLAY.has(k)).map(([k, value]) => [k,
    k === "items" && Array.isArray(value) ? value.map(content) : value]));
}

const cards = [{ type: "card", title: "99.9%", text: "稼働率\n年間 SLA 実績" }, { type: "card", title: "3.2x", text: "処理速度" }];
const cases: Record<string, unknown>[] = [
  { type: "row", id: "metrics", arrows: true, items: cards },
  { type: "grid", columns: 2, items: [...cards, cards[0]] },
  { type: "stack", items: cards },
  { type: "table", rows: [["地域", "売上 (USD)"], ["[日本](https://example.com/jp)", "100"], ["米国", "200"]] },
  { type: "table", rows: [[{ text: "結合", colspan: 2 }], ["A", "B"]] },
  { type: "list", icon: "tabler:check", items: [{ title: "設計", text: "必ず暗号化する", num: "必須" }, { title: "検証", text: "監査を残す" }] },
  { type: "card", title: "必須の確認", items: [{ title: "権限", text: "確認する" }, { title: "ログ", text: "保存する" }] },
  { type: "stat", value: "42", unit: "%", caption: "削減率", subtitle: "前年比" },
  { type: "text", text: "- [仕様](https://example.com/spec)\n- **説明**" },
  { type: "bars", unit: "件", max: 100, threshold: { value: 15, label: "目標" }, lineChart: { values: [30, 40], unit: "%", caption: "成長率" }, items: [{ name: "前年", value: 10 }, { name: "見込み", value: 20, tentative: true }] },
];

test("表示案は元の要素型・本文・表・系列・印・接続関係をそのまま保ち、コンパイルできる", async () => {
  for (const source of cases) {
    const before = JSON.stringify(source);
    const variants = generateVariants(source);
    expect(variants.length).toBeGreaterThan(0);
    for (const variant of variants) {
      expect(content(variant.value)).toEqual(content(source));
      expect(variant.value).not.toEqual(source);
      const compiled = await compileEl(variant.value);
      expect(compiled.scene, JSON.stringify({ source, variant, diagnostics: compiled.diagnostics })).not.toBeNull();
    }
    expect(JSON.stringify(source)).toBe(before);
    expect(generateVariants(source, 1)).toHaveLength(1);
  }
});

test("表の先頭列と見出しのリンクはすべての自動案の Scene に残る", async () => {
  const source = { type: "table", rows: [["[地域](https://example.com/regions)", "売上"], ["[日本](https://example.com/jp)", "100"], ["米国", "200"]] };
  const links = (v: unknown): string[] => {
    if (!v || typeof v !== "object") return [];
    if (Array.isArray(v)) return v.flatMap(links);
    const d = v as Record<string, unknown>;
    return [...(d.link && typeof d.link === "object" && "url" in d.link ? [String(d.link.url)] : []), ...Object.values(d).flatMap(links)];
  };
  const expected = links((await compileEl(source)).scene);
  expect(expected).toContain("https://example.com/regions");
  expect(expected).toContain("https://example.com/jp");
  for (const variant of generateVariants(source)) {
    expect(variant.value.rows).toEqual(source.rows);
    expect(links((await compileEl(variant.value)).scene)).toEqual(expected);
  }
});

test("画像・独自番号・将来のフィールドは解釈せず保ち、画像の切り抜きも変えない", () => {
  for (const source of [
    { type: "list", start: 7, digits: 2, items: ["設計", "検証"] },
    { type: "list", icon: "tabler:check", items: [{ title: "設計", image: "logo.png" }, { title: "検証", num: "完" }] },
    { type: "image", src: "photo.png", alt: "全体", fit: "contain", badge: { text: "記録" } },
    { type: "row", arrows: true, items: [...cards, { type: "arrow", from: "a", to: "b" }] },
    { type: "card", title: "要点", extra: { text: "将来の情報", url: "https://example.com" } },
  ]) for (const variant of generateVariants(source)) expect(content(variant.value)).toEqual(content(source));
});

test("分岐・条件・逆順・循環を含む flow と未対応要素は明示候補に任せる", () => {
  const nodes = [{ id: "a", text: "申請" }, { id: "b", text: "承認" }, { id: "c", text: "却下" }];
  for (const edges of [
    [{ from: "a", to: "b", label: "可" }, { from: "a", to: "c", label: "否" }],
    [{ from: "a", to: "b" }, { from: "a", to: "c" }],
    [{ from: "c", to: "b" }, { from: "b", to: "a" }],
    [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }],
    [{ from: "a", to: "b" }, { from: "b", to: "c" }],
  ]) expect(generateVariants({ type: "flow", nodes, edges })).toEqual([]);
  expect(generateVariants({ type: "custom-widget", foo: 1 })).toEqual([]);
  expect(generateVariants(cases[0], 0)).toEqual([]);
});


test("表の縞模様は省略時の既定値も含め、実際の描画が変わる案を出す", async () => {
  const table = { type: "table", rows: [["地域", "売上"], ["日本", "100"], ["米国", "200"]] };
  for (const zebra of [undefined, true, false]) {
    const source = { ...table, ...(zebra === undefined ? {} : { zebra }) };
    const variant = generateVariants(source).find((v) => v.id === "zebra")!;
    const original = await compileEl(source);
    const changed = await compileEl(variant.value);
    expect(original.scene).not.toBeNull();
    expect(changed.scene).not.toBeNull();
    expect(changed.scene!.pages).not.toEqual(original.scene!.pages);
  }
});

test("左帯の案は各カードの角丸指定を保つ", () => {
  const items = cards.map((card, i) => ({ ...card, shape: i ? "rectangle" : "round-rectangle" }));
  const variant = generateVariants({ type: "row", items }).find((v) => v.id === "accent-bar");
  expect(variant?.value.items).toEqual(items.map((item) => ({ ...item, accentBar: { side: "left", color: "ACCENT" } })));
});
