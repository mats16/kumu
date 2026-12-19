import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileCanvas, canvasSchema } from "../src/compile-canvas.ts";
import { defineComposer } from "@kumu/elements/composer";
import type { CanvasEdge, CanvasGraphic } from "@kumu/core/canvas";
import { matchFx } from "../../../tools/fixtures.ts";
const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dir, "../../../fixtures/canvas", name + ".json"), "utf8"));
const basic = () => ({ apiVersion: "canvas/v1", kind: "canvas", name: "配置", nodes: [{ id: "a", type: "card", title: "根" }, { id: "b", type: "card", title: "枝" }], edges: [{ id: "ab", from: "a", to: "b" }] });

test("配置の切り替えは元の図を変えず、指定した配置での再コンパイルと一致する", async () => {
  const input = fixture("mindmap");
  const { canvas, layoutControls } = await compileCanvas(input, { layoutControls: true });
  const view = { layout: "flow", direction: "down" } as const;
  expect(await layoutControls!.resolve(view)).toEqual((await compileCanvas({ ...input, ...view })).canvas!);
  expect(canvas).toEqual((await compileCanvas(input)).canvas);
});

test("マインドマップに切り替えられない場合も原稿の位置を返す", async () => {
  const input = { ...basic(), edges: [] };
  const { layoutControls } = await compileCanvas(input, { layoutControls: true });
  const view = { layout: "mindmap", direction: "right" } as const;
  const direct = await compileCanvas({ ...input, ...view });
  await expect(layoutControls!.resolve(view)).rejects.toMatchObject({ origin: direct.diagnostics[0]!.origin });
});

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
  { change: (v: any) => v.nodes.push({ id: "a", type: "card", title: "重複" }), error: "Duplicate id" },
  { change: (v: any) => delete v.edges[0].id, error: "id" },
  { change: (v: any) => v.edges[0].to = "missing", error: "unknown endpoint" },
  { change: (v: any) => v.nodes[0].group = "missing", error: "unknown group" },
  { change: (v: any) => v.nodes[0].badge = "", error: "badge" },
  { change: (v: any) => v.nodes[0].text = "[参照](#p12)", error: "Page links" },
  { change: (v: any) => v.nodes[0].borderColour = "ACCENT", error: "borderColor" },
  { change: (v: any) => v.nodes[0] = { id: "a", type: "row", items: [{ type: "card", title: "文字" }] }, error: "card, stat, code" },
  { change: (v: any) => v.nodes[0] = { id: "a", type: "html", html: "<p>文字</p>" }, error: "unknown element" },
  { change: (v: any) => v.groups = [{ id: "x", title: "X", group: "y" }, { id: "y", title: "Y", group: "x" }], error: "cycle" },
  { change: (v: any) => { v.layout = "mindmap"; v.edges = []; }, error: "root" },
  { change: (v: any) => { v.layout = "mindmap"; v.edges.push({ id: "ba", from: "b", to: "a" }); }, error: "root" },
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
  expect(r.canvas).toBeNull(); expect(r.diagnostics[0]!.message).toContain(`${type} is not a Canvas node type`); expect(r.diagnostics[0]!.message).toContain("card, stat, code, table, image, gantt, bars");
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

test("code の改行が LF・CRLF・CR のいずれでも行の高さと強調範囲が一致する", async () => {
  const compile = async (code: string) => (await compileCanvas({
    ...basic(), nodes: [{ id: "a", type: "code", code, highlightLines: [1] }], edges: [],
  })).canvas;
  const lf = await compile("a\nb");
  expect(lf).not.toBeNull();
  expect(await compile("a\r\nb")).toEqual(lf);
  expect(await compile("a\rb")).toEqual(lf);
});

test("code.json の id・色・部品のような値を Canvas の構造として解釈しない", async () => {
  const r = await compileCanvas({ ...basic(), nodes: [{ id: "a", type: "code", json: { id: "a", type: "row", valign: "middle", color: "自由な値" } }], edges: [] });
  expect(r.canvas).not.toBeNull();
});

test("空の Canvas と入れ子のグループを扱い、親の枠を先に描く順で返す", async () => {
  expect((await compileCanvas({ ...basic(), nodes: [], edges: [] })).canvas).not.toBeNull();
  const r = await compileCanvas({ ...basic(), groups: [{ id: "inner", title: "内側", group: "outer" }, { id: "outer", title: "外側" }], nodes: basic().nodes.map((n) => ({ ...n, group: "inner" })) });
  expect(r.canvas).not.toBeNull(); expect(r.canvas!.groups.map((g) => g.id)).toEqual(["outer", "inner"]);
  const [outer, inner] = r.canvas!.groups;
  for (const [frame, children] of [[outer!, [inner!]], [inner!, r.canvas!.nodes]] as const) {
    const { x, y, w, h } = frame.rect;
    const padding = Math.min(...children.map((n) => n.rect.x)) - x;
    expect(x + w - Math.max(...children.map((n) => n.rect.x + n.rect.w))).toBeCloseTo(padding);
    expect(y + h - Math.max(...children.map((n) => n.rect.y + n.rect.h))).toBeCloseTo(padding);
  }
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
  const texts: Extract<CanvasGraphic, { kind: "text" }>[] = [];
  const walk = (n: CanvasGraphic): void => { if (n.kind === "group") n.children.forEach(walk); else if (n.kind === "text") texts.push(n); };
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
    const radii = (ns: readonly CanvasGraphic[]): number[] => ns.flatMap((n) => n.kind === "group" ? radii(n.children) : n.kind === "shape" && n.cornerRadius !== undefined ? [n.cornerRadius] : []);
    return radii(c.nodes[0]!.nodes)[0];
  };
  const gantt = { id: "a", type: "gantt", periods: ["A"], rows: [{ name: "X", bars: [{ from: 1, to: 1 }] }] };
  for (const cornerRadius of [0, .1]) {
    expect(await radius({ ...v, nodes: [gantt], theme: { cornerRadius } })).toBeCloseTo(cornerRadius * 72);
  }
  expect(await radius({ ...v, nodes: [{ ...gantt, shape: "rectangle" }] })).toBe(0);
  const tall = { ...v, nodes: [{ id: "a", type: "card", title: "A", h: 3, shape: "pill" }] };
  const card = (await compileCanvas(tall)).canvas!.nodes[0]!;
  expect(card.rect.w).toBeLessThan(card.rect.h);
  expect(await radius(tall)).toBeCloseTo(card.rect.w / 2);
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
  const c = (await compileCanvas({ ...basic(), ...settings, edges: [{ ...basic().edges[0], label: "first<br>second<br>third<br>fourth<br>fifth" }] })).canvas!;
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

function labelRect(edge: CanvasEdge) {
  const group = edge.label[0]!;
  if (group.kind !== "group" || group.children[0]!.kind !== "text") throw new Error("ラベルがない");
  return { ...group.children[0].rect, x: group.transform![4], y: group.transform![5] };
}

function expectClearPath(edge: CanvasEdge, paths: CanvasEdge[]) {
  const { x, y, w, h } = labelRect(edge);
  for (const { points } of paths) for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    expect(Math.max(a.x, b.x) <= x || Math.min(a.x, b.x) >= x + w || Math.max(a.y, b.y) <= y || Math.min(a.y, b.y) >= y + h).toBe(true);
  }
}

test.each([{ direction: "right", nested: false }, { direction: "down", nested: false }, { direction: "right", nested: true }, { direction: "down", nested: true }])("flow の並行する複数行ラベルは重ならない（$direction、入れ子: $nested）", async ({ direction, nested }) => {
  const c = (await compileCanvas({
    ...basic(), direction,
    groups: nested ? [{ id: "g", title: "内側", direction }] : [],
    nodes: ["a", "b"].map((id) => ({ id, type: "card", title: id, ...(nested ? { group: "g" } : {}) })),
    edges: [0, 1].map((i) => ({ id: `edge${i}`, from: "a", to: "b", label: "first<br>second<br>third<br>fourth" })),
  })).canvas!;
  const boxes = c.edges.map(labelRect);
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
  const { routeAround } = await import("@kumu/core/route");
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

test("グループをまたぐ線はほかの箱を避け、横の区間の上に別の線があればラベルを下に置く", async () => {
  const r = await compileCanvas({ ...basic(), groups: [{ id: "g1", title: "左" }, { id: "g2", title: "右" }], nodes: [{ id: "a", group: "g1", type: "card", title: "始点" }, { id: "m", type: "card", title: "間の箱" }, { id: "b", group: "g2", type: "card", title: "終点" }], edges: [{ id: "am", from: "a", to: "m" }, { id: "mb", from: "m", to: "b" }, { id: "ab", from: "a", to: "b", label: "またぐ" }] });
  const c = r.canvas!, m = c.nodes.find((n) => n.id === "m")!.rect, edge = c.edges.find((e) => e.id === "ab")!;
  for (let i = 1; i < edge.points.length; i++) {
    const p = edge.points[i - 1]!, q = edge.points[i]!;
    const inside = (x: number, y: number) => x > m.x && x < m.x + m.w && y > m.y && y < m.y + m.h;
    expect(inside((p.x + q.x) / 2, (p.y + q.y) / 2)).toBe(false);
  }
  const label = labelRect(edge);
  expect(edge.points.some((p, i) => i > 0 && p.y === edge.points[i - 1]!.y && label.y === p.y + 8)).toBe(true);
  expectClearPath(edge, c.edges);
});

test("グループに入る線は、後で指定した往復のラベルを横切らない", async () => {
  const c = (await compileCanvas({
    ...basic(), groups: [{ id: "g", title: "取り置きの連絡", direction: "down" }],
    nodes: [
      { id: "book", type: "card", title: "書架から取る" },
      { id: "hold", group: "g", type: "card", title: "取り置く" },
      { id: "send", group: "g", type: "card", title: "メールを送る" },
      { id: "fix", group: "g", type: "card", title: "送信先を直す" },
    ],
    edges: [
      { id: "enter", from: "book", to: "hold" }, { id: "notify", from: "hold", to: "send" },
      { id: "bounce", from: "send", to: "fix", label: "宛先不明" }, { id: "retry", from: "fix", to: "send", label: "再送" },
    ],
  })).canvas!;
  for (const edge of c.edges.slice(2)) expectClearPath(edge, [c.edges[0]!]);
});

test("グループの幅は見出しの一文字より狭くしない", async () => {
  const c = (await compileCanvas({
    ...basic(), groups: [{ id: "g", title: "{80:東}" }],
    nodes: [{ id: "a", group: "g", type: "card", title: "港" }], edges: [],
  })).canvas!;
  expect(c.groups[0]!.rect.w).toBeGreaterThanOrEqual(80 + 48);
});

test("グループの見出しの文字サイズが無限大になれば原稿の位置を知らせる", async () => {
  const r = await compileCanvas({ ...basic(), groups: [{ id: "g", title: "{" + "9".repeat(309) + ":東}" }] });
  expect(r.canvas).toBeNull();
  expect(r.diagnostics[0]).toMatchObject({ rule: "build/spec-error", path: "/groups/0" });
});

test.each([{ direction: "down", extra: true }, { direction: "down", extra: false }, { direction: "right", extra: false }])("グループに入る線のラベルはカードと見出しを避ける（$direction、途中の箱: $extra）", async ({ direction, extra }) => {
  const c = (await compileCanvas({
    ...basic(), direction, groups: [{ id: "g", title: "取り置き連絡", direction }],
    nodes: [
      { id: "a", type: "card", title: "仮審査" },
      { id: "b", group: "g", type: "card", title: "資料を集める", ...(extra ? { h: 1 } : { text: "事前書類" }) },
      ...(extra ? [{ id: "m", group: "g", type: "card", title: "内容を調べる" }] : []),
      { id: "z", group: "g", type: "card", title: "メールを送る" },
    ],
    edges: [
      { id: "entry", from: "a", to: "z", label: "承認済み" },
      ...(extra ? [{ id: "check", from: "b", to: "m" }] : []),
      { id: "send", from: extra ? "m" : "b", to: "z" },
    ],
  })).canvas!;
  const group = c.groups[0]!, title = group.nodes[0]!;
  if (title.kind !== "text") throw new Error("見出しがない");
  const { x, y, w, h } = labelRect(c.edges[0]!);
  const header = { x: group.rect.x + 24, y: group.rect.y + 12, w: title.lines[0]!.w, h: title.rect.h };
  for (const r of [header, ...c.nodes.map((n) => n.rect)]) {
    expect(x + w <= r.x || x >= r.x + r.w || y + h <= r.y || y >= r.y + r.h).toBe(true);
  }
});

test.each([false, true])("分岐のラベルは辺の記述順によらずもう一方の線を避ける（逆順: %s）", async (reverse) => {
  const branches = [{ id: "az", from: "a", to: "z" }, { id: "ab", from: "a", to: "b", label: "要確認" }];
  const c = (await compileCanvas({
    ...basic(), groups: [{ id: "g", title: "連絡" }],
    nodes: [
      { id: "a", type: "card", title: "仮審査" },
      { id: "b", group: "g", type: "card", title: "確認" },
      { id: "z", group: "g", type: "card", title: "通知" },
    ],
    edges: [...(reverse ? branches.reverse() : branches), { id: "bz", from: "b", to: "z" }],
  })).canvas!;
  expectClearPath(c.edges.find((e) => e.id === "ab")!, c.edges);
});

test.each([false, true])("区間の中央では上下とも枠にかかるラベルは線に沿ってずらす（ラベルより短い区間: %s）", async (short) => {
  const titles = short ? ["申請書の受理", "申請書の審査", "通知書の準備", "通知書の送信"] : ["資料受理", "審査完了", "通知準備", "通知送信"];
  const c = (await compileCanvas({
    ...basic(), groups: [{ id: "g1", title: "審査", direction: "down" }, { id: "g2", title: "通知", direction: "right" }],
    nodes: ["a", "b", "c", "d"].map((id, i) => ({ id, type: "card", group: i < 2 ? "g1" : "g2", title: titles[i] })),
    edges: [
      { id: "ab", from: "a", to: "b" }, ...(short ? [] : [{ id: "cd", from: "c", to: "d" }]),
      { id: "send", from: short ? "a" : "b", to: "d", label: "審査を終えたら通知を送る" },
      { id: "prepare", from: short ? "b" : "a", to: "c", label: "資料を受け取ったら準備へ" },
    ],
  })).canvas!;
  const left = c.groups.find((g) => g.id === "g1")!.rect, right = c.groups.find((g) => g.id === "g2")!.rect;
  for (const edge of c.edges.slice(-2)) {
    const { x, w } = labelRect(edge);
    expect(x).toBeGreaterThan(left.x + left.w);
    expect(x + w).toBeLessThan(right.x);
    expectClearPath(edge, c.edges);
  }
});

test("隣のグループの余白を避けるためにラベルをカードの裏に隠さない", async () => {
  const c = (await compileCanvas({
    ...basic(), direction: "down", groups: [
      { id: "o", title: "申請" }, { id: "l", title: "承認", group: "o", direction: "down" }, { id: "r", title: "受取", group: "o", direction: "down" },
    ],
    nodes: [
      { id: "a", type: "card", title: "連絡" },
      ...["内容を確認", "照会", "判断", "承認"].map((title, i) => ({ id: "l" + i, type: "card", title, group: "l", ...(i === 0 ? { h: 2 } : {}) })),
      ...["受理", "報告"].map((title, i) => ({ id: "r" + i, type: "card", title, group: "r" })),
    ],
    edges: [
      { id: "enter", from: "a", to: "l3", label: "書類を回収して承認" },
      ...[["l0", "l1"], ["l1", "l2"], ["l2", "l3"], ["r0", "r1"], ["l0", "r0"]].map(([from, to]) => ({ id: from + "_" + to, from, to })),
    ],
  })).canvas!;
  const { x, y, w, h } = labelRect(c.edges[0]!);
  for (const { rect: r } of c.nodes) expect(x + w <= r.x || x >= r.x + r.w || y + h <= r.y || y >= r.y + r.h).toBe(true);
});

test("上からグループへ入る線は複数行の見出しを避ける", async () => {
  const c = (await compileCanvas({
    ...basic(), direction: "down", groups: [{ id: "g", title: "取り置き連絡と送信先の確認" }],
    nodes: [{ id: "a", type: "card", title: "上から" }, { id: "b", group: "g", type: "card", title: "メールを送る" }],
  })).canvas!;
  const frame = c.groups[0]!.rect, card = c.nodes[1]!.rect;
  const points = c.edges[0]!.points;
  const entry = points.find((p, i) => i && points[i - 1]!.y < frame.y && p.y >= frame.y)!;
  expect(entry.x <= card.x || entry.x >= card.x + card.w).toBe(true);
});

test("近い箱の接続は遠くの箱に影響されず、長い壁では探索範囲を広げて迂回する", async () => {
  const { routeAround } = await import("@kumu/core/route");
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

test("composer の row は比率・固定幅・矢印を反映し、入りきらない列を拒否する", async () => {
  const row = async (first: number | undefined, itemRatios?: number[]) => {
    const composer = defineComposer({ name: "pair", components: { pair: { schema: { required: {} }, expand: () => ({
      type: "row", arrows: true, gap: .25, ...(itemRatios && { itemRatios }),
      items: [{ type: "tag", text: "A", ...(first && { w: first }) }, { type: "tag", text: "B" }],
    }) } } });
    return compileCanvas({ ...basic(), nodes: [{ id: "a", type: "pair" }], edges: [] }, { composer });
  };
  const nodes = (await row(undefined, [1, 2])).canvas!.nodes[0]!.nodes;
  expect(nodes.filter((n) => n.kind === "line")).toHaveLength(3);
  expect(nodes.filter((n) => n.kind === "group").map((n) => n.transform[4])).toEqual([0, 84]);
  expect((await row(2)).canvas!.nodes[0]!.nodes.at(-1)).toMatchObject({ transform: [1, 0, 0, 1, 162, 0] });
  expect((await row(3)).diagnostics[0]!.message).toContain("do not fit in the row");
  expect((await row(undefined, [1])).diagnostics[0]!.message).toContain("itemRatios");
});

test("印や文字が入らない箱を描く前に幅の直し方を返す", async () => {
  for (const node of [{ type: "card", icon: "tabler:database", title: "A", w: .5 }, { type: "card", title: "例", w: .4 }, { type: "stat", value: "1", w: .4 }]) {
    const result = await compileCanvas({ ...basic(), nodes: [{ id: "a", ...node }], edges: [] });
    expect(result.canvas).toBeNull();
    expect(result.diagnostics[0]!.message).toContain("Increase w");
  }
});

test("Canvas のスキーマに箱の既定値と棒の範囲表示を載せる", () => {
  const defs = canvasSchema().$defs as Record<string, any>;
  expect(JSON.stringify(defs)).not.toContain("#p12");
  expect(defs.themeInline.properties.cornerRadius.description).toContain("0.15");
  expect(defs.canvas_el_card.properties.text.description).toContain("https://");
  expect(defs.canvas_el_card.properties.fontSize.description).toContain("14");
  expect(defs.canvas_el_table.properties.headerColumn.description).toContain("false");
  expect(defs.canvas_el_bars.properties.ticks.description).toContain("range");
  expect(defs.canvas_el_card.properties).not.toHaveProperty("x");
});

test("長い番号は印を広げて 1 行に収め、カードより長ければ診断する", async () => {
  const card = (num: string) => compileCanvas({ ...basic(), nodes: [{ id: "a", type: "card", num }], edges: [] });
  for (const num of ["2026", "001-002-003-004"]) {
    const item = (await card(num)).canvas!.nodes[0]!;
    const label = item.nodes.find((n) => n.kind === "text")!;
    expect(label.lines).toHaveLength(1);
    expect(label.rect.y).toBeGreaterThanOrEqual(0);
    expect(label.rect.x + label.rect.w).toBeLessThanOrEqual(item.rect.w);
  }
  expect((await card("0123456789".repeat(5))).diagnostics[0]!.message).toContain("num");
});

test("横棒・縦棒・表は h の余白を中身に配分する", async () => {
  const chart = (horizontal: boolean) => ({ type: "bars", horizontal, items: [{ name: "A", value: 1 }] });
  for (const node of [chart(true), chart(false), { type: "table", rows: [["項目"], ["値"]] }]) {
    const result = await compileCanvas({ ...basic(), nodes: [{ id: "a", ...node, h: 4 }], edges: [] });
    const item = result.canvas!.nodes[0]!;
    expect(item.rect.h).toBeCloseTo(288);
    expect(item.nodes.some((n) => "rect" in n && n.rect.h > 200)).toBe(true);
  }
});

test("composer の text は枠の線種・太さ・上下位置と段落間隔を保つ", async () => {
  const composer = defineComposer({ name: "label", components: { label: { schema: { required: {} }, expand: () => ({
    type: "text", text: "A\nB", borderColor: "ACCENT", borderWidth: 2, dash: true, h: 2, valign: "bottom", paragraphSpacing: 8,
  }) } } });
  const result = await compileCanvas({ ...basic(), nodes: [{ id: "a", type: "label" }], edges: [] }, { composer });
  const [frame, label] = result.canvas!.nodes[0]!.nodes;
  expect(frame).toMatchObject({ kind: "shape", strokeWidth: 2, dashed: true, stroke: expect.any(String) });
  if (label?.kind !== "text") throw new Error("文字がない");
  expect(label.rect.y + label.rect.h).toBeCloseTo(144);
  expect(label.lines[1]!.baseline - label.lines[0]!.baseline).toBeCloseTo(14 * 1.35 + 8);
});

test("角丸のカードの装飾帯は省き、棒の強調色と折れ線の印を箱に収める", async () => {
  const result = await compileCanvas({ ...basic(), nodes: [
    { id: "a", type: "card", title: "A", shape: "pill", accentBar: { side: "left", color: "ACCENT" } },
    { id: "b", type: "bars", items: [{ name: "A", value: 1, highlight: true }, { name: "B", value: 2 }], lineChart: { values: [1, 2] } },
    { id: "c", type: "gantt", periods: ["A", "B"], rows: [{ name: "X", marks: [{ at: 3, text: "完了" }] }] },
  ], edges: [] });
  expect(result.diagnostics.some((d) => d.message.includes("accentBar"))).toBe(true);
  const [card, bars, gantt] = result.canvas!.nodes;
  expect(card!.nodes.filter((n) => n.kind === "shape")).toHaveLength(1);
  const shapes = bars!.nodes.filter((n) => n.kind === "shape");
  expect(shapes[0]!.fill).not.toBe(shapes[2]!.fill);
  for (const n of shapes) expect(n.rect.y).toBeGreaterThanOrEqual(0);
  for (const n of gantt!.nodes) if (n.kind === "shape") expect(n.rect.x + n.rect.w).toBeLessThanOrEqual(gantt!.rect.w);
});

test.each(["text", "tag"] as const)("composer の %s は背景から本文色と強調色を決める", async (type) => {
  const draw = (override: boolean) => {
    const composer = defineComposer({ name: "label", components: { label: { schema: { required: {} }, expand: () => ({
      type, text: "A <mark>B</mark>", backgroundColor: "ACCENT", ...(override && { color: "TEXT" as const }),
    }) } } });
    return compileCanvas({ ...basic(), nodes: [{ id: "a", type: "label" }], edges: [] }, { composer });
  };
  const label = (await draw(false)).canvas!.nodes[0]!.nodes.find((n) => n.kind === "text")!;
  expect(label.lines[0]!.pieces.every((p) => p.color === "FFFFFF")).toBe(true);
  expect((await draw(true)).diagnostics[0]!.message).toContain("Remove color");
});

test("ガントの予定バーは濃い地の強調色を使う", async () => {
  const result = await compileCanvas({ ...basic(), nodes: [{ id: "a", type: "gantt", periods: ["A"],
    rows: [{ name: "X", bars: [{ from: 1, to: 1, text: "<mark>Y</mark>" }] }] }], edges: [] });
  const label = result.canvas!.nodes[0]!.nodes.at(-1);
  expect(label).toMatchObject({ kind: "text", lines: [{ pieces: [{ text: "Y", color: "FF5F46", bold: true }] }] });
});

test("Canvas の全ノードで幅は正の数だけを受け付ける", async () => {
  const defs = canvasSchema().$defs as Record<string, any>;
  const kinds = Object.keys(defs).filter((k) => k.startsWith("canvas_el_"));
  expect(kinds).toHaveLength(7);
  for (const key of kinds) expect(defs[key].properties.w).toMatchObject({ type: "number", exclusiveMinimum: 0 });
  const result = await compileCanvas({ ...basic(), nodes: [{ id: "a", type: "card", title: "A", w: "fit" }], edges: [] });
  expect(result.canvas).toBeNull();
  expect(result.diagnostics[0]!.origin?.pointer).toBe("/nodes/0/w");
});

test("中央揃えのカードは印の幅を確保して本文の上に置く", async () => {
  for (const mark of [{ num: "2026" }, { icon: "tabler:database" }, { image: "https://example.com/a.png" }]) {
    const nodes = [{ id: "a", type: "card", title: "A", align: "center", ...mark }];
    const card = (await compileCanvas({ ...basic(), nodes, edges: [] })).canvas!.nodes[0]!;
    const [, title, symbol] = card.nodes;
    if (title?.kind !== "text" || !symbol || !("rect" in symbol)) throw new Error("本文か印がない");
    expect(symbol.rect.x * 2 + symbol.rect.w).toBeCloseTo(card.rect.w);
    expect(symbol.rect.x).toBeGreaterThanOrEqual(12);
    expect(title.rect.y).toBeGreaterThan(symbol.rect.y + symbol.rect.h);
    expect(title.rect.x * 2 + title.rect.w).toBeCloseTo(card.rect.w);
    expect(card.rect.h).toBeCloseTo(title.rect.y + title.rect.h + 12);
  }
});
