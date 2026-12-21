// 手元の描画と Google の画像を比べる（#5）。Google の画像の幅・高さのまま手元を描き、拡大縮小しないで画素を比べる。
// 形（要素の位置と大きさ）は presentations.get と手元の JSON を pt で比べる。許容値はどちらもページの幅・高さに対する割合。
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { KumuError } from "@kumu/core/errors";
import { checkFonts, fontMetrics, imagePixels, pixelsToWebp, rasterPixels, sizeSvg, SIZES, type FontFile, type Pixels } from "@kumu/render/raster";
import type { SceneDeck } from "@kumu/core/scene";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { type ResolveImage } from "@kumu/render/svg";
import { type TextFrame } from "@kumu/render/node-svg";
import type { Presentation } from "../presentation/decode.ts";
import { pt } from "../presentation/geometry.ts";
import { mismatch } from "./pixels.ts";
import { padPage, type Reference } from "./reference.ts";
import { structureDiff, TOLERANCE, type Finding } from "./structure.ts";
import { bareSvg, textLines, type Rect, type TextReport } from "./text-lines.ts";

export type PageReport = {
  page: number;
  width: number;
  height: number;
  /** 違う画素の割合（許容値の距離の中に同じ色がない画素）。gslides は Google ↔ resvg、browser は headless Chrome ↔ resvg（同じ SVG） */
  pixels: { gslides: number; browser?: number; outsideText?: number; outsideArea?: number };
  structure: Finding[];
  /** 行の比較（text を渡したとき）。pixels の outsideText は文字の印を除いた違う画素の割合、outsideArea は比べた面積のページに対する割合 */
  text?: TextReport;
  /** ブラウザーが描いた行の幅と、engine が決めた行の幅の差がいちばん大きい行（pt）。browser を渡したとき */
  drift?: { pt: number; text: string };
  /** 並べた画像（Google・手元・ブラウザー・差）。out を渡したとき */
  image?: string;
};

const ratio = (m: Uint8Array) => Math.round((m.reduce((s, v) => s + v, 0) / m.length) * 1e4) / 1e4;

/** Google・手元・ブラウザー・差（Google を薄くして、違う画素を赤。行の差のある枠を青い枠線）を横に並べる */
function sideBySide(g: Pixels, shots: Pixels[], mask: Uint8Array, marked: Rect[] = []): Pixels {
  const { width: w, height: h } = g, GAP = 8, n = shots.length + 2, W = w * n + GAP * (n - 1);
  const rgba = new Uint8Array(W * h * 4).fill(128);
  const diff = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const l = (g.rgba[i * 4]! * 0.3 + g.rgba[i * 4 + 1]! * 0.59 + g.rgba[i * 4 + 2]! * 0.11) / 3 + 170;
    diff.set(mask[i] ? [230, 0, 0, 255] : [l, l, l, 255], i * 4);
  }
  for (const [x0, y0, x1, y1] of marked)
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (y < y0 + 2 || y >= y1 - 2 || x < x0 + 2 || x >= x1 - 2) diff.set([0, 90, 230, 255], (y * w + x) * 4);
  [g.rgba, ...shots.map((s) => s.rgba), diff].forEach((px, k) => {
    for (let y = 0; y < h; y++) rgba.set(px.subarray(y * w * 4, (y + 1) * w * 4), (y * W + k * (w + GAP)) * 4);
  });
  return { width: W, height: h, rgba };
}

/** headless の Chrome で、SVG を w × h のページとして撮る。書体は data: の URL で読ませる（file:// の書体は Chrome が止める） */
async function browserPixels(chrome: string, dir: string, svg: string, [w, h]: [number, number]): Promise<Pixels> {
  const html = join(dir, "page.html"), png = join(dir, "page.png");
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="fonts.css"><style>html,body{margin:0;overflow:hidden}svg{display:block;text-spacing-trim:space-all}</style>${sizeSvg(svg, [w, h])}`);
  rmSync(png, { force: true });
  await promisify(execFile)(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`,
    "--force-device-scale-factor=1", "--virtual-time-budget=5000", `--window-size=${w},${h}`, `--screenshot=${png}`, pathToFileURL(html).href], { timeout: 60_000 });
  const p = await imagePixels(new Uint8Array(readFileSync(png)));
  if (p.width !== w || p.height !== h) throw new KumuError(`Unexpected browser image size: ${p.width}×${p.height} (expected ${w}×${h})`);
  return p;
}

/** headless の Chrome で SVG の行（data-kumu-w のある text）の幅を測り、engine の幅との差がいちばん大きい行を返す */
async function browserDrift(chrome: string, dir: string, svg: string): Promise<{ pt: number; text: string }> {
  const html = join(dir, "drift.html");
  const js = `document.fonts.ready.then(()=>{const r=[...document.querySelectorAll("text[data-kumu-w]")].map(t=>[t.textContent,t.getComputedTextLength()-Number(t.dataset.kumuW)]);const p=document.createElement("pre");p.id="kumu-drift";p.textContent=JSON.stringify(r);document.body.append(p)})`;
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="fonts.css"><style>svg{text-spacing-trim:space-all}</style>${svg}<script>${js}</script>`);
  const { stdout } = await promisify(execFile)(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`, "--virtual-time-budget=5000", "--dump-dom", pathToFileURL(html).href], { timeout: 60_000, maxBuffer: 64 << 20 });
  const m = /<pre id="kumu-drift">([^<]*)<\/pre>/.exec(stdout);
  if (!m) throw new KumuError("Could not measure line widths in the browser");
  const rows: [string, number][] = JSON.parse(m[1]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, "\u00a0").replace(/&amp;/g, "&"));
  const [text, d] = rows.reduce((a, r) => (Math.abs(r[1]) > Math.abs(a[1]) ? r : a), ["", 0] as [string, number]);
  return { pt: Math.round(d * 100) / 100, text };
}

/** 手元のデッキを ref の Google の画像と比べる。画素は出荷する描画（scene の SVG）を画像ごとにその幅・高さで描き、
 * 形の差は Google が持つはずの形（presentation: presentationOf）と比べる。
 * browser に Chrome のパスを渡すと、同じ SVG をブラウザーでも描いて比べる。out を渡すと、並べた画像（compare-p-NN.webp）を書く */
export async function compare({ scene, presentation: deck }: { scene: SceneDeck; presentation: Presentation }, ref: Reference, o: { fonts: FontFile[]; resolveImage?: ResolveImage; tolerance?: number; browser?: string; out?: string; warnings?: string[]; text?: boolean }): Promise<PageReport[]> {
  const n = scene.pages.length, tol = o.tolerance ?? TOLERANCE;
  const bad = ref.images.filter((r) => !Number.isInteger(r.page) || r.page < 1 || r.page > n);
  if (bad.length) throw new KumuError(`Page missing from the local deck: ${bad.map((r) => r.page).join(", ")} (page count: ${n})`);
  const gs = ref.presentation?.slides;
  if (gs && gs.length !== n) throw new KumuError(`Page counts differ (Google: ${gs.length}, local: ${n}). Compare decks built from the same deck.json`);
  const frames: TextFrame[][] = [];
  const svgs = ref.images.map((r) => {
    const fonts = new Set<string>(), fr: TextFrame[] = [];
    const svg = renderScenePageToSvg(scene, r.page - 1, { resolveImage: o.resolveImage, warnings: o.warnings, fonts, metrics: fontMetrics(o.fonts), frames: o.text ? fr : undefined });
    checkFonts(fonts, o.fonts); // 描く前に、すべてのページの書体を見る
    frames.push(fr);
    return svg;
  });
  const { w: vw, h: vh } = scene.pageSize;
  const page: [number, number] = [pt(ref.presentation?.pageSize?.width) || 960, pt(ref.presentation?.pageSize?.height) || 540];
  const dir = o.browser ? mkdtempSync(join(tmpdir(), "kumu-compare-")) : "";
  if (o.browser) writeFileSync(join(dir, "fonts.css"), o.fonts.map((f) => `@font-face{font-family:'${f.family.replace(/['\\]/g, "")}';font-weight:${f.weight};src:url(data:font/ttf;base64,${Buffer.from(f.data).toString("base64")})}`).join(""));
  if (o.out !== undefined) mkdirSync(o.out, { recursive: true });
  try {
    const out: PageReport[] = [];
    for (const [k, r] of ref.images.entries()) {
      const g = await imagePixels(r.data), size: [number, number] = [g.width, g.height];
      const rx = Math.ceil(g.width * tol), ry = Math.ceil(g.height * tol);
      const local = await rasterPixels(svgs[k]!, { size, fonts: o.fonts });
      const mask = mismatch(g, local, rx, ry);
      const shots = [local];
      const rep: PageReport = { page: r.page, width: g.width, height: g.height, pixels: { gslides: ratio(mask) },
        structure: gs ? structureDiff(gs[r.page - 1]!, deck.slides![r.page - 1]!, page, tol) : [] };
      let marked: Rect[] = [];
      if (o.text) {
        // small・medium は字が数画素で行に分けられず、medium は Google の縮小のシャープ化で墨が太る
        if (g.width < SIZES.large[0]) throw new KumuError(`Line comparison (--text) requires large images (${SIZES.large[0]} px wide). Page ${r.page} is ${g.width} px wide`);
        const bare = await rasterPixels(bareSvg(svgs[k]!), { size, fonts: o.fonts });
        const t = textLines(g, local, bare, frames[k]!, [g.width / vw, g.height / vh], mask, tol);
        Object.assign(rep.pixels, { outsideText: t.outsideText, outsideArea: t.outsideArea });
        rep.text = t.report;
        marked = t.marked;
      }
      if (o.browser) {
        const b = await browserPixels(o.browser, dir, svgs[k]!, size);
        rep.pixels.browser = ratio(mismatch(local, b, rx, ry));
        rep.drift = await browserDrift(o.browser, dir, svgs[k]!);
        shots.push(b);
      }
      if (o.out !== undefined) {
        rep.image = join(o.out, `compare-p-${padPage(r.page, n)}.webp`);
        writeFileSync(rep.image, await pixelsToWebp(sideBySide(g, shots, mask, marked)));
      }
      out.push(rep);
    }
    return out;
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}
