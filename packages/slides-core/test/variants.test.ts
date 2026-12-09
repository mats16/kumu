import { expect, test } from "bun:test";
import { compileDeck } from "../src/compile-deck.ts";
import { generateVariants } from "../src/variants.ts";

async function compileEl(el: Record<string, unknown>) {
  return compileDeck({ title: "比較", body: [el] }, { copyright: "© Example", logWarnings: false });
}

test("card の row から table・stat 並び・list・スタイル案を生成し、すべてコンパイルが通る", async () => {
  const row = {
    type: "row",
    id: "metrics",
    items: [
      { type: "card", title: "99.9%", text: "稼働率\n年間 SLA 実績" },
      { type: "card", title: "3.2x", text: "処理速度\n従来比の改善" },
      { type: "card", title: "45 件", text: "導入企業\n本番運用中" },
    ],
  };
  const vs = generateVariants(row);
  expect(vs.map((v) => v.id)).toEqual(expect.arrayContaining(["table", "stat-group", "list"]));
  for (const v of vs) {
    expect(v.value.id).toBe("metrics");
    const res = await compileEl(v.value);
    expect(res.scene).not.toBeNull();
  }
});

test("table から card 並び・list・罫線切替を生成し、結合セル表は安全にスキップする", async () => {
  const tbl = {
    type: "table",
    rows: [
      ["機能", "説明"],
      ["自動配置", "座標を書かずに整列"],
      ["実測改行", "フォント幅から折り返し"],
      ["差分更新", "変更ページだけ反映"],
    ],
  };
  const vs = generateVariants(tbl);
  expect(vs.map((v) => v.id)).toEqual(expect.arrayContaining(["cards", "list", "borders-grid"]));
  for (const v of vs) expect((await compileEl(v.value)).scene).not.toBeNull();

  const merged = { type: "table", rows: [[{ text: "結合", colspan: 2 }], ["A", "B"]] };
  expect(generateVariants(merged)).toEqual([]);
});

test("list・flow・single card・single stat・text・bars の全生成案がコンパイルに通る", async () => {
  const cases: Record<string, unknown>[] = [
    { type: "list", items: [{ title: "設計", text: "構成を決める" }, { title: "実装", text: "コードを書く" }, { title: "検証", text: "テストを回す" }] },
    { type: "flow", nodes: [{ id: "a", text: "入力" }, { id: "b", text: "変換" }, { id: "c", text: "出力" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }] },
    { type: "card", title: "要点", items: [{ title: "速度", text: "高速に描画" }, { title: "安全性", text: "事前検証" }] },
    { type: "stat", value: 42, unit: "%", caption: "削減率", subtitle: "前年比" },
    { type: "text", text: "- 要点 A\n- 要点 B\n- 要点 C" },
    { type: "bars", unit: "ms", items: [{ name: "従来", value: 120 }, { name: "改善後", value: 35 }] },
  ];
  for (const el of cases) {
    const vs = generateVariants(el);
    expect(vs.length).toBeGreaterThanOrEqual(2);
    for (const v of vs) {
      const res = await compileEl(v.value);
      expect(res.scene).not.toBeNull();
    }
  }
});

test("arrow を含む row や未対応要素では無理な変換を出さない", () => {
  expect(generateVariants({ type: "row", items: [{ type: "card", id: "a", title: "A" }, { type: "card", id: "b", title: "B" }, { type: "arrow", from: "a", to: "b" }] })).toEqual([]);
  expect(generateVariants({ type: "custom-widget", foo: 1 })).toEqual([]);
});

test("型を変える案でも説明・表の見出しを落とさず、コンパイルできる", async () => {
  const list = { type: "list", items: [{ title: "設計", text: "必ず暗号化する" }, { title: "検証", text: "監査を残す" }] };
  const flow = generateVariants(list).find((v) => v.id === "flow")!;
  expect(flow).toBeDefined();
  expect(JSON.stringify(flow.value)).toContain("必ず暗号化する");
  expect(JSON.stringify(flow.value)).toContain("監査を残す");
  expect((await compileEl(flow.value)).scene).not.toBeNull();

  const table = { type: "table", rows: [["地域", "売上 (USD)"], ["日本", "100"], ["米国", "200"]] };
  for (const v of generateVariants(table).filter((v) => ["cards", "list"].includes(v.id))) {
    for (const content of ["地域", "売上 (USD)", "日本", "100", "米国", "200"]) expect(JSON.stringify(v.value)).toContain(content);
    expect((await compileEl(v.value)).scene).not.toBeNull();
  }
});

test("分岐・条件・逆順・循環の flow を手順へ変換しない", async () => {
  const nodes = [{ id: "a", text: "申請" }, { id: "b", text: "承認" }, { id: "c", text: "却下" }];
  for (const edges of [
    [{ from: "a", to: "b", label: "可" }, { from: "a", to: "c", label: "否" }],
    [{ from: "a", to: "b" }, { from: "a", to: "c" }],
    [{ from: "a", to: "b", label: "条件" }, { from: "b", to: "c" }],
    [{ from: "c", to: "b" }, { from: "b", to: "a" }],
    [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }],
  ]) expect(generateVariants({ type: "flow", nodes, edges })).toEqual([]);
  const linear = generateVariants({ type: "flow", nodes, edges: [{ from: "b", to: "c" }, { from: "a", to: "b" }] });
  expect(linear.length).toBe(2);
  for (const v of linear) expect((await compileEl(v.value)).scene).not.toBeNull();
});

test("見出し・付加データを移せない入力では、情報を保つスタイル案だけを出す", () => {
  const items = [{ title: "権限", text: "確認する" }, { title: "ログ", text: "保存する" }];
  const card = { type: "card", backgroundColor: "PANEL", title: "必須の確認", items };
  expect(generateVariants(card).some((v) => v.id === "list")).toBe(false);
  const bars = { type: "bars", unit: "件", items: [{ name: "前年", value: 10 }, { name: "今年", value: 20 }] };
  for (const extra of [
    { lineChart: { values: [30, 40], unit: "%", caption: "成長率" } },
    { threshold: { value: 15, label: "目標" } },
    { max: 100 },
    { items: [{ name: "見込み", value: 20, tentative: true }] },
  ]) {
    const source = { ...bars, ...extra };
    const vs = generateVariants(source);
    expect(vs.some((v) => v.id === "table")).toBe(false);
    for (const v of vs) for (const [key, value] of Object.entries(extra)) expect(v.value[key]).toEqual(value);
  }
  const headers = { type: "table", headerRows: 2, rows: [["年度", "2025"], ["地域", "売上 (USD)"], ["日本", "100"], ["米国", "200"]] };
  expect(generateVariants(headers).map((v) => v.id)).toEqual(["borders-grid"]);
  const row = { type: "row", arrows: true, items: [card, card] };
  for (const v of generateVariants(row)) {
    expect(v.value.arrows).toBe(true);
    expect(v.value.type).toBe("row");
  }
});

test("画像や独自の印を持つ list は、それを移せるカード案だけで型を変える", () => {
  const list = { type: "list", items: [{ title: "設計", text: "確認", image: "a.png" }, { title: "検証", text: "実施", num: "完" }] };
  const vs = generateVariants(list);
  expect(vs.some((v) => ["table", "flow"].includes(v.id))).toBe(false);
  const cards = vs.find((v) => v.id === "cards")!.value.items as Record<string, unknown>[];
  expect(cards[0]!.image).toBe("a.png");
  expect(cards[0]!.num).toBeUndefined();
  expect(cards[0]!.icon).toBeUndefined();
  expect(cards[1]!.num).toBe("完");
});

test("list の項目の印は共通アイコンより優先し、既定番号の桁も保つ", async () => {
  const items = [{ title: "設計", num: "必須" }, { title: "検証", num: "任意" }, { title: "共有" }];
  const source = { type: "list", icon: "tabler:check", items };
  const value = generateVariants(source).find((v) => v.id === "cards")!.value;
  const cards = value.items as Record<string, unknown>[];
  expect(cards[0]!.num).toBe("必須");
  expect(cards[1]!.num).toBe("任意");
  expect(cards[0]!.icon).toBeUndefined();
  expect(cards[1]!.icon).toBeUndefined();
  expect(cards[2]!.icon).toBe("tabler:check");

  const numbered = generateVariants({ type: "list", start: 7, digits: 2, items: ["設計", "検証"] }).find((v) => v.id === "cards")!.value;
  expect((numbered.items as Record<string, unknown>[]).map((c) => c.num)).toEqual(["07", "08"]);
  expect((await compileEl(numbered)).scene).not.toBeNull();

  const image = generateVariants({ ...source, items: [{ title: "設計", image: "logo.png" }, { title: "共有" }] }).find((v) => v.id === "cards")!.value;
  const imageCard = (image.items as Record<string, unknown>[])[0]!;
  expect(imageCard.image).toBe("logo.png");
  expect(imageCard.icon).toBeUndefined();
  expect(imageCard.num).toBeUndefined();
});

test("強調された数値や表の見出しの文字も変換で残る", () => {
  const row = { type: "row", items: [{ type: "card", title: "**99.9%**", text: "稼働率" }, { type: "card", title: "**90%**", text: "達成率" }] };
  for (const v of generateVariants(row)) {
    const json = JSON.stringify(v.value);
    expect(json).toContain("99.9");
    expect(json).toContain("90");
  }
});
