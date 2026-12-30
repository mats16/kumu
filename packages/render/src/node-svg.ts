// 改行と寸法が確定した図形を SVG にする。
import { FONT } from "@kumu/core/brand";
import { rootOrigin } from "@kumu/core/origin";
import { codePoints } from "@kumu/core/py";
import { defaultRoundRadius, CELL_X, CELL_Y, shapeTextFrame, TEXT_X, type IconNode, type ImageNode, type LineNode, type RectPt, type ResolvedColor, type ResolvedPiece, type ResolvedTextLine, type SceneNode, type SceneTransform, type ShapeNode, type StrokeStyle, type TableNode, type TextLink, type TextNode } from "@kumu/core/scene";


import { accentBarSvg, esc, num, hexCss, type ResolveImage, type ResolveIcon } from "./svg.ts";
/** 1 つの文字枠の行ごとの描画範囲（compare の --text 比較用） */
export type TextFrame = {
  x: number; y: number; w: number; h: number;
  valign: "TOP" | "MIDDLE" | "BOTTOM";
  colors: string[];
  uniformSize: boolean;
  text: string;
  lines: { top: number; bottom: number; x0: number; x1: number; size: number; align: string }[];
};

export interface NodeSvgOptions {
  resolveImage?: ResolveImage;
  resolveIcon?: ResolveIcon;
  warnings?: string[];
  fonts?: Set<string>;
  frames?: TextFrame[];
  pageHref?: (link: Exclude<TextLink, { url: string }>) => string | null;
}

const KAPPA = 0.5522847498;
const DASH: Record<string, number[]> = { DOT: [1, 1], DASH: [4, 3], DASH_DOT: [4, 3, 1, 3], LONG_DASH: [8, 3], LONG_DASH_DOT: [8, 3, 1, 3] };

export function fillAttr(c: ResolvedColor | undefined): string {
  if (!c) return ' fill="none"';
  const a = c.alpha ?? 1;
  return ` fill="${hexCss(c)}"${a < 1 ? ` fill-opacity="${num(a)}"` : ""}`;
}

export function strokeAttrs(st: StrokeStyle | undefined): string {
  if (!st) return "";
  const w = st.width || 1;
  const a = st.color.alpha ?? 1;
  const da = DASH[st.dash ?? ""];
  return ` stroke="${hexCss(st.color)}"${a < 1 ? ` stroke-opacity="${num(a)}"` : ""} stroke-width="${num(w)}"${da ? ` stroke-dasharray="${da.map((v) => num(v * w)).join(" ")}"` : ""}`;
}

function originAttrs(node: SceneNode, pageFile?: string): string {
  const id = ` data-kumu-id="${esc(node.id)}"`;
  if (!node.origin) return id;
  const base = rootOrigin(node.origin);
  const path = ` data-kumu-path="${esc(base.pointer)}"`;
  const file = base.file !== pageFile ? ` data-kumu-file="${esc(base.file ?? "")}"` : "";
  return id + path + file;
}

function roundRectPath(x: number, y: number, w: number, h: number, r0: number): string {
  const r = Math.min(Math.max(r0, 0), w / 2, h / 2);
  if (r <= 1e-6) return `M${num(x)} ${num(y)}L${num(x + w)} ${num(y)}L${num(x + w)} ${num(y + h)}L${num(x)} ${num(y + h)}Z`;
  const k = r * (1 - KAPPA);
  return `M${num(x + r)} ${num(y)}L${num(x + w - r)} ${num(y)}C${num(x + w - k)} ${num(y)} ${num(x + w)} ${num(y + k)} ${num(x + w)} ${num(y + r)}`
    + `L${num(x + w)} ${num(y + h - r)}C${num(x + w)} ${num(y + h - k)} ${num(x + w - k)} ${num(y + h)} ${num(x + w - r)} ${num(y + h)}`
    + `L${num(x + r)} ${num(y + h)}C${num(x + k)} ${num(y + h)} ${num(x)} ${num(y + h - k)} ${num(x)} ${num(y + h - r)}`
    + `L${num(x)} ${num(y + r)}C${num(x)} ${num(y + k)} ${num(x + k)} ${num(y)} ${num(x + r)} ${num(y)}Z`;
}

function ellipsePath(cx: number, cy: number, rx: number, ry: number): string {
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return `M${num(cx + rx)} ${num(cy)}C${num(cx + rx)} ${num(cy + ky)} ${num(cx + kx)} ${num(cy + ry)} ${num(cx)} ${num(cy + ry)}`
    + `C${num(cx - kx)} ${num(cy + ry)} ${num(cx - rx)} ${num(cy + ky)} ${num(cx - rx)} ${num(cy)}`
    + `C${num(cx - rx)} ${num(cy - ky)} ${num(cx - kx)} ${num(cy - ry)} ${num(cx)} ${num(cy - ry)}`
    + `C${num(cx + kx)} ${num(cy - ry)} ${num(cx + rx)} ${num(cy - ky)} ${num(cx + rx)} ${num(cy)}Z`;
}

function polyPath(ps: [number, number][]): string {
  return `M${num(ps[0]![0])} ${num(ps[0]![1])}` + ps.slice(1).map(([px, py]) => `L${num(px)} ${num(py)}`).join("") + "Z";
}

function safeHref(link: TextLink | undefined, opts: NodeSvgOptions): string | null {
  if (!link) return null;
  if ("url" in link) return /^https?:\/\//i.test(link.url) ? link.url : null;
  return opts.pageHref?.(link) ?? null;
}

function drawShapeNode(node: ShapeNode, opts: NodeSvgOptions): string {
  if (!node.fill && !node.stroke) return "";
  const { x, y, w, h } = node.rect;
  const s = Math.min(w, h);
  const fill = fillAttr(node.fill);
  const stroke = strokeAttrs(node.stroke);
  const fx = node.flipX ? -1 : 1, fy = node.flipY ? -1 : 1;
  const transform = fx < 0 || fy < 0 ? ` transform="translate(${num(fx < 0 ? 2 * x + w : 0)} ${num(fy < 0 ? 2 * y + h : 0)}) scale(${fx} ${fy})"` : "";
  let body = "";
  switch (node.shapeType) {
    case "RECTANGLE":
    case "TEXT_BOX":
    case "FLOW_CHART_PROCESS":
      body = `<path d="${polyPath([[x, y], [x + w, y], [x + w, y + h], [x, y + h]])}"${fill}${stroke}/>`;
      break;
    case "ROUND_RECTANGLE": {
      const r = node.cornerRadius ?? defaultRoundRadius(node.rect);
      body = `<path d="${roundRectPath(x, y, w, h, r)}"${fill}${stroke}/>`;
      if (node.accentBar) body += accentBarSvg(node.rect, r, node.accentBar);
      break;
    }
    case "ELLIPSE":
    case "FLOW_CHART_CONNECTOR":
      body = `<path d="${ellipsePath(x + w / 2, y + h / 2, w / 2, h / 2)}"${fill}${stroke}/>`;
      break;
    case "DIAMOND":
      body = `<path d="${polyPath([[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]])}"${fill}${stroke}/>`;
      break;
    case "CHEVRON": {
      const a = s * 0.5;
      body = `<path d="${polyPath([[x, y], [x + w - a, y], [x + w, y + h / 2], [x + w - a, y + h], [x, y + h], [x + a, y + h / 2]])}"${fill}${stroke}/>`;
      break;
    }
    case "HOME_PLATE": {
      const a = s * 0.5;
      body = `<path d="${polyPath([[x, y], [x + w - a, y], [x + w, y + h / 2], [x + w - a, y + h], [x, y + h]])}"${fill}${stroke}/>`;
      break;
    }
    case "TRIANGLE":
      body = `<path d="${polyPath([[x + w / 2, y], [x + w, y + h], [x, y + h]])}"${fill}${stroke}/>`;
      break;
    case "RIGHT_TRIANGLE":
      body = `<path d="${polyPath([[x, y], [x + w, y + h], [x, y + h]])}"${fill}${stroke}/>`;
      break;
    case "FOLDED_CORNER": {
      const a = s * 0.16667;
      body = `<path d="${polyPath([[x, y], [x + w, y], [x + w, y + h - a], [x + w - a, y + h], [x, y + h]])}"${fill}${stroke}/>`;
      if (node.fill) body += `<path d="${polyPath([[x + w - a, y + h], [x + w - a * 0.8, y + h - a * 0.8], [x + w, y + h - a]])}" fill="#000000" fill-opacity="0.15"${stroke}/>`;
      break;
    }
    case "CAN": {
      const ry = (s * 0.25) / 2, kx = (w / 2) * KAPPA, ky = ry * KAPPA;
      const d = `M${num(x)} ${num(y + ry)}L${num(x)} ${num(y + h - ry)}C${num(x)} ${num(y + h - ry + ky)} ${num(x + w / 2 - kx)} ${num(y + h)} ${num(x + w / 2)} ${num(y + h)}`
        + `C${num(x + w / 2 + kx)} ${num(y + h)} ${num(x + w)} ${num(y + h - ry + ky)} ${num(x + w)} ${num(y + h - ry)}L${num(x + w)} ${num(y + ry)}`
        + `C${num(x + w)} ${num(y + ry - ky)} ${num(x + w / 2 + kx)} ${num(y)} ${num(x + w / 2)} ${num(y)}`
        + `C${num(x + w / 2 - kx)} ${num(y)} ${num(x)} ${num(y + ry - ky)} ${num(x)} ${num(y + ry)}Z`;
      body = `<path d="${d}"${fill}${stroke}/>`;
      if (node.stroke) body += `<path d="${ellipsePath(x + w / 2, y + ry, w / 2, ry)}" fill="none"${stroke}/>`;
      break;
    }
    case "ARC": {
      const rx = w / 2, ry = h / 2;
      const arc = `M${num(x + rx)} ${num(y)}C${num(x + rx + rx * KAPPA)} ${num(y)} ${num(x + w)} ${num(y + ry - ry * KAPPA)} ${num(x + w)} ${num(y + ry)}`;
      if (node.fill) body += `<path d="${arc}L${num(x + rx)} ${num(y + ry)}Z"${fill}/>`;
      if (node.stroke) body += `<path d="${arc}" fill="none"${stroke}/>`;
      break;
    }
    default:
      opts.warnings?.push(`Drew unknown shape ${node.shapeType} (${node.id}) as a rectangle`);
      body = `<path d="${polyPath([[x, y], [x + w, y], [x + w, y + h], [x, y + h]])}"${fill}${stroke}/>`;
  }
  const wrapped = transform ? `<g${transform}>${body}</g>` : body;
  const href = safeHref(node.link, opts);
  return href ? `<a href="${esc(href)}">${wrapped}</a>` : wrapped;
}

function drawLines(
  lines: readonly ResolvedTextLine[],
  textHeight: number,
  frame: RectPt,
  valign: "TOP" | "MIDDLE" | "BOTTOM",
  opts: NodeSvgOptions,
): string {
  if (!lines.some((l) => l.pieces.some((q) => q.text.trim()))) return "";
  const { x, y, w, h } = frame;
  const off = valign === "MIDDLE" ? (h - textHeight) / 2 : valign === "BOTTOM" ? h - textHeight : 0;
  if (opts.frames) {
    const colors = new Set(lines.flatMap((l) => l.pieces.map((q) => hexCss(q.color))));
    const uniformSize = new Set(lines.flatMap((l) => l.pieces.filter((q) => q.text.trim()).map((q) => q.drawSize))).size === 1;
    opts.frames.push({
      x, y, w, h, valign, colors: [...colors], uniformSize,
      text: codePoints(lines.map((l) => l.pieces.map((q) => q.text).join("")).join(" ").trim()).slice(0, 20).join(""),
      lines: lines.filter((l) => l.pieces.some((q) => q.text.trim())).map((l) => {
        const left = x + l.indent;
        const x0 = l.align === "CENTER" ? (left + x + w - l.w) / 2 : l.align === "END" ? x + w - l.w : left;
        return {
          top: y + off + l.top,
          bottom: y + off + l.top + l.height,
          x0: l.first && l.bullet ? Math.min(x0, x + (l.indentFirstLine ?? 0) - l.big * 0.54) : x0,
          x1: x0 + l.w,
          size: l.big,
          align: l.align,
        };
      }),
    });
  }
  return lines.map((l) => {
    const by = y + off + l.base, left = x + l.indent;
    const [lx, anchor] = l.align === "CENTER" ? [left + (x + w - left) / 2, "middle"] : l.align === "END" ? [x + w, "end"] : [left, "start"];
    let bul = "";
    if (l.first && l.bulletLabel !== undefined) {
      const family = l.pieces[0]?.fontFamily ?? FONT, weight = l.pieces[0]?.weight ?? 400;
      opts.fonts?.add(`${family}:${weight}`);
      bul = `<text x="${num(x + (l.indentFirstLine ?? 0))}" y="${num(by)}" text-anchor="end" font-family="${esc(family)}" font-size="${num(l.big)}" font-weight="${weight}" fill="${l.bulletColor ? hexCss(l.bulletColor) : "#000000"}">${esc(l.bulletLabel)}</text>`;
    } else if (l.first && l.bullet) {
      const col = l.bulletColor ? hexCss(l.bulletColor) : "#000000";
      bul = `<circle cx="${num(x + (l.indentFirstLine ?? 0) - l.big * 0.32)}" cy="${num(by - l.big * 0.3)}" r="${num(l.big * 0.22)}" fill="${col}"/>`;
    }
    const spans = l.pieces.map((q: ResolvedPiece) => {
      if (q.text.trim()) opts.fonts?.add(`${q.fontFamily}:${q.weight}`);
      const deco = [q.underline && "underline", q.strikethrough && "line-through"].filter(Boolean).join(" ");
      const base = q.baselineOffset === "SUPERSCRIPT" ? ' baseline-shift="super"' : q.baselineOffset === "SUBSCRIPT" ? ' baseline-shift="sub"' : "";
      const span = `<tspan font-family="'${esc(q.fontFamily)}'" font-size="${num(q.drawSize)}" font-weight="${q.weight}"${q.italic ? ' font-style="italic"' : ""} fill="${hexCss(q.color)}"${deco ? ` text-decoration="${deco}"` : ""}${base}>${esc(q.text)}</tspan>`;
      const href = safeHref(q.link, opts);
      return href ? `<a href="${esc(href)}">${span}</a>` : span;
    }).join("");
    return `${bul}<text x="${num(lx)}" y="${num(by)}" text-anchor="${anchor}" xml:space="preserve"${l.pieces.some((q) => q.text.trim()) ? ` data-kumu-w="${num(l.w)}" data-kumu-max="${num(x + w - left)}"` : ""}>${spans}</text>`;
  }).join("");
}

function drawTextNode(node: TextNode<"resolved">, opts: NodeSvgOptions): string {
  const frame = shapeTextFrame(node.shapeType, node.rect, node.insetX ?? TEXT_X, node.insetY ?? 7.2);
  return drawLines(node.lines, node.textHeight ?? 0, frame, node.valign, opts);
}

export function arrowHead(kind: string | undefined, tip: [number, number], from: [number, number], wt: number, color: string): [string, number] {
  if (!kind || kind === "NONE") return ["", 0];
  const len = Math.max(wt * 6.48, 4), half = len * 0.45;
  const dx = tip[0] - from[0], dy = tip[1] - from[1], dl = Math.hypot(dx, dy) || 1;
  const short = kind === "FILL_ARROW" && dl < 6 * wt;
  const ux = short ? 1 : dx / dl, uy = short ? 0 : dy / dl, nx = -uy, ny = ux;
  const P = (a: number, b: number): string => `${num(tip[0] - ux * a + nx * b)} ${num(tip[1] - uy * a + ny * b)}`;
  // Google は極短い塗り矢じりを接続や線の向きによらず右向きにし、底辺を終点に置く。
  if (short) {
    const side = 6.5 * wt * Math.tan(Math.PI / 9);
    return [`<path d="M${P(-6 * wt, 0)}L${P(wt / 2, side)}L${P(wt / 2, -side)}Z" fill="${color}"/>`, 0];
  }
  if (kind === "OPEN_ARROW") return [`<path d="M${P(len, half)}L${P(0, 0)}L${P(len, -half)}" fill="none" stroke="${color}" stroke-width="${num(wt)}"/>`, 0];
  return [`<path d="M${P(0, 0)}L${P(len, half)}L${P(len, -half)}Z" fill="${color}"/>`, len * 0.8];
}

function drawLineNode(node: LineNode, transform?: SceneTransform): string {
  const sv = node.startConnection?.site === 0 || node.startConnection?.site === 2;
  const ev = node.endConnection?.site === 0 || node.endConnection?.site === 2;
  const { x1, y1, x2, y2 } = node;
  const pts: [number, number][] = node.category !== "BENT"
    ? [[x1, y1], [x2, y2]]
    : node.lineType?.includes("CONNECTOR_2") || sv !== ev
      ? (sv ? [[x1, y1], [x1, y2], [x2, y2]] : [[x1, y1], [x2, y1], [x2, y2]])
      : sv ? [[x1, y1], [x1, (y1 + y2) / 2], [x2, (y1 + y2) / 2], [x2, y2]] : [[x1, y1], [(x1 + x2) / 2, y1], [(x1 + x2) / 2, y2], [x2, y2]];
  if (transform) for (const point of pts) {
    const [localX, localY] = point;
    point[0] = transform[0] * localX + transform[2] * localY + transform[4];
    point[1] = transform[1] * localX + transform[3] * localY + transform[5];
  }
  const col = hexCss(node.color);
  const [sh, ss] = arrowHead(node.startArrow, pts[0]!, pts[1]!, node.width, col);
  const [eh, es] = arrowHead(node.endArrow, pts.at(-1)!, pts.at(-2)!, node.width, col);
  const trim = (a: [number, number], b: [number, number], d: number): [number, number] => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return l > d && d > 0 ? [a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l] : a;
  };
  pts[0] = trim(pts[0]!, pts[1]!, ss);
  pts[pts.length - 1] = trim(pts.at(-1)!, pts.at(-2)!, es);
  const d = `M${num(pts[0]![0])} ${num(pts[0]![1])}` + pts.slice(1).map(([px, py]) => `L${num(px)} ${num(py)}`).join("");
  const stroke = strokeAttrs({ color: node.color, width: node.width, dash: node.dash });
  return `<path d="${d}" fill="none"${stroke}/>${sh}${eh}`;
}

function drawImageNode(node: ImageNode, opts: NodeSvgOptions): string {
  const { x, y, w, h } = node.rect;
  const href = opts.resolveImage?.(node.ref);
  if (!href) {
    opts.warnings?.push(`Could not draw image: ${node.ref}`);
    return `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="#eeeeee" stroke="#cccccc" stroke-width="0.75"/>`;
  }
  const preserve = node.fit === "cover" ? ' preserveAspectRatio="xMidYMid slice"' : ' preserveAspectRatio="xMidYMid meet"';
  const c = node.crop;
  if (c) {
    const fw = w / (1 - (c.left ?? 0) - (c.right ?? 0)), fh = h / (1 - (c.top ?? 0) - (c.bottom ?? 0));
    return `<svg x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" overflow="hidden"><image x="${num(-(c.left ?? 0) * fw)}" y="${num(-(c.top ?? 0) * fh)}" width="${num(fw)}" height="${num(fh)}" href="${esc(href)}" preserveAspectRatio="none"/></svg>`;
  }
  return `<image x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" href="${esc(href)}"${preserve}/>`;
}

function drawIconNode(node: IconNode, opts: NodeSvgOptions): string {
  const { x, y, w, h } = node.rect;
  const hex = node.color.hex.toUpperCase();
  const fallbackUrl = `https://wsrv.nl/?url=${encodeURIComponent(`https://api.iconify.design/${node.name.replace(":", "/")}.svg?color=%23${hex}`)}&output=png&w=512`;
  const href = opts.resolveIcon?.(node.name, hex) || opts.resolveImage?.(fallbackUrl);
  if (!href) {
    opts.warnings?.push(`Could not draw icon: ${node.name}`);
    return `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="none" stroke="#cccccc" stroke-width="0.5"/>`;
  }
  return `<image x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" href="${esc(href)}" preserveAspectRatio="xMidYMid meet"/>`;
}

function drawTableNode(node: TableNode<"resolved">, opts: NodeSvgOptions): string {
  const { x, y } = node.rect;
  const cx: number[] = [x];
  for (const cw of node.colWidths) cx.push(cx.at(-1)! + cw);
  const cy: number[] = [y];
  for (const rh of node.rowHeights) cy.push(cy.at(-1)! + rh);
  let out = "";
  for (const cell of node.cells) {
    const x0 = cx[cell.col]!, y0 = cy[cell.row]!, cw = cx[cell.col + cell.colSpan]! - x0, ch = cy[cell.row + cell.rowSpan]! - y0;
    if (cell.fill) out += `<rect x="${num(x0)}" y="${num(y0)}" width="${num(cw)}" height="${num(ch)}"${fillAttr(cell.fill)}/>`;
    out += drawLines(cell.lines, cell.textHeight ?? 0, { x: x0 + (node.cellPadX ?? CELL_X), y: y0 + (node.cellPadY ?? CELL_Y), w: cw - 2 * (node.cellPadX ?? CELL_X), h: ch - 2 * (node.cellPadY ?? CELL_Y) }, cell.valign, opts);
  }
  if (node.horizontalBorders) {
    node.horizontalBorders.forEach((row, r) => row.forEach((b, c) => {
      if (b && !node.cells.some((cell) => cell.row < r && r < cell.row + cell.rowSpan && cell.col <= c && c < cell.col + cell.colSpan))
        out += `<line x1="${num(cx[c]!)}" y1="${num(cy[r]!)}" x2="${num(cx[c + 1]!)}" y2="${num(cy[r]!)}"${strokeAttrs(b)}/>`;
    }));
  }
  if (node.verticalBorders) {
    node.verticalBorders.forEach((row, r) => row.forEach((b, c) => {
      if (b && !node.cells.some((cell) => cell.col < c && c < cell.col + cell.colSpan && cell.row <= r && r < cell.row + cell.rowSpan))
        out += `<line x1="${num(cx[c]!)}" y1="${num(cy[r]!)}" x2="${num(cx[c]!)}" y2="${num(cy[r + 1]!)}"${strokeAttrs(b)}/>`;
    }));
  }
  return out;
}

export function drawNode(node: SceneNode<"resolved">, opts: NodeSvgOptions, pageFile?: string, parent?: SceneTransform): string {
  const own = node.transform;
  const transform: SceneTransform | undefined = parent && own ? [
    parent[0] * own[0] + parent[2] * own[1], parent[1] * own[0] + parent[3] * own[1],
    parent[0] * own[2] + parent[2] * own[3], parent[1] * own[2] + parent[3] * own[3],
    parent[0] * own[4] + parent[2] * own[5] + parent[4], parent[1] * own[4] + parent[3] * own[5] + parent[5],
  ] : parent ?? own;
  const attrs = originAttrs(node, pageFile);
  if (node.kind === "group") {
    const inner = node.children.map((c) => drawNode(c, opts, pageFile, transform)).filter(Boolean).join("");
    return inner ? `<g${attrs}>${inner}</g>` : "";
  }
  let inner = "";
  if (node.kind === "shape") inner = drawShapeNode(node, opts);
  else if (node.kind === "text") inner = drawTextNode(node, opts);
  else if (node.kind === "line") inner = drawLineNode(node, transform);
  else if (node.kind === "image") inner = drawImageNode(node, opts);
  else if (node.kind === "icon") inner = drawIconNode(node, opts);
  else if (node.kind === "table") inner = drawTableNode(node, opts);
  return inner ? `<g${attrs}${transform && node.kind !== "line" ? ` transform="matrix(${transform.join(" ")})"` : ""}>${inner}</g>` : "";
}
