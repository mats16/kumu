// 箱の中身・寸法を確定し、内側のグループから配置する。
import ELK from "elkjs/lib/elk-api.js";
import * as workerModule from "elkjs/lib/elk-worker.js";
import type { ElkNode, ElkPoint } from "elkjs/lib/elk-api";
import { KumuError } from "@kumu/core/errors";
import { cloneWithOrigins, attachOrigins, getOrigin, setOrigin, rootOrigin } from "@kumu/core/origin";
import { memoryFs, overlayFs, readJson } from "@kumu/core/fs";
import { CANVAS_FORMAT, type CanvasScene, type CanvasItem, type CanvasEdge } from "@kumu/core/canvas";
import { Faces, resolveNode, type SceneNode, type SceneDiagnostic, type RectPt } from "@kumu/core/scene";
import { scan, TEXT_RULES } from "@kumu/core/textlint";
import { compileElements } from "@kumu/slides-core/compile-elements";
import { COLOR_VALUE } from "@kumu/slides-core/consts";
import type { CompileOptions } from "@kumu/slides-core/compile-deck";
import { deckContext, themeSelection, hexOf } from "@kumu/slides-core/theme";
import { isDict, specCheck } from "@kumu/slides-core/spec/schema";
import { CANVAS_SCHEMA, GROUP_SCHEMA, EDGE_SCHEMA } from "./schema.ts";
export { canvasSchema } from "./schema.ts";
export { CANVAS_FORMAT, memoryFs, overlayFs };
export type { CanvasScene, CanvasItem, CanvasEdge };
export type CanvasCompileOptions = Omit<CompileOptions, "copyright" | "themeFromDeck">;
export type CanvasCompileResult = { canvas: CanvasScene | null; diagnostics: SceneDiagnostic[] };
type Scope = { id: string; group?: string; title?: string; layout?: "flow" | "mindmap"; direction?: "right" | "down" };
type Edge = { id: string; from: string; to: string; label?: string; color?: string; arrowhead?: boolean; dash?: boolean; lineWidth?: number };
const PAD = 24, GAP = 48;

function bounds(nodes: readonly SceneNode<"resolved">[]): { w: number; h: number } {
  let w = 1, h = 1;
  for (const n of nodes) {
    if (n.kind === "group") { const b = bounds(n.children); w = Math.max(w, b.w); h = Math.max(h, b.h); }
    else if (n.kind === "line") { w = Math.max(w, n.x1, n.x2); h = Math.max(h, n.y1, n.y2); }
    else { w = Math.max(w, n.rect.x + n.rect.w); h = Math.max(h, n.rect.y + (n.kind === "table" ? n.rowHeights.reduce((a, b) => a + b, 0) : n.rect.h)); }
  }
  return { w, h };
}

export async function compileCanvas(input: string | Record<string, unknown>, options: CanvasCompileOptions = {}): Promise<CanvasCompileResult> {
  try { return await compile(input, options); }
  catch (e) {
    const origin = e instanceof KumuError ? e.origin : undefined;
    const root = origin && rootOrigin(origin);
    return { canvas: null, diagnostics: [{ rule: "build/spec-error", layer: "json", severity: "error", page: 0, message: e instanceof Error ? e.message : String(e), ...(origin ? { origin, path: root!.pointer, file: root!.file } : {}) }] };
  }
}

async function compile(input: string | Record<string, unknown>, o: CanvasCompileOptions): Promise<CanvasCompileResult> {
  const fs = overlayFs(o.fs ?? memoryFs(), o.files), file = typeof input === "string" ? fs.resolve(input) : undefined;
  const data = file ? readJson(file, fs) : cloneWithOrigins(input);
  attachOrigins(data, file);
  specCheck(data, CANVAS_SCHEMA, "canvas");
  const diagnostics: SceneDiagnostic[] = [], all = new Map<string, object>();
  const fail = (message: string, value: object = data): never => { throw new KumuError(message, getOrigin(value)); };
  const id = (value: Record<string, unknown>): string => {
    if (typeof value.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value.id)) fail("id は英数字・-・_ の 1〜64 文字で書く", value);
    const key = value.id as string;
    if (all.has(key)) fail(`id「${key}」が重複している。Canvas 全体で一意にする`, value);
    all.set(key, value); return key;
  };
  const scopes = new Map<string, Scope>();
  const root: Scope = { id: "", layout: data.layout ?? "flow", direction: data.direction ?? "right" };
  scopes.set("", root);
  const parents = new Map<string, string>(), items = new Map<string, CanvasItem>();
  for (const g of data.groups ?? []) {
    specCheck(g, GROUP_SCHEMA, "canvas.groups"); id(g); scopes.set(g.id, g as Scope); parents.set(g.id, g.group ?? "");
  }
  for (const n of data.nodes) {
    if (!isDict(n)) fail("nodes は {id, type, …} の並びで書く");
    id(n); parents.set(n.id, n.group ?? "");
  }
  for (const [key, parent] of parents) {
    if (!scopes.has(parent)) fail(`${key}.group: グループ「${parent}」がない。groups の id を書く`, all.get(key));
    const seen = new Set([key]); let at = parent;
    while (at) { if (seen.has(at)) fail(`${key}.group: グループの入れ子が輪になっている。group を外す`, all.get(key)); seen.add(at); at = parents.get(at) ?? ""; }
  }
  const edges: Edge[] = data.edges ?? [];
  for (const e of edges) {
    specCheck(e, EDGE_SCHEMA, "canvas.edges"); id(e);
    for (const key of [e.from, e.to]) if (!parents.has(key)) fail(`${e.id}: つなぎ先「${key}」がない。nodes・groups の id を書く`, e);
    if (e.from === e.to) fail(`${e.id}: 同じ箱にはつなげない。from・to を別の id にする`, e);
  }
  const selection = o.theme !== undefined ? { theme: o.theme } : o.themeName !== undefined ? { theme_name: o.themeName } : o.themeFile !== undefined ? { theme_file: o.themeFile } : themeSelection(data.theme === undefined && data.theme_name === undefined && data.theme_file === undefined ? { ...data, theme_name: "navy" } : data);
  if ([o.theme, o.themeName, o.themeFile].filter((v) => v !== undefined).length > 1) fail("theme・themeName・themeFile はどれか 1 つを渡す");
  const [, themeTable, , baseTheme] = deckContext(selection, { fs, deckFile: file, themeDirs: o.themeDirs, copyright: "", company: "" });
  const theme = { ...baseTheme, radius: themeTable.cornerRadius ?? 0.15 };
  const color = (role: string) => ({ hex: hexOf(COLOR_VALUE[role] ?? role, theme).toUpperCase() });
  const glyphs = new Faces([]);
  const fragment = (element: Record<string, unknown>, width: number, source: object = element): SceneNode<"resolved">[] => {
    if (getOrigin(source)) setOrigin(element, getOrigin(source)!);
    const r = compileElements([element], { width, theme, fs, base: file ? fs.dirname(file) : fs.cwd(), composer: o.composer, assetsDirs: o.assetsDirs });
    diagnostics.push(...r.diagnostics);
    const nodes = r.nodes.map((n) => resolveNode(n, glyphs));
    const lintText = (node: SceneNode<"resolved">): void => {
      if (node.kind === "group") { node.children.forEach(lintText); return; }
      const paragraphs = node.kind === "text" ? node.paragraphs : node.kind === "table" ? node.cells.flatMap((c) => c.paragraphs) : [];
      for (const paragraph of paragraphs) {
        const text = paragraph.runs.map((run) => run.text).join("");
        for (const rule of TEXT_RULES) for (const [, match] of scan(text, [[rule.id, rule.rx]])) diagnostics.push({ rule: `text/${rule.id}`, layer: "json", severity: rule.hard ? "error" : "warn", page: 0, message: `${rule.label}: ${match}`, origin: node.origin });
      }
    };
    nodes.forEach(lintText);
    return nodes;
  };
  const nestedIds = (value: unknown, top = false): void => {
    if (Array.isArray(value)) { value.forEach((v) => nestedIds(v)); return; }
    if (!isDict(value)) return;
    if (!top && value.id !== undefined) id(value);
    if (["row", "stack", "grid", "frame"].includes(value.type)) nestedIds(value.items);
    if (value.type === "flow") { nestedIds(value.nodes); nestedIds(value.edges); }
  };
  for (const n of data.nodes) {
    if (["box", "arrow", "kicker", "takeaway", "spotlight"].includes(n.type)) fail(`${n.id}: ${n.type} は独立ノードに使えない。box・arrow は frame の items、接続は edges に書く`, n);
    nestedIds(n, true);
    const { group, ...element } = n;
    if (getOrigin(n)) setOrigin(element, getOrigin(n)!);
    const nodes = fragment(element, typeof n.w === "number" ? n.w : ["table", "grid", "row", "flow", "gantt", "code"].includes(n.type) ? 6 : 3);
    const b = bounds(nodes);
    items.set(n.id, { id: n.id, ...(group ? { group } : {}), rect: { x: 0, y: 0, ...b }, nodes });
  }
  // 矢印は両端の最小共通の単位に持ち上げ、配置に使う箱を決める。
  const chain = (key: string): string[] => { const a = [key]; while (a.at(-1) !== "") a.push(parents.get(a.at(-1)!) ?? ""); return a; };
  const projected = edges.map((edge) => {
    const a = chain(edge.from), b = chain(edge.to), scope = a.slice(1).find((key) => b.slice(1).includes(key))!;
    return { edge, scope, from: a[a.indexOf(scope) - 1]!, to: b[b.indexOf(scope) - 1]! };
  });
  const WorkerClass = (workerModule as unknown as { Worker: new () => Worker }).Worker;
  const elk = new ELK({ workerFactory: () => new WorkerClass() });
  const headers = new Map<string, number>();
  const routes = new Map<string, { points: ElkPoint[]; label?: ElkPoint }>();
  const edgeLabels = new Map<string, SceneNode<"resolved">[]>();
  for (const e of edges) if (e.label) edgeLabels.set(e.id, fragment({ type: "text", text: e.label, fontSize: 13 }, 3, e).map((n) => n.kind === "text" ? { ...n, rect: { x: 0, y: 0, w: Math.max(1, ...n.lines.map((l) => l.w)) + 16, h: (n.textHeight ?? 16) + 10 }, insetX: 8, insetY: 5 } : n));
  const childrenOf = (scope: string) => [...parents].filter(([, parent]) => parent === scope).map(([key]) => key);
  const layout = async (scope: Scope): Promise<{ w: number; h: number }> => {
    const members = childrenOf(scope.id);
    for (const key of members) if (scopes.has(key)) {
      const g = scopes.get(key)!, size = await layout(g);
      const title = fragment({ type: "text", text: g.title!, bold: true }, Math.max(1, size.w / 72), g);
      const th = bounds(title).h;
      headers.set(key, th + 12);
      // 題の高さを確保してから、中身全体を下げる。
      for (const child of childrenOf(key)) { const item = items.get(child)!; item.rect = { ...item.rect, y: item.rect.y + th + 12 }; }
      items.set(key, { id: key, group: g.group, rect: { x: 0, y: 0, w: size.w + PAD * 2, h: size.h + th + PAD * 2 + 12 }, nodes: title });
    }
    if (!members.length) return { w: 72, h: 36 };
    const localEdges = projected.filter((p) => p.scope === scope.id && p.from !== p.to);
    const isMap = scope.layout === "mindmap";
    let graph: ElkNode;
    // mrtree は辺のラベル寸法を使わないため、列間に文字幅を確保する。
    const mapGap = Math.max(GAP, ...localEdges.map((p) => { const label = edgeLabels.get(p.edge.id); return label ? bounds(label).w + 16 : 0; }));
    const run = (keys: string[], es: typeof localEdges, direction: string, algorithm = "layered") => elk.layout({
      id: "root", layoutOptions: { "elk.algorithm": algorithm, "elk.direction": direction, "elk.randomSeed": "1", "elk.edgeRouting": "ORTHOGONAL", "elk.padding": "[top=0,left=0,bottom=0,right=0]", "elk.spacing.nodeNode": String(isMap ? mapGap : GAP), "elk.layered.spacing.nodeNodeBetweenLayers": String(GAP), "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES" },
      children: keys.map((key) => ({ id: key, width: items.get(key)!.rect.w, height: items.get(key)!.rect.h })),
      edges: es.map((p) => { const label = edgeLabels.get(p.edge.id); const b = label && bounds(label); return { id: p.edge.id, sources: [p.from], targets: [p.to], ...(b ? { labels: [{ text: p.edge.label, width: b.w, height: b.h }] } : {}) }; }),
    });
    if (isMap) {
      const incoming = (key: string) => localEdges.filter((p) => p.to === key);
      const roots = members.filter((key) => incoming(key).length === 0);
      if (roots.length !== 1 || members.some((key) => key !== roots[0] && incoming(key).length !== 1)) fail(`${scope.id || "canvas"}: mindmap は根が 1 つ、ほかの箱に入る辺は 1 本にする`);
      const origin = roots[0]!, visited = new Set<string>();
      const descendants = (key: string): string[] => {
        if (visited.has(key)) fail(`${scope.id || "canvas"}: mindmap の辺が輪になっている。edges を木に直す`);
        visited.add(key); return [key, ...localEdges.filter((p) => p.from === key).flatMap((p) => descendants(p.to))];
      };
      descendants(origin);
      if (visited.size !== members.length) fail(`${scope.id || "canvas"}: mindmap に根から届かない箱がある。edges を木に直す`);
      const branches = localEdges.filter((p) => p.from === origin), sides: string[][] = [[], []];
      for (let i = 0; i < branches.length; i++) { visited.clear(); sides[i % 2]!.push(...descendants(branches[i]!.to)); }
      const graphs = await Promise.all(sides.map((keys) => run([origin, ...keys], localEdges.filter((p) => keys.includes(p.to)), "RIGHT", "mrtree")));
      const centers = graphs.map((g) => { const r = g.children!.find((n) => n.id === origin)!; return r.y! + r.height! / 2; });
      const leftWidth = (graphs[1]! as ElkNode).width!, rootRect = items.get(origin)!.rect, centerY = Math.max(...centers);
      const nodes: ElkNode[] = [];
      graphs.forEach((g, side) => g.children!.forEach((n) => {
        if (side && n.id === origin) return;
        nodes.push({ ...n, x: side ? leftWidth - n.x! - n.width! : leftWidth - rootRect.w + n.x!, y: n.y! + centerY - centers[side]! });
      }));
      graph = { id: "root", children: nodes, width: Math.max(...nodes.map((n) => n.x! + n.width!)), height: Math.max(...nodes.map((n) => n.y! + n.height!)) };
    } else graph = await run(members, localEdges, scope.direction === "down" ? "DOWN" : "RIGHT");
    for (const n of graph.children ?? []) { const item = items.get(n.id)!; item.rect = { ...item.rect, x: n.x! + PAD, y: n.y! + PAD }; }
    for (const e of graph.edges ?? []) {
      const section = e.sections?.[0];
      const label = e.labels?.[0];
      if (section) routes.set(e.id, {
        points: [section.startPoint, ...section.bendPoints ?? [], section.endPoint].map((p) => ({ x: p.x + PAD, y: p.y + PAD })),
        ...(label?.x !== undefined && label.y !== undefined ? { label: { x: label.x + PAD, y: label.y + PAD } } : {}),
      });
    }
    return { w: (graph.width ?? 1) + PAD * 2, h: (graph.height ?? 1) + PAD * 2 };
  };
  const size = await layout(root);
  // 単位内の座標を平面上の座標へ確定する。中身のノードは箱の左上からの座標。
  const absolute = (scope: string, x: number, y: number): void => {
    for (const key of childrenOf(scope)) { const item = items.get(key)!; item.rect = { ...item.rect, x: item.rect.x + x, y: item.rect.y + y }; if (scopes.has(key)) absolute(key, item.rect.x, item.rect.y); }
  };
  absolute("", 0, 0);
  const fallback = (a: RectPt, b: RectPt, down: boolean): ElkPoint[] => {
    if (down) { const d = b.y >= a.y; const s = { x: a.x + a.w / 2, y: d ? a.y + a.h : a.y }, t = { x: b.x + b.w / 2, y: d ? b.y : b.y + b.h }, mid = (s.y + t.y) / 2; return [s, { x: s.x, y: mid }, { x: t.x, y: mid }, t]; }
    const d = b.x >= a.x, s = { x: d ? a.x + a.w : a.x, y: a.y + a.h / 2 }, t = { x: d ? b.x : b.x + b.w, y: b.y + b.h / 2 }, mid = (s.x + t.x) / 2;
    return [s, { x: mid, y: s.y }, { x: mid, y: t.y }, t];
  };
  const labelRects: RectPt[] = [];
  const resolvedEdges: CanvasEdge[] = projected.map((p) => {
    const e = p.edge, scope = scopes.get(p.scope)!, curved = scope.layout === "mindmap", route = routes.get(e.id);
    const direct = p.from === e.from && p.to === e.to && route;
    const base = p.scope ? items.get(p.scope)!.rect : { x: 0, y: 0 };
    const offset = { x: base.x, y: base.y + (headers.get(p.scope) ?? 0) };
    // shortcut: 単位をまたぐ線は箱を避けない。交差が読みにくくなったら階層ルーターを入れる。
    const points = direct ? route.points.map((q) => ({ x: q.x + offset.x, y: q.y + offset.y })) : fallback(items.get(e.from)!.rect, items.get(e.to)!.rect, !curved && scope.direction === "down");
    const label = edgeLabels.get(e.id) ?? [], b = bounds(label);
    const lengths = points.slice(1).map((q, i) => Math.hypot(q.x - points[i]!.x, q.y - points[i]!.y));
    let remaining = lengths.reduce((a, v) => a + v, 0) / 2, middle = points[0]!, vertical = false;
    for (let i = 0; i < lengths.length; i++) {
      const length = lengths[i]!, a = points[i]!, z = points[i + 1]!;
      if (remaining <= length) { const t = length ? remaining / length : 0; middle = { x: a.x + (z.x - a.x) * t, y: a.y + (z.y - a.y) * t }; vertical = Math.abs(z.y - a.y) > Math.abs(z.x - a.x); break; }
      remaining -= length;
    }
    if (curved && points.length === 4) {
      middle = { x: (points[0]!.x + 3 * points[1]!.x + 3 * points[2]!.x + points[3]!.x) / 8, y: (points[0]!.y + 3 * points[1]!.y + 3 * points[2]!.y + points[3]!.y) / 8 };
      vertical = false;
    }
    const position = direct && route.label ? { x: route.label.x + offset.x, y: route.label.y + offset.y } : { x: middle.x + (vertical ? 8 : -b.w / 2), y: middle.y - (vertical ? b.h / 2 : b.h + 8) };
    const labelGroup: SceneNode<"resolved">[] = label.length ? [{ kind: "group", id: `${e.id}_label`, transform: [1, 0, 0, 1, position.x, position.y], children: label }] : [];
    if (labelGroup.length) labelRects.push({ ...position, ...b });
    return { id: e.id, from: e.from, to: e.to, points, curved, color: color(e.color ?? "MUTED"), width: e.lineWidth ?? 2.25, dash: e.dash ?? false, arrowhead: e.arrowhead ?? !curved, label: labelGroup };
  });
  // ラベルは配置後に線の横へ置くので、最後に平面の範囲へ含める。
  const left = Math.min(0, ...labelRects.map((r) => r.x - PAD)), top = Math.min(0, ...labelRects.map((r) => r.y - PAD));
  size.w = Math.max(size.w, ...labelRects.map((r) => r.x + r.w + PAD)) - left;
  size.h = Math.max(size.h, ...labelRects.map((r) => r.y + r.h + PAD)) - top;
  for (const item of items.values()) item.rect = { ...item.rect, x: item.rect.x - left, y: item.rect.y - top };
  for (const edge of resolvedEdges) {
    edge.points = edge.points.map((p) => ({ x: p.x - left, y: p.y - top }));
    edge.label = edge.label.map((n) => n.kind === "group" ? { ...n, transform: [1, 0, 0, 1, (n.transform?.[4] ?? 0) - left, (n.transform?.[5] ?? 0) - top] } : n);
  }
  const enriched = diagnostics.map((d) => { if (!d.origin) return d; const origin = rootOrigin(d.origin); return { ...d, path: d.path ?? origin.pointer, file: d.file ?? origin.file }; });
  const canvas: CanvasScene = { format: CANVAS_FORMAT, textLayout: "resolved", title: data.name, width: size.w, height: size.h, background: color("BACKGROUND"), font: theme.font, mono: theme.mono, nodes: data.nodes.map((n: { id: string }) => items.get(n.id)!), groups: [...scopes.keys()].filter(Boolean).sort((a, b) => chain(a).length - chain(b).length).map((key) => items.get(key)!), edges: resolvedEdges, diagnostics: enriched };
  return { canvas, diagnostics: enriched };
}
