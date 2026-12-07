// slides/v1（色を使い方の名前で書く）: 見本が期待値（fixtures/slides）と同じ要求になるか、古い名前・古い版を止めるか、raw の昇格が 役割の名前で書くか。
import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { state } from "kumu-core/text";
import { COLOR_NAMES } from "../src/consts.ts";
import { loadDeck, presentationOf } from "../src/engine.ts";
import { toSvg, type TextFrame } from "../src/svg.ts";
import { specSchema } from "../src/spec/schema.ts";
import { ROLE_COLOR_NAMES } from "../src/spec/colors.ts";
import { readTheme } from "../src/theme.ts";
import { upgradeRaw } from "../src/upgrade.ts";

const root = join(import.meta.dir, "../../..");
const opts = { copyright: "© Example", company: "Example", run: "r0", assetsDirs: [join(root, "fixtures/assets")] };
const copy = () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-roles-"));
  cpSync(join(root, "fixtures/samples"), d, { recursive: true });
  return d;
};
const internalOnly = COLOR_NAMES.filter((n) => !ROLE_COLOR_NAMES.includes(n));

test("帯の raw 引数は upgrade で書き換えず、要求を保つ", async () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-edge-upgrade-")), file = join(d, "page.json");
  for (const edge of ["left", "top"]) {
    const raw = { edge, edge_color: "RED" }; // raw の中は Deck の引数なので、中の名前のまま
    const page = { apiVersion: "slides/v1", kind: "page", title: "帯", body: [
      { type: "card", text: "本文", raw },
      { type: "card", num: 1, text: "印つき", raw },
    ] };
    const source = JSON.stringify(page);
    writeFileSync(file, source);
    const before = await loadDeck(file, opts);
    expect(await upgradeRaw([file], opts, () => {})).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(source);
    expect((await loadDeck(file, opts)).requests).toEqual(before.requests);
  }
});

test("raw の色を昇格すると、使い方の名前で書く", async () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-shared-upgrade-")), file = join(d, "page.json");
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "既存の色", body: [
    { type: "card", text: "本文", raw: { fill: "PANEL", line: "RULE" } },
    { type: "text", text: "文字", raw: { color: "RED" } },
  ] }));
  const before = await loadDeck(file, opts);
  expect(await upgradeRaw([file], opts, () => {})).toBe(3);
  expect(JSON.parse(readFileSync(file, "utf8")).body).toEqual([{ type: "card", text: "本文", backgroundColor: "PANEL", borderColor: "RULE" }, { type: "text", text: "文字", color: "ACCENT" }]);
  expect((await loadDeck(file, opts)).requests).toEqual(before.requests);
});

for (const theme of ["navy", "white", "blue"])
  test(`見本は古い色の名前を使わず、期待値と同じ要求になる（${theme}）`, async () => {
    state.phrases.clear();
    const d = join(root, "fixtures/samples");
    for (const f of ["deck.json", "cards.json", "diagram.json", "table.json"])
      expect(readFileSync(join(d, f), "utf8").match(new RegExp(`"(backgroundColor|borderColor|color|bg)": "(${internalOnly.join("|")})"`))).toBeNull();
    const l = await loadDeck(join(d, "deck.json"), { ...opts, theme });
    expect(l.requests).toEqual(JSON.parse(readFileSync(join(root, "fixtures/slides", theme, "requests.json"), "utf8")));
  });

test("古い色の名前や知らない名前を書くと止める", async () => {
  const d = copy();
  writeFileSync(join(d, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "x", pages: ["p.json"] }));
  for (const [c, hint] of [["NAVY", "古い名前。INVERSE と書く"], ["WHITE", "文字なら ON_INVERSE"], ["PINK", "INVERSE"]]) {
    writeFileSync(join(d, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "t", body: [{ type: "box", backgroundColor: c, h: 1 }] }));
    await expect(loadDeck(join(d, "deck.json"), opts)).rejects.toThrow(hint);
  }
});

test("slides/v2 のファイルは読まない", async () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-v1-"));
  writeFileSync(join(d, "p.json"), JSON.stringify({ apiVersion: "slides/v2", kind: "page", title: "t" }));
  await expect(loadDeck(join(d, "p.json"), opts)).rejects.toThrow('apiVersion "slides/v2" は読めない（kumu が読むのは slides/v1）');
  writeFileSync(join(d, "old.json"), JSON.stringify({ apiVersion: "slides/v2", kind: "theme", colors: { NAVY: "112233" } }));
  expect(() => readTheme(join(d, "old.json"))).toThrow('ファイルの先頭は {"apiVersion": "slides/v1", "kind": "theme", …}');
  writeFileSync(join(d, "names.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "theme", colors: { NAVY: "112233" } }));
  expect(() => readTheme(join(d, "names.json"))).toThrow("colors の NAVY は書けない");
});

test("組み込みのテーマは使い方の名前で書く", () => {
  for (const name of ["navy", "white", "blue"]) {
    const o = JSON.parse(readFileSync(join(root, "packages/slides/themes", `${name}.json`), "utf8"));
    expect(o.apiVersion).toBe("slides/v1");
    expect(Object.keys(o.colors).every((k) => ROLE_COLOR_NAMES.includes(k))).toBe(true);
  }
});

test("schema は色を使い方の名前で並べる", () => {
  const s = JSON.stringify(specSchema());
  expect(s).toContain('"INVERSE"');
  expect(s).not.toContain('"NAVY"');
  expect(s).not.toContain("slides/v2");
});

test("テーマの pageLayouts・footer とページの pageLayout・areas・background を読み、背景の overlay の色を使い方の名前で書ける", async () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-roles-"));
  writeFileSync(join(d, "lay.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "theme", footer: { pageNumber: { x: 11.5 } }, pageLayouts: { photo: { extends: "page", areas: { a: { x: 0, y: 0, w: 6, h: 6 } } } } }));
  const img = join(root, "fixtures/assets/gcp/bigquery.png");
  const page = (color: string) => ({ apiVersion: "slides/v1", kind: "page", type: "page", title: "見出し", pageLayout: "photo", areas: { a: [{ type: "image", src: img }] },
    background: { src: img, overlay: { color, opacity: 0.5 } } });
  const o = { ...opts, theme: "lay", themeFiles: [join(d, "lay.json")] };
  const inverse = await loadDeck(page("INVERSE"), o), accent = await loadDeck(page("ACCENT"), o);
  expect(inverse.requests).not.toEqual(accent.requests);
  await expect(loadDeck(page("NAVY"), o)).rejects.toThrow("古い名前。INVERSE と書く");
  expect(readTheme(join(d, "lay.json")).footer).toEqual({ pageNumber: { x: 11.5 } });
});

test("改名する前のキーと型は、新しい名前を添えて止める", async () => {
  const page = (o: object) => loadDeck([{ apiVersion: "slides/v1", kind: "page", title: "t", ...o }], opts);
  for (const [el, want] of [
    [{ type: "text", text: "a", size: 14 }, "（text）.size: fontSize に変わった"],
    [{ type: "text", text: "a", para_gap: 4 }, "（text）.para_gap: paragraphSpacing に変わった"],
    [{ type: "card", title: "a", border_left_color: "ACCENT" }, "（card）.border_left_color: accentBar に変わった"],
    [{ type: "card", title: "a", items: [["a", "b"]], step: 0.5 }, "（card）.step: itemPitch に変わった"],
    [{ type: "stat", value: "1", label: "a" }, "（stat）.label: caption に変わった"],
    [{ type: "bars", items: [{ name: "a", value: 1 }], hot: [1] }, "（bars）.hot: 強調と見込みは items の項目に書く"],
    [{ type: "bars", items: [{ name: "a", value: 1 }], line: { values: [1] } }, "（bars）.line: lineChart に変わった"],
    [{ type: "gantt", cols: ["1 月"], rows: [{ name: "a" }] }, "（gantt）.cols: periods に変わった"],
    [{ type: "grid", cols: 2, items: [{ type: "text", text: "a" }] }, "（grid）.cols: columns に変わった"],
    [{ type: "icon", name: "tabler:cloud" }, "（icon）.name: icon に変わった"],
    [{ type: "num", n: 1 }, "（num）.n: num に変わった"],
    [{ type: "list", items: ["a"], fill: "ACCENT" }, "（list）.fill: markColor に変わった"],
    [{ type: "table", rows: [["a"]], first_col: false }, "（table）.first_col: headerColumn に変わった"],
    [{ type: "label", text: "GA" }, "type label は tag に変わった"],
  ] as const) await expect(page({ body: [el] })).rejects.toThrow(want);
  await expect(page({ band: "結論" })).rejects.toThrow("（page）.band: takeaway に変わった");
  await expect(page({ type: "cover", kicker: "k", sub: "s" })).rejects.toThrow("（cover）.sub: subtitle に変わった");
  await expect(page({ type: "slide" })).rejects.toThrow("type slide は blank に変わった");
  await expect(page({ type: "blank", bg: "INVERSE" })).rejects.toThrow("（blank）.bg: backgroundColor に変わった");
  await expect(page({ body: [{ type: "text", text: "a", backgroundColor: "PANEL", shape: "round_rectangle" }] })).rejects.toThrow("round-rectangle");
  await expect(page({ body: [{ type: "gantt", periods: ["1 月"], rows: [{ name: "a", bars: [{ from: 1, to: 1, status: "hot" }] }] }] })).rejects.toThrow("critical");
});

test("$schema を書いてもよく、知らないキーには近い書けるキーを添える", async () => {
  const page = (o: object) => loadDeck([{ $schema: "https://example.com/slides-v1.schema.json", apiVersion: "slides/v1", kind: "page", title: "t", ...o }], opts);
  expect((await page({})).requests.length).toBeGreaterThan(0);
  const d = mkdtempSync(join(tmpdir(), "kumu-schema-"));
  writeFileSync(join(d, "t.json"), JSON.stringify({ $schema: "x", apiVersion: "slides/v1", kind: "theme", colors: { ACCENT: "112233" } }));
  expect(readTheme(join(d, "t.json")).RED).toBe("112233");
  for (const [el, near] of [[{ type: "card", header: "a" }, "近いもの: title"], [{ type: "bars", items: [{ name: "a", value: 1 }], title: "x" }, "近いもの: caption"],
    [{ type: "image", url: "a.png" }, "近いもの: src"], [{ type: "text", text: "a", fontsize: 12 }, "近いもの: fontSize"]] as const)
    await expect(page({ body: [el] })).rejects.toThrow(near);
  await expect(loadDeck([{ apiVersion: "slides/v1", kind: "deck", name: "d", pages: ["p.json"], type: "deck" }], opts)).rejects.toThrow("書けるもの: name・pages・theme・authorNotes");
});

test("stat の value は数でも書け、card・bars の items はオブジェクトで書く", async () => {
  const page = (body: object[]) => loadDeck([{ apiVersion: "slides/v1", kind: "page", title: "t", body }], opts);
  const num = await page([{ type: "stat", value: 40, unit: "%" }]), str = await page([{ type: "stat", value: "40", unit: "%" }]);
  expect(num.requests).toEqual(str.requests);
  await expect(page([{ type: "card", title: "a", items: [["見出し", "説明"]] }])).rejects.toThrow("（card）.items: ");
  await expect(page([{ type: "bars", items: [["2024", 1]] }])).rejects.toThrow("（bars）.items: ");
  await expect(page([{ type: "bars", items: [{ name: "a", value: 1 }], highlight: [1] }])).rejects.toThrow("（bars）.highlight: 強調と見込みは items の項目に書く");
  await expect(page([{ type: "bars", series: ["x", "y"], items: [{ name: "a", value: 1 }] }])).rejects.toThrow("（bars）.items[0]: series が 2 個なので、values に数を系列の順に 2 つ並べる");
  await expect(page([{ type: "bars", series: ["x", "y"], items: [{ name: "a", values: [1, 2], tentative: [3] }] }])).rejects.toThrow("（bars）.items[0].tentative: 系列の番号は 1〜2");
  const hot = await page([{ type: "bars", items: [{ name: "a", value: 1 }, { name: "b", value: 2, highlight: true }] }]);
  const plain = await page([{ type: "bars", items: [{ name: "a", value: 1 }, { name: "b", value: 2 }] }]);
  expect(hot.requests).not.toEqual(plain.requests);
});

test("入れ子でも棒の強調と見込みを保ち、元の chart 単位の指定は拒否する", async () => {
  const page = (body: object[]) => loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t", body }, opts);
  const variants = [
    { items: [{ name: "a", value: 1, highlight: true }] },
    { items: [{ name: "a", value: 1, tentative: true }] },
    { series: ["x", "y"], items: [{ name: "a", values: [1, 2], tentative: [2] }] },
  ];
  for (const type of ["row", "grid", "stack", "frame"]) {
    const wrap = (bars: object) => ({ type, ...(type === "grid" ? { columns: 1 } : {}),
      ...(type === "frame" ? { h: 3 } : {}), items: [{ ...bars, ...(type === "frame" ? { x: 0, y: 0, w: 8 } : {}) }] });
    for (const variant of variants) {
      const bars = { type: "bars", ...variant };
      const top = await page([bars]), nested = await page([wrap(bars)]);
      const styles = (l: typeof top) => l.deck.resolved[0]!.els.filter((e: any) => e.call === "box")
        .map(({ fill, line, dash, alt }: any) => ({ fill, line, dash, alt }));
      expect(styles(top).length).toBeGreaterThan(0);
      expect(styles(nested)).toEqual(styles(top));
    }
    await expect(page([wrap({ type: "bars", items: [{ name: "a", value: 1 }], highlight: [1] })])).rejects.toThrow("（bars）.highlight:");
  }
});

test("記法と raw の上書き後の文字サイズで、文字を横切る矢印を警告する", async () => {
  for (const [extra, crosses] of [
    [{ fontSize: 36 }, true],
    [{ fontSize: 36, text: "{11:文字文字文字文字}" }, false],
    [{ fontSize: 36, raw: { size: 11 } }, false],
    [{ fontSize: 11, text: "{36:文字文字文字文字}" }, true],
    [{ fontSize: 11, raw: { size: 36 } }, true],
    [{ fontSize: 36, raw: { parts: [["文字文字文字文字", { size: 11 }]] } }, false],
    [{ fontSize: 36, text: "{11:文字文字}文字文字" }, true],
    [{ fontSize: 36, text: "{11:文字文字}<br>{11:文字文字}" }, false],
    [{ fontSize: 11, raw: { align: "CENTER" } }, true],
    [{ fontSize: 11, raw: { x: 2 } }, true],
    [{ fontSize: 11, raw: { fill: "PANEL" } }, true],
    [{ fontSize: 36, text: "iiiiiiiiii", mono: true }, true],
    [{ fontSize: 36, text: "iiiiiiiiii", mono: true, raw: { mono: false } }, false],
    [{ fontSize: 36, text: "- 文字文字" }, true],
    [{ fontSize: 36, text: "文字文字", raw: { bullets: true } }, true],
    [{ fontSize: 36, raw: { align: "JUSTIFIED" } }, true],
  ] as const) {
    const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t", body: [
      { type: "frame", h: 3, items: [
        { type: "text", text: "文字文字文字文字", x: 0, y: 0.5, w: 5, h: 0.8, ...extra },
        { type: "arrow", from: [2.5, 0], to: [2.5, 2] },
      ] },
    ] }, opts);
    expect(l.deck.warnings.some((w: string) => w.includes("items[0]") && w.includes("items[1]"))).toBe(crosses);
  }
});

test("矢印の札も記法で大きくした文字が収まる幅を使う", async () => {
  const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t", body: [
    { type: "frame", h: 3, items: [
      { type: "arrow", from: [0, 1], to: [6, 1], label: "{36:文字文字文字文字}" },
    ] },
  ] }, opts);
  const label = l.deck.resolved[0]!.els.find((e: any) => e.call === "text" && e.loc.endsWith(".label"))!;
  expect(label.w).toBeGreaterThanOrEqual(4);
  expect(label.parts).toEqual([["文字文字文字文字", { size: 36 }]]);
});

test("描かない空文字は矢印を遮らず、塗り・枠線のある空の箱は遮る", async () => {
  const source = (items: object[]) => ({ apiVersion: "slides/v1", kind: "page", title: "t", body: [{ type: "frame", h: 3, items }] });
  const arrow = { type: "arrow", from: [0.3, 0], to: [0.3, 2] };
  const baseline = await loadDeck(source([arrow]), opts);
  for (const extra of [
    { text: "" }, { text: "- " }, { text: "", raw: { align: "JUSTIFIED" } },
    { raw: { parts: "", bullets: true } }, { raw: { parts: [], align: "JUSTIFIED" } },
    { raw: { parts: [["", { size: 36 }]], bullets: true, align: "JUSTIFIED" } },
  ]) for (const paint of [{}, { backgroundColor: "PANEL" }, { borderColor: "RULE" }]) {
    const painted = Object.keys(paint).length > 0;
    const l = await loadDeck(source([
      { type: "text", text: "本文", fontSize: 36, x: 0, y: 0.5, w: 5, h: 0.8, ...extra, ...paint }, arrow,
    ]), opts);
    expect(l.deck.warnings.some((w: string) => w.includes("items[0]") && w.includes("items[1]"))).toBe(painted);
    if (!painted) expect(l.requests).toEqual(baseline.requests);
  }
});

test("段落の寄せ・箇条書き・折り返しを組み合わせても、描いた文字を横切る線を見落とさない", async () => {
  for (const align of ["START", "CENTER", "END", "JUSTIFIED"]) for (const bullets of [false, true])
    for (const s of ["文字文字", "文字".repeat(16), "文字文字\n文字", "文字文字<br>文字", "文字😀文字"]) {
      const text = { type: "text", text: bullets ? "- " + s.replaceAll("\n", "\n- ") : s,
        fontSize: 36, x: 0, y: 0.5, w: 5, h: 2.5, raw: { align } };
      const source = (items: object[]) => ({ apiVersion: "slides/v1", kind: "page", title: "t", body: [{ type: "frame", h: 4, items }] });
      const before = await loadDeck(source([text]), opts);
      const placed = before.deck.resolved[0]!.els.find((e: any) => e.call === "text" && e.loc.endsWith("items[0]"))!;
      const frames: TextFrame[] = [];
      toSvg(presentationOf(before), 0, { frames });
      const frame = frames.find((f) => Math.abs(f.y / 72 - placed.y) < 0.001)!;
      expect(frame.lines.length).toBeGreaterThan(0);
      for (const line of frame.lines) {
        const x = (line.x0 + (line.x1 - line.x0) * 0.95) / 72 - placed.x;
        const after = await loadDeck(source([text, { type: "arrow", from: [x, 0], to: [x, 3.8] }]), opts);
        expect(after.deck.warnings.some((w: string) => w.includes("矢印の線") && w.includes("items[0]"))).toBe(true);
      }
    }
});

test("色の変換で表の backgroundColors の要素数を変えず、不正な指定を拒否する", async () => {
  const page = (fills: unknown[]) => loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t",
    body: [{ type: "table", rows: [["見出し"], ["本文"]], backgroundColors: fills }] }, opts);
  await page([[2, 1, "ACCENT_SOFT"]]);
  for (const fill of [[2, 1, "ACCENT_SOFT", 0.5], [2, 1], [2, 1, "ACCENT_SOFT", "all", 3]])
    await expect(page([fill])).rejects.toThrow("（table）.backgroundColors:");
});

test("棒の数は value か values の一方に書き、series の数と揃える", async () => {
  const page = (bars: object) => loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t",
    body: [{ type: "bars", ...bars }] }, opts);
  for (const bars of [
    { items: [{ name: "A" }] },
    { items: [{ name: "A", value: 1, values: [1, 2] }] },
    { items: [{ name: "A", values: [1, 2] }] },
    { series: ["x", "y"], items: [{ name: "A", value: 1 }] },
    { series: ["x", "y"], items: [{ name: "A", values: [1, 2, 3] }] },
  ]) await expect(page(bars)).rejects.toThrow("（bars）.items[0]:");
  await page({ items: [{ name: "A", value: 1 }] });
  for (const n of [2, 3, 4]) await page({ series: Array.from({ length: n }, (_, i) => `系列${i + 1}`),
    items: [{ name: "A", values: Array.from({ length: n }, (_, i) => i + 1) }] });
});

test("地の色のある text・tag・表のセルに color を書けば止め、文字の色は地の色から決める", async () => {
  const els = async (body: unknown[]) => (await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t", body }, opts)).deck.resolved[0]!.els as Record<string, any>[];
  for (const type of ["text", "tag"])
    await expect(els([{ type, text: "a", backgroundColor: "INVERSE", color: "ACCENT" }])).rejects.toThrow(`（${type}）.color: 文字の色は地の色（backgroundColor）で決まる`);
  await expect(els([{ type: "text", text: "a", fill: "PANEL" }])).rejects.toThrow("backgroundColor");
  // 札の地（STAGE_GA など）は ON_STAGE の文字になる。地のない text と tag は color を書ける
  const [ga, plain, tag] = await els([{ type: "tag", text: "GA", backgroundColor: "STAGE_GA" }, { type: "text", text: "a", color: "MUTED" }, { type: "tag", text: "b", color: "ACCENT_TEXT" }]);
  expect(ga!.color).toBe((await els([{ type: "text", text: "a", color: "ON_STAGE" }]))[0]!.color);
  expect([plain!.color, tag!.color]).toEqual((await els([{ type: "text", text: "a", color: "MUTED" }, { type: "text", text: "b", color: "ACCENT_TEXT" }])).map((e) => e.color));
  const table = (cell: object, more: object = {}) => els([{ type: "table", headerRows: 1, rows: [["見出し", "列"], [cell, "b"], ["c", "d"]], ...more }]);
  const cell = { text: "a", color: "ACCENT" };
  for (const [over, more, from] of [
    [{ backgroundColor: "PANEL" }, {}, "セルの backgroundColor"],
    [{}, { backgroundColors: [[2, "all", "ACCENT_SOFT"]] }, "表の backgroundColors の 1 番目"],
    [{}, { backgroundColors: [["all", 1, "ACCENT_SOFT"]] }, "表の backgroundColors の 1 番目"],
    [{}, { backgroundColors: [["all", "all", "PANEL"], [3, 2, "PANEL"]] }, "表の backgroundColors の 1 番目"],
  ] as const) await expect(table({ ...cell, ...over }, more)).rejects.toThrow(`rows[1][0].color: このセルの地の色は ${from}`);
  await expect(els([{ type: "table", rows: [[{ text: "見出し", color: "ACCENT" }], ["b"]] }])).rejects.toThrow("rows[0][0].color: このセルの地の色は 見出しの行");
  // 地のないセルと zebra の淡い地のセルは color を書ける。見出しの列は地を持たない
  await table(cell);
  await table(cell, { zebra: true, headerColumn: true });
  await table(cell, { backgroundColors: [[3, "all", "PANEL"]] });
});
