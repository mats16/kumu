import ELK from "elkjs/lib/elk-api.js";
import * as workerModule from "elkjs/lib/elk-worker.js";
import type { ElkNode, ElkPoint } from "elkjs/lib/elk-api";
import { KumuError } from "@kumu/core/errors";
import { getOrigin } from "@kumu/core/origin";
import { type CanvasText, type CanvasItem, type CanvasEdge } from "@kumu/core/canvas";
import { type RectPt } from "@kumu/core/scene";
import { routeAround } from "@kumu/core/route";
import { textWidth } from "./text.ts";
import type { createNodeCompiler } from "./compile-node.ts";

export type Scope = { id: string; group?: string; title?: string; layout?: "flow" | "mindmap"; direction?: "right" | "down" };
export type Edge = { id: string; from: string; to: string; label?: string; color?: string; arrowhead?: boolean; dash?: boolean; lineWidth?: number };
const PAD = 24, GAP = 48;

export type CanvasGraph = { scopes: Map<string, Scope>; parents: Map<string, string>; edges: Edge[] };

// ラベルの中心を線分上で動かし、障害物と重なる範囲を除いて中央に最も近い空きを選ぶ。
function clearShift({ x, y, w, h }: RectPt, horizontal: boolean, length: number, obstacles: RectPt[]): number {
  const limit = length / 2;
  const blocked: [number, number][] = [];
  for (const r of obstacles) {
    if (horizontal) {
      if (y < r.y + r.h && y + h > r.y) blocked.push([r.x - x - w, r.x + r.w - x]);
    } else if (x < r.x + r.w && x + w > r.x) blocked.push([r.y - y - h, r.y + r.h - y]);
  }
  if (!blocked.some(([lo, hi]) => lo < 0 && hi > 0)) return 0;
  blocked.sort(([a], [b]) => a - b);
  blocked.push([limit, Infinity]);
  let start = -limit, best = Infinity;
  for (const [lo, hi] of blocked) {
    if (start > limit) break;
    if (start <= lo) {
      const shift = Math.max(start, Math.min(0, lo));
      if (Math.abs(shift) < Math.abs(best)) best = shift;
    }
    start = Math.max(start, hi);
  }
  return best;
}

function orthogonalLabel(points: ElkPoint[], { w, h }: RectPt, content: RectPt[], strokes: RectPt[], frames: RectPt[]): ElkPoint {
  const obstacles = [...content, ...strokes, ...frames];
  const segments = points.slice(1).map((q, i) => {
    const p = points[i]!, horizontal = p.y === q.y;
    const length = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, horizontal, length, fits: horizontal && length >= w };
  });
  segments.sort((a, b) => Number(b.fits) - Number(a.fits) || b.length - a.length);
  let best = points[0]!, leastContent = Infinity, leastStroke = Infinity;
  for (const s of segments) {
    const sides = s.horizontal
      ? [{ x: s.x - w / 2, y: s.y - h - 8 }, { x: s.x - w / 2, y: s.y + 8 }]
      : [{ x: s.x + 8, y: s.y - h / 2 }, { x: s.x - w - 8, y: s.y - h / 2 }];
    let nearest = Infinity;
    for (const { x, y } of sides) {
      const shift = clearShift({ x, y, w, h }, s.horizontal, s.length, obstacles);
      if (shift === 0) return { x, y };
      if (Math.abs(shift) < nearest) {
        best = s.horizontal ? { x: x + shift, y } : { x, y: y + shift };
        nearest = Math.abs(shift);
      }
      if (nearest < Infinity) continue;
      // どこにも空きがなければ、枠よりカードと文字、次に接続線の読みやすさを優先する。
      const overlap = (r: RectPt) => Math.max(0, Math.min(x + w, r.x + r.w) - Math.max(x, r.x))
        * Math.max(0, Math.min(y + h, r.y + r.h) - Math.max(y, r.y));
      const covered = content.reduce((sum, r) => sum + overlap(r), 0);
      if (covered > leastContent) continue;
      const crossed = strokes.reduce((sum, r) => sum + overlap(r), 0);
      if (covered < leastContent || crossed < leastStroke) {
        best = { x, y }; leastContent = covered; leastStroke = crossed;
      }
    }
    if (nearest < Infinity) return best;
  }
  return best;
}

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
  const headers = new Map<string, RectPt>();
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
      const title = text(g, g.title!, Math.max(72, size.w), { bold: true, size: 16, expandForGlyph: true });
      const header = { x: PAD, y: 12, w: textWidth(title), h: title.rect.h };
      headers.set(key, header);
      const offset = header.y + header.h;
      // 題の高さを確保してから、中身全体を下げる。
      for (const child of childrenOf(key)) { const item = items.get(child)!; item.rect = { ...item.rect, y: item.rect.y + offset }; }
      items.set(key, { id: key, group: g.group, rect: { x: 0, y: 0, w: title.rect.w + PAD * 2, h: size.h + offset + PAD * 2 }, nodes: [title] });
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
      if (roots.length !== 1 || members.some((key) => key !== roots[0] && incoming(key).length !== 1)) throw new KumuError(`${scope.id || "canvas"}: mindmap requires one root and exactly one incoming edge per other box`, getOrigin(scope));
      const origin = roots[0]!, visited = new Set<string>();
      const descendants = (key: string): string[] => {
        if (visited.has(key)) throw new KumuError(`${scope.id || "canvas"}: cycle in mindmap. Edit edges to form a tree`, getOrigin(scope));
        visited.add(key); return [key, ...localEdges.filter((p) => p.from === key).flatMap((p) => descendants(p.to))];
      };
      descendants(origin);
      if (visited.size !== members.length) throw new KumuError(`${scope.id || "canvas"}: some mindmap boxes are unreachable from the root. Edit edges to form a tree`, getOrigin(scope));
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
    // グループの余白は親が枠を作るときに足す。
    const padding = scope.id ? 0 : PAD * 2;
    return { w: (graph.width ?? 1) + padding, h: (graph.height ?? 1) + padding };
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
  // 辺の記述順によらず、グループの題と配置済みのラベルを先に確保する。
  const titles = [...headers].map(([key, r]) => {
    const { x, y } = items.get(key)!.rect;
    return { ...r, x: x + r.x, y: y + r.y };
  });
  const reserved = [...titles];
  for (const { edge, from, to, scope } of projected) {
    const route = routes.get(edge.id);
    if (!route || from !== edge.from || to !== edge.to) continue;
    const base = scope ? items.get(scope)!.rect : { x: 0, y: 0 };
    const header = headers.get(scope);
    const y = base.y + (header ? header.y + header.h : 0);
    const absolutePoint = (q: ElkPoint) => ({ x: q.x + base.x, y: q.y + y });
    route.points = route.points.map(absolutePoint);
    if (route.label) {
      route.label = absolutePoint(route.label);
      reserved.push({ ...edgeLabels.get(edge.id)!.rect, ...route.label });
    }
  }
  const labelRects: RectPt[] = [];
  const place = (edge: CanvasEdge, label: CanvasText, { x, y }: ElkPoint) => {
    labelRects.push({ ...label.rect, x, y });
    edge.label.push({ kind: "group", transform: [1, 0, 0, 1, x, y], children: [label] });
  };
  const pending: { edge: CanvasEdge; label: CanvasText }[] = [];
  const resolvedEdges: CanvasEdge[] = projected.map((p) => {
    const e = p.edge, scope = scopes.get(p.scope)!, curved = scope.layout === "mindmap";
    const direct = p.from === e.from && p.to === e.to ? routes.get(e.id) : undefined;
    // 単位をまたぐ直角の線は、両端と、両端を含むグループ以外の箱を避ける。曲線（mindmap）は両端を結ぶだけにする。
    const a = items.get(e.from)!.rect, z = items.get(e.to)!.rect;
    let points = direct?.points ?? null;
    if (!points && !curved) {
      const passable = new Set([...chain(e.from), ...chain(e.to)]);
      const boxes = [...items.values()].filter((it) => !passable.has(it.id)).map((it) => it.rect);
      const borders = [...passable].filter((key) => key && scopes.has(key)).map((key) => items.get(key)!.rect);
      // 文字で道が塞がっても、箱を避ける経路は残す。
      points = routeAround(a, z, [...boxes, ...reserved], borders) ?? routeAround(a, z, boxes, borders);
    }
    points ??= fallback(a, z, !curved && scope.direction === "down");
    const edge: CanvasEdge = { id: e.id, from: e.from, to: e.to, points, curved, color: color(e.color ?? "MUTED"), width: e.lineWidth ?? 2.25, dash: e.dash ?? false, arrowhead: e.arrowhead ?? !curved, label: [] };
    const label = edgeLabels.get(e.id);
    if (!label) return edge;
    if (direct?.label) place(edge, label, direct.label);
    else if (curved) {
      // 曲線はベジェ曲線の中点の上に置く。
      place(edge, label, {
        x: (points[0]!.x + 3 * points[1]!.x + 3 * points[2]!.x + points[3]!.x) / 8 - label.rect.w / 2,
        y: (points[0]!.y + 3 * points[1]!.y + 3 * points[2]!.y + points[3]!.y) / 8 - label.rect.h - 8,
      });
    } else pending.push({ edge, label });
    return edge;
  });
  // グループ内の余白は使える。すべての線が決まってから、カードと文字、次に線を避ける。
  if (pending.length) {
    const cards = [...items.values()].filter((it) => !scopes.has(it.id)).map((it) => it.rect);
    const strokes = resolvedEdges.flatMap(({ points, curved, width }) => curved ? [] : points.slice(1).map((q, i) => {
      const p = points[i]!;
      return { x: Math.min(p.x, q.x) - width / 2, y: Math.min(p.y, q.y) - width / 2, w: Math.abs(q.x - p.x) + width, h: Math.abs(q.y - p.y) + width };
    }));
    // 枠の内側は使えるため、描画する 1pt の輪郭だけを避ける。
    const frames: RectPt[] = [];
    for (const id of headers.keys()) {
      const { x, y, w, h } = items.get(id)!.rect;
      for (const left of [x, x + w]) frames.push({ x: left - 0.5, y, w: 1, h });
      for (const top of [y, y + h]) frames.push({ x, y: top - 0.5, w, h: 1 });
    }
    for (const { edge, label } of pending) {
      place(edge, label, orthogonalLabel(edge.points, label.rect, [...cards, ...titles, ...labelRects], strokes, frames));
    }
  }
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
