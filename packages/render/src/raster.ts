// SVG を画像（WebP の品質 80）にする。resvg と WebP の符号器は wasm なので、node でも Bun でも native のモジュールなしで動く。
// 書体は渡したファイルだけを使う（OS の書体を読まない）。要る書体がなければ止め、代わりの書体では描かない。
import { writeFileAtomic } from "@kumu/core/home";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { FONT, MONO_DEFAULT } from "@kumu/core/brand";
import { roundHalfEven } from "@kumu/core/py";
import { KumuError } from "@kumu/core/errors";
import { readFont, type Metrics } from "@kumu/core/font";
import type { SceneDeck } from "@kumu/core/scene";
import { renderScenePageToSvg } from "./page-svg.ts";
import { type ResolveIcon, type ResolveImage } from "./svg.ts";
import { RESVG_WASM, WEBP_DEC_WASM, WEBP_WASM } from "./assets.ts";

export type Size = "large" | "medium" | "small";
export const SIZES: Record<Size, [number, number]> = { large: [1600, 900], medium: [800, 450], small: [200, 113] };
/** 長辺を揃え、用紙の縦横比を保つ。Slides の既定の画素数も変えない。 */
export function rasterSize(size: Size, page: { w: number; h: number }): [number, number] {
  if (Math.abs(page.w / page.h - 16 / 9) < 1e-9) return SIZES[size];
  const edge = SIZES[size][0];
  return page.w >= page.h ? [edge, roundHalfEven(edge * page.h / page.w)] : [roundHalfEven(edge * page.w / page.h), edge];
}
export const QUALITY = 80; // AI が目で見る画像は品質 80 に固定する（計画の「決めたこと」）
export type FontFile = { family: string; weight: number; data: Uint8Array };
export type ImageEntry = { page: number; mimeType: "image/webp"; data: string };

/** wasm の段の名前・大きさ・実行環境を例外に付けて投げ直す。元の例外（スタック）は cause に残す。
 * Bun 1.2.20（Linux x86_64）では、新しいプロセスの最初の new Resvg が範囲外アクセスで時々落ちた（#3）。Bun 1.4.5 に上げて消えたかは CI の繰り返しでしか確かめられないので、次に出たときにどの段かを分かるようにする。 */
async function stage<T>(name: string, info: string, fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const env = `${process.versions.bun ? `Bun ${process.versions.bun}` : `Node ${process.versions.node}`}, ${process.platform}-${process.arch}`;
    throw new Error(`Wasm failed during ${name} (${info ? `${info}, ` : ""}${env}): ${(e as Error)?.message ?? e}`, { cause: e });
  }
}

/** SVG を resvg で描き、画素（RGBA）を use に渡す */
async function draw<T>(svg: string, opts: ConstructorParameters<typeof Resvg>[1], use: (px: Uint8Array, width: number, height: number, info: string) => Promise<T>): Promise<T> {
  await codecs();
  const r = await stage("resvg loading", "", () => new Resvg(svg, opts));
  try {
    const img = await stage("resvg rendering", "", () => r.render());
    try {
      const { width, height } = img, px = img.pixels;
      const info = `${width}×${height}, RGBA ${px.length} bytes`;
      if (px.length !== width * height * 4) throw new Error(`Unexpected resvg pixel buffer length (${info})`);
      return await use(px, width, height, info);
    } finally {
      img.free();
    }
  } finally {
    r.free();
  }
}

/** SVG を resvg で描き、WebP にする */
async function svgToWebp(svg: string, opts: ConstructorParameters<typeof Resvg>[1]): Promise<{ data: Uint8Array; width: number; height: number }> {
  const encode = await codecs();
  return draw(svg, opts, async (px, width, height, info) => ({ data: await stage("WebP encoding", info, () => encode(px, width, height)), width, height }));
}

let ready: Promise<(rgba: Uint8Array, w: number, h: number) => Promise<Uint8Array>> | null = null;

/** wasm を 1 度だけ読む */
function codecs(): Promise<(rgba: Uint8Array, w: number, h: number) => Promise<Uint8Array>> {
  ready ??= (async () => {
    await stage("resvg initialization", "", () => initWasm(readFileSync(RESVG_WASM)));
    const webp = await import("@jsquash/webp/encode.js");
    // node では fetch で wasm を読めないので、コンパイルしたモジュールを渡す（jsquash は SIMD のある環境で simd 版を選ぶ。node 16.4 以降と Bun は SIMD がある）
    await stage("WebP initialization", "", () => (webp.init as unknown as (m: WebAssembly.Module) => Promise<unknown>)(new WebAssembly.Module(readFileSync(WEBP_WASM))));
    return async (rgba, w, h) => new Uint8Array(await webp.default({ data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength), width: w, height: h, colorSpace: "srgb" } as ImageData, { quality: QUALITY }));
  })();
  return ready;
}

/** 要る書体（"family:weight"）がすべて fonts にあるかを見る。なければ止める */
export function checkFonts(need: Iterable<string>, fonts: FontFile[]): void {
  const have = new Set(fonts.map((f) => `${f.family}:${f.weight}`));
  const missing = [...need].filter((k) => !have.has(k));
  if (missing.length) throw new KumuError(`Missing font files: ${missing.join(", ")}. Use fetchFonts or provide them in fonts. Font substitution is disabled`);
}

const read = new WeakMap<Uint8Array, Metrics>();
/** 書体のファイルの字幅（scene が行を決める）。同じファイルは 1 度だけ読む */
export const fontMetrics = (fonts: FontFile[]): Metrics[] => fonts.map((f) => {
  if (!read.has(f.data)) read.set(f.data, readFont(f.data, f.family, f.weight));
  return { ...read.get(f.data)!, family: f.family, weight: f.weight };
});

/** 外側の svg の width・height を描く大きさにする（200 × 113 のように 16:9 から少し外れる大きさも、そのまま埋める） */
export const sizeSvg = (svg: string, [w, h]: [number, number]): string => svg.replace(/^<svg([^>]*?) width="[^"]*" height="[^"]*"/, `<svg$1 width="${w}" height="${h}" preserveAspectRatio="none"`);
function sized(svg: string, size: [number, number], fonts: FontFile[]): [string, ConstructorParameters<typeof Resvg>[1]] {
  return [sizeSvg(svg, size), {
    fitTo: { mode: "original" },
    font: { fontBuffers: fonts.map((f) => f.data), defaultFontFamily: fonts[0]?.family ?? FONT, loadSystemFonts: false } as never,
  }];
}

/** SVG を width × height の WebP にする。need を渡すと、先に書体がそろっているかを見る */
export async function rasterize(svg: string, opts: { size?: Size | [number, number]; fonts: FontFile[]; need?: Iterable<string> }): Promise<Uint8Array> {
  if (opts.need) checkFonts(opts.need, opts.fonts);
  const box = /\bviewBox="[^" ]+ [^" ]+ ([\d.]+) ([\d.]+)"/.exec(svg);
  const dimensions = box ? rasterSize(Array.isArray(opts.size) ? "medium" : opts.size ?? "medium", { w: Number(box[1]), h: Number(box[2]) }) : SIZES[Array.isArray(opts.size) ? "medium" : opts.size ?? "medium"];
  return (await svgToWebp(...sized(svg, Array.isArray(opts.size) ? opts.size : dimensions, opts.fonts))).data;
}

export type Pixels = { width: number; height: number; rgba: Uint8Array };

/** SVG を width × height の画素（RGBA）にする（compare が Google の画像と同じ大きさで比べる） */
export async function rasterPixels(svg: string, opts: { size: [number, number]; fonts: FontFile[] }): Promise<Pixels> {
  return draw(...sized(svg, opts.size, opts.fonts), async (px, width, height) => ({ width, height, rgba: px.slice() }));
}

/** 画素を WebP の品質 80 にする（compare が並べた画像） */
export async function pixelsToWebp(p: Pixels): Promise<Uint8Array> {
  return (await codecs())(p.rgba, p.width, p.height);
}

/** PNG か WebP（Google の画像）を、拡大縮小せずに画素にする。PNG は resvg でほどく */
export async function imagePixels(data: Uint8Array): Promise<Pixels> {
  const head = new TextDecoder("latin1").decode(data.slice(0, 16));
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return webpPixels(data);
  if (data.length < 24 || head.slice(1, 4) !== "PNG") throw new KumuError("Expected a PNG or WebP image");
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const w = v.getUint32(16), h = v.getUint32(20);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><image width="${w}" height="${h}" href="data:image/png;base64,${Buffer.from(data).toString("base64")}"/></svg>`;
  return draw(svg, { fitTo: { mode: "original" }, font: { loadSystemFonts: false } as never }, async (px, width, height) => ({ width, height, rgba: px.slice() }));
}

let webpDecode: Promise<(data: Uint8Array) => Promise<ImageData>> | null = null;

/** WebP を画素にする（保存した Google の画像を読む） */
async function webpPixels(data: Uint8Array): Promise<Pixels> {
  webpDecode ??= (async () => {
    const m = await import("@jsquash/webp/decode.js");
    await stage("WebP decoder initialization", "", () => (m.init as unknown as (w: WebAssembly.Module) => Promise<unknown>)(new WebAssembly.Module(readFileSync(WEBP_DEC_WASM))));
    return (d: Uint8Array) => m.default(d.slice().buffer);
  })();
  const decode = await webpDecode;
  const img = await stage("WebP decoding", `${data.length} bytes`, () => decode(data));
  return { width: img.width, height: img.height, rgba: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
}

/** Google に運ぶ SVG を PNG にする。画像用の既存 wasm を使い、外部プログラムを呼ばない。 */
export async function svgToPng(svg: string, fonts: FontFile[] = [], width = 1600): Promise<Uint8Array> {
  await codecs();
  const r = await stage("resvg loading", "", () => new Resvg(svg, { fitTo: { mode: "width", value: width }, font: { loadSystemFonts: false, fontBuffers: fonts.map((f) => f.data) } as never }));
  try {
    const img = await stage("resvg rendering", "", () => r.render());
    try { return img.asPng(); } finally { img.free(); }
  } finally { r.free(); }
}

/** 描くページの SVG と、そのページが使う書体（"family:weight"）。描く前に、すべてのページの書体を見る */
function pageSvgs(deck: SceneDeck, opts: { pages?: number[]; fonts: FontFile[]; resolveImage?: ResolveImage; resolveIcon?: ResolveIcon; warnings?: string[] }): { n: number; pages: number[]; svgs: string[]; used: Set<string>[] } {
  const n = deck.pages.length;
  const pages = opts.pages ?? Array.from({ length: n }, (_, i) => i + 1);
  const bad = pages.filter((p) => !Number.isInteger(p) || p < 1 || p > n);
  if (bad.length) throw new KumuError(`Page number out of range: ${bad.join(", ")} (page count: ${n})`);
  const used = pages.map(() => new Set<string>());
  const metrics = fontMetrics(opts.fonts);
  const svgs = pages.map((p, i) => {
    const svg = renderScenePageToSvg(deck, p - 1, { resolveImage: opts.resolveImage, resolveIcon: opts.resolveIcon, warnings: opts.warnings, fonts: used[i], metrics });
    checkFonts(used[i]!, opts.fonts);
    return svg;
  });
  return { n, pages, svgs, used };
}

const pageFile = (n: number, p: number): string => `p-${String(p).padStart(String(Math.max(n, 10)).length, "0")}.webp`;

/** デッキのページを画像にする。out を渡すとファイル（p-01.webp …）に書いてパスを返し、なければ base64 の並びを返す */
export async function renderImages(deck: SceneDeck, opts: { size?: Size; pages?: number[]; fonts: FontFile[]; resolveImage?: ResolveImage; resolveIcon?: ResolveIcon; out: string; warnings?: string[] }): Promise<string[]>;
export async function renderImages(deck: SceneDeck, opts: { size?: Size; pages?: number[]; fonts: FontFile[]; resolveImage?: ResolveImage; resolveIcon?: ResolveIcon; out?: undefined; warnings?: string[] }): Promise<ImageEntry[]>;
export async function renderImages(deck: SceneDeck, opts: { size?: Size; pages?: number[]; fonts: FontFile[]; resolveImage?: ResolveImage; resolveIcon?: ResolveIcon; out?: string; warnings?: string[] }): Promise<string[] | ImageEntry[]> {
  const { n, pages, svgs } = pageSvgs(deck, opts);
  const imgs: Uint8Array[] = [];
  for (const svg of svgs) imgs.push(await rasterize(svg, { size: opts.size, fonts: opts.fonts }));
  if (opts.out === undefined) return imgs.map((d, i) => ({ page: pages[i]!, mimeType: "image/webp" as const, data: Buffer.from(d).toString("base64") }));
  mkdirSync(opts.out, { recursive: true });
  return imgs.map((d, i) => {
    const f = join(opts.out!, pageFile(n, pages[i]!));
    writeFileSync(f, d);
    return f;
  });
}

/** render --changed が out に残す印。画像のファイル名 → 描いたものの鍵と、書いた画像のハッシュ */
export const RENDER_MARK = ".kumu-render.json";
type Mark = Record<string, { key: string; image: string }>;
const sha = (...parts: (string | Uint8Array)[]): string => {
  const h = createHash("sha256");
  for (const x of parts) h.update(x).update("\0");
  return h.digest("hex");
};
const fontHash = new WeakMap<Uint8Array, string>();

function readMark(file: string): Mark {
  try {
    const m = JSON.parse(readFileSync(file, "utf8"));
    // 名前は p-NN.webp だけ（印を書き換えられても、out の外のファイルを消さない）
    if (m && typeof m.pages === "object" && Object.entries(m.pages).every(([k, v]: [string, any]) => /^p-\d+\.webp$/.test(k) && typeof v?.key === "string" && typeof v?.image === "string")) return m.pages;
  } catch {
    // 印がない・読めないときは全ページを描く
  }
  return {};
}

/** 前に out に描いたときから変わったページだけを描く。鍵は、描く SVG（画像は data URL で中に入る）・大きさ・kumu の版・ページが使う書体のファイル。
 * all なら全ページを描き、余った画像も消さない（--changed なしの render が印だけを残し、次の --changed が使えるようにする）。
 * 番号がずれたページは描き直す（中身が同じでも、新しい名前を rendered に載せる）。ページが減って余った画像は、印にあり、kumu が書いたままのものだけを消す */
export async function renderChanged(deck: SceneDeck, opts: { size?: Size; pages?: number[]; fonts: FontFile[]; resolveImage?: ResolveImage; resolveIcon?: ResolveIcon; out: string; warnings?: string[]; version: string; all?: boolean }): Promise<{ rendered: string[]; unchanged: string[]; removed: string[] }> {
  const { n, pages, svgs, used } = pageSvgs(deck, opts);
  const markFile = join(opts.out, RENDER_MARK), mark = readMark(markFile);
  const imageHash = (f: string): string | null => (existsSync(f) ? sha(readFileSync(f)) : null);
  const byName = new Map(opts.fonts.map((f) => [`${f.family}:${f.weight}`, f.data]));
  const rendered: string[] = [], unchanged: string[] = [], removed: string[] = [];
  mkdirSync(opts.out, { recursive: true });
  for (const [i, p] of pages.entries()) {
    const fonts = [...used[i]!].sort().map((k) => {
      const d = byName.get(k)!;
      if (!fontHash.has(d)) fontHash.set(d, sha(d));
      return `${k}=${fontHash.get(d)}`;
    });
    const key = sha(opts.version, opts.size ?? "medium", svgs[i]!.replace(/ data-kumu-(?:id|range)="[^"]*"/g, ""), ...fonts); // ID や他ページの編集でずれた原稿の位置は画素に影響しない
    const name = pageFile(n, p), f = join(opts.out, name), prev = mark[name];
    if (!opts.all && prev?.key === key && imageHash(f) === prev.image) {
      unchanged.push(f);
      continue;
    }
    const d = await rasterize(svgs[i]!, { size: opts.size, fonts: opts.fonts });
    writeFileSync(f, d);
    mark[name] = { key, image: sha(d) };
    rendered.push(f);
  }
  const names = new Set(Array.from({ length: n }, (_, i) => pageFile(n, i + 1)));
  for (const [name, m] of Object.entries(mark)) {
    if (names.has(name) || opts.all) continue;
    const p = Number(name.slice(2, -5));
    if (p >= 1 && p <= n && !pages.includes(p)) continue; // 桁数が変わっても、選ばなかったページは新しい名前で描くまで残す
    const f = join(opts.out, name);
    if (imageHash(f) === m.image) {
      rmSync(f);
      removed.push(f);
    }
    delete mark[name]; // 利用者が書き換えた画像は消さず、印からだけ外す
  }
  writeFileSync(markFile, JSON.stringify({ pages: mark }, null, 1));
  return { rendered, unchanged, removed };
}

/** Google Fonts から書体（通常と太字）の TTF を cacheDir に取ってきて読む。取ってあればネットを使わない。取れなければ止める */
export async function fetchFonts(cacheDir: string, families: string[] = [FONT, MONO_DEFAULT], weights: number[] = [400, 700]): Promise<FontFile[]> {
  mkdirSync(cacheDir, { recursive: true });
  const file = (f: string, w: number): string => join(cacheDir, `${f.replace(/[^A-Za-z0-9]/g, "")}-${w}.ttf`);
  const want = families.flatMap((f) => weights.map((w) => [f, w] as const));
  const missing = want.filter(([f, w]) => !existsSync(file(f, w)));
  if (missing.length) {
    const fams = [...new Set(missing.map(([f]) => f))];
    const url = `https://fonts.googleapis.com/css2?${fams.map((f) => `family=${encodeURIComponent(f).replace(/%20/g, "+")}:wght@${weights.join(";")}`).join("&")}`;
    let css: string;
    try {
      const r = await fetch(url); // User-Agent を付けないと、Google Fonts は太さごとの TTF を 1 つずつ返す
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      css = await r.text();
    } catch (e) {
      throw new KumuError(`Could not fetch fonts (${fams.join(", ")}. ${(e as Error).message}). For offline rendering, place ${missing.map(([f, w]) => file(f, w).split(/[\\/]/).pop()).join(", ")} in ${cacheDir}`);
    }
    for (const block of css.match(/@font-face\s*{[^}]*}/g) ?? []) {
      const fam = /font-family:\s*'([^']+)'/.exec(block)?.[1], w = Number(/font-weight:\s*(\d+)/.exec(block)?.[1]), src = /src:\s*url\(([^)]+)\)/.exec(block)?.[1];
      if (!fam || !src || !missing.some(([f, x]) => f === fam && x === w)) continue;
      const r = await fetch(src);
      const buf = new Uint8Array(await r.arrayBuffer());
      const magic = new TextDecoder("latin1").decode(buf.slice(0, 4));
      if (!r.ok || !(magic === "\u0000\u0001\u0000\u0000" || magic === "OTTO" || magic === "true")) throw new KumuError(`Invalid font file (${fam} ${w}: ${src})`);
      writeFileAtomic(file(fam, w), buf);
    }
  }
  return want.map(([f, w]) => {
    if (!existsSync(file(f, w))) throw new KumuError(`Google Fonts has no font ${f} at weight ${w}`);
    return { family: f, weight: w, data: new Uint8Array(readFileSync(file(f, w))) };
  });
}

/** PNG（Google の画像）を WebP の品質 80 にする。PNG は resvg でほどく（同じ大きさで描くので、画素は変わらない）。 */
export async function pngToWebp(png: Uint8Array): Promise<{ data: Uint8Array; width: number; height: number }> {
  if (png.length < 24 || new TextDecoder("latin1").decode(png.slice(1, 4)) !== "PNG") throw new KumuError("Expected a PNG image");
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const w = v.getUint32(16), h = v.getUint32(20);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><image width="${w}" height="${h}" href="data:image/png;base64,${Buffer.from(png).toString("base64")}"/></svg>`;
  return svgToWebp(svg, { fitTo: { mode: "original" }, font: { loadSystemFonts: false } as never });
}
