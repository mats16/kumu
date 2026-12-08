// 組んだデッキ（JSON → SceneDeck）を index.html にする入口のうち、組む・lint を使う部分（CLI と Node 向けの入口だけが使う）。
// 描く部品（toHtml・書体・画像）は html.ts にある。
import type { Metrics } from "@kumu/core/font";
import type { SourceOrigin } from "@kumu/core/origin";
import { Faces, resolveTextLayout, type SceneDeck, type SceneDiagnostic, type SceneNode } from "@kumu/core/scene";
import { enrichDiagnostic, type CompileOptions } from "@kumu/slides-core/compile-deck";
import type { DeckInput } from "@kumu/slides-core/layout/compile-scene";
import { breakLines, loadDeck, presentationOf, type Loaded } from "./engine.ts";
import { lint, locate, type Diagnostic } from "./lint.ts";
import { deckFonts, FONTS_DIR, imageResolver, toHtml } from "@kumu/slides-render/html";
import { fontMetrics, type FontFile } from "@kumu/slides-render/raster";

/** デッキの書体を取り（dir になければ Google Fonts から）、Google に送る要求の行の切れ目に \v を入れる。取った書体を返す。
 * 書体を取れなければ止める（書体のファイルで決めた行でなければ、Google の行とそろわない） */
export async function fixLines(dir: string, l: Loaded): Promise<FontFile[]> {
  const fonts = await deckFonts(dir, l.deck.scene!);
  breakLines(l, fontMetrics(fonts));
  return fonts;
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
  return toHtml(resolved, { fonts, resolveImage: await imageResolver(resolved, l.deck.fs), title: o.title ?? l.deck.name, diagnostics });
}
