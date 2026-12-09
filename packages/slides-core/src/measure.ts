// 部品の高さと幅の見込み。Deck と SpecPage が使う。
import { KumuError } from "@kumu/core/errors";
import { codePoints, strip, sum } from "@kumu/core/py";
import { DEFAULT_TEXT_METRICS, emWidth, estLines, runLines, type Part, type Parts, type TextMetrics } from "@kumu/core/text";
import { BAND_PAD_X, BAND_PAD_Y, CARD_DOWN, CARD_END, GAP, HEADING, HEAD_PT, INSET, NUM, PAD, W, X } from "./consts.ts";

const list = (parts: Parts): Part[] => (typeof parts === "string" ? [parts] : parts);
const text = (p: Part): string => (typeof p === "string" ? p : p[0]);

export type TextFrameOptions = {
  x: number; y: number; w: number; h: number; parts: Parts; size?: number; spacing?: number | null;
  align?: string; fill?: string | null; line?: string | null; kind?: string | null; edge?: boolean; pad?: number | null; wide?: boolean; bullets?: boolean;
};
export const bulletIndent = (size: number): { start: number; first: number } => ({ start: size * 1.3, first: size / 2 });

/** Deck.text と衝突判定が共有する、余白・字下げを適用した文字の枠（in）。 */
export function textFrame(o: TextFrameOptions, metrics: TextMetrics = DEFAULT_TEXT_METRICS) {
  let { x, y, w, h, spacing = null } = o;
  const { size = 11, align = "START", fill = null, line = null, kind = null, edge = false, pad = null, wide = false } = o;
  const parts = list(o.parts), full = parts.map(text).join("");
  if (edge) [x, y, w, h] = [x - INSET, y - INSET, w + 2 * INSET, h + 2 * INSET];
  const inner = (fill || line) && align !== "CENTER" && kind !== "ELLIPSE" ? boxTextPad(parts, size, pad) - INSET : 0;
  const ring: [number, number, number, number] | null = kind === "ELLIPSE" || wide ? [x, y, w, h] : null;
  if (ring && full) {
    const fw = Math.max(w, (emWidth(full, false, false, undefined, metrics) * size) / 72 + 2 * INSET) + 0.1;
    [x, w, spacing] = [x - (fw - w) / 2, fw, spacing || 100];
  }
  const indent = o.bullets ? bulletIndent(size).start / 72 : 0;
  return { x, y, w, h, spacing, parts, full, inner, ring, indent, avail: w - 2 * INSET - 2 * inner - indent };
}

/** 文字の横の占有範囲の見込み。折り返し・両端揃えは段落幅を保守的に使い、縦は指定した枠を保つ。 */
export function textEnvelope(o: TextFrameOptions & { mono?: boolean; bold?: boolean }, metrics: TextMetrics = DEFAULT_TEXT_METRICS): [number, number, number, number] | null {
  const f = textFrame(o, metrics), { size = 11, align = "START" } = o;
  if (o.fill || o.line) return f.ring ?? [f.x, f.y, f.w, f.h];
  if (!f.full) return null; // Deck.text が図形を作らない呼び出しは、障害物にもならない
  const left = f.x + INSET + f.inner, width = Math.max(0, f.w - 2 * INSET - 2 * f.inner);
  const natural = specTextW(f.parts, size, o.mono, o.bold, metrics);
  const simple = ["START", "CENTER", "END"].includes(align) && natural <= f.avail;
  const bodyW = simple ? natural : Math.max(0, f.avail);
  const bodyX = f.indent + (simple && align === "CENTER" ? (f.avail - bodyW) / 2 : simple && align === "END" ? f.avail - bodyW : 0);
  const biggest = Math.max(size, ...f.parts.map((p) => typeof p === "string" ? size : p[1].size ?? size));
  const start = o.bullets ? Math.min(0, (bulletIndent(size).first - biggest * 0.54) / 72) : bodyX;
  const end = simple ? bodyX + bodyW : width;
  return [left + start, o.y, Math.max(0, end - start), o.h];
}

/** run ごとの文字サイズ・太字を使った、いちばん広い行の幅（in）。 */
export function specTextW(parts: Parts, size = 11, mono = false, bold = false, metrics: TextMetrics = DEFAULT_TEXT_METRICS): number {
  const ws = [0];
  for (const p of list(parts)) {
    const [s, st] = typeof p === "string" ? [p, {}] : p;
    s.split(/[\n\v]/).forEach((piece, i) => {
      if (i) ws.push(0);
      ws[ws.length - 1]! += emWidth(piece, mono, st.bold ?? bold, undefined, metrics) * (st.size ?? size) / 72;
    });
  }
  return Math.max(...ws);
}

/** 塗り・枠線のある文字の左右の余白。記法で小さくした文字も描画と同じ基準にする。 */
export function boxTextPad(parts: Parts, size: number, pad: number | null = null): number {
  const vis = list(parts).filter((p) => strip(text(p)));
  const smallest = vis.length ? Math.min(...vis.map((p) => typeof p === "string" ? size : (p[1].size ?? size))) : size;
  return Math.max(pad ?? smallest / 72, INSET);
}

/** parts の見える文字がすべて太字か。 */
export function allBold(parts: Parts, bold = false): boolean {
  const vis = list(parts).filter((p) => strip(text(p))).map((p) => (typeof p === "string" ? bold : (p[1].bold ?? bold)));
  return vis.length ? vis.every(Boolean) : bold;
}

/** 番号の見える幅（in）。 */
export function numW(n: string | number, size = "medium", shape = "ellipse", metrics: TextMetrics = DEFAULT_TEXT_METRICS): number {
  const [dia, pt] = NUM[size]!;
  return shape === "ellipse" ? dia : Math.max(dia, (emWidth(String(n), false, true, undefined, metrics) * pt) / 72 + dia / 2);
}

export const cardGrow = (pt: number): number => Math.max(0, (pt - 12) / 72);
export const cardPx = (pt = HEAD_PT): number => PAD + cardGrow(pt);

export function cardTop(w: number, head: string | null | undefined, hs = HEAD_PT, pt: number | null = null, metrics: TextMetrics = DEFAULT_TEXT_METRICS): number {
  const p = pt === null ? hs : pt;
  return CARD_DOWN + cardGrow(p) + (head ? 0.3 + (estLines(head, w - 2 * cardPx(p) - 2 * INSET, hs, false, true, metrics) * hs) / 60 : 0.1);
}

export function cardItems(items: [string, string][]): Part[] {
  const parts: Part[] = [];
  items.forEach(([h2, b], i) => {
    parts.push([h2 + "\n", { bold: true }], b + (i < items.length - 1 ? "\n\n" : ""));
  });
  return parts;
}

export type CardHOptions = { head?: string | null; body?: Parts | null; items?: [string, string][] | null; step?: number | null; bullets?: boolean; size?: number; least?: boolean; hs?: number | null };

/** カード内の文字枠。描画と札の干渉判定で同じ位置・占有幅を使う。 */
export function cardTextFrames(o: CardHOptions & { x: number; y: number; w: number; h: number }, metrics: TextMetrics = DEFAULT_TEXT_METRICS): (TextFrameOptions & { color?: string; bold?: boolean })[] {
  const { x, y, w, h, head = null, body = null, items = null, step = null, bullets = false, size = 11 } = o;
  const hs = o.hs || size, big = head ? Math.max(hs, size) : size;
  const g = cardGrow(big), px = cardPx(big), top = y + cardTop(w, head, hs, big, metrics);
  const frames: (TextFrameOptions & { color?: string; bold?: boolean })[] = [];
  if (head) frames.push({ x: x + px, y: y + 0.1 + CARD_DOWN + g, w: w - 2 * px, h: top - y - 0.16 - CARD_DOWN - g, parts: head, size: hs, color: HEADING, bold: true, spacing: 100 });
  const bh = Math.max(h - (top - y) - 0.1 - g, 0.2);
  if (items?.length && step === null) frames.push({ x: x + px, y: top, w: w - 2 * px, h: bh, parts: cardItems(items), size, spacing: 125 });
  (step !== null ? items ?? [] : []).forEach((item, i) => frames.push({ x: x + px, y: top + i * step!, w: w - 2 * px, h: step! - 0.08, parts: cardItems([item]), size, spacing: 125 }));
  if (typeof body === "string" ? body.length : body?.length) frames.push({ x: x + px, y: top, w: w - 2 * px, h: bh, parts: body!, size, spacing: 125, bullets });
  return frames;
}

/** d.card の高さの見込み（in）。 */
export function cardH(w: number, o: CardHOptions = {}, metrics: TextMetrics = DEFAULT_TEXT_METRICS): number {
  const { head = null, body = null, items = null, step = null, bullets = false, size = 11, least = false } = o;
  const hs = o.hs || size;
  const pt = head ? Math.max(hs, size) : size;
  const top = cardTop(w, head, hs, pt, metrics);
  const avail = w - 2 * cardPx(pt) - 2 * INSET - (bullets ? (size * 1.3) / 72 : 0);
  if (step !== null) {
    const n = (items ?? []).length;
    const last = n ? specTextH(cardItems(items!.slice(-1)), avail, size, 125, 0, false, false, false, metrics) + 2 * INSET + (least ? 0 : CARD_END) + cardGrow(pt) : 0.1;
    return top + (least && n ? (n - 1) * step + last : Math.max(n * step + 0.1, (n - 1) * step + last));
  }
  const parts: Part[] = items && items.length ? cardItems(items) : typeof body === "string" ? [body] : body || [];
  return top + (parts.some((p) => text(p)) ? specTextH(parts, avail, size, 125, 0, false, false, false, metrics) + 2 * INSET : 0) + (least ? 0.1 : CARD_END) + cardGrow(pt);
}

export type Cell = { text?: Parts; colspan?: number; rowspan?: number; fill?: string; align?: string; valign?: string; color?: string; bullets?: boolean; [k: string]: unknown };

/** d.table の行を、置く位置ごとのセルにする。戻り: [行, 列, セル] の並び。 */
export function tableGrid(rows: unknown[][], n: number, pad = false): [number, number, Cell][] {
  const taken = new Set<string>();
  const key = (r: number, c: number) => `${r},${c}`;
  const out: [number, number, Cell][] = [];
  rows.forEach((row, r) => {
    let c = 0;
    for (const cell of row) {
      while (taken.has(key(r, c))) c++;
      const d: Cell = cell !== null && typeof cell === "object" && !Array.isArray(cell) ? { ...(cell as Cell) } : { text: cell as Parts };
      const rs = d.rowspan ?? 1, cs = d.colspan ?? 1;
      if (c + cs > n) throw new KumuError(`${r + 1} 行目のセルが列の数（${n}）を越える（上の行の rowspan と colspan が覆う位置には、セルを書かない）`);
      if (r + rs > rows.length) throw new KumuError(`${r + 1} 行目 ${c + 1} 列目の rowspan ${rs} が表の下を越える（${rows.length} 行）`);
      const cover: string[] = [];
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) cover.push(key(r + i, c + j));
      if (cover.some((k) => taken.has(k))) throw new KumuError(`${r + 1} 行目 ${c + 1} 列目のセルが、上の行の rowspan のセルと重なる`);
      cover.forEach((k) => taken.add(k));
      out.push([r, c, d]);
      c += cs;
    }
    if (pad)
      for (let j = 0; j < n; j++)
        if (!taken.has(key(r, j))) {
          taken.add(key(r, j));
          out.push([r, j, { text: "" }]);
        }
    let have = 0;
    for (let j = 0; j < n; j++) if (taken.has(key(r, j))) have++;
    if (have < n) throw new KumuError(`${r + 1} 行目のセルが ${have} 列分しかない（列は ${n}。colspan は覆う列の数だけ数える）`);
  });
  return out;
}

export const cellParts = (d: Cell): Part[] => {
  const t = d.text ?? "";
  return typeof t === "string" ? [t] : t;
};

export function tableH(widths: number[], rows: unknown[][], size = 11, rowH: number | number[] = 0.36, header: boolean | number = true, monoCols: number[] = [], firstCol = true, metrics: TextMetrics = DEFAULT_TEXT_METRICS): number {
  const hs = Array.isArray(rowH) ? [...rowH] : rows.map(() => rowH);
  const nh = Number(header);
  const grid = tableGrid(rows, widths.length, true).sort((a, b) => (a[2].rowspan ?? 1) - (b[2].rowspan ?? 1));
  for (const [r, c, d] of grid) {
    const head = r < nh, cs = d.colspan ?? 1, rs = d.rowspan ?? 1;
    const avail = sum(widths.slice(c, c + cs)) - 2 * INSET - (d.bullets ? (size * 1.3) / 72 : 0);
    const parts = cellParts(d);
    // 空セルは Deck.table が書式を付けないので、drawTable と同じく既定の 14 pt と上下 7.2 pt の余白で測る
    const h = specPlain(parts) ? 0.2 + specTextH(parts, avail, size, 120, 0, monoCols.includes(c) && !head, head || (firstCol && c === 0), true, metrics) : (14 * 1.2 + 2 * 7.2) / 72;
    hs[r + rs - 1]! += Math.max(h - sum(hs.slice(r, r + rs)), 0);
  }
  return sum(hs);
}

/** 結論バンドの高さ。w は版面の本文の幅（バンドの幅） */
export function bandH(head: string, sub: string | null = null, w = W, metrics: TextMetrics = DEFAULT_TEXT_METRICS): number {
  const avail = w - 2 * BAND_PAD_X;
  return 2 * BAND_PAD_Y + estLines(head, avail, 13, false, true, metrics) * 0.25 + (sub ? estLines(sub, avail, 11, false, false, metrics) * 0.21 : 0);
}

export function cols(n: number, gap = GAP, x0 = X, w = W): [number, number][] {
  const cw = (w - gap * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => [x0 + i * (cw + gap), cw]);
}

export const specPlain = (parts: Parts): string => (typeof parts === "string" ? parts : parts.map(text).join(""));

const stripNl = (s: string): string => s.replace(/^\n+|\n+$/g, "");

/** parts の文字の高さの見込み（in）。 */
export function specTextH(parts: Parts, avail: number, size: number, spacing: number | null = null, gap = 0, mono = false, bold = false, cell = false, metrics: TextMetrics = DEFAULT_TEXT_METRICS): number {
  const paras: [string, number, boolean][][] = [[]];
  for (const p of list(parts)) {
    const [t, sz, b] = typeof p === "string" ? [p, size, bold] : [p[0], p[1].size ?? size, p[1].bold ?? bold];
    t.split("\n").forEach((piece, k) => {
      if (k) paras.push([]);
      paras[paras.length - 1]!.push([piece, sz, b]);
    });
  }
  const full = paras.map((q) => q.map(([t]) => t).join("")).join("\n");
  const sp = spacing || (estLines(stripNl(full), avail, size, mono, allBold(parts, bold), metrics) > 1 ? 125 : 100);
  let h = 0, lastExtra = 0;
  for (const q of paras) {
    const sizes = q.filter(([t]) => t).map(([, sz]) => sz);
    const big = Math.max(...(sizes.length ? sizes : [size]));
    const pb = q.find(([t]) => t)?.[2] ?? bold;
    const n = new Set(sizes).size > 1 || new Set(q.filter(([t]) => t).map(([, , b]) => b)).size > 1
      ? runLines(q, avail, mono, metrics)
      : estLines(q.map(([t]) => t).join("") || " ", avail, big, mono, pb, metrics);
    h += (((n * big * 1.2 * (big >= 2 * size ? 100 : sp)) / 100) / 72);
    lastExtra = big >= 2 * size ? 0 : big * 1.2 * (sp / 100 - 1) / 72;
  }
  // 表では描画と同じく、最後の行の行間による増分を高さに数えない
  return h + (gap / 72) * (paras.length - 1) - (cell ? lastExtra : 0);
}

const isAscii = (c: string | undefined): boolean => c !== undefined && c >= "!" && c <= "~";

/** parts を幅 avail（in）で折り返した 1 行目の、いちばん大きな文字の大きさ（pt）。 */
export function firstPt(parts: Parts, size: number, avail: number, metrics: TextMetrics = DEFAULT_TEXT_METRICS): number {
  const runs: [string, number, boolean][] = list(parts).map((p) => (typeof p === "string" ? [p, size, false] : [p[0], p[1].size ?? size, p[1].bold ?? false]));
  const t = codePoints(runs.map(([c]) => c).join(""));
  const pts = runs.flatMap(([c, sz]) => codePoints(c).map(() => sz));
  const ws = runs.flatMap(([c, sz, b]) => codePoints(c).map((ch) => (emWidth(ch, false, b, undefined, metrics) * sz) / 72));
  let out = 0, cur = 0.0, i = 0;
  while (i < t.length) {
    const c = t[i]!;
    let j = i + 1;
    if (isAscii(c)) while (j < t.length && isAscii(t[j])) j++;
    else if (c === " ") while (j < t.length && t[j] === " ") j++;
    if (c === "\n" || c === "\v") break;
    const parts2: [number, number][] = sum(ws.slice(i, j)) > avail + 1e-9 ? Array.from({ length: j - i }, (_, x) => [i + x, i + x + 1]) : [[i, j]];
    for (const [k, e] of parts2) {
      if (cur + sum(ws.slice(k, e)) > avail + 1e-9 && cur > 0) return out || size;
      out = Math.max(out, ...pts.slice(k, e));
      cur = cur + sum(ws.slice(k, e));
    }
    i = j;
  }
  return out || size;
}
