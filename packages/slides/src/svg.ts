// presentations.get の形のデッキを、1 ページずつ SVG にする（DOM もファイルもネットも使わない。node でもブラウザでも同じに動く）。
// 行・ベースライン・字の書体は scene.ts が決め、ここは描くだけ（CLI の画像とブラウザーが同じ行になる）。
import type { Metrics } from "@od/core/font";
import { chars } from "@od/core/py";
import { Faces, type Glyphs, LINE, TEXT_X, drawSize, layoutText, paragraphs, pt, shapeTextFrame, size, type Piece } from "./scene.ts";

export { pt };

// biome-ignore lint: presentations.get の JSON は形がゆるいので、読むところだけを見る
type Obj = Record<string, any>;
export type Presentation = { slides?: Obj[]; masters?: Obj[]; layouts?: Obj[]; pageSize?: Obj; [k: string]: unknown };
export type ResolveImage = (url: string) => string | null | undefined;
/** 描いた文字の枠（compare の行の比較）。座標はページの pt。lines は字のある手元の行（上端・下端、箇条書きの印を含む左右の端、いちばん大きい字） */
export type TextFrame = {
  x: number; y: number; w: number; h: number; valign: string; text: string; colors: string[]; uniformSize: boolean;
  lines: { top: number; bottom: number; x0: number; x1: number; size: number; align: string }[];
};
export interface SvgOptions {
  /** 画像の参照（contentUrl・sourceUrl）→ 表示に使う URL。返したものだけを SVG に書く。null なら枠だけ描く */
  resolveImage?: ResolveImage;
  /** デッキに masters・layouts がないとき（ページだけを渡すアプリ）に使う */
  masters?: Obj[];
  layouts?: Obj[];
  /** 描けなかったもの（知らない図形、画像がない）をここに足す */
  warnings?: string[];
  /** 使った書体と太さ（"Noto Sans JP:700"）をここに足す。画像にする前に、書体がそろっているかを見るため */
  fonts?: Set<string>;
  /** 描く書体の字幅（readFont）。行をこの字幅で決める。渡さなければ字幅の見積もりで決める（書体のない下書き） */
  metrics?: Metrics[];
  /** 字幅の部品（ブラウザーで Web フォントを測る）。渡せば metrics より先に使う */
  glyphs?: Glyphs;
  /** 描いた文字の枠をここに足す */
  frames?: TextFrame[];
  /** 文字（shape.text・セルの text）→ 折り返して始めた行の最初の字の番号（UTF-16）。CLI が Google に渡す改行（breaks.ts） */
  breaks?: Map<Obj, number[]>;
}

const EMU_PT = 12700;
// 表のセルの余白。上下は Google の large の画像で測った（行の高さ = 字の行の高さ + 14.4 pt）。shortcut: 左右は見積もりのまま。Google の画像で測る
const CELL_X = TEXT_X, CELL_Y = 7.2;
const KAPPA = 0.5522847498;

/** XML に書けない字（\v などの制御文字）を除いてエスケープする */
export function esc(s: string): string {
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
const num = (v: number): string => String(Math.round(v * 100) / 100);

// ---- 色 ----
const hex2 = (v: number | undefined): string => Math.round(Math.max(0, Math.min(1, v ?? 0)) * 255).toString(16).padStart(2, "0");
const ALIAS: Record<string, string> = { TEXT1: "DARK1", BACKGROUND1: "LIGHT1", TEXT2: "DARK2", BACKGROUND2: "LIGHT2" };

class Ctx {
  scheme = new Map<string, string>();
  slides: Obj[];
  opts: SvgOptions;
  faces: Glyphs;
  constructor(slides: Obj[], opts: SvgOptions) {
    this.slides = slides;
    this.opts = opts;
    this.faces = opts.glyphs ?? new Faces(opts.metrics ?? [], (m) => this.warn(m));
  }
  /** { rgbColor } か { themeColor } を #rrggbb に。分からなければ null */
  color(c: Obj | undefined): string | null {
    if (!c) return null;
    if (c.rgbColor) return `#${hex2(c.rgbColor.red)}${hex2(c.rgbColor.green)}${hex2(c.rgbColor.blue)}`;
    if (c.themeColor) return this.scheme.get(ALIAS[c.themeColor] ?? c.themeColor) ?? null;
    return null;
  }
  /** solidFill（fill の中）の色と不透明度。塗らないなら null */
  fill(f: Obj | undefined): [string, number] | null {
    if (!f || f.propertyState === "NOT_RENDERED" || f.propertyState === "INHERIT" || !f.solidFill) return null;
    const c = this.color(f.solidFill.color);
    return c ? [c, f.solidFill.alpha ?? 1] : null;
  }
  warn(m: string): void {
    this.opts.warnings?.push(m);
  }
}

// ---- 位置: Google の transform（scaleX shearY shearX scaleY translateX translateY）を pt の行列にする ----
export type M = [number, number, number, number, number, number];
const ID: M = [1, 0, 0, 1, 0, 0];
export function mat(t: Obj | undefined): M {
  if (!t) return ID;
  const k = t.unit === "PT" ? 1 : 1 / EMU_PT;
  return [t.scaleX ?? 0, t.shearY ?? 0, t.shearX ?? 0, t.scaleY ?? 0, (t.translateX ?? 0) * k, (t.translateY ?? 0) * k]; // 省いた値は 0（proto の既定）
}
export const mul = (p: M, c: M): M => [p[0] * c[0] + p[2] * c[1], p[1] * c[0] + p[3] * c[1], p[0] * c[2] + p[2] * c[3], p[1] * c[2] + p[3] * c[3], p[0] * c[4] + p[2] * c[5] + p[4], p[1] * c[4] + p[3] * c[5] + p[5]];
export const ap = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** 要素の向きを残したまま、縮尺を外した行列と大きさ（角丸の半径などは描いた大きさで決まるため） */
function frame(m: M, w: number, h: number): { n: M; W: number; H: number } {
  const W = Math.hypot(m[0], m[1]) * w, H = Math.hypot(m[2], m[3]) * h;
  const sx = W ? w / W : 0, sy = H ? h / H : 0;
  return { n: [m[0] * sx, m[1] * sx, m[2] * sy, m[3] * sy, m[4], m[5]], W, H };
}
function bbox(m: M, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const ps = [ap(m, 0, 0), ap(m, w, 0), ap(m, 0, h), ap(m, w, h)];
  const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// ---- 形: 箱 W×H の中の点の並び（M・L・C・Z）を、行列で写して path の d にする ----
type Seg = ["M" | "L", number, number] | ["C", number, number, number, number, number, number] | ["Z"];
function d(segs: Seg[], m: M): string {
  return segs.map((s) => {
    if (s[0] === "Z") return "Z";
    const out: string[] = [];
    for (let i = 1; i < s.length; i += 2) out.push(ap(m, s[i] as number, s[i + 1] as number).map(num).join(" "));
    return `${s[0]}${out.join(" ")}`;
  }).join("");
}
const poly = (ps: [number, number][]): Seg[] => [["M", ...ps[0]!], ...ps.slice(1).map((p): Seg => ["L", ...p]), ["Z"]];
function ellipse(cx: number, cy: number, rx: number, ry: number): Seg[] {
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return [["M", cx + rx, cy], ["C", cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry], ["C", cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
    ["C", cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry], ["C", cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy], ["Z"]];
}
function roundRect(W: number, H: number, r: number): Seg[] {
  const k = r * (1 - KAPPA);
  return [["M", r, 0], ["L", W - r, 0], ["C", W - k, 0, W, k, W, r], ["L", W, H - r], ["C", W, H - k, W - k, H, W - r, H], ["L", r, H],
    ["C", k, H, 0, H - k, 0, H - r], ["L", 0, r], ["C", 0, k, k, 0, r, 0], ["Z"]];
}

/** 図形の輪郭。[塗りと線の path, 塗りだけの path（ARC の扇形）, 少し暗くする面（FOLDED_CORNER の折り返し）, 線だけの path（CAN のふた）] */
function outline(type: string, W: number, H: number): { body: Seg[]; fillOnly?: Seg[]; shade?: Seg[]; edge?: Seg[]; strokeOnly?: boolean } | null {
  const s = Math.min(W, H);
  switch (type) {
    case "RECTANGLE": case "TEXT_BOX": case "FLOW_CHART_PROCESS":
      return { body: poly([[0, 0], [W, 0], [W, H], [0, H]]) };
    case "ROUND_RECTANGLE": return { body: roundRect(W, H, s * 0.16667) }; // Google（OOXML roundRect）の既定の丸み: 短い辺の 1/6
    case "ELLIPSE": case "FLOW_CHART_CONNECTOR": return { body: ellipse(W / 2, H / 2, W / 2, H / 2) };
    case "DIAMOND": return { body: poly([[W / 2, 0], [W, H / 2], [W / 2, H], [0, H / 2]]) };
    case "CHEVRON": { const a = s * 0.5; return { body: poly([[0, 0], [W - a, 0], [W, H / 2], [W - a, H], [0, H], [a, H / 2]]) }; }
    case "HOME_PLATE": { const a = s * 0.5; return { body: poly([[0, 0], [W - a, 0], [W, H / 2], [W - a, H], [0, H]]) }; }
    case "TRIANGLE": return { body: poly([[W / 2, 0], [W, H], [0, H]]) };
    case "RIGHT_TRIANGLE": return { body: poly([[0, 0], [W, H], [0, H]]) }; // OOXML rtTriangle: 直角は左下（向きは transform の反転）
    case "FOLDED_CORNER": {
      const a = s * 0.16667;
      return { body: poly([[0, 0], [W, 0], [W, H - a], [W - a, H], [0, H]]), shade: poly([[W - a, H], [W - a * 0.8, H - a * 0.8], [W, H - a]]) };
    }
    case "CAN": {
      const ry = s * 0.25 / 2, kx = (W / 2) * KAPPA, ky = ry * KAPPA;
      const body: Seg[] = [["M", 0, ry], ["L", 0, H - ry], ["C", 0, H - ry + ky, W / 2 - kx, H, W / 2, H], ["C", W / 2 + kx, H, W, H - ry + ky, W, H - ry], ["L", W, ry],
        ["C", W, ry - ky, W / 2 + kx, 0, W / 2, 0], ["C", W / 2 - kx, 0, 0, ry - ky, 0, ry], ["Z"]];
      return { body, edge: ellipse(W / 2, ry, W / 2, ry) }; // Google はふたを暗くせず、線だけを引く（large の画像で見た）
    }
    case "ARC": { // 既定（OOXML arc: 270° から 0°）で右上の 1/4 円。輪郭は弧だけ、塗りは扇形
      const rx = W / 2, ry = H / 2;
      const arc: Seg[] = [["M", rx, 0], ["C", rx + rx * KAPPA, 0, W, ry - ry * KAPPA, W, ry]];
      return { body: arc, fillOnly: [...arc, ["L", rx, ry], ["Z"]], strokeOnly: true };
    }
  }
  return null;
}

const DASH: Record<string, number[]> = { DOT: [1, 1], DASH: [4, 3], DASH_DOT: [4, 3, 1, 3], LONG_DASH: [8, 3], LONG_DASH_DOT: [8, 3, 1, 3] };
function strokeAttrs(ctx: Ctx, fill: Obj | undefined, weight: Obj | undefined, dash: string | undefined): string | null {
  const c = ctx.fill(fill);
  if (!c) return null;
  const w = pt(weight) || 1;
  const da = DASH[dash ?? ""];
  return ` stroke="${c[0]}"${c[1] < 1 ? ` stroke-opacity="${num(c[1])}"` : ""} stroke-width="${num(w)}"${da ? ` stroke-dasharray="${da.map((v) => num(v * w)).join(" ")}"` : ""}`;
}
const fillAttr = (f: [string, number] | null): string => (f ? ` fill="${f[0]}"${f[1] < 1 ? ` fill-opacity="${num(f[1])}"` : ""}` : ` fill="none"`);

// ---- 文字（行は scene.ts が決める） ----
function safeHref(ctx: Ctx, link: Obj | undefined): string | null {
  if (!link) return null;
  if (typeof link.url === "string") return /^https?:\/\//i.test(link.url) ? link.url : null;
  const i = link.pageObjectId ? ctx.slides.findIndex((s) => s.objectId === link.pageObjectId) : typeof link.slideIndex === "number" ? link.slideIndex : -1;
  return i >= 0 ? `#p${i + 1}` : null;
}

function tspan(ctx: Ctx, p: Piece, dflt: string): string {
  const st = p.st, fam = p.family, wt = p.weight;
  const c = ctx.color(st.foregroundColor?.opaqueColor) ?? dflt;
  const deco = [st.underline && "underline", st.strikethrough && "line-through"].filter(Boolean).join(" ");
  const base = st.baselineOffset === "SUPERSCRIPT" ? ' baseline-shift="super"' : st.baselineOffset === "SUBSCRIPT" ? ' baseline-shift="sub"' : "";
  if (p.text.trim()) ctx.opts.fonts?.add(`${fam}:${wt}`);
  const span = `<tspan font-family="'${esc(fam)}'" font-size="${num(drawSize(st))}" font-weight="${wt}"${st.italic ? ' font-style="italic"' : ""} fill="${c}"${deco ? ` text-decoration="${deco}"` : ""}${base}>${esc(p.text)}</tspan>`;
  const href = safeHref(ctx, st.link);
  return href ? `<a href="${esc(href)}">${span}</a>` : span;
}

/** 箱（x, y, w, h。余白を引いたあと）に段落を描く */
function drawText(ctx: Ctx, text: Obj | undefined, x: number, y: number, w: number, h: number, valign: string | undefined, cell = false): string {
  const { lines, height } = layoutText(ctx.faces, text, w, cell);
  if (text && ctx.opts.breaks) ctx.opts.breaks.set(text, lines.filter((l) => l.soft).map((l) => l.at));
  if (!lines.some((l) => l.pieces.some((q) => q.text.trim()))) return "";
  const dflt = ctx.scheme.get("DARK1") ?? "#000000";
  const off = valign === "MIDDLE" ? (h - height) / 2 : valign === "BOTTOM" ? h - height : 0;
  if (ctx.opts.frames) {
    const colors = new Set(lines.flatMap((l) => l.pieces.map((q) => ctx.color(q.st.foregroundColor?.opaqueColor) ?? dflt)));
    const uniformSize = new Set(lines.flatMap((l) => l.pieces.filter((q) => q.text.trim()).map((q) => drawSize(q.st)))).size === 1;
    ctx.opts.frames.push({ x, y, w, h, valign: valign ?? "TOP", colors: [...colors], uniformSize, text: chars(lines.map((l) => l.pieces.map((q) => q.text).join("")).join(" ").trim()).slice(0, 20).join(""),
      lines: lines.filter((l) => l.pieces.some((q) => q.text.trim())).map((l) => {
        const left = x + l.indent, al = l.para.ps.alignment ?? "START";
        const x0 = al === "CENTER" ? (left + x + w - l.w) / 2 : al === "END" ? x + w - l.w : left;
        return { top: y + off + l.top, bottom: y + off + l.top + l.height, x0: l.first && l.para.bullet ? Math.min(x0, x + pt(l.para.ps.indentFirstLine) - l.big * 0.54) : x0, x1: x0 + l.w, size: l.big, align: al };
      }) });
  }
  return lines.map((l) => {
    const by = y + off + l.base, ps = l.para.ps, left = x + l.indent;
    const al = ps.alignment ?? "START";
    const [lx, anchor] = al === "CENTER" ? [left + (x + w - left) / 2, "middle"] : al === "END" ? [x + w, "end"] : [left, "start"];
    let bul = "";
    if (l.first && l.para.bullet) { // 箇条書きの 1 行目は、印が indentFirstLine、文字が indentStart
      // Google の黒丸は直径が字の 0.44 倍、中心が indentFirstLine から字の 0.32 倍左、ベースラインから 0.3 倍上（large の画像で測った）
      const st = l.para.runs[0]?.st ?? {};
      bul = `<circle cx="${num(x + pt(ps.indentFirstLine) - l.big * 0.32)}" cy="${num(by - l.big * 0.3)}" r="${num(l.big * 0.22)}" fill="${ctx.color(st.foregroundColor?.opaqueColor) ?? dflt}"/>`;
    }
    // data-kumu-w は engine が決めた行の幅（compare の drift）、data-kumu-max は行に使える幅。ブラウザーが描いた幅と比べる（viewer の layout/width-drift）
    return `${bul}<text x="${num(lx)}" y="${num(by)}" text-anchor="${anchor}" xml:space="preserve"${l.pieces.some((q) => q.text.trim()) ? ` data-kumu-w="${num(l.w)}" data-kumu-max="${num(x + w - left)}"` : ""}>${l.pieces.map((q) => tspan(ctx, q, dflt)).join("")}</text>`;
  }).join("");
}

// ---- 要素 ----
// data-kumu-path は元の JSON の場所（compileDeck の odPath）。アプリが SVG の要素から JSON に戻るため
const idAttr = (e: Obj): string => (typeof e.objectId === "string" ? ` data-kumu-id="${esc(e.objectId)}"` : "") + (typeof e.odPath === "string" ? ` data-kumu-path="${esc(e.odPath)}"` : "");

function drawShape(ctx: Ctx, e: Obj, m: M): string {
  const w = pt(e.size?.width), h = pt(e.size?.height);
  const shp = e.shape, props = shp.shapeProperties ?? {};
  const { n, W, H } = frame(m, w, h);
  const type = shp.shapeType ?? "RECTANGLE";
  let out = "";
  const geo = outline(type, W, H) ?? (type === "TEXT_BOX" ? null : (ctx.warn(`知らない図形 ${type}（${e.objectId}）を四角で描いた`), outline("RECTANGLE", W, H)));
  const f = ctx.fill(props.shapeBackgroundFill);
  const ol = props.outline ?? {};
  const stroke = ol.propertyState === "NOT_RENDERED" ? null : strokeAttrs(ctx, ol.outlineFill, ol.weight, ol.dashStyle);
  if (geo) {
    if (geo.strokeOnly) {
      if (f && geo.fillOnly) out += `<path d="${d(geo.fillOnly, n)}"${fillAttr(f)}/>`;
      if (stroke) out += `<path d="${d(geo.body, n)}" fill="none"${stroke}/>`;
    } else if (f || stroke) {
      out += `<path d="${d(geo.body, n)}"${fillAttr(f)}${stroke ?? ""}/>`;
      if (geo.shade && f) out += `<path d="${d(geo.shade, n)}" fill="#000000" fill-opacity="0.15"${stroke ?? ""}/>`;
      if (geo.edge && stroke) out += `<path d="${d(geo.edge, n)}" fill="none"${stroke}/>`;
    }
  }
  if (shp.text) {
    const b = shapeTextFrame(type, bbox(m, w, h));
    out += drawText(ctx, shp.text, b.x, b.y, b.w, b.h, props.contentAlignment);
  }
  const href = safeHref(ctx, props.link);
  return href ? `<a href="${esc(href)}">${out}</a>` : out;
}

const HEADS: Record<string, [string, boolean]> = {
  FILL_ARROW: ["arrow", true], STEALTH_ARROW: ["stealth", true], OPEN_ARROW: ["arrow", false], FILL_CIRCLE: ["circle", true], OPEN_CIRCLE: ["circle", false],
  FILL_SQUARE: ["square", true], OPEN_SQUARE: ["square", false], FILL_DIAMOND: ["diamond", true], OPEN_DIAMOND: ["diamond", false], ARROW: ["arrow", true],
};
/** 線の端の矢じり。tip が端、from が手前の点。[描くもの, 線を縮める長さ] */
function head(kind: string | undefined, tip: [number, number], from: [number, number], wt: number, color: string): [string, number] {
  const h = HEADS[kind ?? ""];
  if (!h) return ["", 0];
  const len = Math.max(wt * 6.48, 4); // 矢じりの長さ（線の太さ 1pt あたり 0.09 in）
  const half = len * 0.45;
  const dx = tip[0] - from[0], dy = tip[1] - from[1], dl = Math.hypot(dx, dy) || 1;
  const ux = dx / dl, uy = dy / dl, nx = -uy, ny = ux;
  const P = (a: number, b: number): string => `${num(tip[0] - ux * a + nx * b)} ${num(tip[1] - uy * a + ny * b)}`;
  const paint = h[1] ? ` fill="${color}"` : ` fill="none" stroke="${color}" stroke-width="${num(wt)}"`;
  switch (h[0]) {
    case "arrow": return h[1] ? [`<path d="M${P(0, 0)}L${P(len, half)}L${P(len, -half)}Z"${paint}/>`, len * 0.8] : [`<path d="M${P(len, half)}L${P(0, 0)}L${P(len, -half)}"${paint}/>`, 0];
    case "stealth": return [`<path d="M${P(0, 0)}L${P(len, half)}L${P(len * 0.7, 0)}L${P(len, -half)}Z"${paint}/>`, len * 0.6];
    case "circle": return [`<circle cx="${num(tip[0] - ux * half)}" cy="${num(tip[1] - uy * half)}" r="${num(half)}"${paint}/>`, half];
    case "square": return [`<path d="M${P(0, half)}L${P(len, half)}L${P(len, -half)}L${P(0, -half)}Z"${paint}/>`, half];
    default: return [`<path d="M${P(0, 0)}L${P(len / 2, half)}L${P(len, 0)}L${P(len / 2, -half)}Z"${paint}/>`, len / 2];
  }
}

function drawLine(ctx: Ctx, e: Obj, m: M): string {
  const w = pt(e.size?.width), h = pt(e.size?.height);
  const ln = e.line, lp = ln.lineProperties ?? {};
  const kind = `${ln.lineCategory ?? ""} ${ln.lineType ?? ""}`;
  // 折れ線は、つないだ辺の向きで最初と最後の向きを決める（四角のつなぎ目は 0 上、1 左、2 下、3 右）。
  // shortcut: 四角でない図形のつなぎ目の番号も四角として読む。Google がつなぎ目から引き直す道は、段階 5 で画像と比べて合わせる
  const vert = (c: Obj | undefined): boolean => c?.connectionSiteIndex === 0 || c?.connectionSiteIndex === 2;
  const sv = vert(lp.startConnection), ev = vert(lp.endConnection);
  const local: [number, number][] = !/BENT/.test(kind) ? [[0, 0], [w, h]]
    : /CONNECTOR_2/.test(kind) || sv !== ev ? (sv ? [[0, 0], [0, h], [w, h]] : [[0, 0], [w, 0], [w, h]])
    : sv ? [[0, 0], [0, h / 2], [w, h / 2], [w, h]] : [[0, 0], [w / 2, 0], [w / 2, h], [w, h]];
  const pts = local.map(([x, y]) => ap(m, x, y));
  const fill = lp.lineFill ?? { solidFill: { color: { rgbColor: {} } } };
  const c = ctx.fill(fill);
  if (!c) return "";
  const stroke = strokeAttrs(ctx, fill, lp.weight, lp.dashStyle)!;
  const wt = pt(lp.weight) || 1;
  const curved = /CURVED/.test(kind);
  // 矢じりの向きは、端の点と、端と重ならない次の点で決める
  const near = (i: number, step: number): [number, number] => { for (let j = i + step; j >= 0 && j < pts.length; j += step) if (Math.hypot(pts[j]![0] - pts[i]![0], pts[j]![1] - pts[i]![1]) > 0.01) return pts[j]!; return pts[i]!; };
  const last = pts.length - 1;
  const fromEnd = curved ? ap(m, w / 2, h) : near(last, -1), fromStart = curved ? ap(m, w / 2, 0) : near(0, 1);
  const [he, cutE] = head(lp.endArrow, pts[last]!, fromEnd, wt, c[0]);
  const [hs, cutS] = head(lp.startArrow, pts[0]!, fromStart, wt, c[0]);
  const cut = (p: [number, number], q: [number, number], a: number): [number, number] => {
    const dl = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
    return [p[0] + ((q[0] - p[0]) * Math.min(a, dl)) / dl, p[1] + ((q[1] - p[1]) * Math.min(a, dl)) / dl];
  };
  const ps = [...pts];
  if (cutE) ps[last] = cut(pts[last]!, fromEnd, cutE);
  if (cutS) ps[0] = cut(pts[0]!, fromStart, cutS);
  const dd = curved ? `M${ps[0]!.map(num).join(" ")}C${[ap(m, w / 2, 0), ap(m, w / 2, h), ps[last]!].map((p) => p.map(num).join(" ")).join(" ")}` : `M${ps.map((p) => p.map(num).join(" ")).join("L")}`;
  const body = `<path d="${dd}" fill="none"${stroke}/>${he}${hs}`;
  const href = safeHref(ctx, lp.link);
  return href ? `<a href="${esc(href)}">${body}</a>` : body;
}

function drawImage(ctx: Ctx, e: Obj, m: M, src: Obj): string {
  const b = bbox(m, pt(e.size?.width), pt(e.size?.height));
  const ref = src.contentUrl ?? src.sourceUrl;
  const url = typeof ref === "string" ? ctx.opts.resolveImage?.(ref) : null;
  if (!url) {
    ctx.warn(`画像を描けなかった（${e.objectId}: ${String(ref).slice(0, 80)}）`);
    return `<rect x="${num(b.x)}" y="${num(b.y)}" width="${num(b.w)}" height="${num(b.h)}" fill="#000000" fill-opacity="0.06" stroke="#000000" stroke-opacity="0.2" stroke-width="0.75" stroke-dasharray="3 2"/>`;
  }
  const c = src.imageProperties?.cropProperties;
  if (c && ["leftOffset", "rightOffset", "topOffset", "bottomOffset"].some((k) => c[k])) { // 切り抜いた残りを枠いっぱいに描く（Google から読んだデッキと、fit: cover の手元の画像）
    const l = c.leftOffset ?? 0, r = c.rightOffset ?? 0, t = c.topOffset ?? 0, bo = c.bottomOffset ?? 0;
    const fw = b.w / (1 - l - r), fh = b.h / (1 - t - bo);
    return `<svg x="${num(b.x)}" y="${num(b.y)}" width="${num(b.w)}" height="${num(b.h)}" overflow="hidden"><image x="${num(-l * fw)}" y="${num(-t * fh)}" width="${num(fw)}" height="${num(fh)}" preserveAspectRatio="none" href="${esc(url)}"/></svg>`;
  }
  // Google は画像を、縦横の比を保って枠の中ほどに収める。CENTER_CROP で置き換えた URL の画像は、枠を埋めて中央で切る（比が分からず cropProperties がない）
  const fit = src.imageReplaceMethod === "CENTER_CROP" ? "slice" : "meet";
  return `<image x="${num(b.x)}" y="${num(b.y)}" width="${num(b.w)}" height="${num(b.h)}" preserveAspectRatio="xMidYMid ${fit}" href="${esc(url)}"/>`;
}

function drawTable(ctx: Ctx, e: Obj, m: M): string {
  const t = e.table;
  const nr: number = t.rows ?? t.tableRows?.length ?? 0, nc: number = t.columns ?? t.tableColumns?.length ?? 0;
  if (!nr || !nc) return "";
  const [x0, y0] = ap(m, 0, 0);
  const tw = pt(e.size?.width) || 300;
  const cw = Array.from({ length: nc }, (_, j) => pt(t.tableColumns?.[j]?.columnWidth) || tw / nc);
  const cells: { r: number; c: number; rs: number; cs: number; cell: Obj }[] = [];
  const covered = new Set<string>();
  (t.tableRows ?? []).forEach((row: Obj, r: number) => (row.tableCells ?? []).forEach((cell: Obj, c0: number) => {
    const r1 = cell.location?.rowIndex ?? r, c = cell.location?.columnIndex ?? c0;
    if (covered.has(`${r1},${c}`)) return;
    const rs = cell.rowSpan ?? 1, cs = cell.columnSpan ?? 1;
    for (let i = r1; i < r1 + rs; i++) for (let j = c; j < c + cs; j++) if (i !== r1 || j !== c) covered.add(`${i},${j}`);
    cells.push({ r: r1, c, rs, cs, cell });
  }));
  // 行の高さ: Google は描くときに行を字に合わせて伸ばし、API の rowHeight は伸ばす前の値のまま返す。どちらも最小の高さとして扱う
  const rh = Array.from({ length: nr }, (_, i) => pt(t.tableRows?.[i]?.rowHeight) || pt(t.tableRows?.[i]?.tableRowProperties?.minRowHeight));
  // 字のないセルも、Google は既定の大きさ（14 pt）の 1 行として数える
  const need = (x: (typeof cells)[number]): number => (layoutText(ctx.faces, x.cell.text, cw.slice(x.c, x.c + x.cs).reduce((a, b) => a + b, 0) - 2 * CELL_X, true).height || size({}) * LINE) + 2 * CELL_Y;
  for (const x of [...cells].sort((a, b) => a.rs - b.rs)) {
    const have = rh.slice(x.r, x.r + x.rs).reduce((a, b) => a + b, 0);
    rh[x.r + x.rs - 1]! += Math.max(need(x) - have, 0);
  }
  const xs = [x0], ys = [y0];
  cw.forEach((v) => xs.push(xs[xs.length - 1]! + v));
  rh.forEach((v) => ys.push(ys[ys.length - 1]! + v));
  let fills = "", texts = "", borders = "";
  for (const x of cells) {
    const p = x.cell.tableCellProperties ?? {};
    const X = xs[x.c]!, Y = ys[x.r]!, Wd = xs[x.c + x.cs]! - X, Ht = ys[x.r + x.rs]! - Y;
    const f = ctx.fill(p.tableCellBackgroundFill);
    if (f) fills += `<rect x="${num(X)}" y="${num(Y)}" width="${num(Wd)}" height="${num(Ht)}"${fillAttr(f)}/>`;
    texts += drawText(ctx, x.cell.text, X + CELL_X, Y + CELL_Y, Wd - 2 * CELL_X, Ht - 2 * CELL_Y, p.contentAlignment ?? "TOP", true);
  }
  const inside = (r: number, c: number, horiz: boolean): boolean => cells.some((x) => horiz ? x.c <= c && c < x.c + x.cs && x.r < r && r < x.r + x.rs : x.r <= r && r < x.r + x.rs && x.c < c && c < x.c + x.cs);
  (t.horizontalBorderRows ?? []).forEach((row: Obj, r: number) => (row.tableBorderCells ?? []).forEach((bc: Obj, c0: number) => {
    const c = bc.location?.columnIndex ?? c0, bp = bc.tableBorderProperties ?? {};
    const s = !inside(r, c, true) && strokeAttrs(ctx, bp.tableBorderFill, bp.weight, bp.dashStyle);
    if (s) borders += `<path d="M${num(xs[c]!)} ${num(ys[r]!)}H${num(xs[c + 1]!)}"${s}/>`;
  }));
  (t.verticalBorderRows ?? []).forEach((row: Obj, r: number) => (row.tableBorderCells ?? []).forEach((bc: Obj, c0: number) => {
    const c = bc.location?.columnIndex ?? c0, bp = bc.tableBorderProperties ?? {};
    const s = !inside(r, c, false) && strokeAttrs(ctx, bp.tableBorderFill, bp.weight, bp.dashStyle);
    if (s) borders += `<path d="M${num(xs[c]!)} ${num(ys[r]!)}V${num(ys[r + 1]!)}"${s}/>`;
  }));
  return fills + texts + borders;
}

function drawElement(ctx: Ctx, e: Obj, parent: M): string {
  const m = mul(parent, mat(e.transform ?? (e.elementGroup ? undefined : { scaleX: 1, scaleY: 1 })));
  let body = "";
  if (e.elementGroup) body = (e.elementGroup.children ?? []).map((c: Obj) => drawElement(ctx, c, m)).join("");
  else if (e.shape) {
    if (e.shape.placeholder && !e.transform) return ""; // レイアウトから受け継ぐ枠（ページ番号など）。shortcut: 受け継いだ位置と自動の文字は描かない
    body = drawShape(ctx, e, m);
  } else if (e.line) body = drawLine(ctx, e, m);
  else if (e.image) body = drawImage(ctx, e, m, e.image);
  else if (e.video) body = drawImage(ctx, e, m, { contentUrl: e.video.url });
  else if (e.table) body = drawTable(ctx, e, m);
  else if (e.sheetsChart) body = drawImage(ctx, e, m, { contentUrl: e.sheetsChart.contentUrl });
  else ctx.warn(`知らない要素（${e.objectId}）を描かなかった`);
  return body ? `<g${idAttr(e)}>${body}</g>` : "";
}

/** ページの下地。ページ、レイアウト、マスターの順に探す */
function background(ctx: Ctx, pages: (Obj | undefined)[]): string {
  for (const pg of pages) {
    const bf = pg?.pageProperties?.pageBackgroundFill;
    if (!bf || bf.propertyState === "INHERIT") continue;
    if (bf.propertyState === "NOT_RENDERED") return "";
    const f = ctx.fill(bf);
    if (f) return `<rect width="100%" height="100%"${fillAttr(f)}/>`;
    const img = bf.stretchedPictureFill?.contentUrl;
    const url = typeof img === "string" ? ctx.opts.resolveImage?.(img) : null;
    if (url) return `<image width="100%" height="100%" preserveAspectRatio="none" href="${esc(url)}"/>`;
  }
  return `<rect width="100%" height="100%" fill="#ffffff"/>`;
}

/** 描画とキャッシュで、実際に使う下地の並びをそろえる。 */
export function pageBases(deck: Presentation, opts: Pick<SvgOptions, "masters" | "layouts">): { masters: Obj[]; layouts: Obj[] } {
  return { masters: deck.masters?.length ? deck.masters : opts.masters ?? [], layouts: deck.layouts?.length ? deck.layouts : opts.layouts ?? [] };
}

/** ページ i（0 から）の SVG。viewBox は pt（既定 960 × 540） */
export function toSvg(deck: Presentation, pageIndex: number, opts: SvgOptions = {}): string {
  const slides = deck.slides ?? [];
  const slide = slides[pageIndex];
  if (!slide) throw new RangeError(`ページ ${pageIndex + 1} はない（${slides.length} ページ）`);
  const ctx = new Ctx(slides, opts);
  const { layouts, masters } = pageBases(deck, opts);
  const sp = slide.slideProperties ?? {};
  const layout = layouts.find((l) => l.objectId === sp.layoutObjectId);
  const master = masters.find((x) => x.objectId === (sp.masterObjectId ?? layout?.layoutProperties?.masterObjectId)) ?? masters[0];
  for (const pg of [master, layout, slide]) for (const c of pg?.pageProperties?.colorScheme?.colors ?? []) ctx.scheme.set(c.type, ctx.color({ rgbColor: c.color })!); // 色の表は RgbColor をそのまま持つ
  const vw = pt(deck.pageSize?.width) || 960, vh = pt(deck.pageSize?.height) || 540;
  // マスターとレイアウトの、プレースホルダーでない要素も下に描く（会社のロゴなど）
  const under = [master, layout].flatMap((pg) => (pg?.pageElements ?? []).filter((e: Obj) => !e.shape?.placeholder));
  const body = [...under, ...(slide.pageElements ?? [])].map((e: Obj) => drawElement(ctx, e, ID)).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(vw)} ${num(vh)}" width="${num(vw)}" height="${num(vh)}"${idAttr(slide)}${typeof slide.odFile === "string" ? ` data-kumu-file="${esc(slide.odFile)}"` : ""}>${background(ctx, [slide, layout, master])}${body}</svg>`;
}

/** ページのノートの文字（なければ空） */
export function pageNotes(deck: Presentation, pageIndex: number): string {
  const np = deck.slides?.[pageIndex]?.slideProperties?.notesPage;
  if (!np) return "";
  const id = np.notesProperties?.speakerNotesObjectId;
  const el = (np.pageElements ?? []).find((e: Obj) => e.objectId === id);
  return paragraphs(el?.shape?.text).map((p) => p.runs.map((r) => r.text).join("")).join("\n").trim();
}
