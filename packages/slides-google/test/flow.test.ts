// flow（座標を書かずにノードと矢印を置く部品）の段の決め方・矢印の経路・止める場面。
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDeck } from "../src/prepare-deck.ts";
import { NUM } from "@kumu/slides-core/layout/constants";
import { rectCross, segHits } from "@kumu/slides-core/spec/geometry";

const dir = mkdtempSync(join(tmpdir(), "kumu-flow-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const build = async (body: object[]) => {
  const f = `p${++n}.json`;
  writeFileSync(join(dir, f), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "流れ", body }));
  writeFileSync(join(dir, `d${n}.json`), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "t", pages: [f] }));
  const l = await loadDeck(join(dir, `d${n}.json`), { copyright: "© Example", company: "Example" });
  const els = l.deck.resolved[0].els as Record<string, any>[];
  const at = (loc: string) => els.filter((o) => o.loc === loc);
  return { at, warnings: l.deck.warnings as string[], els };
};
const box = (o: Record<string, any>) => [o.x, o.y, o.w, o.h] as number[];
const bounds = (o: Record<string, any>): number[] => {
  if ("x1" in o) return [Math.min(o.x1, o.x2), Math.min(o.y1, o.y2), Math.max(o.x1, o.x2), Math.max(o.y1, o.y2)];
  if ("cx" in o) {
    const r = NUM[o.size]![0] / 2;
    return [o.cx - r, o.cy - r, o.cx + r, o.cy + r];
  }
  return [o.x, o.y, o.x + o.w, o.y + o.h];
};
const BRANCH = {
  type: "flow",
  nodes: [{ id: "src", text: "deck.json<br>ページの JSON" }, { id: "k", text: "kumu", backgroundColor: "INVERSE" }, { id: "g", text: "Google Slides" }, { id: "w", text: "WebP の画像" }],
  edges: [{ from: "src", to: "k" }, { from: "k", to: "g" }, { from: "k", to: "w", label: "確かめる" }, { from: "w", to: "src", label: "直す" }],
};

test("分かれる・戻る流れ: 段を左から並べ、同じ段は縦に積んで幅をそろえ、戻る矢印は下を回る U 字にする", async () => {
  const { at, warnings } = await build([BRANCH, { type: "text", text: "下の部品" }]);
  const [src, k, g, w] = [0, 1, 2, 3].map((i) => box(at(`p${n}.json.body[0].nodes[${i}]`)[0]!));
  expect(warnings).toEqual([]);
  expect(src[1]! + src[3]! / 2).toBeCloseTo(k[1]! + k[3]! / 2, 3); // 1 つだけの段どうしは中央がそろう
  expect([g[0], g[2]]).toEqual([w[0], w[2]]);
  expect(g[1]! + g[3]!).toBeLessThan(w[1]!);
  expect(src[0]! + src[2]!).toBeLessThan(k[0]!);
  expect(at(`p${n}.json.body[0].edges[3]`)).toHaveLength(3); // U 字は 3 本の線
  const label = box(at(`p${n}.json.body[0].edges[3].label`)[0]!);
  expect(at(`p${n}.json.body[1]`)[0]!.y).toBeGreaterThan(label[1]! + label[3]!); // 次の部品は U 字の札の下
});

test("ノードの文を長くしても、どのノードの x と幅も変わらない", async () => {
  const before = await build([BRANCH]);
  const long = structuredClone(BRANCH);
  long.nodes[2]!.text = "Google Slides<br>の本番のデッキ<br>（共有する）";
  const after = await build([long]);
  for (const i of [0, 1, 2, 3]) {
    const [a, b] = [before, after].map((r) => box(r.at(`p${n - (r === before ? 1 : 0)}.json.body[0].nodes[${i}]`)[0]!));
    expect([b![0], b![2]]).toEqual([a![0], a![2]]);
  }
});

test("2 段以上先へ飛ぶ矢印は上を回る U 字、合流の矢じりの重なりは警告しない", async () => {
  const { at, warnings } = await build([{ type: "flow",
    nodes: [{ id: "a", text: "DB" }, { id: "b", text: "ログ" }, { id: "c", text: "API" }, { id: "lake", text: "データレイク" }, { id: "bi", text: "画面" }],
    edges: [{ from: "a", to: "lake" }, { from: "b", to: "lake" }, { from: "c", to: "lake" }, { from: "lake", to: "bi" }, { from: "a", to: "bi" }] }]);
  expect(warnings).toEqual([]);
  const skip = at(`p${n}.json.body[0].edges[4]`);
  expect(skip).toHaveLength(3);
  expect(Math.min(...skip.map((s) => Math.min(s.y1, s.y2)))).toBeLessThan(box(at(`p${n}.json.body[0].nodes[0]`)[0]!)[1]!);
});

test("flow の外の arrow から、flow のノードを id で指せる", async () => {
  const { at } = await build([{ type: "flow", nodes: [{ id: "a", text: "A" }, { id: "b", text: "B" }], edges: [{ from: "a", to: "b" }] },
    { type: "tag", id: "z", text: "Z" }, { type: "arrow", from: "z", to: "b" }]);
  expect(at(`p${n}.json.body[2]`)).toHaveLength(1);
});

test.each([
  { nodes: ["start", "retry", "finish"], edges: [["start", "retry"], ["start", "finish"], ["retry", "start"]] },
  { nodes: ["start", "mid", "upper", "lower"], edges: [["start", "mid"], ["mid", "upper"], ["mid", "lower"], ["start", "lower"]] },
  { nodes: ["s1", "s2", "s3", "t1", "t2", "t3"], edges: [["s1", "t1"], ["s2", "t2"], ["s3", "t3"], ["t2", "s2"]] },
  ...[false, true].map((skip) => ({ nodes: ["s1", "s2", "s3", "m1", "m2", "m3", "t1", "t2", "t3"],
    edges: [["s1", "m1"], ["m1", "t1"], ["s2", "m2"], ["m2", "t2"], ["s3", "m3"], ["m3", "t3"], skip ? ["s2", "t2"] : ["t2", "s2"]] })),
])("自動の戻り・飛び越しは、縦の区間も同じ段の別ノードをよける: %#", async ({ nodes, edges }) => {
  const { at } = await build([{ type: "flow", nodes: nodes.map((id) => ({ id, text: id })), edges: edges.map(([from, to]) => ({ from, to })) }]);
  const prefix = `p${n}.json.body[0]`;
  const k = edges.length - 1, [from, to] = edges[k]!;
  for (const line of at(`${prefix}.edges[${k}]`)) for (const [i, id] of nodes.entries()) {
    if (id === from || id === to) continue;
    const r = box(at(`${prefix}.nodes[${i}]`)[0]!) as [number, number, number, number];
    expect(segHits([line.x1, line.y1], [line.x2, line.y2], r)).toBe(false);
  }
});

test.each([
  { numbered: false, branch: false, reverse: false }, { numbered: true, branch: false, reverse: false },
  { numbered: true, branch: true, reverse: false }, { numbered: true, branch: false, reverse: true },
])("辺を書いた隣の段への矢印にも札と番号の幅を確保する: %#", async ({ numbered, branch, reverse }) => {
  const nodes = branch ? ["a", "b", "c"] : ["a", "b"];
  const edge = { from: reverse ? "b.left" : "a.right", to: reverse ? "a.right" : branch ? "c.left" : "b.left", label: "Approval pending", ...(numbered ? { num: 1 } : {}) };
  const edges = branch || reverse ? [{ from: "a", to: "b" }, edge] : [edge];
  const { at } = await build([{ type: "flow", nodes: nodes.map((id) => ({ id, text: id })), edges }]);
  const prefix = `p${n}.json.body[0]`, label = box(at(`${prefix}.edges[${edges.length - 1}].label`)[0]!) as [number, number, number, number];
  for (const i of nodes.keys()) expect(rectCross(label, box(at(`${prefix}.nodes[${i}]`)[0]!) as [number, number, number, number])).toBe(false);
});

test.each(["top", "bottom"].flatMap((labelSide) => [false, true].flatMap((numbered) => [false, true].map((forwardLabel) => ({ labelSide, numbered, forwardLabel })))))(
  "隣の段への戻りと枝分かれも、上下の札を横の区間に置く: %#", async ({ labelSide, numbered, forwardLabel }) => {
    const nodes = ["s1", "s2", "t1", "t2"];
    const edges = [{ from: "s1", to: "t2", ...(forwardLabel ? { label: "Forward", labelSide } : {}) }, { from: "s2", to: "t1" },
      { from: "t1", to: "s2", label: "Retry<br>approval", labelSide, ...(numbered ? { num: 1 } : {}) }];
    const { at } = await build([{ type: "flow", nodes: nodes.map((id) => ({ id, text: id })), edges }]);
    const prefix = `p${n}.json.body[0]`;
    for (const k of forwardLabel ? [0, 2] : [2]) {
      const label = box(at(`${prefix}.edges[${k}].label`)[0]!) as [number, number, number, number];
      for (const i of nodes.keys()) expect(rectCross(label, box(at(`${prefix}.nodes[${i}]`)[0]!) as [number, number, number, number])).toBe(false);
      for (const line of at(`${prefix}.edges[${k}]`)) for (const [i, id] of nodes.entries()) {
        if (id === edges[k]!.from || id === edges[k]!.to) continue;
        expect(segHits([line.x1, line.y1], [line.x2, line.y2], box(at(`${prefix}.nodes[${i}]`)[0]!) as [number, number, number, number])).toBe(false);
      }
    }
  });

test.each([false, true].flatMap((skip) => [undefined, "top", "bottom"].flatMap((labelSide) => [false, true].map((numbered) => ({ skip, labelSide, numbered })))))(
  "列間を通る外回りは、複数行の札の内外も測って前後の部品と全ノードをよける: %#", async ({ skip, labelSide, numbered }) => {
    const nodes = ["s1", "s2", "m1", "m2", "t1", "t2"];
    const edges = [{ from: "s1", to: "m2" }, { from: "m2", to: "t2" }, { from: "s2", to: "m1" }, { from: "m1", to: "t1" },
      { from: skip ? "s2" : "t1", to: skip ? "t1" : "s2", label: "Retry<br>approval<br>required", ...(labelSide ? { labelSide } : {}), ...(numbered ? { num: 1 } : {}) }];
    const { at, els } = await build([{ type: "stack", gap: 0, items: [{ type: "tag", text: "前" },
      { type: "flow", nodes: nodes.map((id) => ({ id, text: id })), edges }, { type: "tag", text: "後" }] }]);
    const prefix = `p${n}.json.body[0].items`, flow = `${prefix}[1]`;
    const label = at(`${flow}.edges[4].label`)[0]!;
    for (const i of nodes.keys()) expect(rectCross(box(label) as [number, number, number, number], box(at(`${flow}.nodes[${i}]`)[0]!) as [number, number, number, number])).toBe(false);
    if (!labelSide) {
      const ns = nodes.map((_, i) => at(`${flow}.nodes[${i}]`)[0]!);
      if (skip) expect(label.y + label.h).toBeLessThanOrEqual(Math.min(...ns.map((o) => o.y)));
      else expect(label.y).toBeGreaterThanOrEqual(Math.max(...ns.map((o) => o.y + o.h)));
    }
    const before = at(`${prefix}[0]`)[0]!, after = at(`${prefix}[2]`)[0]!;
    for (const o of els.filter((o) => o.loc.startsWith(`${flow}.`))) {
      const [, top, , bottom] = bounds(o);
      expect(top).toBeGreaterThanOrEqual(before.y + before.h - 0.001);
      expect(bottom).toBeLessThanOrEqual(after.y + 0.001);
    }
  });

test.each(["left", "right"].flatMap((labelSide) => [false, true].map((skip) => ({ labelSide, skip }))))(
  "番号付きの外回りの左右の札は、縦の区間に置ける: %#", async ({ labelSide, skip }) => {
    const nodes = ["s1", "s2", "m1", "m2", "t1", "t2"];
    const edges = [{ from: "s1", to: "m2" }, { from: "m2", to: "t2" }, { from: "s2", to: "m1" }, { from: "m1", to: "t1" },
      { from: skip ? "s2" : "t1", to: skip ? "t1" : "s2", label: "Retry", labelSide, num: 1 }];
    const { at } = await build([{ type: "flow", nodes: nodes.map((id) => ({ id, text: id })), edges }]);
    const prefix = `p${n}.json.body[0]`, label = box(at(`${prefix}.edges[4].label`)[0]!) as [number, number, number, number];
    for (const i of nodes.keys()) expect(rectCross(label, box(at(`${prefix}.nodes[${i}]`)[0]!) as [number, number, number, number])).toBe(false);
  });

test.each(["top", "bottom"].flatMap((labelSide) => [false, true].flatMap((numbered) => [false, true].map((split) => ({ labelSide, numbered, split })))))(
  "上下の札が複数あっても、直線は保ち、外回りの札は別々に置く: %#", async ({ labelSide, numbered, split }) => {
    const nodes = split ? ["s1", "t1", "t2"] : ["s1", "s2", "t1", "t2"];
    const edges = [{ from: "s1", to: "t1", label: "Yes", labelSide, ...(numbered ? { num: 1 } : {}) },
      { from: split ? "s1" : "s2", to: "t2", label: "No", labelSide, ...(numbered ? { num: 2 } : {}) }];
    const { at } = await build([{ type: "flow", nodes: nodes.map((id) => ({ id, text: id })), edges }]);
    const prefix = `p${n}.json.body[0]`;
    const labels = edges.map((_, k) => box(at(`${prefix}.edges[${k}].label`)[0]!) as [number, number, number, number]);
    expect(rectCross(labels[0]!, labels[1]!)).toBe(false);
    for (const label of labels) for (const i of nodes.keys()) expect(rectCross(label, box(at(`${prefix}.nodes[${i}]`)[0]!) as [number, number, number, number])).toBe(false);
    if (!split) for (const k of edges.keys()) {
      const lines = at(`${prefix}.edges[${k}]`);
      expect(lines).toHaveLength(1);
      expect(lines[0]!.y1).toBeCloseTo(lines[0]!.y2, 3);
    }
  });

test("外回りの札は、同じ列間の直線の複数行の札もよける", async () => {
  const nodes = ["s1", "s2", "s3", "t1", "t2", "t3"];
  const { at } = await build([{ type: "flow", nodes: nodes.map((id) => ({ id, text: id })), edges: [
    { from: "s1", to: "t1", label: "one<br>two<br>three<br>four<br>five", labelSide: "top" },
    { from: "s2", to: "t2" }, { from: "s3", to: "t3" }, { from: "s2", to: "t3", label: "No", labelSide: "top" },
  ] }]);
  const prefix = `p${n}.json.body[0]`, labels = [0, 3].map((i) => box(at(`${prefix}.edges[${i}].label`)[0]!) as [number, number, number, number]);
  expect(rectCross(labels[0]!, labels[1]!)).toBe(false);
});

test.each(["top", "bottom"].flatMap((labelSide) => [1, 3].map((stages) => ({ labelSide, stages }))))(
  "別の列間の外回りは高さを共有して、連続する分岐も本文と低い枠に収まる: %#", async ({ labelSide, stages }) => {
    const nodes = [{ id: "s0", text: "S" }], edges: Record<string, any>[] = [];
    for (let i = 0; i < stages; i++) {
      nodes.push({ id: `a${i}`, text: "A" }, { id: `b${i}`, text: "B" }, { id: `s${i + 1}`, text: "S" });
      const label = stages === 1 ? "Y" : "Y<br>Y";
      edges.push({ from: `s${i}`, to: `a${i}`, label, labelSide }, { from: `s${i}`, to: `b${i}` },
        { from: `a${i}`, to: `s${i + 1}`, label, labelSide }, { from: `b${i}`, to: `s${i + 1}` });
    }
    const flow = { type: "flow", nodes, edges };
    const { at, els, warnings } = await build(stages === 1 ? [{ type: "frame", h: 2, w: 12, items: [{ ...flow, x: 0, y: 0, w: 12 }] }] : [flow]);
    const prefix = `p${n}.json.body[0]${stages === 1 ? ".items[0]" : ""}`;
    const labels = edges.flatMap((g, k) => g.label ? [box(at(`${prefix}.edges[${k}].label`)[0]!) as [number, number, number, number]] : []);
    expect(Math.max(...labels.map((r) => r[1])) - Math.min(...labels.map((r) => r[1]))).toBeLessThan(0.001);
    for (const [i, label] of labels.entries()) {
      for (const other of labels.slice(i + 1)) expect(rectCross(label, other)).toBe(false);
      for (const j of nodes.keys()) expect(rectCross(label, box(at(`${prefix}.nodes[${j}]`)[0]!) as [number, number, number, number])).toBe(false);
    }
    expect(warnings.some((w) => w.includes("Body may overlap the citation line"))).toBe(false);
    const content = els.filter((o) => o.loc.startsWith(`${prefix}.`));
    expect(Math.max(...content.map((o) => bounds(o)[3]!)) - Math.min(...content.map((o) => bounds(o)[1]!))).toBeLessThan(stages === 1 ? 2.001 : 4);
  });

test.each([
  { from: "a.bottom", to: "b.bottom", label: "L" },
  { from: "a.top", to: "b.top", label: "L", num: 1 },
  { from: "a", to: "b", label: "one<br>two<br>three<br>four" },
  { from: "a", to: "b", label: "one<br>two<br>three<br>four", labelSide: "bottom" },
  { from: "b", to: "a", label: "L", num: 1 },
  { from: "b", to: "a", num: 1 },
])("矢印の札・番号・U 字も、上下に隙間なく置いた部品の間に収める: %#", async (edge) => {
  const { at, els } = await build([{ type: "stack", gap: 0, items: [
    { type: "tag", text: "前の部品" },
    { type: "flow", nodes: [{ id: "a", text: "A" }, { id: "b", text: "B" }], edges: [{ from: "a", to: "b" }, edge] },
    { type: "tag", text: "次の部品" },
  ] }]);
  const prefix = `p${n}.json.body[0].items`;
  const before = at(`${prefix}[0]`)[0]!, after = at(`${prefix}[2]`)[0]!;
  for (const o of els.filter((o) => o.loc.startsWith(`${prefix}[1].`))) {
    const [, top, , bottom] = bounds(o);
    expect(top).toBeGreaterThanOrEqual(before.y + before.h - 0.001);
    expect(bottom).toBeLessThanOrEqual(after.y + 0.001);
  }
});

test.each(["left", "right"])("辺を指定した U 字は、横にも flow の幅の中に収める: %s", async (side) => {
  const { els } = await build([{ type: "flow", w: 6,
    nodes: [{ id: "a", text: "A" }, { id: "b", text: "B" }, { id: "c", text: "C" }],
    edges: [{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: `c.${side}`, to: `a.${side}`, label: "L", num: 1 }] }]);
  const xs = els.flatMap((o) => { const [left, , right] = bounds(o); return [left!, right!]; });
  expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(6.001);
});

test.each([
  { text: "{48:LONGWORD}" },
  { text: "LONGWORD", align: "left", padding: 0.8 },
  { text: "{48:A}", align: "left" },
  { text: "{48:A}", align: "right" },
])("ノードの run の文字サイズと左右の余白も、列の幅に入らなければ止める: %#", async (node) => {
  await expect(build([{ type: "flow", w: 4, nodes: [{ id: "a", ...node }, { id: "b", text: "B" }], edges: [{ from: "a", to: "b" }] }]))
    .rejects.toThrow("exceeds the stage width");
});

test.each([false, true])("自動の戻る辺と同名のノードがあっても、元のノードにつなぐ: %s", async (both) => {
  const { at } = await build([{ type: "flow",
    nodes: ["a", "b", "a.bottom", ...(both ? ["b.bottom"] : [])].map((id) => ({ id, text: id })),
    edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }] }]);
  const prefix = `p${n}.json.body[0]`, a = at(`${prefix}.nodes[0]`)[0]!, b = at(`${prefix}.nodes[1]`)[0]!;
  const lines = at(`${prefix}.edges[1]`);
  expect(lines).toHaveLength(3);
  expect(lines[0]!.x1).toBeCloseTo(b.x + b.w / 2, 3);
  expect(Math.min(Math.abs(lines[0]!.y1 - b.y), Math.abs(lines[0]!.y1 - b.y - b.h))).toBeLessThan(0.001);
  expect(lines[2]!.x2).toBeCloseTo(a.x + a.w / 2, 3);
  expect(Math.min(Math.abs(lines[2]!.y2 - a.y), Math.abs(lines[2]!.y2 - a.y - a.h))).toBeLessThan(0.001);
});

test("自動で上を回る辺も、辺と同名のノードへ取り違えない", async () => {
  const { at } = await build([{ type: "flow",
    nodes: ["a", "b", "c", "a.top", "c.top"].map((id) => ({ id, text: id })),
    edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "a", to: "c" }] }]);
  const prefix = `p${n}.json.body[0]`, a = at(`${prefix}.nodes[0]`)[0]!, c = at(`${prefix}.nodes[2]`)[0]!;
  const lines = at(`${prefix}.edges[2]`);
  expect(lines).toHaveLength(3);
  expect(lines[0]!.x1).toBeCloseTo(a.x + a.w / 2, 3);
  expect(lines[0]!.y1).toBeCloseTo(a.y, 3);
  expect(lines[2]!.x2).toBeCloseTo(c.x + c.w / 2, 3);
  expect(lines[2]!.y2).toBeCloseTo(c.y, 3);
});

test.each(["top", "bottom"])("明示した辺は、flow の前後の部品の id に取り違えない: %s", async (side) => {
  const { at } = await build([
    { type: "tag", id: `a.${side}`, text: "前の部品" },
    { type: "flow", nodes: [{ id: "a", text: "A" }, { id: "b", text: "B" }], edges: [{ from: `a.${side}`, to: `b.${side}` }] },
    { type: "tag", id: `b.${side}`, text: "後の部品" },
  ]);
  const prefix = `p${n}.json.body[1]`, a = at(`${prefix}.nodes[0]`)[0]!, b = at(`${prefix}.nodes[1]`)[0]!;
  const lines = at(`${prefix}.edges[0]`);
  expect(lines).toHaveLength(3);
  expect(lines[0]!.x1).toBeCloseTo(a.x + a.w / 2, 3);
  expect(lines[0]!.y1).toBeCloseTo(a.y + (side === "bottom" ? a.h : 0), 3);
  expect(lines[2]!.x2).toBeCloseTo(b.x + b.w / 2, 3);
  expect(lines[2]!.y2).toBeCloseTo(b.y + (side === "bottom" ? b.h : 0), 3);
});

test.each([
  [{ nodes: [{ id: "a", text: "A" }, { id: "a", text: "B" }], edges: [{ from: "a", to: "a" }] }, "nodes[1].id: \"a\" duplicates nodes[0]"],
  [{ nodes: [{ id: "a", text: "A" }], edges: [{ from: "a", to: "x" }] }, "edges[0].to: unknown node id \"x\". Available IDs: a."],
  [{ nodes: [{ id: "a", text: "A" }, { id: "b", text: "B" }], edges: [{ from: "a.middle", to: "b.left" }] }, "invalid side \"middle\""],
  [{ nodes: [{ id: "a", text: "A" }], edges: [{ from: "a", to: "a" }] }, "from and to both point to \"a\""],
  [{ nodes: [{ id: "a", text: "A", x: 1 }], edges: [{ from: "a", to: "a" }] }, "Unknown key x"],
  [{ nodes: Array.from({ length: 7 }, (_, i) => ({ id: `n${i}`, text: "とても長いノードの名前を書く" })), edges: Array.from({ length: 6 }, (_, i) => ({ from: `n${i}`, to: `n${i + 1}` })) },
    "exceeds the stage width"],
])("止める: %#", async (flow, msg) => {
  await expect(build([{ type: "flow", ...flow }])).rejects.toThrow(msg);
});

test("行の矢印は短ければ間隔を保って警告し、消失や逆転は止める", async () => {
  const row = (gap?: number, arrows = true) => build([{ type: "row", arrows, gap,
    items: ["A", "B", "C"].map((title) => ({ type: "card", title })) }]);
  const { warnings, els } = await row(0.2);
  expect(warnings.filter((m) => m.includes("0.04 in remains"))).toHaveLength(1);
  const lines = els.filter((e) => e.loc.includes(".arrows["));
  expect(lines).toHaveLength(2);
  for (const l of lines) expect(l.x2 - l.x1).toBeCloseTo(0.04);
  for (const ok of [await row(), await row(0.4), await row(0.1, false)])
    expect(ok.warnings.join()).not.toContain("after padding");
  for (const gap of [0.16, 0.1]) await expect(row(gap)).rejects.toThrow("point backwards");
});

test.each([
  { leftGap: undefined, rightGap: undefined, arrow: true, heights: [0.75, 0.75, 0.75], rightHeights: [0.75, 0.75, 0.75], warn: true },
  { leftGap: 0.6, rightGap: 0.6, arrow: true, heights: [0.75, 0.75], rightHeights: [0.75, 0.75], warn: false },
  { leftGap: 0, rightGap: 0.24, arrow: false, heights: [0.75, 0.75], rightHeights: [0.75, 0.75], warn: true },
  { leftGap: 0.24, rightGap: 0.26, arrow: false, heights: [0.75, 0.75, 0.75], rightHeights: [0.75, 0.75, 0.75], warn: true },
  { leftGap: 0.24, rightGap: 0.24, arrow: false, heights: [0.75, 0.75], rightHeights: [0.85, 0.75], warn: true },
  { leftGap: 0.24, rightGap: 0.24, arrow: false, heights: [0.75, 0.75], rightHeights: [0.75, 1], warn: false },
  { leftGap: 0.24, rightGap: 0.34, arrow: false, heights: [0.85, 0.85, 0.75], rightHeights: [0.75, 0.75, 0.75], warn: false },
])("隣り合う stack の整列警告は実際の間隔と累積位置を使う: %#", async ({ leftGap, rightGap, arrow, heights, rightHeights, warn }) => {
  const { warnings, els } = await build([{ type: "row", items: [
    { type: "stack", gap: leftGap, items: [...heights.map((h, index) => ({ type: "card", id: `left${index}`, title: `L${index}`, h })),
      ...(arrow ? [{ type: "arrow", from: "left0.bottom", to: "left1.top" }] : [])] },
    { type: "stack", gap: rightGap, items: rightHeights.map((h, index) => ({ type: "card", title: `R${index}`, h })) },
  ] }]);
  const cards = els.filter((element) => element.call === "card");
  const displaced = heights.some((_, index) => Math.abs(cards[index]!.y - cards[heights.length + index]!.y) > 0.03);
  expect(displaced).toBe(warn);
  expect(warnings.some((warning) => warning.includes("unaligned-row"))).toBe(warn);
});

test("ID 間の短い直線は矢じりのある場合だけ線幅に応じて警告する", async () => {
  const draw = (lineWidth: number, arrowhead = true, gap = 0.2) => build([
    { type: "row", gap, items: ["a", "b"].map((id) => ({ type: "card", id, title: id })) },
    { type: "arrow", from: "a", to: "b", lineWidth, arrowhead },
  ]);
  const short = (await draw(0.25, true, 0.05)).warnings.join();
  expect(short).toContain("clear shaft");
  expect(short).not.toContain("reduce lineWidth");
  expect((await draw(1.25)).warnings.join()).toContain("reduce lineWidth");
  expect((await draw(1)).warnings.join()).not.toContain("clear shaft");
  expect((await draw(1.25, false)).warnings.join()).not.toContain("clear shaft");
});

test("縦に並べた部品どうしを矢印で結ぶと、stack と本文の既定の間隔を矢印のある row にそろえる", async () => {
  const cards = ["a", "b"].map((id) => ({ type: "card", id, title: id }));
  const span = async (body: object[]) => {
    const line = (await build(body)).els.find((element) => "y1" in element && element.loc.endsWith("[2]"))!;
    return line.y2 - line.y1;
  };
  const arrow = { type: "arrow", from: "a.bottom", to: "b.top" };
  expect(await span([{ type: "row", items: [{ type: "stack", items: [...cards, arrow] }, { type: "text", text: "x" }] }])).toBeCloseTo(0.6);
  expect(await span([...cards, { type: "arrow", from: "a", to: "b" }])).toBeCloseTo(0.6);
  expect(await span([{ type: "row", items: [{ type: "stack", gap: 0.4, items: [...cards, arrow] }, { type: "text", text: "x" }] }])).toBeCloseTo(0.4);
  const { at } = await build([{ type: "row", items: [{ type: "stack", items: [...cards, { type: "text", text: "y" }] }, { type: "text", text: "x" }] }]);
  const [first, second] = [0, 1].map((index) => at(`p${n}.json.body[0].items[0].items[${index}]`)[0]!);
  expect(second.y - first.y - first.h).toBeCloseTo(0.24);
});

test.each(["db2", "db.replica", "db.bottom"])("本文の間隔は子孫の完全な ID を直下の ID と取り違えない: %s", async (externalId) => {
  const card = (id: string) => ({ type: "card", id, title: id, h: 1 });
  const { els } = await build([
    card("db"), card("api"), card("cache"),
    { type: "row", items: [card(externalId)] },
    { type: "arrow", from: externalId, to: "api" },
  ]);
  const cards = els.filter((element) => element.call === "card");
  expect(cards).toHaveLength(4);
  for (const [index, current] of cards.entries()) if (index)
    expect(current.y - cards[index - 1]!.y - cards[index - 1]!.h).toBeCloseTo(0.3);
  expect(cards.at(-1)!.y + cards.at(-1)!.h).toBeLessThan(6.6);
});

test.each(["db2", "db.replica", "db.bottom"])("stack の測定と配置は後続の完全な ID を優先する: %s", async (externalId) => {
  const card = (id: string) => ({ type: "card", id, title: id, h: 1 });
  const { els } = await build([
    { type: "row", items: [{ type: "stack", items: [card("db"), card("api"), { type: "arrow", from: externalId, to: "api" }] }] },
    card(externalId),
  ]);
  const [first, second, external] = els.filter((element) => element.call === "card");
  expect(second!.y - first!.y - first!.h).toBeCloseTo(0.24);
  expect(external!.y - second!.y - second!.h).toBeCloseTo(0.3);
});

test.each([undefined, "outside.bottom"])("矢印自身の ID は stack の接続先にも間隔の根拠にもならない: %#", async (arrowId) => {
  const card = (id: string) => ({ type: "card", id, title: id, h: 0.75 });
  const { els } = await build([
    card("outside"),
    { type: "stack", items: [card("api"), card("worker"), card("cache"), card("store"),
      { type: "arrow", ...(arrowId ? { id: arrowId } : {}), from: "outside.bottom", to: "api.top" }] },
  ]);
  const cards = els.filter((element) => element.call === "card");
  expect(cards).toHaveLength(5);
  expect(cards[1]!.y - cards[0]!.y - cards[0]!.h).toBeCloseTo(0.3);
  for (let index = 2; index < cards.length; index++)
    expect(cards[index]!.y - cards[index - 1]!.y - cards[index - 1]!.h).toBeCloseTo(0.24);
  expect(cards.at(-1)!.y + cards.at(-1)!.h).toBeLessThan(6.6);
});

test("矢印自身の ID は同名の辺指定を遮らない", async () => {
  const { els } = await build([
    { type: "card", id: "db", title: "DB" }, { type: "card", id: "api", title: "API" },
    { type: "arrow", id: "db.bottom", from: "db.bottom", to: "api.top" },
  ]);
  const [first, second] = els.filter((element) => element.call === "card");
  expect(second!.y - first!.y - first!.h).toBeCloseTo(0.6);
});

test.each(["top", "bottom", "left", "right"])("同じ部品への折り返しだけでは本文の間隔を広げない: %s", async (side) => {
  const { els } = await build([
    { type: "card", id: "db", title: "DB" }, { type: "card", id: "api", title: "API" },
    { type: "arrow", from: `db.${side}`, to: `db.${side}`, depth: 0.3 },
  ]);
  const [first, second] = els.filter((element) => element.call === "card");
  expect(second!.y - first!.y - first!.h).toBeCloseTo(0.3);
});

test("座標からの接続だけでは本文の間隔を広げない", async () => {
  const { els } = await build([
    { type: "card", id: "db", title: "DB" }, { type: "card", id: "api", title: "API" },
    { type: "arrow", from: [1, 1], to: "api" },
  ]);
  const [first, second] = els.filter((element) => element.call === "card");
  expect(second!.y - first!.y - first!.h).toBeCloseTo(0.3);
});
