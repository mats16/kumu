// 手元の描画と Google の画像を比べる（#5）。Google の画像の幅・高さのまま手元を描き、拡大縮小しないで画素を比べる。
// 形（要素の位置と大きさ）は presentations.get と手元の JSON を pt で比べる。許容値はどちらもページの幅・高さに対する割合。
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { KumuError } from "@kumu/core/errors";
import { checkFonts, fontMetrics, imagePixels, pixelsToWebp, rasterPixels, sizeSvg, SIZES, type FontFile, type Pixels, type Size } from "@kumu/slides-render/raster";
import type { SceneDeck } from "@kumu/core/scene";
import { renderScenePageToSvg, type ResolveImage, type TextFrame } from "@kumu/slides-render/scene-svg";
import type { Presentation } from "./google/decode.ts";
import { pt } from "./geometry.ts";
import { boxes, matchBoxes, type Box } from "./geometry.ts";
import { defaultGoogleClient, DRIVE, SLIDES, type GoogleClient } from "@kumu/google";
import { thumbnails, type Thumb } from "./google/thumbs.ts";

// biome-ignore lint: presentations.get の JSON は形がゆるい
type Obj = Record<string, any>;
export type Reference = {
  /** Google の画像（PNG か WebP）。page は 1 から */
  images: { page: number; data: Uint8Array }[];
  /** Google の presentations.get（pageSize と slides）。なければ形を比べない */
  presentation?: Presentation;
};
/** 形の差。cause は直す場所: google は Google の挙動への合わせ込み、engine は共通の engine（行・表の高さの見積もり、はみ出し） */
export type Finding = { cause: "google" | "engine"; kind: "google-only" | "local-only" | "moved" | "off-page"; id: string; what: string };
export type PageReport = {
  page: number;
  width: number;
  height: number;
  /** 違う画素の割合（許容値の距離の中に同じ色がない画素）。local は手元の SVG、browser は headless ブラウザーが描いた同じ SVG */
  pixels: { local: number; browser?: number; outsideText?: number; outsideArea?: number };
  structure: Finding[];
  /** 行の比較（text を渡したとき）。pixels の outsideText は文字の印を除いた違う画素の割合、outsideArea は比べた面積のページに対する割合 */
  text?: TextReport;
  /** ブラウザーが描いた行の幅と、engine が決めた行の幅の差がいちばん大きい行（pt）。browser を渡したとき */
  drift?: { pt: number; text: string };
  /** 並べた画像（Google・手元・ブラウザー・差）。out を渡したとき */
  image?: string;
};

export const TOLERANCE = 0.0025; // ページの幅・高さの 0.25%（960 pt で 2.4 pt、medium の 800 px で 2 px）
const CLOSE = 24; // 色の差がどれも 24 以下なら同じ色（JPEG の揺れと縁のぼかし）

// 形を比べるのに要るものだけ（画像は contentUrl を消して、画像だと分かる空の image を残す）
const EL = "objectId,size,transform,table(tableRows(rowHeight,tableRowProperties),tableColumns),shape(shapeType,placeholder),line(lineCategory),image(contentUrl)";
// shortcut: 入れ子のグループは 4 段まで読む（それより深いと手元だけにある要素になる）。深いグループを組むようになったら段を足す
const REF_FIELDS = `pageSize,slides(objectId,pageElements(${[1, 2, 3, 4].reduce((f) => `${EL},elementGroup(children(${f}))`, EL)}))`;
const pad = (n: number, total: number) => String(n).padStart(String(Math.max(total, 10)).length, "0");

/** Google のデッキの画像（PNG のまま）と presentations.get を取る。out を渡すと p-NN.png と presentation.json に書き、あとで readReference で読める。
 * out に同じリビジョン・同じ大きさで取った画像があれば、画像を取り直さない（手元の SVG を直して比べ直すあいだ、Google のデッキは変わらない） */
// shortcut: 同じ保存先への同時取得は扱わない。並行して取得する用途ができたら保存先単位で排他する
export async function googleReference(pid: string, o: { size?: Size; pages?: number[]; out?: string; client?: GoogleClient } = {}): Promise<Reference> {
  const client = o.client ?? defaultGoogleClient;
  const size = o.size ?? "medium";
  const url = `${SLIDES}/${pid}?fields=presentationId,revisionId,${REF_FIELDS}`;
  let p = await client.request("GET", url);
  const version = async (): Promise<string> => {
    const v = (await client.request("GET", `${DRIVE}/files/${pid}?fields=version&supportsAllDrives=true`)).version;
    if (!v) throw new KumuError("Google のデッキの版を確認できないため、画像を保存せずに止めた");
    return v;
  };
  // 閲覧者には Slides の revisionId が返らないので、Drive の版で形と画像を挟む
  const driveVersion = p.revisionId ? undefined : await version();
  if (driveVersion) p = await client.request("GET", url);
  const walk = (v: unknown): void => { // 画像の一時 URL は 30 分で切れ、知っていれば誰でも開ける（残さない）
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (k === "contentUrl" ? delete (v as Obj)[k] : walk(x));
  };
  walk(p);
  p.presentationId = pid;
  p.thumbnailSize = size;
  p.referenceVersion = driveVersion;
  const n = p.slides?.length ?? 0, file = (page: number) => join(o.out!, `p-${pad(page, n)}.png`);
  const pages = o.pages ?? Array.from({ length: n }, (_, i) => i + 1);
  const bad = pages.filter((page) => !Number.isInteger(page) || page < 1 || page > n);
  if (bad.length) throw new KumuError(`ページ ${bad.join(", ")} はない（${n} ページ）`);
  let same = false;
  if (o.out !== undefined && existsSync(join(o.out, "presentation.json"))) {
    const old = JSON.parse(readFileSync(join(o.out, "presentation.json"), "utf8"));
    const unchanged = driveVersion ? old.referenceVersion === driveVersion : !!p.revisionId && old.revisionId === p.revisionId;
    same = unchanged && old.presentationId === pid && old.thumbnailSize === size;
    if (same && pages.every((g) => existsSync(file(g)))) return readReference(o.out, pages);
  }
  const missing = same ? pages.filter((page) => !existsSync(file(page))) : pages;
  const got = (await thumbnails(pid, { size, pages: missing, lossless: true, client })) as Thumb[];
  const downloaded = new Map(got.map((t) => [t.page, new Uint8Array(Buffer.from(t.data, "base64"))]));
  const images = pages.map((page) => ({ page, data: downloaded.get(page) ?? new Uint8Array(readFileSync(file(page))) }));
  const after = driveVersion ? await version() : (await client.request("GET", `${SLIDES}/${pid}?fields=revisionId`)).revisionId;
  if ((driveVersion ?? p.revisionId) !== after) throw new KumuError("画像を取る間に Google のデッキが変わったため、保存せずに止めた。もう一度比べる");
  if (o.out !== undefined) {
    mkdirSync(o.out, { recursive: true });
    // 書きかけを有効なキャッシュにせず、別のリビジョンの未取得ページを残さない
    rmSync(join(o.out, "presentation.json"), { force: true });
    if (!same) for (const f of readdirSync(o.out)) if (/^p-\d+\.(png|webp)$/.test(f)) rmSync(join(o.out, f));
    for (const g of images) writeFileSync(file(g.page), g.data);
    writeFileSync(join(o.out, "presentation.json"), JSON.stringify(p));
  }
  return { images, presentation: p };
}

/** 保存した Google の画像（p-NN.png・p-NN.webp。thumbnails --out の形）と、あれば presentation.json を読む。Google を呼ばない */
export function readReference(dir: string, pages?: number[]): Reference {
  const files = new Map<number, string>();
  for (const f of readdirSync(dir)) {
    const m = /^p-(\d+)\.(png|webp)$/.exec(f);
    if (m && (!pages || pages.includes(Number(m[1])))) {
      const page = Number(m[1]);
      if (!files.has(page) || m[2] === "png") files.set(page, f);
    }
  }
  const missing = pages?.filter((page) => !files.has(page)) ?? [];
  if (missing.length) throw new KumuError(`${dir} にページ ${missing.join(", ")} の Google の画像がない`);
  const images = [...files].sort(([a], [b]) => a - b).map(([page, f]) => ({ page, data: new Uint8Array(readFileSync(join(dir, f))) }));
  if (!images.length) throw new KumuError(`${dir} に Google の画像（p-NN.png か p-NN.webp）がない`);
  const f = join(dir, "presentation.json");
  return { images, presentation: existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : undefined };
}

// ---- 形 ----
const f1 = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`;

/** Google と手元の 1 ページの形の差。tol はページの幅・高さに対する割合 */
export function structureDiff(google: Obj, local: Obj, page: [number, number], tol = TOLERANCE): Finding[] {
  const [W, H] = page, tx = W * tol, ty = H * tol;
  const g = boxes(google), l = boxes(local), out: Finding[] = [];
  matchBoxes(g, l, tx, ty);
  const off = (b: Box) => b.x < -tx || b.y < -ty || b.x + b.w > W + tx || b.y + b.h > H + ty;
  for (const [id, b] of g) {
    const a = l.get(id);
    if (!a) {
      // ページ番号の枠など、レイアウトから受け継ぐ枠は Google だけが作る（local.ts は作らない）
      out.push({ cause: "google", kind: "google-only", id, what: `Google だけにある ${b.kind}` });
      continue;
    }
    const d = [b.x - a.x, b.y - a.y, b.w - a.w, b.h - a.h];
    if (Math.abs(d[0]!) > tx || Math.abs(d[2]!) > tx || Math.abs(d[1]!) > ty || Math.abs(d[3]!) > ty) {
      const what = ["x", "y", "w", "h"].flatMap((k, i) => (Math.abs(d[i]!) > (i % 2 ? ty : tx) ? [`${k} ${f1(d[i]!)}pt`] : [])).join("、");
      // 表の高さは engine の行の見積もり、線は Google が接続先に合わせて引き直す位置
      out.push({ cause: b.kind === "table" ? "engine" : "google", kind: "moved", id, what: `${b.kind} の ${what}` });
    }
  }
  for (const [id, a] of l) if (!g.has(id)) out.push({ cause: "google", kind: "local-only", id, what: `手元だけにある ${a.kind}` });
  // 両方が同じように崩れても差には出ないので、はみ出しは出力ごとに見る
  for (const id of new Set([...g.keys(), ...l.keys()])) {
    const b = g.get(id), a = l.get(id), where = [b && off(b) && "Google", a && off(a) && "手元"].filter(Boolean);
    if (where.length) out.push({ cause: "engine", kind: "off-page", id, what: `${(b ?? a)!.kind} がページからはみ出す（${where.join("・")}）` });
  }
  return out;
}

// ---- 画素 ----
const close = (p: Uint8Array, i: number, q: Uint8Array, j: number) =>
  Math.abs(p[i]! - q[j]!) <= CLOSE && Math.abs(p[i + 1]! - q[j + 1]!) <= CLOSE && Math.abs(p[i + 2]! - q[j + 2]!) <= CLOSE;

/** a と b の違う画素の印。どちらの画素も、相手の rx × ry の近さに同じ色があれば同じとみなす（縁の 1 画素のずれを数えない） */
export function mismatch(a: Pixels, b: Pixels, rx: number, ry: number): Uint8Array {
  const { width: w, height: h } = a, A = a.rgba, B = b.rgba, mask = new Uint8Array(w * h);
  const near = (P: Uint8Array, Q: Uint8Array, x: number, y: number) => {
    for (let yy = Math.max(0, y - ry); yy <= Math.min(h - 1, y + ry); yy++)
      for (let xx = Math.max(0, x - rx); xx <= Math.min(w - 1, x + rx); xx++) if (close(P, (y * w + x) * 4, Q, (yy * w + xx) * 4)) return true;
    return false;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (!close(A, i, B, i) && (!near(A, B, x, y) || !near(B, A, x, y))) mask[y * w + x] = 1;
    }
  return mask;
}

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
  if (p.width !== w || p.height !== h) throw new KumuError(`ブラウザーの画像の大きさが違う（${p.width}×${p.height}、${w}×${h} のはず）`);
  return p;
}

/** headless の Chrome で SVG の行（data-kumu-w のある text）の幅を測り、engine の幅との差がいちばん大きい行を返す */
async function browserDrift(chrome: string, dir: string, svg: string): Promise<{ pt: number; text: string }> {
  const html = join(dir, "drift.html");
  const js = `document.fonts.ready.then(()=>{const r=[...document.querySelectorAll("text[data-kumu-w]")].map(t=>[t.textContent,t.getComputedTextLength()-Number(t.dataset.kumuW)]);const p=document.createElement("pre");p.id="kumu-drift";p.textContent=JSON.stringify(r);document.body.append(p)})`;
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="fonts.css"><style>svg{text-spacing-trim:space-all}</style>${svg}<script>${js}</script>`);
  const { stdout } = await promisify(execFile)(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`, "--virtual-time-budget=5000", "--dump-dom", pathToFileURL(html).href], { timeout: 60_000, maxBuffer: 64 << 20 });
  const m = /<pre id="kumu-drift">([^<]*)<\/pre>/.exec(stdout);
  if (!m) throw new KumuError("ブラウザーで行の幅を測れなかった");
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
  if (bad.length) throw new KumuError(`ページ ${bad.map((r) => r.page).join(", ")} は手元のデッキにない（${n} ページ）`);
  const gs = ref.presentation?.slides;
  if (gs && gs.length !== n) throw new KumuError(`ページの数が違う（Google ${gs.length}、手元 ${n}）。同じ deck.json で組んだデッキと比べる`);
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
      const rep: PageReport = { page: r.page, width: g.width, height: g.height, pixels: { local: ratio(mask) },
        structure: gs ? structureDiff(gs[r.page - 1]!, deck.slides![r.page - 1]!, page, tol) : [] };
      let marked: Rect[] = [];
      if (o.text) {
        // small・medium は字が数画素で行に分けられず、medium は Google の縮小のシャープ化で墨が太る
        if (g.width < SIZES.large[0]) throw new KumuError(`行の比較（--text）は large（幅 ${SIZES.large[0]} px）の画像で測る。ページ ${r.page} は幅 ${g.width} px`);
        const bare = await rasterPixels(bareSvg(svgs[k]!), { size, fonts: o.fonts });
        const t = textLines(g, local, bare, frames[k]!, [g.width / vw, g.height / vh], mask, tol);
        Object.assign(rep.pixels, { outsideText: t.outsideText, outsideArea: t.outsideArea });
        rep.text = t.report;
        marked = t.marked;
      }
      if (o.browser) {
        const b = await browserPixels(o.browser, dir, svgs[k]!, size);
        rep.pixels.browser = ratio(mismatch(g, b, rx, ry));
        rep.drift = await browserDrift(o.browser, dir, svgs[k]!);
        shots.push(b);
      }
      if (o.out !== undefined) {
        rep.image = join(o.out, `compare-p-${pad(r.page, n)}.webp`);
        writeFileSync(rep.image, await pixelsToWebp(sideBySide(g, shots, mask, marked)));
      }
      out.push(rep);
    }
    return out;
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 行（--text。docs/compare-text-lines.md） ----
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
type Rect = [number, number, number, number]; // x0, y0, x1, y1（画素。x1・y1 は含まない）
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
      if (near(x, y, 1).some((j) => close(A, i, B, j))) continue;
      const edge = near(x, y, 2).filter((j, k, all) => all.slice(0, k).every((q) => !close(B, j, B, q)));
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
    if (d === 0) { if (Math.abs(e) > CLOSE) return false; continue; }
    const a = (e - CLOSE) / d, b = (e + CLOSE) / d;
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
  cores.forEach((c, i) => cores.forEach((d, j) => { if (i !== j && overlaps(c, d)) bad.set(i, "枠が重なる"); }));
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
    if (core[0] >= core[2] || core[1] >= core[3]) return give("文字がページ外にある");
    if (bad.has(i)) return give(bad.get(i)!);
    // 規則で字を取りこぼさないかを、手元の本当の字（下地と同じ座標で違う画素）で確かめる。下地は Google でも同じはず
    let truth = 0, inked = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const j = y * W + x; if (!close(L, j * 4, B, j * 4)) { truth++; if (lInk[j]) inked++; } }
    if (!truth || inked < 0.9 * truth) return give("下地と字を分けられない");
    const colors = f.colors.map(rgb);
    const lu = unlined((j) => lInk[j]! > 0, W, region, font, lineH[i]!), gu = unlined((j) => gInk[j]! > 0, W, region, font, lineH[i]!);
    const lc = candidates(local, bare, lu.keep, region, colors, lineH[i]!, font), gc = candidates(g, bare, gu.keep, region, colors, lineH[i]!, font);
    // わざと外す飾り（下線・取り消し線）は分母からも外す
    const real = (j: number) => !close(L, j * 4, B, j * 4), kept = unlined(real, W, region, font, lineH[i]!).keep;
    let deco = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (real(y * W + x) && !kept(y * W + x)) deco++;
    deco += blobs(kept, W, region).filter((px) => straight(extent(px, W), font)).reduce((s, px) => s + px.length, 0);
    if (lc.reduce((s, px) => s + px.length, 0) < 0.9 * (truth - deco)) return give("字と図形を分けられない");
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
    })) return give("手元の行と墨の分割が合わない");
    if ([...gb, ...lb].some((b) => b.y1 - b.y0 > 1.5 * font)) return give("行の帯を分けられない（行の重なりか、字でない墨がある）");
    if ([...gb, ...lb].some((b) => b.x0 <= x0 || b.x1 >= x1 || b.y0 <= y0 || b.y1 >= y1))
      return find("range", "engine", `探す領域（x ${Math.round(x0 / kx)}〜${Math.round(x1 / kx)} pt・y ${Math.round(y0 / ky)}〜${Math.round(y1 / ky)} pt）の端に行がかかる`);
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
        return find("range", "engine", `探す領域（${Math.round(y0 / ky)}〜${Math.round(y1 / ky)} pt）の外まで Google の行が伸びた疑い（墨の量 ${m.toFixed(2)} 倍）`);
      return give(`墨の量が ${m.toFixed(2)} 倍（字の色が違うか、字でないものを拾った）`);
    }
    const sNote = !uniform ? "。字の比は不明" : one ? "" : `。字は ${s.toFixed(2)} 倍の疑い`, mNote = `墨の量 ${m.toFixed(2)} 倍`;
    if (gb.length !== lb.length) return find("wrap", "engine", `Google ${gb.length} 行、手元 ${lb.length} 行${sNote}（${mNote}）`);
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
        ? find("wrap?", "engine", off.map((j) => `${j + 1} 行目 ${f1(dw[j]!)} pt`).join("、"))
        : find("width", "engine", `${off[0]! + 1} 行目の幅 ${f1(dw[off[0]!]!)} pt${sNote}`);
    }
    // 1 行の高さだけでは字の形の差と見分けにくいので、1 行の枠は幅の比も合うときだけ（幅の 1.5 画素の分解能まで）
    if (!one && (gb.length > 1 || Math.abs(wr - s) <= Math.max(0.03, 1.5 / (lb[0]!.x1 - lb[0]!.x0)))) {
      const pitch = gb.length > 1 ? median(gb.slice(1).map((b, j) => (b.cy - gb[j]!.cy) / (lb[j + 1]!.cy - lb[j]!.cy))) : NaN;
      find("shrink?", "google", `字 ${s.toFixed(2)} 倍${Number.isNaN(pitch) ? "" : `、行の間隔 ${pitch.toFixed(2)} 倍`}、${mNote}`);
    }
    // 位置は字の比が 1 の枠だけで見る（縮めた字は行の間隔も変わり、2 行目からの位置は比べられない）
    if (!one) return;
    let worst = { d: 0, at: "" };
    gb.forEach((b, j) => {
      const a = lb[j]!, al = line(a.cy).align, dx = (b.cx - a.cx) / kx, dy = (b.cy - a.cy) / ky;
      (dxs[al] ??= []).push(dx);
      (dys[al] ??= []).push(dy);
      if (Math.max(Math.abs(dx), Math.abs(dy)) > worst.d) worst = { d: Math.max(Math.abs(dx), Math.abs(dy)), at: `${j + 1} 行目 dx ${f2(dx)} pt・dy ${f2(dy)} pt` };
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
