import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileCanvas, canvasSchema } from "../src/compile-canvas.ts";
import { defineComposer } from "@kumu/slides-core/composer";
import type { SceneNode } from "@kumu/core/scene";
import { matchFx } from "../../../tools/fixtures.ts";
const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dir, "../../../fixtures/canvas", name + ".json"), "utf8"));
const basic = () => ({ apiVersion: "canvas/v1", kind: "canvas", name: "配置", nodes: [{ id: "a", type: "card", title: "根" }, { id: "b", type: "card", title: "枝" }], edges: [{ id: "ab", from: "a", to: "b" }] });

test.each(["flow", "mindmap"])("%s の寸法・道筋・schema は同じ入力から再現できる", async (name) => {
  const input = fixture(name), r = await compileCanvas(input);
  expect(r.canvas).not.toBeNull();
  expect(r).toEqual(await compileCanvas(input));
  const c = r.canvas!;
  for (const item of [...c.nodes, ...c.groups]) {
    expect(item.rect.x).toBeGreaterThanOrEqual(0); expect(item.rect.y).toBeGreaterThanOrEqual(0);
    expect(item.rect.x + item.rect.w).toBeLessThanOrEqual(c.width + 0.01);
    expect(item.rect.y + item.rect.h).toBeLessThanOrEqual(c.height + 0.01);
  }
  matchFx(`canvas/${name}.expected.json`, { nodes: c.nodes.map(({ id, rect }) => ({ id, rect })), groups: c.groups.map(({ id, rect }) => ({ id, rect })), edges: c.edges, diagnostics: r.diagnostics });
  matchFx("canvas/schema.json", canvasSchema());
});

test.each([
  { change: (v: any) => v.nodes.push({ id: "a", type: "card", title: "重複" }), error: "重複" },
  { change: (v: any) => delete v.edges[0].id, error: "id" },
  { change: (v: any) => v.edges[0].to = "missing", error: "つなぎ先" },
  { change: (v: any) => v.nodes[0].group = "missing", error: "グループ" },
  { change: (v: any) => v.nodes[0].borderColour = "ACCENT", error: "borderColor" },
  { change: (v: any) => v.nodes[0] = { id: "a", type: "row", items: [{ type: "card", title: "文字" }] }, error: "card・stat・code" },
  { change: (v: any) => v.nodes[0] = { id: "a", type: "html", html: "<p>文字</p>" }, error: "部品" },
  { change: (v: any) => v.groups = [{ id: "x", title: "X", group: "y" }, { id: "y", title: "Y", group: "x" }], error: "輪" },
  { change: (v: any) => { v.layout = "mindmap"; v.edges = []; }, error: "根" },
  { change: (v: any) => { v.layout = "mindmap"; v.edges.push({ id: "ba", from: "b", to: "a" }); }, error: "根" },
])("不正な形は直し方を返す（$error）", async ({ change, error }) => {
  const v = basic(); change(v); const r = await compileCanvas(v); expect(r.canvas).toBeNull(); expect(r.diagnostics[0]!.message).toContain(error);
});

test("見積もりで表の行を確定してから箱の高さを決め、明示した幅を保つ", async () => {
  const r = await compileCanvas({ ...basic(), nodes: [{ id: "a", type: "table", w: 8, rows: [["列", "値"], ["長い文字".repeat(100), "行が増える"]] }, { id: "b", type: "card", title: "次" }], direction: "down" });
  expect(r.canvas).not.toBeNull(); const [a, b] = r.canvas!.nodes;
  expect(a!.rect.w).toBeGreaterThanOrEqual(576);
  expect(b!.rect.y).toBeGreaterThan(a!.rect.y + a!.rect.h);
  const table = a!.nodes.find((n) => n.kind === "table")!;
  expect(table.kind === "table" && table.rowHeights.reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(a!.rect.h);
});

test("flow 内の mindmap は外から入る辺を根判定に数えず、内側の接続位置も題の下に収まる", async () => {
  const v = basic();
  const r = await compileCanvas({ ...v, groups: [{ id: "g", title: "内側", layout: "mindmap" }], nodes: [...v.nodes.map((n) => ({ ...n, group: "g" })), { id: "c", type: "card", title: "外" }], edges: [...v.edges, { id: "ca", from: "c", to: "a" }] });
  expect(r.canvas).not.toBeNull(); const c = r.canvas!;
  expect(c.edges[0]!.curved).toBe(true); expect(c.edges[1]!.curved).toBe(false);
  expect(c.edges[0]!.points[0]!.y).toBeGreaterThan(c.groups[0]!.rect.y + 24);
});

test("composer の部品・仮想ファイルと誤りの場所を使える", async () => {
  const composer = defineComposer({ name: "canvas-test", components: { note: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "tag", text: e.text, w: "fit" }) } } });
  const v = { ...basic(), nodes: [{ id: "a", type: "note", text: "メモ" }], edges: [] };
  const r = await compileCanvas("/v/canvas.json", { composer, files: { "/v/canvas.json": JSON.stringify(v) } });
  expect(r.canvas).not.toBeNull(); expect(r.canvas!.nodes[0]!.rect.w).toBeLessThan(216);
  const bad = await compileCanvas("/v/canvas.json", { files: { "/v/canvas.json": JSON.stringify({ ...basic(), nodes: [{ id: "a", type: "card", title: 12 }], edges: [] }) } });
  expect(bad.diagnostics[0]!.file).toBe("/v/canvas.json"); expect(bad.diagnostics[0]!.path).toContain("/nodes/0");
});

test.each(["text", "tag", "list", "num", "icon", "row", "stack", "grid", "flow", "frame", "box", "arrow", "kicker", "takeaway", "spotlight"])("%s は Canvas の node に使えず、使える部品を示して止める", async (type) => {
  const r = await compileCanvas({ ...basic(), nodes: [{ id: "a", type, text: "文字", items: [], icon: "tabler:cloud", num: 1 }], edges: [] });
  expect(r.canvas).toBeNull(); expect(r.diagnostics[0]!.message).toContain(`${type} は Canvas の node に使えない`); expect(r.diagnostics[0]!.message).toContain("card・stat・code・table・image・gantt・bars");
});

test("描き足し・接続の変更・削除・再グループ化による移動を記録する", async () => {
  const v = { ...basic(), groups: [{ id: "g", title: "まとまり" }], nodes: [...basic().nodes, { id: "c", type: "card", title: "独立" }] };
  const before = (await compileCanvas(v)).canvas!;
  matchFx("canvas/growth/base.json", v);
  const changes = {
    append: { ...v, nodes: [...v.nodes, { id: "d", type: "card", title: "追加" }] },
    connect: { ...v, edges: [...v.edges, { id: "bc", from: "b", to: "c" }] },
    disconnect: { ...v, edges: [] },
    remove: { ...v, nodes: v.nodes.filter((n) => n.id !== "c") },
    regroup: { ...v, nodes: v.nodes.map((n) => n.id === "b" ? { ...n, group: "g" } : n) },
  };
  for (const [name, input] of Object.entries(changes)) {
    const after = (await compileCanvas(input)).canvas!;
    const pairs = before.nodes.flatMap((a) => { const b = after.nodes.find((n) => n.id === a.id); const unchanged = JSON.stringify(v.nodes.find((n) => n.id === a.id)) === JSON.stringify(input.nodes.find((n) => n.id === a.id)); return b && unchanged ? [[a.rect, b.rect] as const] : []; });
    const delta = (r: readonly [typeof pairs[number][0], typeof pairs[number][1]]) => [r[1].x - r[0].x, r[1].y - r[0].y];
    const ox = pairs.length ? Math.min(...pairs.map((p) => p[1].x)) - Math.min(...pairs.map((p) => p[0].x)) : 0;
    const oy = pairs.length ? Math.min(...pairs.map((p) => p[1].y)) - Math.min(...pairs.map((p) => p[0].y)) : 0;
    const distances = pairs.map((r) => Math.hypot(...delta(r))), relative = pairs.map((r) => { const [x, y] = delta(r); return Math.hypot(x - ox!, y - oy!); });
    const stats = (xs: number[]) => ({ average: xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length), max: Math.max(0, ...xs) });
    matchFx(`canvas/growth/${name}.json`, { input, movement: stats(distances), relativeMovement: stats(relative), nodes: after.nodes.map(({ id, rect }) => ({ id, rect })) });
  }
});

test("code.json の id・色・部品のような値を Canvas の構造として解釈しない", async () => {
  const r = await compileCanvas({ ...basic(), nodes: [{ id: "a", type: "code", json: { id: "a", type: "row", valign: "middle", color: "自由な値" } }], edges: [] });
  expect(r.canvas).not.toBeNull();
});

test("空の Canvas と入れ子のグループを扱い、親の枠を先に描く順で返す", async () => {
  expect((await compileCanvas({ ...basic(), nodes: [], edges: [] })).canvas).not.toBeNull();
  const r = await compileCanvas({ ...basic(), groups: [{ id: "inner", title: "内側", group: "outer" }, { id: "outer", title: "外側" }], nodes: basic().nodes.map((n) => ({ ...n, group: "inner" })) });
  expect(r.canvas).not.toBeNull(); expect(r.canvas!.groups.map((g) => g.id)).toEqual(["outer", "inner"]);
});

test("card は幅を書かなければ文字に合わせ、長い文は 3 in で折り返す。幅を書けばそのまま使う", async () => {
  const width = async (node: Record<string, unknown>) => (await compileCanvas({ ...basic(), nodes: [{ id: "a", type: "card", ...node }], edges: [] })).canvas!.nodes[0]!.rect.w;
  const short = await width({ title: "短い" }), icon = await width({ title: "短い", icon: "tabler:database" });
  expect(short).toBeLessThan(100); expect(icon).toBeGreaterThan(short); expect(icon).toBeLessThan(150);
  const long = await width({ title: "長い文", text: "長い本文が続いて 3 in で折り返されるはずの文章をここに書いておくので幅は 3 in を超えない" });
  expect(long).toBeLessThanOrEqual(216); expect(long).toBeGreaterThan(150);
  expect(await width({ title: "短い", w: 3 })).toBe(216);
  // 番号の丸は右端に届かないので、縮める幅を決めない
  expect(await width({ title: "番号付き", text: "手順の 1 つ目", num: 1 })).toBeLessThan(150);
});

test("card の文字幅は箇条書きの字下げも含め、短い単語を折り返さない", async () => {
  const result = await compileCanvas({ ...basic(), nodes: [{ id: "a", type: "card", text: "- Hello" }], edges: [] });
  const texts: Extract<SceneNode<"resolved">, { kind: "text" }>[] = [];
  const walk = (n: SceneNode<"resolved">): void => { if (n.kind === "group") n.children.forEach(walk); else if (n.kind === "text") texts.push(n); };
  result.canvas!.nodes[0]!.nodes.forEach(walk);
  expect(texts.flatMap((n) => n.lines)).toHaveLength(1);
});

test("背景・接続線の配色キーを解決し、既定はクリーム色にする", async () => {
  const r = await compileCanvas(basic());
  expect(r.canvas!.background.hex).toBe("F9F7F4");
  expect((await compileCanvas({ ...basic(), theme_name: "white" })).canvas!.background.hex).toBe("FFFFFF");
  expect(r.canvas!.edges[0]!.color.hex).toMatch(/^[A-F0-9]{6}$/);
  const themed = await compileCanvas({ ...basic(), theme_name: "navy", edges: [{ ...basic().edges[0], color: "STAGE_OSS" }] });
  expect(themed.canvas!.background.hex).toBe("F9F7F4");
  expect(themed.canvas!.edges[0]!.color.hex).toBe("2272B4");
});

test("Canvas の角丸は既定で 0.15 inch、テーマの明示値を優先する", async () => {
  const v = { ...basic(), nodes: [{ id: "a", type: "card", title: "角丸" }], edges: [] };
  const radius = async (input: typeof v | Record<string, unknown>) => {
    const c = (await compileCanvas(input)).canvas!;
    const radii = (ns: readonly SceneNode[]): number[] => ns.flatMap((n) => n.kind === "group" ? radii(n.children) : n.kind === "shape" && n.cornerRadius !== undefined ? [n.cornerRadius] : []);
    return radii(c.nodes[0]!.nodes)[0];
  };
  expect(await radius(v)).toBeCloseTo(10.8);
  expect(await radius({ ...v, theme: { cornerRadius: 0.2 } })).toBeCloseTo(14.4);
});

test("矢印のラベルは文字の幅で線の近くに置き、既定の線を太くする", async () => {
  const v = { ...basic(), edges: [{ ...basic().edges[0], label: "送る" }] };
  const c = (await compileCanvas(v)).canvas!, e = c.edges[0]!;
  expect(e.width).toBe(2.25);
  const label = e.label[0]!;
  expect(label.kind).toBe("group");
  if (label.kind !== "group") return;
  expect(label.children).toHaveLength(1);
  const text = label.children[0]!;
  expect(text.kind).toBe("text");
  if (text.kind !== "text") return;
  expect(text.rect.w).toBeLessThan(80);
  expect(text.lines[0]!.pieces[0]!.fontSize).toBe(13);
  expect(label.transform![4]! + text.rect.w / 2).toBeCloseTo((e.points[0]!.x + e.points.at(-1)!.x) / 2);
  const lineY = (e.points[0]!.y + e.points.at(-1)!.y) / 2, top = label.transform![5]!, bottom = top + text.rect.h;
  expect(top >= lineY || bottom <= lineY).toBe(true);
  expect(Math.min(Math.abs(top - lineY), Math.abs(bottom - lineY))).toBeLessThanOrEqual(8);
  expect((await compileCanvas({ ...v, edges: [{ ...v.edges[0], lineWidth: 1 }] })).canvas!.edges[0]!.width).toBe(1);
});

test.each([{ layout: "flow", direction: "right" }, { layout: "flow", direction: "down" }, { layout: "mindmap", direction: "right" }])("$layout/$direction の複数行ラベルを全体の画像範囲に収める", async (settings) => {
  const c = (await compileCanvas({ ...basic(), ...settings, edges: [{ ...basic().edges[0], label: "first<br>second<br>third" }] })).canvas!;
  expect(c).not.toBeNull();
  for (const edge of c.edges) for (const label of edge.label) {
    expect(label.kind).toBe("group");
    if (label.kind !== "group") continue;
    const x = label.transform![4]!, y = label.transform![5]!;
    expect(x).toBeGreaterThanOrEqual(0); expect(y).toBeGreaterThanOrEqual(0);
    for (const child of label.children) if (child.kind === "text") {
      expect(x + child.rect.x + child.rect.w).toBeLessThanOrEqual(c.width);
      expect(y + child.rect.y + child.rect.h).toBeLessThanOrEqual(c.height);
    }
  }
});

test.each([false, true])("mindmap の長いラベルを左右・複数階層のカードの間に収める（入れ子: %s）", async (nested) => {
  const ids = ["root", "left", "right", "deep", "branch1", "branch2", "branch3"];
  const c = (await compileCanvas({
    ...basic(), layout: nested ? "flow" : "mindmap",
    groups: nested ? [{ id: "map", title: "内側", layout: "mindmap" }] : [],
    nodes: ids.map((id) => ({ id, type: "card", title: id, ...(nested ? { group: "map" } : {}) })),
    edges: [["root", "left"], ["root", "right"], ["left", "deep"], ["left", "branch1"], ["left", "branch2"], ["left", "branch3"]].map(([from, to], i) => ({ id: `e${i}`, from, to, label: `A long descriptive relationship${i % 2 ? "<br>second line" : ""}` })),
  })).canvas!;
  for (const edge of c.edges) for (const label of edge.label) {
    if (label.kind !== "group") throw new Error("ラベルがない");
    const text = label.children[0]!;
    if (text.kind !== "text") throw new Error("文字がない");
    const x = label.transform![4]!, w = text.rect.w;
    const endpoints = [edge.from, edge.to].map((id) => c.nodes.find((n) => n.id === id)!.rect).sort((a, b) => a.x - b.x);
    expect(x).toBeGreaterThanOrEqual(endpoints[0]!.x + endpoints[0]!.w);
    expect(x + w).toBeLessThanOrEqual(endpoints[1]!.x);
  }
});

test.each([{ direction: "right", nested: false }, { direction: "down", nested: false }, { direction: "right", nested: true }, { direction: "down", nested: true }])("flow の並行する複数行ラベルは重ならない（$direction、入れ子: $nested）", async ({ direction, nested }) => {
  const c = (await compileCanvas({
    ...basic(), direction,
    groups: nested ? [{ id: "g", title: "内側", direction }] : [],
    nodes: ["a", "b"].map((id) => ({ id, type: "card", title: id, ...(nested ? { group: "g" } : {}) })),
    edges: [0, 1].map((i) => ({ id: `edge${i}`, from: "a", to: "b", label: "first<br>second<br>third<br>fourth" })),
  })).canvas!;
  const boxes = c.edges.map((e) => {
    const group = e.label[0]!;
    if (group.kind !== "group" || group.children[0]!.kind !== "text") throw new Error("ラベルがない");
    const rect = group.children[0]!.rect;
    return { x: group.transform![4]!, y: group.transform![5]!, w: rect.w, h: rect.h };
  });
  const [a, b] = boxes;
  expect(a!.x + a!.w <= b!.x || b!.x + b!.w <= a!.x || a!.y + a!.h <= b!.y || b!.y + b!.h <= a!.y).toBe(true);
  if (nested) for (const box of boxes) {
    const scope = c.groups[0]!.rect;
    expect(box.x).toBeGreaterThanOrEqual(scope.x); expect(box.y).toBeGreaterThanOrEqual(scope.y);
    expect(box.x + box.w).toBeLessThanOrEqual(scope.x + scope.w); expect(box.y + box.h).toBeLessThanOrEqual(scope.y + scope.h);
  }
});

test("文字 lint は表・リスト・値・図の表示文字と composer の展開後を検査する", async () => {
  for (const element of [
    { type: "table", rows: [["TODO"]] },
    { type: "stat", value: "TODO", subtitle: "補足" },
    { type: "card", title: "見出し", text: "**TO**DO" },
    { type: "bars", items: [{ name: "TODO", value: 1 }] },
    { type: "gantt", periods: ["TODO"], rows: [{ name: "作業" }] },
    { type: "code", json: { text: "TODO" } },
  ]) {
    const r = await compileCanvas({ ...basic(), name: "表示しない TODO", nodes: [{ id: "a", ...element }], edges: [] });
    expect(r.canvas, JSON.stringify(r.diagnostics)).not.toBeNull();
    expect(r.diagnostics.some((d) => d.rule === "text/leftover"), element.type).toBe(true);
  }
  const composer = defineComposer({ name: "lint-test", components: { note: { schema: { required: {} }, expand: () => ({ type: "tag", text: "TODO" }) } } });
  const r = await compileCanvas({ ...basic(), nodes: [{ id: "a", type: "note" }], edges: [] }, { composer });
  expect(r.diagnostics.some((d) => d.rule === "text/leftover")).toBe(true);
  const metadata = await compileCanvas({ ...basic(), name: "TODO" });
  expect(metadata.diagnostics.some((d) => d.rule === "text/leftover")).toBe(false);
  const labels = await compileCanvas({ ...basic(), groups: [{ id: "g", title: "TODO" }], edges: [{ ...basic().edges[0], label: "TODO" }] });
  expect(labels.diagnostics.filter((d) => d.rule === "text/leftover")).toHaveLength(2);
  expect(labels.diagnostics.filter((d) => d.rule === "text/leftover").map((d) => d.path).sort()).toEqual(["/edges/0", "/groups/0"]);
});

test("単位をまたぐ線は、間の箱を避けて直角に引き、並んだ箱は曲がらずにつなぐ", async () => {
  const { routeAround } = await import("../src/route.ts");
  const a = { x: 0, y: 0, w: 100, h: 60 }, b = { x: 400, y: 10, w: 100, h: 60 }, wall = { x: 200, y: -20, w: 60, h: 120 };
  expect(routeAround(a, b, [])).toEqual([{ x: 100, y: 35 }, { x: 400, y: 35 }]);
  const around = routeAround(a, b, [wall])!;
  expect(around[0]!.x === 100 || around[0]!.y === 60 || around[0]!.y === 0).toBe(true);
  const last = around.at(-1)!;
  expect(last.x === b.x || last.x === b.x + b.w || last.y === b.y || last.y === b.y + b.h).toBe(true);
  // どの区間も、広げた壁の内側を通らない
  for (let i = 1; i < around.length; i++) {
    const p = around[i - 1]!, q = around[i]!, horizontal = p.y === q.y;
    expect(horizontal || p.x === q.x).toBe(true);
    const lo = Math.min(horizontal ? p.x : p.y, horizontal ? q.x : q.y), hi = Math.max(horizontal ? p.x : p.y, horizontal ? q.x : q.y);
    const crosses = horizontal ? p.y > wall.y && p.y < wall.y + wall.h && lo < wall.x + wall.w && hi > wall.x : p.x > wall.x && p.x < wall.x + wall.w && lo < wall.y + wall.h && hi > wall.y;
    expect(crosses).toBe(false);
  }
});

test("グループをまたぐ線はほかの箱の後ろを通らず、ラベルは横の区間の上に置く", async () => {
  const r = await compileCanvas({ ...basic(), groups: [{ id: "g1", title: "左" }, { id: "g2", title: "右" }], nodes: [{ id: "a", group: "g1", type: "card", title: "始点" }, { id: "m", type: "card", title: "間の箱" }, { id: "b", group: "g2", type: "card", title: "終点" }], edges: [{ id: "am", from: "a", to: "m" }, { id: "mb", from: "m", to: "b" }, { id: "ab", from: "a", to: "b", label: "またぐ" }] });
  const c = r.canvas!, m = c.nodes.find((n) => n.id === "m")!.rect, edge = c.edges.find((e) => e.id === "ab")!;
  for (let i = 1; i < edge.points.length; i++) {
    const p = edge.points[i - 1]!, q = edge.points[i]!;
    const inside = (x: number, y: number) => x > m.x && x < m.x + m.w && y > m.y && y < m.y + m.h;
    expect(inside((p.x + q.x) / 2, (p.y + q.y) / 2)).toBe(false);
  }
  const label = edge.label[0]!, ly = label.kind === "group" ? label.transform![5] : 0;
  expect(edge.points.some((p, i) => i > 0 && p.y === edge.points[i - 1]!.y && ly < p.y)).toBe(true);
});

test("近い箱の接続は遠くの箱に影響されず、長い壁では探索範囲を広げて迂回する", async () => {
  const { routeAround } = await import("../src/route.ts");
  const a = { x: 0, y: 0, w: 100, h: 60 }, b = { x: 400, y: 10, w: 100, h: 60 };
  const distant = Array.from({ length: 120 }, (_, i) => ({ x: 10000 + i * 137, y: 5000 + i * 53, w: 100 + i, h: 40 + i }));
  expect(routeAround(a, b, distant)).toEqual(routeAround(a, b, []));
  const path = routeAround(a, b, [{ x: 200, y: -1000, w: 60, h: 2000 }])!;
  expect(path).not.toBeNull();
  expect(path.some((p) => p.y <= -1012 || p.y >= 1012)).toBe(true);
});

test("120 枚と 21 本のグループ間接続を持つ図をライブ更新の時間内に組める", async () => {
  const groups = Array.from({ length: 8 }, (_, i) => ({ id: `g${i}`, title: `Group ${i}`, direction: "down" }));
  const nodes = groups.flatMap((g, i) => Array.from({ length: 15 }, (_, j) => ({ id: `n${i}_${j}`, group: g.id, type: "card", w: 1.2 + (i * 15 + j) * .013, title: `Node ${i}-${j}`, text: "content<br>".repeat(1 + (i * 15 + j) % 13) + "end" })));
  const local = groups.flatMap((_, i) => Array.from({ length: 14 }, (_, j) => ({ id: `l${i}_${j}`, from: `n${i}_${j}`, to: `n${i}_${j + 1}` })));
  const cross = groups.slice(1).flatMap((_, i) => [0, 7, 14].map((j) => ({ id: `x${i}_${j}`, from: `n${i}_${j}`, to: `n${i + 1}_${j}` })));
  const start = performance.now();
  const result = await compileCanvas({ ...basic(), groups, nodes, edges: [...local, ...cross] });
  expect(result.canvas).not.toBeNull();
  // 以前は約 6 秒。通常は 0.1 秒程度なので、低速な CI にも余裕を残す。
  expect(performance.now() - start).toBeLessThan(2000);
});
