// SceneDeck IR → SVG レンダラー（DOM もファイルもネットも使わない。Node でもブラウザーでも同一に動く）。
// 既に textLayout === "resolved" なら確定済みの lines をそのまま描き、estimated なら resolveTextLayout で行を確定してから描く。
import { FONT } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import type { Metrics } from "@kumu/core/font";
import { rootOrigin } from "@kumu/core/origin";
import { codePoints } from "@kumu/core/py";
import {
  assertSceneFormat, CELL_X, CELL_Y, Faces, pageLinkIndex, resolveTextLayout, shapeTextFrame, TEXT_X,
  type Glyphs, type GroupNode, type IconNode, type ImageNode, type LineNode, type RectPt,
  type ResolvedColor, type ResolvedPiece, type ResolvedTextLine, type SceneDeck, type SceneNode,
  type ScenePage, type ShapeNode, type StrokeStyle, type TableNode, type TextLink, type TextNode,
} from "@kumu/core/scene";

/** 画像の参照（パスまたは URL）→ SVG の href（data: URL や https URL）。解けなければ null/undefined */
export type ResolveImage = (ref: string) => string | null | undefined;
/** 1 つの文字枠の行ごとの描画範囲（compare の --text 比較用） */
export type TextFrame = {
  x: number; y: number; w: number; h: number;
  valign: "TOP" | "MIDDLE" | "BOTTOM";
  colors: string[];
  uniformSize: boolean;
  text: string;
  lines: { top: number; bottom: number; x0: number; x1: number; size: number; align: string }[];
};

const COPYRIGHT_PT = 9;
// 組み込み FOOTER の座標（in → pt）: copyright [0.5, 7.08, 10.93, 0.28], pageNumber [11.73, 7.18, 1.0, 0.28]
const DEFAULT_COPYRIGHT_RECT: RectPt = { x: 36, y: 509.76, w: 786.96, h: 20.16 };
const DEFAULT_PAGE_NUM_RECT: RectPt = { x: 844.56, y: 516.96, w: 72, h: 20.16 };

export type ResolveIcon = (name: string, color: string) => string | null | undefined;

export interface SceneSvgOptions {
  resolveImage?: ResolveImage;
  resolveIcon?: ResolveIcon;
  warnings?: string[];
  fonts?: Set<string>;
  metrics?: Metrics[];
  glyphs?: Glyphs;
  frames?: TextFrame[];
}

const KAPPA = 0.5522847498;
const DASH: Record<string, number[]> = { DOT: [1, 1], DASH: [4, 3], DASH_DOT: [4, 3, 1, 3], LONG_DASH: [8, 3], LONG_DASH_DOT: [8, 3, 1, 3] };

export function esc(s: string): string {
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
const num = (v: number): string => String(Math.round(v * 100) / 100);
const hexCss = (c: ResolvedColor): string => `#${c.hex.toLowerCase()}`;

function fillAttr(c: ResolvedColor | undefined): string {
  if (!c) return ' fill="none"';
  const a = c.alpha ?? 1;
  return ` fill="${hexCss(c)}"${a < 1 ? ` fill-opacity="${num(a)}"` : ""}`;
}

function strokeAttrs(st: StrokeStyle | undefined): string {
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

function safeHref(link: TextLink | undefined, pages: readonly ScenePage[]): string | null {
  if (!link) return null;
  if ("url" in link) return /^https?:\/\//i.test(link.url) ? link.url : null;
  // Google の状態の抜粋は、リンク先のページを含まないことがある。
  try { return `#p${pageLinkIndex(link, pages) + 1}`; }
  catch (e) { if (e instanceof KumuError) return null; throw e; }
}

function drawShapeNode(node: ShapeNode, pages: readonly ScenePage[], opts: SceneSvgOptions): string {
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
      const r = node.cornerRadius !== undefined ? node.cornerRadius : s * 0.16667;
      body = `<path d="${roundRectPath(x, y, w, h, r)}"${fill}${stroke}/>`;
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
      opts.warnings?.push(`知らない図形 ${node.shapeType}（${node.id}）を四角で描いた`);
      body = `<path d="${polyPath([[x, y], [x + w, y], [x + w, y + h], [x, y + h]])}"${fill}${stroke}/>`;
  }
  const wrapped = transform ? `<g${transform}>${body}</g>` : body;
  const href = safeHref(node.link, pages);
  return href ? `<a href="${esc(href)}">${wrapped}</a>` : wrapped;
}

function drawLines(
  lines: readonly ResolvedTextLine[],
  textHeight: number,
  frame: RectPt,
  valign: "TOP" | "MIDDLE" | "BOTTOM",
  pages: readonly ScenePage[],
  opts: SceneSvgOptions,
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
      const href = safeHref(q.link, pages);
      return href ? `<a href="${esc(href)}">${span}</a>` : span;
    }).join("");
    return `${bul}<text x="${num(lx)}" y="${num(by)}" text-anchor="${anchor}" xml:space="preserve"${l.pieces.some((q) => q.text.trim()) ? ` data-kumu-w="${num(l.w)}" data-kumu-max="${num(x + w - left)}"` : ""}>${spans}</text>`;
  }).join("");
}

function drawTextNode(node: TextNode<"resolved">, pages: readonly ScenePage[], opts: SceneSvgOptions): string {
  const frame = shapeTextFrame(node.shapeType, node.rect, node.insetX ?? TEXT_X, node.insetY ?? 7.2);
  return drawLines(node.lines, node.textHeight ?? 0, frame, node.valign, pages, opts);
}

function arrowHead(kind: string | undefined, tip: [number, number], from: [number, number], wt: number, color: string): [string, number] {
  if (!kind || kind === "NONE") return ["", 0];
  const len = Math.max(wt * 6.48, 4), half = len * 0.45;
  const dx = tip[0] - from[0], dy = tip[1] - from[1], dl = Math.hypot(dx, dy) || 1;
  const ux = dx / dl, uy = dy / dl, nx = -uy, ny = ux;
  const P = (a: number, b: number): string => `${num(tip[0] - ux * a + nx * b)} ${num(tip[1] - uy * a + ny * b)}`;
  if (kind === "OPEN_ARROW") return [`<path d="M${P(len, half)}L${P(0, 0)}L${P(len, -half)}" fill="none" stroke="${color}" stroke-width="${num(wt)}"/>`, 0];
  return [`<path d="M${P(0, 0)}L${P(len, half)}L${P(len, -half)}Z" fill="${color}"/>`, len * 0.8];
}

function drawLineNode(node: LineNode): string {
  const sv = node.startConnection?.site === 0 || node.startConnection?.site === 2;
  const ev = node.endConnection?.site === 0 || node.endConnection?.site === 2;
  const { x1, y1, x2, y2 } = node;
  const pts: [number, number][] = node.category !== "BENT"
    ? [[x1, y1], [x2, y2]]
    : node.lineType?.includes("CONNECTOR_2") || sv !== ev
      ? (sv ? [[x1, y1], [x1, y2], [x2, y2]] : [[x1, y1], [x2, y1], [x2, y2]])
      : sv ? [[x1, y1], [x1, (y1 + y2) / 2], [x2, (y1 + y2) / 2], [x2, y2]] : [[x1, y1], [(x1 + x2) / 2, y1], [(x1 + x2) / 2, y2], [x2, y2]];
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

function drawImageNode(node: ImageNode, opts: SceneSvgOptions): string {
  const { x, y, w, h } = node.rect;
  const href = opts.resolveImage?.(node.ref);
  if (!href) {
    opts.warnings?.push(`画像を描けない: ${node.ref}`);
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

function drawIconNode(node: IconNode, opts: SceneSvgOptions): string {
  const { x, y, w, h } = node.rect;
  const hex = node.color.hex.toUpperCase();
  const fallbackUrl = `https://wsrv.nl/?url=${encodeURIComponent(`https://api.iconify.design/${node.name.replace(":", "/")}.svg?color=%23${hex}`)}&output=png&w=512`;
  const href = opts.resolveIcon?.(node.name, hex) || opts.resolveImage?.(fallbackUrl);
  if (!href) {
    opts.warnings?.push(`アイコンを描けない: ${node.name}`);
    return `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="none" stroke="#cccccc" stroke-width="0.5"/>`;
  }
  return `<image x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" href="${esc(href)}" preserveAspectRatio="xMidYMid meet"/>`;
}

function drawTableNode(node: TableNode<"resolved">, pages: readonly ScenePage[], opts: SceneSvgOptions): string {
  const { x, y } = node.rect;
  const cx: number[] = [x];
  for (const cw of node.colWidths) cx.push(cx.at(-1)! + cw);
  const cy: number[] = [y];
  for (const rh of node.rowHeights) cy.push(cy.at(-1)! + rh);
  let out = "";
  for (const cell of node.cells) {
    const x0 = cx[cell.col]!, y0 = cy[cell.row]!, cw = cx[cell.col + cell.colSpan]! - x0, ch = cy[cell.row + cell.rowSpan]! - y0;
    if (cell.fill) out += `<rect x="${num(x0)}" y="${num(y0)}" width="${num(cw)}" height="${num(ch)}"${fillAttr(cell.fill)}/>`;
    out += drawLines(cell.lines, cell.textHeight ?? 0, { x: x0 + (node.cellPadX ?? CELL_X), y: y0 + (node.cellPadY ?? CELL_Y), w: cw - 2 * (node.cellPadX ?? CELL_X), h: ch - 2 * (node.cellPadY ?? CELL_Y) }, cell.valign, pages, opts);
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

function drawNode(node: SceneNode<"resolved">, pages: readonly ScenePage[], opts: SceneSvgOptions, pageFile?: string): string {
  const attrs = originAttrs(node, pageFile) + (node.transform ? ` transform="matrix(${node.transform.join(" ")})"` : "");
  if (node.kind === "group") {
    const inner = node.children.map((c) => drawNode(c, pages, opts, pageFile)).filter(Boolean).join("");
    return inner ? `<g${attrs}>${inner}</g>` : "";
  }
  let inner = "";
  if (node.kind === "shape") inner = drawShapeNode(node, pages, opts);
  else if (node.kind === "text") inner = drawTextNode(node, pages, opts);
  else if (node.kind === "line") inner = drawLineNode(node);
  else if (node.kind === "image") inner = drawImageNode(node, opts);
  else if (node.kind === "icon") inner = drawIconNode(node, opts);
  else if (node.kind === "table") inner = drawTableNode(node, pages, opts);
  return inner ? `<g${attrs}>${inner}</g>` : "";
}

/** SceneDeck の pageIndex（0 始まり）のページを SVG 文字列にする。 */
export function renderScenePageToSvg(deck: SceneDeck, pageIndex: number, opts: SceneSvgOptions = {}): string {
  assertSceneFormat(deck);
  const glyphs = opts.glyphs ?? new Faces(opts.metrics ?? [], (m) => opts.warnings?.push(m));
  const source = deck.pages[pageIndex];
  if (!source) return "";
  const page = deck.textLayout === "resolved"
    ? (deck as SceneDeck<"resolved">).pages[pageIndex]!
    : resolveTextLayout({ ...deck, pages: [source] }, glyphs).pages[0]!;
  const { w, h } = deck.pageSize;
  const pageOrig = page.origin ? rootOrigin(page.origin) : undefined;
  const pageFile = pageOrig?.file;
  const rootAttrs = ` data-kumu-id="${esc(page.id)}"`
    + (pageOrig ? ` data-kumu-path="${esc(pageOrig.pointer)}"` : "")
    + (pageFile !== undefined ? ` data-kumu-file="${esc(pageFile)}"` : "");
  const bg = page.background ? `<rect x="0" y="0" width="${num(w)}" height="${num(h)}"${fillAttr(page.background)}/>` : `<rect x="0" y="0" width="${num(w)}" height="${num(h)}" fill="#ffffff"/>`;
  const bgNodes = (page.backgroundNodes ?? []).map((n) => drawNode(n, deck.pages, opts, pageFile)).join("");

  // lowerGroups（表紙・扉の領域など）は本文ノードの背面に回す（SEND_TO_BACK 相当）
  let orderedNodes = [...page.nodes];
  for (const lg of page.lowerGroups ?? []) {
    const set = new Set(lg);
    orderedNodes = [...orderedNodes.filter((n) => set.has(n.id)), ...orderedNodes.filter((n) => !set.has(n.id))];
  }
  const nodes = orderedNodes.map((n) => drawNode(n, deck.pages, opts, pageFile)).join("");

  // フッター（著作権表示＋ページ番号）
  let footerSvg = "";
  if (page.footer !== false) {
    const footCol: ResolvedColor = page.footColor ?? (page.dark ? { hex: "DCE0E2" } : { role: "ACCENT5", hex: "5A6F77" });
    const footNodes: TextNode<"estimated">[] = [];
    if (deck.copyright) {
      footNodes.push({
        kind: "text",
        id: `${page.id}_copyright`,
        rect: deck.footerCopyright ?? DEFAULT_COPYRIGHT_RECT,
        valign: "TOP",
        paragraphs: [{ runs: [{ text: deck.copyright, fontFamily: deck.font || FONT, fontSize: COPYRIGHT_PT, color: footCol }], align: "START", lineSpacing: 100 }],
        lines: undefined,
        baseStyle: { fontFamily: deck.font || FONT, fontSize: COPYRIGHT_PT, bold: false, color: footCol },
        footer: true,
      });
    }
    if (pageIndex > 0 && deck.pageNumbers !== false) {
      footNodes.push({
        kind: "text",
        id: `${page.id}_n`,
        rect: deck.footerPageNumber ?? DEFAULT_PAGE_NUM_RECT,
        insetX: 0,
        insetY: 0,
        valign: "TOP",
        paragraphs: [{ runs: [{ text: String(pageIndex + 1), fontFamily: deck.font || FONT, fontSize: COPYRIGHT_PT, color: footCol }], align: "END", lineSpacing: 100 }],
        lines: undefined,
        baseStyle: { fontFamily: deck.font || FONT, fontSize: COPYRIGHT_PT, bold: false, color: footCol },
        footer: true,
      });
    }
    if (footNodes.length) {
      const footResolved = resolveTextLayout({ ...deck, textLayout: "estimated", pages: [{ ...page, nodes: footNodes, backgroundNodes: undefined, overlayNodes: undefined }] } as unknown as SceneDeck<"estimated">, glyphs);
      footerSvg = footResolved.pages[0]!.nodes.map((n) => drawNode(n, deck.pages, opts, pageFile)).join("");
    }
  }

  const overlays = (page.overlayNodes ?? []).map((n) => drawNode(n, deck.pages, opts, pageFile)).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(w)} ${num(h)}" width="${num(w)}" height="${num(h)}"${rootAttrs}>${bg}${bgNodes}${nodes}${footerSvg}${overlays}</svg>`;
}

function roundedCanvasPath(points: readonly { x: number; y: number }[]): string {
  const ps = points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
  if (ps.length < 2) return "";
  let path = `M${num(ps[0]!.x)} ${num(ps[0]!.y)}`;
  for (let i = 1; i < ps.length - 1; i++) {
    const a = ps[i - 1]!, b = ps[i]!, c = ps[i + 1]!;
    const before = Math.hypot(b.x - a.x, b.y - a.y), after = Math.hypot(c.x - b.x, c.y - b.y);
    const radius = Math.min(12, before / 2, after / 2);
    if (Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) < 0.001) { path += `L${num(b.x)} ${num(b.y)}`; continue; }
    path += `L${num(b.x + (a.x - b.x) * radius / before)} ${num(b.y + (a.y - b.y) * radius / before)}`
      + `Q${num(b.x)} ${num(b.y)} ${num(b.x + (c.x - b.x) * radius / after)} ${num(b.y + (c.y - b.y) * radius / after)}`;
  }
  return path + `L${num(ps.at(-1)!.x)} ${num(ps.at(-1)!.y)}`;
}

/** 行確定済みの Canvas を SVG にする。切り出しても全体の配置は変えない。 */
export function renderCanvasToSvg(canvas: import("@kumu/core/canvas").CanvasScene, opts: SceneSvgOptions & { crop?: string } = {}): string {
  if (canvas.format !== "kumu-canvas/1" || canvas.textLayout !== "resolved") throw new KumuError("Canvas の形式が違う。compileCanvas で組み直す");
  const selected = opts.crop && [...canvas.nodes, ...canvas.groups].find((n) => n.id === opts.crop);
  if (opts.crop && !selected) throw new KumuError(`切り出す id「${opts.crop}」がない。nodes・groups の id を --crop に書く`);
  const rect = selected ? { x: selected.rect.x - 12, y: selected.rect.y - 12, w: selected.rect.w + 24, h: selected.rect.h + 24 } : { x: 0, y: 0, w: canvas.width, h: canvas.height };
  const groups = canvas.groups.map((item) => `<g data-canvas-item="${esc(item.id)}" transform="translate(${num(item.rect.x)} ${num(item.rect.y)})"><rect width="${num(item.rect.w)}" height="${num(item.rect.h)}" rx="12" fill="${hexCss(canvas.background)}" fill-opacity="0.94" stroke="#dce1e5" stroke-width="1"/><g transform="translate(24 12)">${item.nodes.map((n) => drawNode(n, [], opts)).join("")}</g></g>`).join("");
  const edges = canvas.edges.map((edge) => {
    const p = edge.points;
    if (p.length < 2) return "";
    const first = p[0]!, last = p.at(-1)!;
    const path = edge.curved && p.length === 4
      ? `M${num(first.x)} ${num(first.y)}C${p.slice(1).map((q) => `${num(q.x)} ${num(q.y)}`).join(" ")}`
      : roundedCanvasPath(p);
    const head = edge.arrowhead ? arrowHead("FILL_ARROW", [last.x, last.y], [p.at(-2)!.x, p.at(-2)!.y], edge.width, hexCss(edge.color))[0] : "";
    return `<g data-canvas-edge="${esc(edge.id)}"><path d="${path}" fill="none" stroke-linecap="round" stroke-linejoin="round"${strokeAttrs({ color: edge.color, width: edge.width, ...(edge.dash ? { dash: "DASH" } : {}) })}/>${head}${edge.label.map((n) => drawNode(n, [], opts)).join("")}</g>`;
  }).join("");
  const nodes = canvas.nodes.map((item) => `<g data-canvas-item="${esc(item.id)}" transform="translate(${num(item.rect.x)} ${num(item.rect.y)})">${item.nodes.map((n) => drawNode(n, [], opts)).join("")}</g>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${num(rect.x)} ${num(rect.y)} ${num(rect.w)} ${num(rect.h)}" width="${num(rect.w)}" height="${num(rect.h)}"><rect x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.w)}" height="${num(rect.h)}" fill="${hexCss(canvas.background)}"/>${groups}${edges}${nodes}</svg>`;
}
