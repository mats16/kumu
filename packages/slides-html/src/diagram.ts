import { parseHTML } from "linkedom";
import { routeAround, routeWithin } from "@kumu/core/route";
import type { RectPt } from "@kumu/core/scene";
import type { HtmlRule } from "@kumu/slides-core/lint-rules";
import { fail } from "./css.ts";

type Point = { x: number; y: number };
type Box = RectPt & { element: Element; index: number };
type Warning = [HtmlRule, string, number];
const right = (b: RectPt) => b.x + b.w;
const bottom = (b: RectPt) => b.y + b.h;
const center = (b: RectPt) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

const epsilon = 1e-6;
const centerTolerance = 2 + epsilon;
const inside = (b: Box, r: RectPt) => r.x >= b.x - epsilon && r.y >= b.y - epsilon && right(r) <= right(b) + epsilon && bottom(r) <= bottom(b) + epsilon;
const includes = (parent: Box, child: Box) => parent.element.contains(child.element) && inside(parent, child);

// 直線と迂回路で同じ障害物を使う。両端の中身は箱の一部、親は通過できる枠として扱う。
function connection(boxes: Box[], a: Box, b: Box) {
  const walls: Box[] = [], borders: Box[] = [];
  for (const box of boxes) {
    if (includes(a, box) || includes(b, box)) continue;
    (includes(box, a) || includes(box, b) ? borders : walls).push(box);
  }
  return { walls, borders };
}

function direct(a: Box, b: Box, walls: Box[]) {
  const from = center(a), to = center(b);
  // 中心の中間点が細い箱の外に出るときは、両方の辺が重なる範囲に寄せる。
  function axis(c1: number, c2: number, lo: number, hi: number) {
    if (lo > hi) return null;
    const value = Math.max(lo, Math.min(hi, (c1 + c2) / 2));
    return Math.max(Math.abs(value - c1), Math.abs(value - c2)) <= centerTolerance ? value : null;
  }
  // 両端の余白と矢尻で 26px 必要。
  if (Math.max(a.x - right(b), b.x - right(a)) >= 26 - epsilon) {
    const y = axis(from.y, to.y, Math.max(a.y, b.y), Math.min(bottom(a), bottom(b)));
    if (y === null) return null;
    from.y = to.y = y;
    from.x = a.x < b.x ? right(a) : a.x;
    to.x = a.x < b.x ? b.x : right(b);
  } else if (Math.max(a.y - bottom(b), b.y - bottom(a)) >= 26 - epsilon) {
    const x = axis(from.x, to.x, Math.max(a.x, b.x), Math.min(right(a), right(b)));
    if (x === null) return null;
    from.x = to.x = x;
    from.y = a.y < b.y ? bottom(a) : a.y;
    to.y = a.y < b.y ? b.y : bottom(b);
  } else return null;
  if (walls.some(r => Math.min(from.x, to.x) < right(r) + 12 && Math.max(from.x, to.x) > r.x - 12 &&
      Math.min(from.y, to.y) < bottom(r) + 12 && Math.max(from.y, to.y) > r.y - 12)) return null;
  return [from, to];
}

export function diagram(warnings: Warning[]) {
  const boxes: Box[] = [], icons: (RectPt & { firstLine: boolean; anchors?: { start: boolean; top: number; middle: number } })[] = [], sources: Box[] = [], texts: RectPt[] = [];
  const lines: { index: number; points: Point[]; endpoints?: [Box, Box]; clearance?: Box[] }[] = [];
  function lint() {
    for (const b of boxes) {
      if (sources.some(s => !includes(s, b) && s.y < bottom(b) && b.y < bottom(s) && right(b) > s.x && b.x < right(s)))
        warnings.push(["html/source-overlap", "Box reaches the source row. End it above .src or move the source down.", b.index]);
    }
    const cards = boxes.filter(b => b.w >= 64 && b.h >= 32 && b.w < 1200);
    const parents = new Map(cards.map(c => [c, boxes.find(b => b !== c && includes(b, c))]));
    const placements = new Map(cards.map(c => {
      const icon = icons.find(r => inside(c, r)), text = texts.find(r => inside(c, r));
      return [c, icon && text && {
        x: icon.x - c.x,
        y: icon.y - c.y,
        firstLine: icon.firstLine,
        anchors: icon.anchors,
        stacked: text.y >= bottom(icon),
      }];
    }));
    for (const b of cards) {
      const peers = cards.filter(c => c !== b && parents.get(c) === parents.get(b) && Math.abs(c.y - b.y) <= 2 && (right(c) <= b.x || right(b) <= c.x));
      if (peers.length < 2) continue;
      if (peers.every(c => Math.abs(c.h - peers[0]!.h) <= 2 && Math.abs(c.h - b.h) > 4))
        warnings.push(["html/row-height", `Box height is ${b.h}px. Other boxes in the row are ${peers[0]!.h}px high. Check the shared height.`, b.index]);
      const p = placements.get(b);
      if (!p) continue;
      const others = peers.map(c => placements.get(c)).filter(v => v !== undefined);
      // 自動配置は上端補正後の候補を使い、同じ揃え方なら行数による移動を許す。
      const row = [p, ...others];
      const firstLine = row.filter(v => v.firstLine).length > row.length / 2;
      const start = row.filter(v => v.anchors?.start).length > row.length / 2;
      const inset = (v: typeof p) => {
        if (!v.anchors || start === firstLine) return v.y;
        return v.y + (start ? -v.anchors.top : v.anchors.middle);
      };
      const same = (q: typeof p, r: typeof p) => q.stacked === r.stacked && Math.abs(q.x - r.x) <= 4 &&
        Math.abs(inset(q) - inset(r)) <= 4;
      if (others.length >= 2 && others.every(q => same(q, others[0]!) && !same(q, p)))
        warnings.push(["html/row-icon", "Icon inset or position relative to the first text differs from the rest of the row. Check the icon and text layout.", b.index]);
    }
    // 手描きの線は端点から最も近い辺を選び、親子の辺が重なるときは外側を優先する。
    function endpoint(p: Point, next: Point) {
      const horizontal = p.y === next.y;
      let nearest: Box | undefined, distance = Infinity;
      for (const b of boxes) {
        if (horizontal ? p.y <= b.y || p.y >= bottom(b) : p.x <= b.x || p.x >= right(b)) continue;
        const gap = horizontal ? (p.x < next.x ? p.x - right(b) : b.x - p.x) : (p.y < next.y ? p.y - bottom(b) : b.y - p.y);
        if (gap < -epsilon || gap > 32 + epsilon) continue;
        if (!nearest || gap < distance - epsilon || (Math.abs(gap - distance) <= epsilon && inside(b, nearest))) {
          nearest = b;
          distance = gap;
        }
      }
      return nearest;
    }
    const clearanceLimit = 6 - epsilon;
    for (const { index, points, endpoints, clearance } of lines) {
      if (points.length < 2) continue;
      const [left, rightBox] = endpoints ?? [endpoint(points[0]!, points[1]!), endpoint(points.at(-1)!, points.at(-2)!)];
      const obstacles = clearance ?? (left && rightBox ? [left, rightBox, ...connection(boxes, left, rightBox).walls] : boxes);
      for (const [i, a] of points.entries()) {
        const z = points[i + 1];
        if (!z || (a.x !== z.x && a.y !== z.y)) continue;
        const horizontal = a.y === z.y;
        const x = Math.min(a.x, z.x), y = Math.min(a.y, z.y), w = Math.abs(a.x - z.x), h = Math.abs(a.y - z.y);
        if (points.length === 2 && left && rightBox && [left, rightBox].some(b => Math.abs(horizontal ? center(b).y - y : center(b).x - x) > centerTolerance))
          warnings.push(["html/arrow-mid", "Arrow misses a box center by more than 2px. Check the offset or use data-arrow.", index]);
        if (obstacles.some(b => x < right(b) + clearanceLimit && x + w > b.x - clearanceLimit &&
          y < bottom(b) + clearanceLimit && y + h > b.y - clearanceLimit)) {
          warnings.push(["html/arrow-clearance", "Arrow crosses or comes within 6px of a box. Move the line or use data-arrow.", index]);
          break;
        }
      }
    }
  }

  function arrow(value: string, index: number, color: string) {
    const ids = value.trim().split(/\s+/);
    const [a, b] = ids.map(id => boxes.find(r => r.element.id === id));
    if (ids.length !== 2 || !a || !b || a === b) fail('Use data-arrow="fromId toId" with two distinct filled or bordered boxes on this slide.');
    const { walls, borders } = connection(boxes, a, b);
    if (boxes.some(r => ![r.x, r.y, r.w, r.h].every(n => Number.isFinite(n) && Math.abs(n) <= 16384)))
      fail("Keep diagram coordinates within the slide.");
    // 迂回する箱だけ、共通の余白 12px にさらに 12px を足す。狭い図では元の経路を優先する。
    const extra = 12;
    const padded = walls.map(r => ({ x: r.x - extra, y: r.y - extra, w: r.w + 2 * extra, h: r.h + 2 * extra }));
    const page = { l: 6, r: 1274, t: 6, b: 714 };
    const onPage = (path: Point[] | null) =>
      path?.every(p => p.x >= page.l && p.x <= page.r && p.y >= page.t && p.y <= page.b) ? path : null;
    const centered = (obstacles: RectPt[]) => onPage(routeAround(a, b, obstacles, borders, true)) ??
      routeWithin(a, b, obstacles, borders, page, true);
    const flexible = (obstacles: RectPt[]) => routeWithin(a, b, obstacles, borders, page);
    // 余白を狭めても中央を結べないときだけ、辺のほかの位置を使う。
    const path = onPage(direct(a, b, walls)) ?? centered(padded) ?? centered(walls) ??
      flexible(padded) ?? flexible(walls) ?? centered([]) ?? flexible([]);
    if (!path) fail("Cannot route data-arrow between these boxes. Separate the boxes or draw an SVG path.");
    const inset = (p: Point, q: Point) => {
      p.x += Math.sign(q.x - p.x) * 8;
      p.y += Math.sign(q.y - p.y) * 8;
    };
    inset(path[0]!, path[1]!);
    inset(path.at(-1)!, path.at(-2)!);
    lines.push({ index, points: path, endpoints: [a, b], clearance: [a, b, ...walls] });
    const xs = path.map(p => p.x), ys = path.map(p => p.y);
    const x = Math.min(...xs) - 6, y = Math.min(...ys) - 6;
    const w = Math.max(...xs) - x + 6, h = Math.max(...ys) - y + 6;
    if (x < 0 || y < 0 || x + w > 1280 || y + h > 720)
      warnings.push(["html/off-page", "Arrow detours outside the slide. Leave more space around the boxes.", index]);
    const tip = path.at(-1)!, prev = path.at(-2)!;
    const angle = Math.atan2(tip.y - prev.y, tip.x - prev.x) * 180 / Math.PI;
    const points = path.map(p => `${p.x - x},${p.y - y}`).join(" ");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><polyline points="${points}" stroke="#${color}" stroke-width="3" fill="none"/><path transform="translate(${tip.x - x} ${tip.y - y}) rotate(${angle})" fill="#${color}" d="M0 0 L-10 -5 V5 Z"/></svg>`;
    return { x, y, w, h, svg };
  }
  return { boxes, sources, icons, texts, lines, lint, arrow };
}

// 符号は区切りを兼ねるが、指数の符号は同じ数値に含める。
function numbers(value: string) {
  return value.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[^\s,]/g)?.map(Number) ?? [];
}

// 矢尻と軸が一つの path に入ることがある。絶対座標で始まる開いた部分だけを独立に読む。
function subpaths(d: string) {
  return d.split(/(?=[Mm])/).flatMap(part => {
    if (!part.startsWith("M")) return [];
    const coords: number[] = [];
    for (const command of part.split(/(?=[LHV])/)) {
      const args = numbers(command.slice(1));
      if (!args.length || !args.every(Number.isFinite)) return [];
      if (command[0] === "H" || command[0] === "V") {
        for (const v of args) coords.push(...(command[0] === "H" ? [v, coords.at(-1)!] : [coords.at(-2)!, v]));
      } else {
        if (args.length % 2) return [];
        for (const v of args) coords.push(v);
      }
    }
    return [coords];
  });
}

// 線分上の位置を 0〜1 で表し、縦横ともに表示範囲内の区間だけを残す。
function visibleLines(points: Point[], rect: RectPt) {
  const lines: Point[][] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    let start = 0, end = 1;
    for (const axis of ["x", "y"] as const) {
      const min = rect[axis], max = axis === "x" ? right(rect) : bottom(rect);
      const d = b[axis] - a[axis];
      if (!d) {
        if (a[axis] < min || a[axis] > max) end = 0;
        continue;
      }
      const t = (min - a[axis]) / d, u = (max - a[axis]) / d;
      start = Math.max(start, Math.min(t, u));
      end = Math.min(end, Math.max(t, u));
    }
    if (start >= end) continue;
    const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    // 枠外から戻った線を直前の線とつなぐと、枠に沿った架空の線ができる。
    const last = lines.at(-1);
    const to = end === 1 ? b : at(end);
    if (last?.at(-1) === a) last.push(to);
    else lines.push([start === 0 ? a : at(start), to]);
  }
  return lines;
}

function hasStroke(el: Element) {
  function inherited(name: string) {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const value = e.getAttribute(name)?.trim().toLowerCase();
      if (value && value !== "inherit") return value;
    }
  }
  const stroke = inherited("stroke");
  if (!stroke || /^(none|transparent|#[0-9a-f]{3}0|#[0-9a-f]{6}00)$/.test(stroke)) return false;
  const zero = (v: string | null | undefined) => parseFloat(v ?? "1") <= 0;
  if (zero(/^(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,([^)]*)\)$/.exec(stroke)?.[1])) return false;
  if (zero(inherited("stroke-width")) || zero(inherited("stroke-opacity"))) return false;
  // opacity は継承値ではなく、親グループごとに合成される。
  for (let e: Element | null = el; e; e = e.parentElement) if (zero(e.getAttribute("opacity"))) return false;
  return true;
}

// 座標変換を確定できる直線だけを扱う。曲線や変形を含むパスは推測しない。
export function svgLines(data: string, rect: RectPt) {
  const svg: Element = parseHTML(data).document.documentElement;
  const view = svg.getAttribute("viewBox") ?? svg.getAttribute("viewbox");
  const viewport = view ? numbers(view) : [0, 0, rect.w, rect.h];
  if (viewport.length !== 4 || !viewport.every(Number.isFinite)) return [];
  const [x, y, w, h] = viewport;
  const ratio = svg.getAttribute("preserveAspectRatio")?.trim() ?? "xMidYMid";
  if (x === undefined || y === undefined || !w || !h || w < 0 || h < 0 || !/^xMidYMid(?:\s+meet)?$/.test(ratio)) return [];
  const scale = Math.min(rect.w / w, rect.h / h);
  return Array.from(svg.querySelectorAll("line,polyline,path")).flatMap(el => {
    if (el.closest("svg") !== svg || el.closest("[transform]") || !hasStroke(el)) return [];
    if (el.localName === "path") return subpaths(el.getAttribute("d") ?? "");
    if (el.localName === "polyline") return [numbers(el.getAttribute("points") ?? "")];
    return [["x1", "y1", "x2", "y2"].map(k => {
      const v = el.getAttribute(k)?.trim() ?? "0";
      if (v.endsWith("%")) return Number(v.slice(0, -1)) / 100 * (k.startsWith("x") ? w : h);
      return Number(v.replace(/px$/i, ""));
    })];
  }).flatMap(coords => {
    if (coords.length < 4 || coords.length % 2 || !coords.every(Number.isFinite)) return [];
    const points: Point[] = [];
    for (let i = 0; i < coords.length; i += 2) {
      const p = {
        x: rect.x + (rect.w - w * scale) / 2 + (coords[i]! - x) * scale,
        y: rect.y + (rect.h - h * scale) / 2 + (coords[i + 1]! - y) * scale,
      };
      const a = points.at(-2), b = points.at(-1);
      // 単位変換の丸め誤差を、線の結合やクリップより前に揃える。
      if (b && Math.abs(b.x - p.x) < epsilon) p.x = b.x;
      if (b && Math.abs(b.y - p.y) < epsilon) p.y = b.y;
      if (b && b.x === p.x && b.y === p.y) continue;
      // 折り返しは残し、同方向の直線を分割するだけの中間点を除く。
      if (a && b && ((a.x === b.x && b.x === p.x && (b.y - a.y) * (p.y - b.y) > 0) ||
          (a.y === b.y && b.y === p.y && (b.x - a.x) * (p.x - b.x) > 0))) points.pop();
      points.push(p);
    }
    return visibleLines(points, rect);
  });
}
