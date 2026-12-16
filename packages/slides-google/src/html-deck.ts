// 組んだデッキ（JSON → SceneDeck）を index.html にする入口のうち、組む・lint を使う部分（CLI と Node 向けの入口だけが使う）。
// 描く部品（toHtml・書体・画像）は html.ts にある。
import { iconify } from "@kumu/core/icons";
import { KumuError } from "@kumu/core/errors";
import { fontsCacheDir } from "@kumu/core/home";
import type { CompileOptions } from "@kumu/slides-core/compile-deck";
import type { DeckInput } from "@kumu/slides-core/layout/compile-scene";
import { prepareInput, type LoadedDeck, type PreparedDeck, encodePreparedDeck } from "./prepare-deck.ts";
import { sceneFonts, imageResolver, toHtml, viewerInput } from "@kumu/render/html";
import type { HtmlPart, ViewerInput } from "@kumu/render/viewer-input";
import { fontMetrics, type FontFile } from "@kumu/render/raster";
import { sceneDiagnostics } from "./lint-deck.ts";

/** JSON のページ（ファイルのパスか値）から、そのまま開ける index.html の中身を作る（組む・書体・画像・lint をまとめて行う）。 */
export async function htmlSlides(input: DeckInput, o: Partial<CompileOptions> & { fontsDir?: string; iconsDir?: string | null; title?: string } = {}): Promise<string> {
  return htmlLoaded(await prepareInput(input, o), o);
}

type HtmlOptions = Partial<CompileOptions> & { fontsDir?: string; iconsDir?: string | null; title?: string; today?: string; webFonts?: boolean };

/** 組んだデッキ l の viewer の入力（行を確定したデッキ・画像・lint の結果）と、行を決めた書体を返す。kumu live はこれだけを使い、書体の WOFF2 を作らない */
export async function loadedViewerInput(input: LoadedDeck | PreparedDeck, o: HtmlOptions = {}): Promise<{ input: ViewerInput; fonts: FontFile[]; title: string }> {
  const { scene, meta } = "deck" in input ? input.deck : input;
  // Google と同じ行（書体のファイルの字幅で決めた行）で描く。ブラウザーは自分の字幅で収まらないときだけさらに折り返す
  const fonts = await sceneFonts(o.fontsDir ?? fontsCacheDir(), scene);
  const metrics = fontMetrics(fonts);
  const { resolved, loaded } = encodePreparedDeck(input, metrics);
  const { diagnostics, suppressed } = await sceneDiagnostics(loaded, metrics, resolved.copyright, o.today);
  const htmlPages = "htmlPages" in input ? input.htmlPages : undefined;
  const resolveImage = htmlPages ? undefined : await imageResolver(resolved, meta.fs, undefined, { iconsDir: o.iconsDir });
  return { input: viewerInput(resolved, { htmlPages, resolveImage, diagnostics, suppressed, webFonts: o.webFonts }), fonts, title: o.title ?? meta.name };
}

/** 組んだデッキ l の index.html の中身（serve は読み込んだファイルを見張るので、組むのと分ける） */
export async function htmlLoaded(input: LoadedDeck | PreparedDeck, o: HtmlOptions = {}): Promise<string> {
  const { input: v, fonts, title } = await loadedViewerInput(input, o);
  if (v.htmlPages) {
    const resolve = await imageResolver(v.deck, undefined, undefined, { iconsDir: o.iconsDir, iconsOnly: true });
    function embed(part: HtmlPart): HtmlPart {
      if (part.icon) {
        const { icon, ...image } = part;
        const src = resolve(iconify(icon.name, icon.color));
        if (!src?.startsWith("data:image/png;base64,"))
          throw new KumuError(`Could not embed icon ${icon.name}. Check the Iconify name and network connection.`);
        return { ...image, src };
      }
      return { ...part, children: part.children.map(c => typeof c === "string" ? c : embed(c)) };
    }
    v.htmlPages = v.htmlPages.map(page => ({ ...page, root: embed(page.root) }));
  }
  return toHtml(v.deck, { htmlPages: v.htmlPages, fonts, title, resolveImage: (u) => v.images?.[u] ?? null, diagnostics: v.diagnostics, suppressed: v.suppressed, webFonts: o.webFonts });
}
