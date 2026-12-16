import { KumuError } from "@kumu/core/errors";
import { sceneFonts } from "@kumu/render/html";
import { fontMetrics, type FontFile } from "@kumu/render/raster";
import type { Metrics } from "@kumu/core/font";
import { encodeDeck, type BuiltDeck } from "./presentation/deck.ts";
import { compileToSceneDetailed, type DeckInput, type LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { simulatePresentation } from "./presentation/simulate.ts";
import { overlayFs, readJson } from "@kumu/core/fs";
import type { HtmlPage } from "@kumu/render/viewer-input";
import { nodeFs } from "@kumu/core/fs-node";
import type { Dict } from "@kumu/elements/theme";
import type { Pages } from "@kumu/slides-core/theme";
import { resolveRequests } from "./presentation/theme.ts";

// shortcut: requests は Slides API の要求の形を型にしていない（presentation/encode.ts も Dict で組む）。encode に要求の型を入れるときに直す
export type LoadedDeck = { deck: BuiltDeck; pages: Pages; requests: Dict[]; theme: string };
export type PreparedDeck = ReturnType<typeof prepareDeck> & { htmlPages?: HtmlPage[] };

/** HTML は書体を取得してから行を決めるため、Google 要求を作る前の結果を受け取る。 */
export function prepareDeck(input: DeckInput, o: LoadOptions, attempted?: Set<string>) {
  return { ...compileToSceneDetailed(input, { ...o, fs: o.fs ?? nodeFs() }, attempted), run: o.run };
}

export const isHtml = (file: unknown): boolean => typeof file === "string" && /\.html$/i.test(file);
function hasHtmlPage(data: Dict | undefined): data is Dict {
  return data?.kind === "deck" && Array.isArray(data.pages) && data.pages.some(isHtml);
}

export function htmlManifest(data: Dict | undefined): boolean {
  if (!hasHtmlPage(data)) return false;
  if (data.pages.length !== 1) throw new KumuError("Use a single HTML file in pages. Mixed decks are unsupported.");
  return true;
}

export type HtmlHost = { htmlSource?: boolean };

export async function prepareInput(input: DeckInput, o: LoadOptions & { fontsDir?: string }, attempted?: Set<string>, live?: HtmlHost, scale?: number): Promise<PreparedDeck> {
  if (typeof input === "string") {
    const fs = overlayFs(o.fs ?? nodeFs(), o.files, attempted), file = fs.resolve(input);
    const standalone = isHtml(file);
    const manifest = standalone ? undefined : readJson(file, fs);
    // 初回の計測やマニフェスト検証に失敗しても、Live は原稿に合う操作だけを許可する。
    if (live) live.htmlSource = standalone || hasHtmlPage(manifest);
    if (standalone || htmlManifest(manifest)) {
      const { compileHtml } = await import("@kumu/slides-html/compiler");
      return compileHtml(file, manifest, { ...o, fs }, scale);
    }
  }
  return prepareDeck(input, o, attempted);
}

/** deck.json（か 1 ページの JSON）を解いて組む。Google は呼ばない。
 * input はファイルのパスか、JSON の値そのもの（ページ・ページの並び・デッキ）。値で渡したときは、中のパスと assetsDirs をカレントディレクトリから解く */
export async function loadDeck(input: DeckInput, o: LoadOptions, attempted?: Set<string>): Promise<LoadedDeck> {
  return encodePreparedDeck(prepareDeck(input, o, attempted)).loaded;
}

/** 書体の字幅を渡した場合だけ、確定した行の切れ目を要求にも反映する。 */
export function encodePreparedDeck(input: PreparedDeck | LoadedDeck, metrics?: Metrics[]) {
  const { scene, meta, run } = "deck" in input ? input.deck : input;
  const { deck, resolved } = encodeDeck(scene, meta, run, metrics);
  const { pages, theme } = input;
  const loaded: LoadedDeck = { deck, pages, theme, requests: resolveRequests(deck, pages) };
  return { resolved, loaded };
}

/** Google に送る要求の行の切れ目に \v を入れる（書体のファイルの字幅で行を決める）。l.requests を置き換え、入れた \v の数を返す */
export function breakLines(l: LoadedDeck, metrics: Metrics[]): number {
  const count = (rs: Dict[]) => rs.reduce((n, r) => n + (r.insertText?.text.match(/\v/g)?.length ?? 0), 0);
  const before = count(l.requests);
  const { loaded } = encodePreparedDeck(l, metrics);
  l.deck = loaded.deck;
  l.requests = loaded.requests;
  return count(l.requests) - before;
}

/** 組む要求を presentations.get の形にする（描画のため、表の行の高さと罫線も入れる）。 */
export const presentationOf = (l: LoadedDeck): Dict => simulatePresentation(l.requests, l.deck, l.pages, { full: true });

/** デッキの書体を取り（dir になければ Google Fonts から）、Google に送る要求の行の切れ目に \v を入れる。取った書体を返す。
 * 書体を取れなければ止める（書体のファイルで決めた行でなければ、Google の行とそろわない） */
export async function fixLines(dir: string, l: LoadedDeck): Promise<FontFile[]> {
  const fonts = await sceneFonts(dir, l.deck.scene);
  breakLines(l, fontMetrics(fonts));
  return fonts;
}

/** lint と公開用。書体を取得してから一度だけエンコードする。 */
export async function loadDeckWithFonts(input: DeckInput, options: LoadOptions, fontsDir: string) {
  return encodeWithFonts(await prepareInput(input, { ...options, fontsDir }), fontsDir);
}

export async function encodeWithFonts(prepared: PreparedDeck, fontsDir: string) {
  const metrics = fontMetrics(await sceneFonts(fontsDir, prepared.scene));
  const { loaded } = encodePreparedDeck(prepared, metrics);
  return { loaded, metrics };
}
