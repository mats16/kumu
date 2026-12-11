// 組んだデッキ（JSON → SceneDeck）を index.html にする入口のうち、組む・lint を使う部分（CLI と Node 向けの入口だけが使う）。
// 描く部品（toHtml・書体・画像）は html.ts にある。
import { fontsCacheDir } from "@kumu/core/home";
import type { Metrics } from "@kumu/core/font";
import { FONT } from "@kumu/core/brand";
import type { SourceOrigin } from "@kumu/core/origin";
import { Faces, resolveTextLayout, type SceneDiagnostic, type SceneNode, type SceneSuppressedDiagnostic } from "@kumu/core/scene";
import { enrichDiagnostic, type CompileOptions } from "@kumu/slides-core/compile-deck";
import type { DeckInput } from "@kumu/slides-core/layout/compile-scene";
import { breakLines, prepareDeck, presentationOf, type Loaded, type Prepared } from "./engine.ts";
import { builtDeck } from "./google/deck.ts";
import { encodeGoogleSlides } from "./google/encode.ts";
import { resolved as resolvedRequests } from "./google/theme.ts";
import { lint, locate, suppressDiagnostics, type Diagnostic } from "./lint.ts";
import { deckFonts, imageResolver, toHtml, viewerInput } from "@kumu/slides-render/html";
import type { ViewerInput } from "@kumu/slides-render/viewer";
import { fontMetrics, type FontFile } from "@kumu/slides-render/raster";

/** デッキの書体を取り（dir になければ Google Fonts から）、Google に送る要求の行の切れ目に \v を入れる。取った書体を返す。
 * 書体を取れなければ止める（書体のファイルで決めた行でなければ、Google の行とそろわない） */
export async function fixLines(dir: string, l: Loaded): Promise<FontFile[]> {
  const fonts = await deckFonts(dir, l.deck.scene);
  breakLines(l, fontMetrics(fonts));
  return fonts;
}

/** JSON のページ（ファイルのパスか値）から、そのまま開ける index.html の中身を作る（組む・書体・画像・lint をまとめて行う）。 */
export async function htmlSlides(input: DeckInput, o: Partial<CompileOptions> & { fontsDir?: string; iconsDir?: string | null; title?: string } = {}): Promise<string> {
  return htmlLoaded(prepareDeck(input, { ...o, copyright: o.copyright ?? "" }), o);
}

/** 組んだデッキ l の点検（lint）の指摘に、部品の場所（where）と JSON の場所（origin・path・file）を付け、ID を SceneDeck の論理 ID にする。
 * 組むときの警告（build-warning）は SceneDeck が持つものを使い、デッキ・ページの suppress を適用して返す */
export async function sceneDiagnostics(l: Loaded, metrics: Metrics[], copyright: string, today?: string): Promise<{ diagnostics: SceneDiagnostic[]; suppressed: SceneSuppressedDiagnostic[] }> {
  const deck = l.deck, scene = deck.scene;
  const logical = new Map([...deck.encoded.idMap].map(([k, v]) => [v, k]));
  const origins = new Map<string, SourceOrigin | undefined>();
  const walk = (n: SceneNode): void => {
    origins.set(n.id, n.origin);
    if (n.kind === "group") n.children.forEach(walk);
  };
  for (const pg of scene.pages) {
    origins.set(pg.id, pg.origin);
    for (const n of [...(pg.backgroundNodes ?? []), ...pg.nodes, ...(pg.overlayNodes ?? [])]) walk(n);
  }
  const p = presentationOf(l);
  const ds = locate(await lint(p, { copyright, metrics, warnings: deck.warningSources, referenceMeta: deck.referenceMeta, today, pageLayouts: deck.pageLayouts, layoutDefs: deck.layoutDefs, codeIds: deck.codeIds, specLocs: deck.specLocs,
    textSource: { deck: p, paragraphs: deck.textSources } }), deck);
  const pageOrigin = (d: Diagnostic) => (d.page ? scene.pages[(d.sourcePage ?? d.page) - 1]?.origin : undefined);
  const combined: Diagnostic[] = [
    ...scene.diagnostics.filter((d) => d.rule !== "build/warning").map((d): Diagnostic => ({ ...d, rule: d.rule as Diagnostic["rule"] })),
    ...ds,
  ];
  const { diagnostics, suppressed } = suppressDiagnostics(combined, deck);
  const toScene = (d: Diagnostic): SceneDiagnostic => {
    const id = d.objectId ? logical.get(d.objectId) ?? d.objectId : undefined;
    const origin = d.origin ?? (id ? origins.get(id) : undefined) ?? pageOrigin(d);
    return enrichDiagnostic({ ...d, ...(id ? { objectId: id } : {}), ...(origin ? { origin } : {}) });
  };
  return {
    diagnostics: diagnostics.map(toScene),
    suppressed: suppressed.map((d): SceneSuppressedDiagnostic => ({ ...toScene(d), reason: d.reason, scope: d.scope, ...(d.match ? { match: d.match } : {}) })),
  };
}

type HtmlOptions = Partial<CompileOptions> & { fontsDir?: string; iconsDir?: string | null; title?: string; today?: string; webFonts?: boolean };

/** 組んだデッキ l の viewer の入力（行を確定したデッキ・画像・lint の結果）と、行を決めた書体を返す。kumu live はこれだけを使い、書体の WOFF2 を作らない */
export async function loadedViewerInput(input: Loaded | Prepared, o: HtmlOptions = {}): Promise<{ input: ViewerInput; fonts: FontFile[]; title: string }> {
  const { scene, meta, run } = "deck" in input ? input.deck : input;
  // Google と同じ行（書体のファイルの字幅で決めた行）で描く。ブラウザーは自分の字幅で収まらないときだけさらに折り返す
  const fonts = await deckFonts(o.fontsDir ?? fontsCacheDir(), scene);
  const metrics = fontMetrics(fonts);
  const resolved = resolveTextLayout(scene, new Faces(metrics));
  const deck = builtDeck(scene, meta, encodeGoogleSlides(resolved, { run, font: FONT, insertSoftBreaks: true }));
  const l: Loaded = { deck, pages: input.pages, theme: input.theme, requests: resolvedRequests(deck, input.pages) };
  const { diagnostics, suppressed } = await sceneDiagnostics(l, metrics, o.copyright ?? "", o.today);
  const resolveImage = await imageResolver(resolved, meta.fs, undefined, { iconsDir: o.iconsDir });
  return { input: viewerInput(resolved, { resolveImage, diagnostics, suppressed, webFonts: o.webFonts }), fonts, title: o.title ?? meta.name };
}

/** 組んだデッキ l の index.html の中身（serve は読み込んだファイルを見張るので、組むのと分ける） */
export async function htmlLoaded(input: Loaded | Prepared, o: HtmlOptions = {}): Promise<string> {
  const { input: v, fonts, title } = await loadedViewerInput(input, o);
  return toHtml(v.deck, { fonts, title, resolveImage: (u) => v.images?.[u] ?? null, diagnostics: v.diagnostics, suppressed: v.suppressed, webFonts: o.webFonts });
}
