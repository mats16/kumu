import ELK from "elkjs/lib/elk-api.js";
import * as workerModule from "elkjs/lib/elk-worker.js";
import type { ElkNode, ElkPoint } from "elkjs/lib/elk-api";
import { KumuError } from "@kumu/core/errors";
import { getOrigin } from "@kumu/core/origin";
import { type CanvasGraphic, type CanvasText, type CanvasItem, type CanvasEdge } from "@kumu/core/canvas";
import { type RectPt } from "@kumu/core/scene";
import { routeAround } from "./route.ts";
import { textWidth } from "./text.ts";
import type { createNodeCompiler } from "./compile-node.ts";

export type Scope = { id: string; group?: string; title?: string; layout?: "flow" | "mindmap"; direction?: "right" | "down" };
export type Edge = { id: string; from: string; to: string; label?: string; color?: string; arrowhead?: boolean; dash?: boolean; lineWidth?: number };
const PAD = 24, GAP = 48;

export type CanvasGraph = { scopes: Map<string, Scope>; parents: Map<string, string>; edges: Edge[] };

export async function layoutGraph(
  { scopes, parents, edges }: CanvasGraph,
  items: Map<string, CanvasItem>,
  text: ReturnType<typeof createNodeCompiler>["text"],
  color: (role: string) => { hex: string },
) {
  const root = scopes.get("")!;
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
  const edgeLabels = new Map<string, CanvasText>();
  for (const e of edges) if (e.label) {
    const label = text(e, e.label, 216, { size: 13 });
    label.rect = { x: 0, y: 0, w: textWidth(label) + 16, h: label.rect.h + 10 };
    label.align = "center";
    for (const line of label.lines) line.baseline += 5;
    edgeLabels.set(e.id, label);
  }
  const childrenOf = (scope: string) => [...parents].filter(([, parent]) => parent === scope).map(([key]) => key);
  const layout = async (scope: Scope): Promise<{ w: number; h: number }> => {
    const members = childrenOf(scope.id);
    for (const key of members) if (scopes.has(key)) {
      const g = scopes.get(key)!, size = await layout(g);
      const title = text(g, g.title!, Math.max(72, size.w), { bold: true, size: 16 });
      const th = title.rect.h;
      headers.set(key, th + 12);
      // 題の高さを確保してから、中身全体を下げる。
      for (const child of childrenOf(key)) { const item = items.get(child)!; item.rect = { ...item.rect, y: item.rect.y + th + 12 }; }
      items.set(key, { id: key, group: g.group, rect: { x: 0, y: 0, w: size.w + PAD * 2, h: size.h + th + PAD * 2 + 12 }, nodes: [title] });
    }
    if (!members.length) return { w: 72, h: 36 };
    const localEdges = projected.filter((p) => p.scope === scope.id && p.from !== p.to);
    const isMap = scope.layout === "mindmap";
    let graph: ElkNode;
    // mrtree は辺のラベル寸法を使わないため、列間に文字幅を確保する。
    const mapGap = Math.max(GAP, ...localEdges.map((p) => { const label = edgeLabels.get(p.edge.id); return label ? label.rect.w + 16 : 0; }));
    const run = (keys: string[], es: typeof localEdges, direction: string, algorithm = "layered") => elk.layout({
      id: "root", layoutOptions: { "elk.algorithm": algorithm, "elk.direction": direction, "elk.randomSeed": "1", "elk.edgeRouting": "ORTHOGONAL", "elk.padding": "[top=0,left=0,bottom=0,right=0]", "elk.spacing.nodeNode": String(isMap ? mapGap : GAP), "elk.layered.spacing.nodeNodeBetweenLayers": String(GAP), "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES" },
      children: keys.map((key) => ({ id: key, width: items.get(key)!.rect.w, height: items.get(key)!.rect.h })),
      edges: es.map((p) => { const label = edgeLabels.get(p.edge.id); const b = label?.rect; return { id: p.edge.id, sources: [p.from], targets: [p.to], ...(b ? { labels: [{ text: p.edge.label, width: b.w, height: b.h }] } : {}) }; }),
    });
    if (isMap) {
      const incoming = (key: string) => localEdges.filter((p) => p.to === key);
      const roots = members.filter((key) => incoming(key).length === 0);
      if (roots.length !== 1 || members.some((key) => key !== roots[0] && incoming(key).length !== 1)) throw new KumuError(`${scope.id || "canvas"}: mindmap は根が 1 つ、ほかの箱に入る辺は 1 本にする`, getOrigin(scope));
      const origin = roots[0]!, visited = new Set<string>();
      const descendants = (key: string): string[] => {
        if (visited.has(key)) throw new KumuError(`${scope.id || "canvas"}: mindmap の辺が輪になっている。edges を木に直す`, getOrigin(scope));
        visited.add(key); return [key, ...localEdges.filter((p) => p.from === key).flatMap((p) => descendants(p.to))];
      };
      descendants(origin);
      if (visited.size !== members.length) throw new KumuError(`${scope.id || "canvas"}: mindmap に根から届かない箱がある。edges を木に直す`, getOrigin(scope));
      const branches = localEdges.filter((p) => p.from === origin), sides: string[][] = [[], []];
      for (let i = 0; i < branches.length; i++) { visited.clear(); sides[i % 2]!.push(...descendants(branches[i]!.to)); }
      const graphs = await Promise.all(sides.map((keys) => run([origin, ...keys], localEdges.filter((p) => keys.includes(p.to)), "RIGHT", "mrtree")));
      const centers = graphs.map((g) => { const r = g.children!.find((n) => n.id === origin)!; return r.y! + r.height! / 2; });
      // mrtree の幅は、根より広い子の右端に届かないことがあるので、子の右端から測る。
      const leftWidth = Math.max(...graphs[1]!.children!.map((n) => n.x! + n.width!)), rootRect = items.get(origin)!.rect, centerY = Math.max(...centers);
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
    // 単位をまたぐ直角の線は、両端と、両端を含むグループ以外の箱を避ける。曲線（mindmap）は両端を結ぶだけにする。
    const passable = new Set([...chain(e.from), ...chain(e.to)]);
    const around = !direct && !curved ? routeAround(items.get(e.from)!.rect, items.get(e.to)!.rect, [...items.values()].filter((it) => !passable.has(it.id)).map((it) => it.rect), [...passable].filter((key) => key && scopes.has(key)).map((key) => items.get(key)!.rect)) : null;
    const points = direct ? route.points.map((q) => ({ x: q.x + offset.x, y: q.y + offset.y })) : around ?? fallback(items.get(e.from)!.rect, items.get(e.to)!.rect, !curved && scope.direction === "down");
    const label = edgeLabels.get(e.id), b = label?.rect ?? { w: 0, h: 0 };
    // ラベルは文字が収まる横の区間の中ほど（上に置く）を選び、なければ一番長い区間に置く。
    // 線の半分の位置だと短い曲がりの区間に来て線に重なり、縦の区間の横だと隣の箱に隠れやすい。
    let middle = points[0]!, vertical = false, score = -1;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, z = points[i]!, length = Math.hypot(z.x - a.x, z.y - a.y), down = Math.abs(z.y - a.y) > Math.abs(z.x - a.x);
      const fit = !down && length >= b.w ? length + 1e6 : length;
      if (fit > score) { score = fit; middle = { x: (a.x + z.x) / 2, y: (a.y + z.y) / 2 }; vertical = down; }
    }
    if (curved && points.length === 4) {
      middle = { x: (points[0]!.x + 3 * points[1]!.x + 3 * points[2]!.x + points[3]!.x) / 8, y: (points[0]!.y + 3 * points[1]!.y + 3 * points[2]!.y + points[3]!.y) / 8 };
      vertical = false;
    }
    const position = direct && route.label ? { x: route.label.x + offset.x, y: route.label.y + offset.y } : { x: middle.x + (vertical ? 8 : -b.w / 2), y: middle.y - (vertical ? b.h / 2 : b.h + 8) };
    const labelGroup: CanvasGraphic[] = label ? [{ kind: "group", transform: [1, 0, 0, 1, position.x, position.y], children: [label] }] : [];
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
  const groups = [...scopes.keys()].filter(Boolean).sort((a, b) => chain(a).length - chain(b).length).map((key) => items.get(key)!);
  return { width: size.w, height: size.h, groups, edges: resolvedEdges };
}
