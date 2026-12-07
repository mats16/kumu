// SceneDeck を 1 つの index.html にする（JSON、renderer と viewer の JS、書体、画像を埋め込む）。file:// で開いても、外のファイルもネットも読まない。
// スクリプトとスタイルはハッシュで CSP に載せるので、'unsafe-inline' なしで動く。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import type { Metrics } from "@kumu/core/font";
import type { SourceOrigin } from "@kumu/core/origin";
import { Faces, resolveTextLayout, type SceneDeck, type SceneDiagnostic, type SceneNode } from "@kumu/core/scene";
import { sfntTables, subsetTables, toWoff2 } from "@kumu/core/subset";
import { enrichDiagnostic, type CompileOptions } from "./compile-deck.ts";
import { breakLines, loadDeck, presentationOf, type DeckInput, type Loaded } from "./engine.ts";
import { iconify } from "./icons.ts";
import { fetchFonts, fontMetrics, type FontFile } from "./raster.ts";
import { lint, locate, type Diagnostic } from "./lint.ts";
import { esc, renderScenePageToSvg, type ResolveImage } from "./scene-svg.ts";
import { VIEWER_JS } from "./viewer.gen.ts";
import { fontNeeds } from "./webfonts.ts";

const SUBSET = /^Noto (Sans|Serif)( |$)/;
const sha = (s: string): string => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;

/** SceneDeck 内の画像参照（ローカルファイル・URL）および Iconify URL を収集する。 */
export function sceneImageRefs(deck: SceneDeck): Set<string> {
  const out = new Set<string>();
  const walk = (node: SceneNode): void => {
    if (node.kind === "image") out.add(node.ref);
    else if (node.kind === "icon") out.add(iconify(node.name, node.color.hex));
    else if (node.kind === "group") for (const c of node.children) walk(c);
  };
  for (const p of deck.pages) {
    for (const n of p.backgroundNodes ?? []) walk(n);
    for (const n of p.nodes) walk(n);
    for (const n of p.overlayNodes ?? []) walk(n);
  }
  return out;
}

/** SceneDeck を 1 ファイルの index.html にする。 */
export function toHtml(deck: SceneDeck, opts: { fonts: FontFile[]; resolveImage?: ResolveImage; title?: string; diagnostics?: SceneDiagnostic[] }): string {
  const images: Record<string, string> = {};
  for (const ref of sceneImageRefs(deck)) {
    const u = opts.resolveImage?.(ref);
    if (u && /^(data:image\/|https?:\/\/)/i.test(u)) images[ref] = u;
  }
  const origins = new Set(Object.values(images).filter((u) => /^https?:/i.test(u)).map((u) => new URL(u).origin));
  // 描く字（文字の run・フッター）と箇条書きの印だけを埋め込む（JSON の場所の文字は描かない）
  const used = new Set(["●", ...[...fontNeeds(deck).values()].flatMap((cs) => [...cs])]);
  const css = opts.fonts.map((f) => {
    const ts = (SUBSET.test(f.family) && subsetTables(f.data, used)) || sfntTables(f.data);
    const src = Buffer.from(toWoff2(ts)).toString("base64");
    return `@font-face{font-family:'${f.family.replace(/['\\]/g, "")}';font-weight:${f.weight};src:url(data:font/woff2;base64,${src}) format('woff2')}`;
  }).join("") + "html,body{margin:0;height:100%}#kumu-root{height:100%}";
  const js = VIEWER_JS.replace(/<\/script/gi, "<\\/script");
  const data = JSON.stringify({ deck, images, diagnostics: opts.diagnostics ?? [] }).replace(/</g, "\\u003c");
  const csp = [`default-src 'none'`, `script-src ${sha(js)}`, `style-src ${sha(css)}`, `font-src data:`, `img-src data: ${[...origins].join(" ")}`.trim()].join("; ");
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, "&quot;")}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(opts.title ?? deck.title ?? "slides")}</title>
<style>${css}</style></head>
<body><div id="kumu-root"></div>
<script type="application/json" id="kumu-data">${data}</script>
<script>${js}</script>
</body></html>
`;
}

const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml" };

/** SceneDeck が参照するローカル画像と URL（Iconify PNG 含む）を data: URL に解決する。 */
export async function imageResolver(deck: SceneDeck, files: CompileOptions["files"] = {}): Promise<ResolveImage> {
  const map = new Map<string, string>();
  const supplied = new Map(Object.entries(files).map(([path, data]) => [resolve(path), data]));
  await Promise.all([...sceneImageRefs(deck)].map(async (ref) => {
    try {
      if (/^https?:\/\//.test(ref)) {
        const r = await fetch(ref);
        if (r.ok) map.set(ref, `data:${r.headers.get("content-type")?.split(";")[0] ?? "image/png"};base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`);
      } else {
        const data = supplied.get(resolve(ref)) ?? readFileSync(ref);
        map.set(ref, `data:${MIME[extname(ref).toLowerCase()] ?? "image/png"};base64,${Buffer.from(data).toString("base64")}`);
      }
    } catch {
      // 取れない画像は描かない（scene-svg が警告を出す）
    }
  }));
  return (u) => map.get(u) ?? null;
}

export const FONTS_DIR = join(homedir(), ".cache", "kumu", "fonts");

/** デッキが使う書体をそろえる（dir に置き、なければ Google Fonts から取る） */
export function deckFonts(dir: string, deck: SceneDeck, selection?: number[]): Promise<FontFile[]> {
  const used = new Set<string>();
  const n = deck.pages.length;
  for (const page of selection ?? Array.from({ length: n }, (_, i) => i + 1)) {
    if (Number.isInteger(page) && page >= 1 && page <= n) renderScenePageToSvg(deck, page - 1, { fonts: used });
  }
  return fetchFonts(dir, [...new Set([deck.font, ...[...used].map((f) => f.slice(0, f.lastIndexOf(":")))])]);
}

/** デッキの書体を取り（dir になければ Google Fonts から）、Google に送る要求の行の切れ目に \v を入れる。取った書体を返す。
 * 書体を取れなければ止める（書体のファイルで決めた行でなければ、Google の行とそろわない） */
export async function fixLines(dir: string, l: Loaded): Promise<FontFile[]> {
  const fonts = await deckFonts(dir, l.deck.scene!);
  breakLines(l, fontMetrics(fonts));
  return fonts;
}

/** SceneDeck<"estimated"> の書体をそろえ、resolveTextLayout で行を確定して返す。 */
export async function resolveDeckFonts(dir: string, scene: SceneDeck<"estimated">, selection?: number[]): Promise<{ fonts: FontFile[]; resolved: SceneDeck<"resolved"> }> {
  const fonts = await deckFonts(dir, scene, selection);
  const resolved = resolveTextLayout(scene, new Faces(fontMetrics(fonts)));
  return { fonts, resolved };
}

/** JSON のページ（ファイルのパスか値）から、そのまま開ける index.html の中身を作る（組む・書体・画像・lint をまとめて行う）。 */
export async function htmlSlides(input: DeckInput, o: Partial<CompileOptions> & { fontsDir?: string; title?: string } = {}): Promise<string> {
  return htmlLoaded(await loadDeck(input, { ...o, copyright: o.copyright ?? "" }), o);
}

/** 組んだデッキ l の点検（lint）の指摘に、部品の場所（where）と JSON の場所（origin・path・file）を付け、ID を SceneDeck の論理 ID にする。
 * 組むときの警告（json/build）は SceneDeck が持つものを使う */
export async function sceneDiagnostics(l: Loaded, metrics: Metrics[], copyright: string): Promise<SceneDiagnostic[]> {
  const deck = l.deck, scene = deck.scene!;
  const logical = new Map([...deck.encoded!.idMap].map(([k, v]) => [v, k]));
  const origins = new Map<string, SourceOrigin | undefined>();
  const walk = (n: SceneNode): void => {
    origins.set(n.id, n.origin);
    if (n.kind === "group") n.children.forEach(walk);
  };
  for (const pg of scene.pages) {
    origins.set(pg.id, pg.origin);
    for (const n of [...(pg.backgroundNodes ?? []), ...pg.nodes, ...(pg.overlayNodes ?? [])]) walk(n);
  }
  const ds = locate(await lint(presentationOf(l), { copyright, metrics, pageLayouts: deck.pageLayouts, layoutDefs: deck.layoutDefs, codeIds: deck.codeIds }), deck);
  const pageOrigin = (d: Diagnostic) => (d.page ? scene.pages[(d.sourcePage ?? d.page) - 1]?.origin : undefined);
  return [...scene.diagnostics, ...ds.map((d): SceneDiagnostic => {
    const id = d.objectId ? logical.get(d.objectId) ?? d.objectId : undefined;
    const origin = d.origin ?? (id ? origins.get(id) : undefined) ?? pageOrigin(d);
    return { ...d, ...(id ? { objectId: id } : {}), ...(origin ? { origin } : {}) };
  })].map(enrichDiagnostic);
}

/** 組んだデッキ l の index.html の中身（serve は読み込んだファイルを見張るので、組むのと分ける） */
export async function htmlLoaded(l: Loaded, o: Partial<CompileOptions> & { fontsDir?: string; title?: string } = {}): Promise<string> {
  // Google と同じ行（書体のファイルの字幅で決めた行）で描く。ブラウザーは自分の字幅で収まらないときだけさらに折り返す
  const fonts = await fixLines(o.fontsDir ?? FONTS_DIR, l);
  const metrics = fontMetrics(fonts);
  const resolved = resolveTextLayout(l.deck.scene!, new Faces(metrics));
  const diagnostics = await sceneDiagnostics(l, metrics, o.copyright ?? "");
  return toHtml(resolved, { fonts, resolveImage: await imageResolver(resolved, o.files), title: o.title ?? l.deck.name, diagnostics });
}
