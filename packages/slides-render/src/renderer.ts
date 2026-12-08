// SceneDeck を SVG にする（組んだデッキを描く側。kumu/viewer から出す）。組む部品を読まないので、CLI の index.html とアプリの viewer にはこれと viewer.ts だけが入る。
import { assertSceneFormat, type SceneDeck } from "@kumu/core/scene";
import { renderScenePageToSvg, type ResolveIcon, type ResolveImage } from "./scene-svg.ts";
import { DomGlyphs, fontNeeds, loadWebFonts } from "./webfonts.ts";

export type { ResolveIcon, ResolveImage };

export type RenderedPage = {
  svg: string;
  notes: string;
  /** 描けなかったもの（知らない図形、解けなかった画像）。例外ではなくデータで返す */
  warnings: string[];
  /** ページで使う書体と太さ（"Noto Sans JP:700"）。viewer が、書体が使えているかを見るのに使う */
  fonts: string[];
};

export type RendererOptions = {
  resolveImage?: ResolveImage;
  resolveIcon?: ResolveIcon;
  webFonts?: boolean | string;
};

export type Renderer = {
  pageCount(deck: SceneDeck): number;
  renderPage(deck: SceneDeck, i: number): RenderedPage;
  /** デッキで使う書体をそろえる（ページにある @font-face か、なければ Google Fonts。足りないものだけを取る。何度呼んでもよい）。
   * そろわなかった書体・太さ（"Noto Sans JP:700"）→ 理由を返す。DOM がなければ何もしない */
  ready(deck: SceneDeck): Promise<Record<string, string>>;
};

const CACHE = 256; // 覚えておくページの数（直している間の前の版も含む）

/** 画像・アイコンの解き方を 1 度だけ受け取り、SceneDeck をページごとに描く。
 * ブラウザーでは、行を読み込んだ Web フォントの字幅で決める（ready で書体をそろえてから描く）。webFonts: false なら Google Fonts に繋がず、ページの @font-face だけを使う。
 * webFonts に URL を渡すと、Google Fonts の css2 の代わりにそこから取る（同じ形で答える社内の写しなど）。
 * DOM がなければ（Node、Web Worker）字幅の見積もりで決める（下書き）。
 * アイコンは IconNode の名前・色から直接 resolveIcon を呼び、null なら resolveImage へフォールバックする。 */
export function createRenderer(o: RendererOptions = {}): Renderer {
  const glyphs = typeof document === "undefined" ? undefined : new DomGlyphs();
  const cache = new Map<string, RenderedPage>();
  return {
    pageCount(deck) {
      assertSceneFormat(deck);
      return deck.pages.length;
    },
    async ready(deck) {
      assertSceneFormat(deck);
      if (!glyphs) return {};
      const need = fontNeeds(deck, "layout");
      const reasons = await loadWebFonts(need, o.webFonts);
      for (const k of need.keys()) glyphs.ready.add(k); // 届かなかった書体も、ブラウザーが代わりに描く書体で測る（描く幅と測る幅をそろえる）
      return reasons;
    },
    renderPage(deck, i) {
      assertSceneFormat(deck);
      const pageObj = deck.pages[i] ?? null;
      // 同じオブジェクトを直して渡す場合も、ページの外の変更を見落とさない。書体が変われば（世代）描き直す
      const key = JSON.stringify([glyphs?.sync() ?? 0, deck.pageSize, deck.copyright, deck.font, deck.mono, deck.footerCopyright, deck.footerPageNumber, deck.pageNumbers, deck.pages.map((p) => [p.id, p.pageName]), i, pageObj]);
      const hit = cache.get(key);
      if (hit) {
        cache.delete(key);
        cache.set(key, hit);
        return hit;
      }
      const warnings: string[] = [], fonts = new Set<string>();
      glyphs?.unready.clear();
      const svg = pageObj ? renderScenePageToSvg(deck, i, { resolveImage: o.resolveImage, resolveIcon: o.resolveIcon, warnings, fonts, glyphs }) : "";
      for (const f of glyphs?.unready ?? []) warnings.push(`書体 ${f} をそろえる前に描いた（字幅の見積もりで行を決めた。renderer.ready を待ってから描き直す）`);
      const page: RenderedPage = { svg, notes: pageObj?.notes ?? "", warnings, fonts: [...fonts] };
      cache.set(key, page);
      if (cache.size > CACHE) cache.delete(cache.keys().next().value!);
      return page;
    },
  };
}
