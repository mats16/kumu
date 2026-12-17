// SceneDeck を 1 つの index.html にする（JSON、renderer と viewer の JS、書体、画像を埋め込む）。file:// で開いても、外のファイルもネットも読まない。
// スクリプトとスタイルはハッシュで CSP に載せるので、'unsafe-inline' なしで動く。
import { canvasGraphics, type CanvasScene, type CanvasGraphic } from "@kumu/core/canvas";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { iconsCacheDir, writeFileAtomic } from "@kumu/core/home";
import { extname, join } from "node:path";
import { crc32 } from "node:zlib";
import { Faces, resolveTextLayout, type SceneDeck, type SceneDiagnostic, type SceneNode, type SceneSuppressedDiagnostic } from "@kumu/core/scene";
import { sfntTables, subsetTables, toWoff2 } from "@kumu/core/subset";
import type { VirtualFS } from "@kumu/core/fs";
import { iconify } from "@kumu/core/icons";
import { fetchFonts, fontMetrics, type FontFile } from "./raster.ts";
import { esc, type ResolveImage } from "./svg.ts";
import { VIEWER_CSS, VIEWER_JS } from "./viewer.gen.ts";
import { pageFontNeeds } from "./page-fonts.ts";
import { canvasFontNeeds } from "./canvas-graphics.ts";
import type { CanvasInput, ViewerInput } from "./viewer-input.ts";

const SUBSET = /^Noto (Sans|Serif)( |$)/;
const sha = (s: string): string => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;

/** 描画に使う画像参照（ローカルファイル・URL）および Iconify URL を収集する。 */
function sceneImages(scene: SceneDeck | CanvasScene): { refs: Set<string>; icons: Set<string> } {
  const out = new Set<string>(), icons = new Set<string>();
  const walk = (node: SceneNode | CanvasGraphic): void => {
    if (node.kind === "image") out.add(node.ref);
    else if (node.kind === "icon") {
      const url = iconify(node.name, node.color.hex);
      out.add(url);
      icons.add(url);
    }
    else if (node.kind === "group") for (const c of node.children) walk(c);
  };
  if ("pages" in scene) {
    for (const p of scene.pages) {
      for (const n of p.backgroundNodes ?? []) walk(n);
      for (const n of p.nodes) walk(n);
      for (const n of p.overlayNodes ?? []) walk(n);
    }
  } else for (const n of canvasGraphics(scene)) walk(n);
  return { refs: out, icons };
}

export function sceneImageRefs(scene: SceneDeck | CanvasScene): Set<string> {
  return sceneImages(scene).refs;
}

/** 描く画像の参照 → data: URL か https: URL（解けない画像と、ほかの scheme は入れない）。 */
function embeddedImages(refs: Iterable<string>, resolveImage?: ResolveImage): Record<string, string> {
  const images: Record<string, string> = {};
  for (const ref of refs) {
    const u = resolveImage?.(ref);
    if (u && /^(data:image\/|https?:\/\/)/i.test(u)) images[ref] = u;
  }
  return images;
}

/** viewer に渡す JSON（kumu html の #kumu-data と、kumu live が送るものと同じ形）。webFonts を省くと書体を埋め込む前提の false にする */
export function viewerInput(deck: SceneDeck, o: { htmlPages?: ViewerInput["htmlPages"]; resolveImage?: ResolveImage; diagnostics?: SceneDiagnostic[]; suppressed?: SceneSuppressedDiagnostic[]; webFonts?: boolean } = {}): ViewerInput {
  return { deck, ...(o.htmlPages ? {htmlPages:o.htmlPages} : {images: embeddedImages(sceneImageRefs(deck), o.resolveImage)}), diagnostics: o.diagnostics ?? [], ...(o.suppressed?.length ? { suppressed: o.suppressed } : {}), webFonts: o.webFonts ?? false };
}

/** Canvas の viewer に渡す JSON。画像の収集はスライドと共有する */
export function canvasInput(canvas: CanvasScene, o: { resolveImage?: ResolveImage; revision?: string } = {}): CanvasInput {
  return { canvas, images: embeddedImages(sceneImageRefs(canvas), o.resolveImage), ...(o.revision ? { revision: o.revision } : {}) };
}

const BASE_CSS = "html,body{margin:0;height:100%}#kumu-root{height:100%}" + VIEWER_CSS;

function htmlPage(input: ViewerInput | CanvasInput, css: string, title: string): string {
  const web = "canvas" in input || input.webFonts === true;
  const origins = new Set(Object.values(input.images ?? {}).filter((u) => /^https?:/i.test(u)).map((u) => new URL(u).origin));
  const js = VIEWER_JS.replace(/<\/script/gi, "<\\/script");
  const data = JSON.stringify(input).replace(/</g, "\\u003c");
  // Canvas の画像出力は、読み込んだ Web フォントを fetch して画像に入れる。
  const csp = [`default-src 'none'`, `script-src ${sha(js)}`, web ? `style-src ${sha(css)} https://fonts.googleapis.com` : `style-src ${sha(css)}`, web ? "font-src https://fonts.gstatic.com" : "font-src data:", ...(web ? ["connect-src https://fonts.gstatic.com"] : []), `img-src data: ${[...origins].join(" ")}`.trim()].join("; ");
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, "&quot;")}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>${css}</style></head>
<body><div id="kumu-root"></div>
<script type="application/json" id="kumu-data">${data}</script>
<script>${js}</script>
</body></html>
`;
}

// 台帳の候補には、配布する資料に使わなかった主張や出典名も含まれる。
function exportDiagnostic<T extends SceneDiagnostic>(d: T): T {
  if (d.rule === "ref/no-facts") return { ...d, message: "Numbers found without linked facts. Run kumu lint on the source for details." };
  if (d.rule === "ref/unbacked-number") return { ...d, message: "Numbers missing from linked claims. Run kumu lint on the source for details." };
  return d;
}

/** SceneDeck を 1 ファイルの index.html にする。webFonts は書体を埋め込まず、ビューアーが Google Fonts から読む（オフラインでは代わりの書体になる）。 */
export function toHtml(deck: SceneDeck, opts: { htmlPages?: ViewerInput["htmlPages"]; fonts: FontFile[]; resolveImage?: ResolveImage; title?: string; diagnostics?: SceneDiagnostic[]; suppressed?: SceneSuppressedDiagnostic[]; webFonts?: boolean }): string {
  const input = viewerInput({ ...deck, diagnostics: deck.diagnostics.map(exportDiagnostic) }, {
    ...opts, diagnostics: opts.diagnostics?.map(exportDiagnostic), suppressed: opts.suppressed?.map(exportDiagnostic),
  });
  // 描く字（文字の run・フッター）と箇条書きの印だけを埋め込む（JSON の場所の文字は描かない）
  const used = new Set(["●", ...[...pageFontNeeds(deck).values()].flatMap((cs) => [...cs])]);
  const css = (input.webFonts ? [] : opts.fonts).map((f) => {
    const ts = (SUBSET.test(f.family) && subsetTables(f.data, used)) || sfntTables(f.data);
    const src = Buffer.from(toWoff2(ts)).toString("base64");
    return `@font-face{font-family:'${f.family.replace(/['\\]/g, "")}';font-weight:${f.weight};src:url(data:font/woff2;base64,${src}) format('woff2')}`;
  }).join("") + BASE_CSS;
  return htmlPage(input, css, opts.title ?? deck.title ?? "slides");
}

const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml" };

/** URL 全体のハッシュにして、名前・色・解像度を別々に保存する。 */
export function iconCacheFile(url: string, dir = iconsCacheDir()): string {
  return join(dir, createHash("sha256").update(url).digest("hex") + ".png");
}

// HTTP 応答自体が途中で切れた場合もあるので、原子書き込みだけでなくチャンクの終端と CRC も確かめる。
function completePng(data: Buffer): boolean {
  if (data.length < 33 || !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
  if (data.readUInt32BE(8) !== 13 || data.toString("ascii", 12, 16) !== "IHDR" || !data.readUInt32BE(16) || !data.readUInt32BE(20)) return false;
  let pixels = false;
  for (let at = 8; at + 12 <= data.length;) {
    const n = data.readUInt32BE(at), end = at + 12 + n;
    if (end > data.length || crc32(data.subarray(at + 4, end - 4)) !== data.readUInt32BE(end - 4)) return false;
    const type = data.toString("ascii", at + 4, at + 8);
    if (type === "IDAT" && n > 0) pixels = true;
    if (type === "IEND") return n === 0 && pixels && end === data.length;
    at = end;
  }
  return false;
}

/** SceneDeck が参照するローカル画像と URL（Iconify PNG 含む）を data: URL に解決する。 */
export async function imageResolver(scene: SceneDeck | CanvasScene, fs: Pick<VirtualFS, "readBytes"> = { readBytes: readFileSync }, fetchImage: (url: string, init?: RequestInit) => Promise<Response> = fetch, options: { iconsDir?: string | null; iconsOnly?: boolean } = {}): Promise<ResolveImage> {
  const map = new Map<string, string>();
  const { refs, icons } = sceneImages(scene);
  const dir = options.iconsDir === undefined ? iconsCacheDir() : options.iconsDir;
  await Promise.all([...(options.iconsOnly ? icons : refs)].map(async (ref) => {
    try {
      if (/^https?:\/\//.test(ref)) {
        const file = dir !== null && icons.has(ref) ? iconCacheFile(ref, dir) : undefined;
        if (file) {
          try {
            const data = readFileSync(file);
            if (completePng(data)) {
              map.set(ref, `data:image/png;base64,${data.toString("base64")}`);
              return;
            }
          } catch { /* なければ取得し、書き込めなくても描く */ }
        }
        const r = await fetchImage(ref, { signal: AbortSignal.timeout(10_000) });
        if (r.ok) {
          const data = Buffer.from(await r.arrayBuffer());
          const icon = icons.has(ref);
          if (icon && !completePng(data)) return;
          const mime = icon ? "image/png" : r.headers.get("content-type")?.split(";")[0] ?? "image/png";
          map.set(ref, `data:${mime};base64,${data.toString("base64")}`);
          if (file) {
            try { writeFileAtomic(file, data); } catch { /* キャッシュが書けなくても取得済みの画像で描く */ }
          }
        }
      } else {
        const data = fs.readBytes(ref);
        map.set(ref, `data:${MIME[extname(ref).toLowerCase()] ?? "image/png"};base64,${Buffer.from(data).toString("base64")}`);
      }
    } catch {
      // 取れない画像は描かない（描画時に警告を出す）
    }
  }));
  return (u) => map.get(u) ?? null;
}

/** 選択したページの本文・装飾か、Canvas 全体が使う書体をそろえる。 */
export function sceneFonts(dir: string, scene: SceneDeck | CanvasScene, selection?: number[]): Promise<FontFile[]> {
  const source = "pages" in scene && selection
    ? { ...scene, pages: selection.flatMap((p) => Number.isInteger(p) && p >= 1 && p <= scene.pages.length ? [scene.pages[p - 1]!] : []) }
    : scene;
  const fonts = "pages" in source ? pageFontNeeds(source) : canvasFontNeeds(source);
  const used = [...fonts].filter(([, chars]) => [...chars].some((c) => c.trim()));
  return fetchFonts(dir, [...new Set([scene.font, ...used.map(([key]) => key.slice(0, key.lastIndexOf(":")))])]);
}

/** SceneDeck<"estimated"> の書体をそろえ、resolveTextLayout で行を確定して返す。 */
export async function resolveDeckFonts(dir: string, scene: SceneDeck<"estimated">, selection?: number[]): Promise<{ fonts: FontFile[]; resolved: SceneDeck<"resolved"> }> {
  const fonts = await sceneFonts(dir, scene, selection);
  const resolved = resolveTextLayout(scene, new Faces(fontMetrics(fonts)));
  return { fonts, resolved };
}

/** Canvas を単一 HTML にする。書体はビューアーが Google Fonts から読む（描画の一致を求めないので埋め込まない）。 */
export function toCanvasHtml(canvas: CanvasScene, opts: { resolveImage?: ResolveImage; title?: string } = {}): string {
  return htmlPage(canvasInput(canvas, opts), BASE_CSS, opts.title ?? canvas.title ?? "canvas");
}
