import { sameColor, CHANNEL_TOLERANCE } from "./pixels.ts";
import type { Pixels } from "@kumu/render/raster";
import type { TextFrame } from "@kumu/render/node-svg";
import { signedPt, TOLERANCE } from "./structure.ts";

// ---- 行（--text。docs/compare.md） ----
/** 行の差。cause は直す場所: engine は折り返し・字幅、svg は手元の余白・ベースライン、google は Google の自動縮小 */
// frame はページ内の枠の 1 始まりの番号（TextLine と同じ）。同じ文字の枠が並ぶページでも枠を取り違えないため
export type TextFinding = { cause: "engine" | "svg" | "google"; kind: "wrap" | "wrap?" | "width" | "range" | "moved" | "shrink?"; frame: number; text: string; what: string };
/** そろえ方（START・CENTER・END）ごとの中央値（pt） */
export type ByAlign = Partial<Record<string, number>>;
/** 画像から測った行の端と墨の重心（ページの pt） */
export type TextBounds = { x0: number; y0: number; x1: number; y1: number; cx: number; cy: number };
/** 対応を確かめられた行。frame・line はページ内の枠・枠内の行の 1 始まりの番号。差は Google − 手元（pt）、dw は実測幅の差 */
export type TextLine = { frame: number; line: number; text: string; align: string; local: TextBounds; google: TextBounds; dx: number; dy: number; dw: number };
export type TextReport = { frames: number; lines: TextLine[]; unmeasured: { frame: number; text: string; reason: string }[]; findings: TextFinding[]; dx: ByAlign; dy: ByAlign };
export type Rect = [number, number, number, number]; // x0, y0, x1, y1（画素。x1・y1 は含まない）
type Band = { y0: number; y1: number; x0: number; x1: number; mass: number; cx: number; cy: number; sd: number };
// 行の位置の差を出す下限（pt）。全見本の large で、ページ全体のずれ（±0.25 pt ほど。ページの中央値に出る）より上に置いた（docs/compare.md）
const MOVED = 0.5;

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2; };
const f2 = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`;
const overlaps = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** 墨（字の色の差）。文字を抜いた手元（bare）の 3 × 3 の近さに同じ色がなく、5 × 5 の近さの下地の 2 色の混ざりでも説明できない画素を、
 * 色の差の大きさで重みを付けて返す（図形の縁のぼかしの量の差を墨にしない）。同じ規則を Google と手元に当てる */
function inkOf(P: Pixels, bare: Pixels): Float32Array {
  const { width: w, height: h } = P, A = P.rgba, B = bare.rgba, out = new Float32Array(w * h);
  const near = (x: number, y: number, r: number) => {
    const at: number[] = [];
    for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) at.push((yy * w + xx) * 4);
    return at;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (near(x, y, 1).some((j) => sameColor(A, i, B, j))) continue;
      const edge = near(x, y, 2).filter((j, k, all) => all.slice(0, k).every((q) => !sameColor(B, j, B, q)));
      if (edge.length > 1 && edge.some((j, k) => edge.slice(k + 1).some((q) => mix(A, i, B, j, B, q, 0)))) continue;
      out[y * w + x] = Math.max(Math.abs(A[i]! - B[i]!), Math.abs(A[i + 1]! - B[i + 1]!), Math.abs(A[i + 2]! - B[i + 2]!));
    }
  return out;
}

/** 領域の中で on の画素がつながった塊（8 方向）。画素の番号の並びを返す */
function blobs(on: (i: number) => boolean, w: number, [x0, y0, x1, y1]: Rect): number[][] {
  const rw = x1 - x0, seen = new Uint8Array(rw * Math.max(0, y1 - y0)), out: number[][] = [];
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      if (seen[(y - y0) * rw + x - x0] || !on(y * w + x)) continue;
      seen[(y - y0) * rw + x - x0] = 1;
      const px = [y * w + x];
      for (let k = 0; k < px.length; k++) {
        const cx = px[k]! % w, cy = (px[k]! - cx) / w;
        for (let yy = Math.max(y0, cy - 1); yy <= Math.min(y1 - 1, cy + 1); yy++)
          for (let xx = Math.max(x0, cx - 1); xx <= Math.min(x1 - 1, cx + 1); xx++) {
            const t = (yy - y0) * rw + xx - x0;
            if (!seen[t] && on(yy * w + xx)) { seen[t] = 1; px.push(yy * w + xx); }
          }
      }
      out.push(px);
    }
  return out;
}
const extent = (px: number[], w: number): Rect => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of px) { const x = i % w, y = (i - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
  return [x0, y0, x1, y1];
};
/** まっすぐの線（罫線・下線・縦線・図形の縁の 1 片）。どの字も、字の大きさの 1.1 倍より長く 0.15 倍より細くはない（「一」「ー」「—」は 1 倍以下） */
const straight = ([x0, y0, x1, y1]: Rect, font: number) => Math.min(x1 - x0, y1 - y0) <= 0.15 * font && Math.max(x1 - x0, y1 - y0) > 1.1 * font;

/** P の画素 i が、C の j の色と D の q の色を割合 α（lo 以上）で混ぜた色で説明できるか */
function mix(P: Uint8Array, i: number, C: ArrayLike<number>, j: number, D: Uint8Array, q: number, lo: number): boolean {
  let hi = 1;
  for (let k = 0; k < 3; k++) {
    const d = C[j + k]! - D[q + k]!, e = P[i + k]! - D[q + k]!;
    if (d === 0) { if (Math.abs(e) > CHANNEL_TOLERANCE) return false; continue; }
    const a = (e - CHANNEL_TOLERANCE) / d, b = (e + CHANNEL_TOLERANCE) / d;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
  }
  return lo <= hi;
}

/** on の画素から、まっすぐの線の画素（字の大きさの 1.1 倍より長い横の並びと、行の 1.5 倍より長い縦の並び）を外す。
 * 字に触れる罫線・下線・カードの縦線を、触れた字ごと外さないため */
function unlined(on: (i: number) => boolean, w: number, [x0, y0, x1, y1]: Rect, font: number, lineH: number): { keep: (i: number) => boolean; cut: (i: number) => boolean } {
  const rw = x1 - x0, cut = new Uint8Array(rw * Math.max(0, y1 - y0));
  const scan = (n: number, at: (k: number) => number, max: number) => {
    for (let k = 0, start = 0; k <= n; k++) {
      if (k < n && on(at(k))) continue;
      if (k - start > max) for (let q = start; q < k; q++) { const i = at(q), x = i % w; cut[(((i - x) / w) - y0) * rw + x - x0] = 1; }
      start = k + 1;
    }
  };
  for (let y = y0; y < y1; y++) scan(rw, (k) => y * w + x0 + k, 1.1 * font);
  for (let x = x0; x < x1; x++) scan(y1 - y0, (k) => (y0 + k) * w + x, 1.5 * lineH);
  const at = (i: number) => { const x = i % w; return cut[(((i - x) / w) - y0) * rw + x - x0] === 1; };
  return { keep: (i) => on(i) && !at(i), cut: at };
}

/** 墨の塊のうち字の候補。色が字の色と下地の混ざりで説明でき、行より高すぎず、まっすぐの線でないもの */
function candidates(P: Pixels, bare: Pixels, keep: (i: number) => boolean, region: Rect, colors: number[][], lineH: number, font: number): number[][] {
  return blobs(keep, P.width, region).filter((px) => {
    const e = extent(px, P.width), thin = Math.min(e[2] - e[0], e[3] - e[1]) <= Math.min(2, 0.15 * font);
    // 2 画素より細くて小さい塊（点線の 1 片、縁の数画素）も外す。小さい字の点も外れるが、両方の画像で同じに外れる
    if (e[3] - e[1] > 1.5 * lineH || straight(e, font) || (thin && px.length < (0.25 * font) ** 2)) return false;
    let ok = 0;
    for (const i of px) if (colors.some((c) => mix(P.rgba, i * 4, c, 0, bare.rgba, i * 4, 0.2))) ok++; // 字の色の画素そのものは求めない（細い字は縁のぼかしで全画素が混ざる）
    return ok * 2 >= px.length;
  });
}

/** 2 次元の字の塊から行を作る。点と本体を先につなぎ、行は縦の重なりと全体の高さでそろえる。
 * 絶対的な手元の行位置は使わないので、移動で点と本体が別の行に属することはない */
function bands(px: number[][], ink: Float32Array, w: number, font: number, removed: (i: number) => boolean): Band[] {
  const glyphs = px.map((p) => ({ pixels: p, e: extent(p, w), active: true, version: 0 }));
  const height = (e: Rect) => e[3] - e[1], width = (e: Rect) => e[2] - e[0];
  const join = (a: Rect, b: Rect): Rect => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  type Pair = { i: number; j: number; gap: number; vi: number; vj: number };
  const queue: Pair[] = [];
  const less = (a: Pair, b: Pair) => a.gap < b.gap || (a.gap === b.gap && (a.i < b.i || (a.i === b.i && a.j < b.j)));
  // 距離が同じなら元の順で選ぶ。結合で変わらない組は調べ直さず、古い版の候補は取り出すときに捨てる
  const enqueue = (i: number, j: number) => {
    const a = glyphs[i]!, b = glyphs[j]!, ah = height(a.e), bh = height(b.e), aw = width(a.e), bw = width(b.e);
    const gap = Math.max(a.e[1] - b.e[3], b.e[1] - a.e[3]);
    // 1〜2 画素だけ上下に重なる上下の画（「ら」の上の点と本体）もつなぐ。大きく重なるものは次の行の組み分けで同じ行にする
    if (gap < -0.1 * font || height(join(a.e, b.e)) > 1.25 * font || Math.min(a.e[2], b.e[2]) - Math.max(a.e[0], b.e[0]) < 0.5 * Math.min(aw, bw)) return;
    // 幾何の測定から取り消し線の近くを抜いても、同じ字の上下のつながりまで失わない
    const top = a.e[3] <= b.e[1] ? a.e : b.e, bottom = top === a.e ? b.e : a.e;
    let bridge = false;
    if (gap <= 0.25 * font) {
      for (let x = Math.max(a.e[0], b.e[0]); x < Math.min(a.e[2], b.e[2]) && !bridge; x++) {
        bridge = true;
        for (let y = top[3]; y < bottom[1]; y++) if (!removed(y * w + x)) { bridge = false; break; }
      }
    }
    const strokes = ah <= 0.15 * font && bh <= 0.15 * font;
    if (!bridge) {
      if (!strokes && Math.min(ah, bh) > 0.4 * Math.max(ah, bh)) return;
      const em = strokes ? Math.max(aw, bw) : Math.max(ah, bh);
      if (gap > Math.max((strokes ? 0.75 : 0.5) * Math.min(aw, bw), 0.25 * Math.max(ah, bh)) || height(join(a.e, b.e)) > 1.5 * em) return;
    }
    const pair = { i, j, gap, vi: a.version, vj: b.version };
    let k = queue.length;
    queue.push(pair);
    while (k > 0) {
      const parent = (k - 1) >>> 1;
      if (!less(pair, queue[parent]!)) break;
      queue[k] = queue[parent]!; k = parent;
    }
    queue[k] = pair;
  };
  const take = (): Pair => {
    const first = queue[0]!, last = queue.pop()!;
    if (queue.length) {
      let k = 0;
      while (2 * k + 1 < queue.length) {
        let child = 2 * k + 1;
        if (child + 1 < queue.length && less(queue[child + 1]!, queue[child]!)) child++;
        if (!less(queue[child]!, last)) break;
        queue[k] = queue[child]!; k = child;
      }
      queue[k] = last;
    }
    return first;
  };
  for (let i = 0; i < glyphs.length; i++) for (let j = i + 1; j < glyphs.length; j++) enqueue(i, j);
  while (queue.length) {
    const { i, j, vi, vj } = take(), a = glyphs[i]!, b = glyphs[j]!;
    if (!a.active || !b.active || a.version !== vi || b.version !== vj) continue;
    a.active = false; b.version++;
    b.pixels = [...a.pixels, ...b.pixels]; b.e = join(a.e, b.e);
    for (let k = 0; k < glyphs.length; k++) if (k !== j && glyphs[k]!.active) enqueue(Math.min(k, j), Math.max(k, j));
  }
  const groups: { pixels: number[]; e: Rect; glyphs: Rect[] }[] = [];
  for (const g of glyphs.filter((g) => g.active).sort((a, b) => height(b.e) - height(a.e))) {
    let best: typeof groups[number] | undefined, score = 0;
    for (const row of groups) {
      const overlap = Math.min(row.e[3], g.e[3]) - Math.max(row.e[1], g.e[1]);
      const ratio = overlap / Math.min(height(row.e), height(g.e));
      if (ratio >= 0.5 && ratio > score && height(join(row.e, g.e)) <= 1.5 * font) { best = row; score = ratio; }
    }
    if (best) {
      best.pixels = best.pixels.concat(g.pixels); best.e = join(best.e, g.e); best.glyphs.push(g.e);
    } else groups.push({ pixels: [...g.pixels], e: g.e, glyphs: [g.e] });
  }
  // 上付きや句読点は縦に重ならなくても横隣の字と同じ行。囲みの幅ではなく実際の字どうしの近さで確かめる
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < groups.length; i++) {
      const a = groups[i]!;
      // 行末の読点・コンマは下に垂れるので、字の高さより少し高い帯まで許す（字の上端から 1.05 em ほど。差分テストの見本で見た）
      const j = groups.findIndex((b, j) => j > i && height(join(a.e, b.e)) <= 1.25 * font && a.glyphs.some((x) => b.glyphs.some((y) => {
        const dx = Math.max(x[0] - y[2], y[0] - x[2]), dy = Math.max(x[1] - y[3], y[1] - x[3]);
        return dx >= 0 && dx <= 0.5 * font && dy <= 0.5 * font;
      })));
      if (j < 0) continue;
      const b = groups[j]!;
      a.pixels = a.pixels.concat(b.pixels); a.e = join(a.e, b.e); a.glyphs.push(...b.glyphs);
      groups.splice(j, 1); changed = true;
    }
  }
  return groups.map(({ pixels, e }): Band => {
    let mass = 0, cx = 0, cy = 0, yy = 0;
    for (const i of pixels) {
      const x = i % w, y = (i - x) / w, m = ink[i]!;
      mass += m; cx += m * x; cy += m * y; yy += m * y * y;
    }
    cx /= mass; cy /= mass;
    return { x0: e[0], y0: e[1], x1: e[2], y1: e[3], mass, cx, cy, sd: Math.sqrt(Math.max(0, yy / mass - cy * cy)) };
  }).sort((a, b) => a.cy - b.cy);
}

/** 印 m を左右 rx・上下 ry だけ広げる */
function dilate(m: Uint8Array, w: number, h: number, rx: number, ry: number): Uint8Array {
  const a = new Uint8Array(m.length), b = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) if (m[i]) { const x = i % w; a.fill(1, i - Math.min(x, rx), i + Math.min(w - 1 - x, rx) + 1); }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) if (a[y * w + x]) for (let yy = Math.max(0, y - ry); yy <= Math.min(h - 1, y + ry); yy++) b[yy * w + x] = 1;
  return b;
}

/** 文字と箇条書きの印（text の直前の circle）を抜いた SVG。描いたものを、墨を取る下地にする */
export const bareSvg = (svg: string): string => svg.replace(/(<circle [^>]*\/>)?<text\b[^>]*>[\s\S]*?<\/text>/g, "");

/** 文字の枠ごとに、Google と手元の画像の行（数・幅・位置・字の比）を、同じ方法で測って比べる。bare は bareSvg を描いた手元、k は pt あたりの画素（横・縦）。
 * diff（mismatch の印）から文字の印（字の候補を許容値の距離だけ広げたもの。測れない枠は芯）を除いた割合を outsideText に、比べた面積の割合を outsideArea に出す */
export function textLines(g: Pixels, local: Pixels, bare: Pixels, frames: TextFrame[], [kx, ky]: [number, number], diff: Uint8Array, tol = TOLERANCE): { report: TextReport; outsideText: number; outsideArea: number; marked: Rect[] } {
  const { width: W, height: H } = g, rx = Math.ceil(W * tol), ry = Math.ceil(H * tol);
  const gInk = inkOf(g, bare), lInk = inkOf(local, bare), L = local.rgba, B = bare.rgba;
  const report: TextReport = { frames: frames.length, lines: [], unmeasured: [], findings: [], dx: {}, dy: {} };
  const text = new Uint8Array(W * H), marked: Rect[] = [], dxs: Record<string, number[]> = {}, dys: Record<string, number[]> = {};
  const clip = (r: Rect): Rect => [Math.min(W, Math.max(0, Math.floor(r[0]))), Math.min(H, Math.max(0, Math.floor(r[1]))), Math.max(0, Math.min(W, Math.ceil(r[2]))), Math.max(0, Math.min(H, Math.ceil(r[3])))];
  // 芯: 手元の行の範囲（グラフの目盛りのように枠が重なっても、行が重ならなければ測る）。探す領域は枠まで広げる
  const cores = frames.map((f) => clip([Math.min(...f.lines.map((l) => l.x0)) * kx, f.lines[0]!.top * ky, Math.max(...f.lines.map((l) => l.x1)) * kx, f.lines.at(-1)!.bottom * ky]));
  const lineH = frames.map((f) => Math.max(...f.lines.map((l) => l.bottom - l.top)) * ky);
  const bad = new Map<number, string>();
  cores.forEach((c, i) => cores.forEach((d, j) => { if (i !== j && overlaps(c, d)) bad.set(i, "Overlapping frames"); }));
  // 探す領域: 左右は許容値の距離、上下は字が増えると伸びる向きに max(行の数, 3) 行、反対の向きに半行。ほかの枠の芯とページの端で止める
  const regions = frames.map((f, i): Rect => {
    const [x0, y0, x1, y1] = cores[i]!, grow = Math.max(f.lines.length, 3) * lineH[i]!, half = lineH[i]! / 2;
    return clip([Math.min(x0, f.x * kx) - rx, y0 - (f.valign === "TOP" ? half : grow), Math.max(x1, (f.x + f.w) * kx) + rx, y1 + (f.valign === "BOTTOM" ? half : grow)]);
  });
  // 自分の芯 own から見た other の側で r を切る（上下に分かれていれば上下で）
  const cut = (r: Rect, own: Rect, other: Rect, at: (a: number, b: number) => number) => {
    if (other[1] >= own[3]) r[3] = Math.min(r[3], Math.floor(at(own[3], other[1])));
    else if (other[3] <= own[1]) r[1] = Math.max(r[1], Math.ceil(at(own[1], other[3])));
    else if (other[0] >= own[2]) r[2] = Math.min(r[2], Math.floor(at(own[2], other[0])));
    else if (other[2] <= own[0]) r[0] = Math.max(r[0], Math.ceil(at(own[0], other[2])));
  };
  const wanted = regions.map((r) => [...r]);
  regions.forEach((r, i) => cores.forEach((c, j) => { if (i !== j && !bad.has(i) && overlaps(r, c)) cut(r, cores[i]!, c, (_, b) => b); }));
  regions.forEach((r, i) => regions.forEach((q, j) => { if (i < j && !bad.has(i) && !bad.has(j) && overlaps(r, q)) { cut(r, cores[i]!, cores[j]!, (a, b) => (a + b) / 2); cut(q, cores[j]!, cores[i]!, (a, b) => (a + b) / 2); } }));

  frames.forEach((f, i) => {
    const region = regions[i]!, core = cores[i]!, [x0, y0, x1, y1] = region;
    const sizes = f.lines.map((l) => l.size), font = Math.max(...sizes) * ky;
    const give = (reason: string) => {
      report.unmeasured.push({ frame: i + 1, text: f.text, reason });
      for (let y = core[1]; y < core[3]; y++) text.fill(1, y * W + core[0], y * W + core[2]);
    };
    const find = (kind: TextFinding["kind"], cause: TextFinding["cause"], what: string) => { report.findings.push({ cause, kind, frame: i + 1, text: f.text, what }); marked.push(core); };
    if (core[0] >= core[2] || core[1] >= core[3]) return give("Text outside the page");
    if (bad.has(i)) return give(bad.get(i)!);
    // 規則で字を取りこぼさないかを、手元の本当の字（下地と同じ座標で違う画素）で確かめる。下地は Google でも同じはず
    let truth = 0, inked = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const j = y * W + x; if (!sameColor(L, j * 4, B, j * 4)) { truth++; if (lInk[j]) inked++; } }
    if (!truth || inked < 0.9 * truth) return give("Cannot separate text from its background");
    const colors = f.colors.map(rgb);
    const lu = unlined((j) => lInk[j]! > 0, W, region, font, lineH[i]!), gu = unlined((j) => gInk[j]! > 0, W, region, font, lineH[i]!);
    const lc = candidates(local, bare, lu.keep, region, colors, lineH[i]!, font), gc = candidates(g, bare, gu.keep, region, colors, lineH[i]!, font);
    // わざと外す飾り（下線・取り消し線）は分母からも外す
    const real = (j: number) => !sameColor(L, j * 4, B, j * 4), kept = unlined(real, W, region, font, lineH[i]!).keep;
    let deco = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (real(y * W + x) && !kept(y * W + x)) deco++;
    deco += blobs(kept, W, region).filter((px) => straight(extent(px, W), font)).reduce((s, px) => s + px.length, 0);
    if (lc.reduce((s, px) => s + px.length, 0) < 0.9 * (truth - deco)) return give("Cannot separate text from shapes");
    for (const px of [...lc, ...gc]) for (const j of px) text[j] = 1;
    // 帯の高さ y にいちばん近い手元の行（字の大きさ・そろえ方）
    const line = (y: number) => f.lines.reduce((a, l) => (Math.abs((l.top + l.bottom) / 2 * ky - y) < Math.abs((a.top + a.bottom) / 2 * ky - y) ? l : a));
    // どちらかの画像で線として外した画素とその 1 画素の近さは、両方の重心・墨の量から外す（字を貫く線が動くと、片側だけの字が欠ける）
    const lost = (j: number) => {
      const x = j % W, y = (j - x) / W;
      for (let yy = Math.max(y0, y - 1); yy <= Math.min(y1 - 1, y + 1); yy++) for (let xx = Math.max(x0, x - 1); xx <= Math.min(x1 - 1, x + 1); xx++) if (lu.cut(yy * W + xx) || gu.cut(yy * W + xx)) return true;
      return false;
    };
    const both = (c: number[][]) => c.map((px) => px.filter((j) => !lost(j))).filter((px) => px.length);
    const gb = bands(both(gc), gInk, W, font, lost), lb = bands(both(lc), lInk, W, font, lost);
    // 字の幅に収まる、字の色の細い横線だけは印に戻す。長い罫線・離れた罫線・縦の枠線は戻さない
    const decorations = (P: Pixels, cut: (j: number) => boolean, bs: Band[]) => {
      for (const px of blobs(cut, W, region)) {
        const e = extent(px, W);
        if (e[3] - e[1] > 0.15 * font || e[2] - e[0] <= 1.1 * font) continue;
        if (!bs.some((b) => e[0] >= b.x0 - 2 && e[2] <= b.x1 + 2 && e[1] >= b.y0 && e[3] <= b.y1 + 0.3 * font)) continue;
        for (const j of px) if (colors.some((c) => mix(P.rgba, j * 4, c, 0, B, j * 4, 0.2))) text[j] = 1;
      }
    };
    decorations(local, lu.cut, lb);
    decorations(g, gu.cut, gb);
    // 同じ画像の誤分割どうしが一致しても根拠にはならない。手元の実際の行と矛盾する推定は使わない
    if (lb.length !== f.lines.length || lb.some((b, j) => {
      const l = f.lines[j]!;
      return b.cy < l.top * ky - 2 || b.cy > l.bottom * ky + 2;
    })) return give("Detected ink bands do not match local lines");
    if ([...gb, ...lb].some((b) => b.y1 - b.y0 > 1.5 * font)) return give("Cannot separate line bands due to overlap or non-text ink");
    if ([...gb, ...lb].some((b) => b.x0 <= x0 || b.x1 >= x1 || b.y0 <= y0 || b.y1 >= y1))
      return find("range", "engine", `Line touches the search boundary (x ${Math.round(x0 / kx)}–${Math.round(x1 / kx)} pt, y ${Math.round(y0 / ky)}–${Math.round(y1 / ky)} pt)`);
    // 字の比 s（字の大きさが同じ枠だけ）と墨の量の比 m
    const uniform = f.uniformSize;
    const s = uniform && gb.length ? median(gb.map((b) => b.sd)) / median(lb.map((b) => b.sd)) : NaN;
    // 行の数が同じなら、幅の比が s より 1 に近い枠も 1 とみなす（Google だけが付けたリンクの下線は、行の高さだけを広げる）
    const wr = gb.length === lb.length ? median(gb.map((b, j) => (b.x1 - b.x0) / (lb[j]!.x1 - lb[j]!.x0))) : NaN;
    const one = !(Math.abs(s - 1) >= Math.max(0.05, 1 / median(lb.map((b) => b.y1 - b.y0)))) || Math.abs(wr - 1) < Math.abs(wr - s); // 不明（NaN）も 1 として比べる
    const mass = (bs: Band[]) => bs.reduce((a, b) => a + b.mass, 0);
    const m = mass(gb) / (mass(lb) * (Number.isNaN(s) ? 1 : s * s));
    if (!(m >= 0.6 && m <= 1.6)) {
      // ほかの枠で止めた端の近くに Google の行があれば、字がその枠まで伸びて領域の外に出た
      const near = (edge: number) => gb.some((b) => Math.min(Math.abs(b.y0 - edge), Math.abs(b.y1 - edge)) < lineH[i]! / 2);
      if ((y1 < wanted[i]![3]! && near(y1)) || (y0 > wanted[i]![1]! && near(y0)))
        return find("range", "engine", `Google line may extend beyond the search area (${Math.round(y0 / ky)}–${Math.round(y1 / ky)} pt, ink ratio ${m.toFixed(2)}×)`);
      return give(`Ink ratio ${m.toFixed(2)}× suggests different text colors or non-text pixels`);
    }
    const sNote = !uniform ? ". Unknown glyph scale" : one ? "" : `. Estimated glyph scale ${s.toFixed(2)}×`, mNote = `ink ratio ${m.toFixed(2)}×`;
    if (gb.length !== lb.length) return find("wrap", "engine", `Line count: Google ${gb.length}, local ${lb.length}${sNote} (${mNote})`);
    const k = one ? 1 : s;
    const dw = gb.map((b, j) => (b.x1 - b.x0 - k * (lb[j]!.x1 - lb[j]!.x0)) / kx), lim = lb.map((b) => 0.5 * line(b.cy).size * k);
    const off = dw.flatMap((v, j) => (Math.abs(v) > lim[j]! ? [j] : []));
    const bounds = (b: Band): TextBounds => ({ x0: b.x0 / kx, y0: b.y0 / ky, x1: b.x1 / kx, y1: b.y1 / ky, cx: b.cx / kx, cy: b.cy / ky });
    // 1 行ずつなら幅の差が大きくても対応は一意。複数行の幅の差は同じ行数での折り返しの疑いが残る
    if (!off.length || gb.length === 1) gb.forEach((b, j) => {
      const a = lb[j]!, local = bounds(a), google = bounds(b);
      report.lines.push({ frame: i + 1, line: j + 1, text: f.text, align: line(a.cy).align, local, google,
        dx: google.cx - local.cx, dy: google.cy - local.cy, dw: google.x1 - google.x0 - local.x1 + local.x0 });
    });
    if (off.length) {
      // 幅が逆向きに変わり、行の幅の和が変わらない（字が別の行に移った）なら改行の差の疑い
      const moved = off.some((j) => dw[j]! > 0) && off.some((j) => dw[j]! < 0) && Math.abs(dw.reduce((a, v) => a + v, 0)) <= Math.max(...lim);
      return moved
        ? find("wrap?", "engine", off.map((j) => `line ${j + 1}: ${signedPt(dw[j]!)} pt`).join(", "))
        : find("width", "engine", `line ${off[0]! + 1} width: ${signedPt(dw[off[0]!]!)} pt${sNote}`);
    }
    // 1 行の高さだけでは字の形の差と見分けにくいので、1 行の枠は幅の比も合うときだけ（幅の 1.5 画素の分解能まで）
    if (!one && (gb.length > 1 || Math.abs(wr - s) <= Math.max(0.03, 1.5 / (lb[0]!.x1 - lb[0]!.x0)))) {
      const pitch = gb.length > 1 ? median(gb.slice(1).map((b, j) => (b.cy - gb[j]!.cy) / (lb[j + 1]!.cy - lb[j]!.cy))) : NaN;
      find("shrink?", "google", `glyph scale ${s.toFixed(2)}×${Number.isNaN(pitch) ? "" : `, line spacing ${pitch.toFixed(2)}×`}, ${mNote}`);
    }
    // 位置は字の比が 1 の枠だけで見る（縮めた字は行の間隔も変わり、2 行目からの位置は比べられない）
    if (!one) return;
    let worst = { d: 0, at: "" };
    gb.forEach((b, j) => {
      const a = lb[j]!, al = line(a.cy).align, dx = (b.cx - a.cx) / kx, dy = (b.cy - a.cy) / ky;
      (dxs[al] ??= []).push(dx);
      (dys[al] ??= []).push(dy);
      if (Math.max(Math.abs(dx), Math.abs(dy)) > worst.d) worst = { d: Math.max(Math.abs(dx), Math.abs(dy)), at: `line ${j + 1}: dx ${f2(dx)} pt, dy ${f2(dy)} pt` };
    });
    if (worst.d > MOVED) find("moved", "svg", worst.at);
  });
  for (const [al, v] of Object.entries(dxs)) report.dx[al] = Math.round(median(v) * 100) / 100;
  for (const [al, v] of Object.entries(dys)) report.dy[al] = Math.round(median(v) * 100) / 100;
  const mask = dilate(text, W, H, rx, ry);
  let n = 0, area = 0;
  for (let i = 0; i < mask.length; i++) if (!mask[i]) { area++; n += diff[i]!; }
  return { report, outsideText: area ? Math.round((n / area) * 1e4) / 1e4 : 0, outsideArea: Math.round((area / mask.length) * 1e4) / 1e4, marked };
}
