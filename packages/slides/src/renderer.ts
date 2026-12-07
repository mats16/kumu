// ページを SVG にする（組んだデッキを描く側。kumu/viewer から出す）。組む部品を読まないので、CLI の index.html とアプリの viewer にはこれと viewer.ts だけが入る。
import { pageBases, pageNotes, toSvg, type Presentation, type ResolveImage } from "./svg.ts";
import { DomGlyphs, fontNeeds, loadWebFonts } from "./webfonts.ts";

export type RenderedPage = {
  svg: string;
  notes: string;
  /** 描けなかったもの（知らない図形、解けなかった画像）。例外ではなくデータで返す */
  warnings: string[];
  /** ページで使う書体と太さ（"Noto Sans JP:700"）。viewer が、書体が使えているかを見るのに使う */
  fonts: string[];
};
export type Renderer = {
  pageCount(deck: Presentation): number;
  renderPage(deck: Presentation, i: number): RenderedPage;
  /** デッキで使う書体をそろえる（ページにある @font-face か、なければ Google Fonts。足りないものだけを取る。何度呼んでもよい）。
   * そろわなかった書体・太さ（"Noto Sans JP:700"）→ 理由を返す。DOM がなければ何もしない */
  ready(deck: Presentation): Promise<Record<string, string>>;
};

/** アイコンの名前（"tabler:cloud"）と 6 桁の色（大文字の "303F47"）→ 表示に使う URL。null なら resolveImage に任せる */
export type ResolveIcon = (name: string, color: string) => string | null | undefined;

/** Deck.icon が Google 向けに書く PNG の URL（deck.ts の iconify）を、名前と色に戻す。アプリが URL の形（wsrv.nl・幅・色の書き方）に頼らずに済むように */
export function iconOf(ref: string): { name: string; color: string } | null {
  if (!ref.startsWith("https://wsrv.nl/?")) return null;
  const query = new URLSearchParams(ref.slice(17));
  if (query.get("output") !== "png" || query.get("w") !== "512") return null;
  const m = /^https:\/\/api\.iconify\.design\/([^/?]+)\/([^/?]+)\.svg\?color=%23([0-9A-Fa-f]{6})$/.exec(query.get("url") ?? "");
  return m ? { name: `${m[1]}:${m[2]}`, color: m[3]!.toUpperCase() } : null;
}

const CACHE = 256; // 覚えておくページの数（直している間の前の版も含む）

/** 画像の解き方を 1 度だけ受け取り、ページごとに描く。masters は、デッキが masters を持たないとき（ページだけを渡すアプリ）に使う。
 * ブラウザーでは、行を読み込んだ Web フォントの字幅で決める（ready で書体をそろえてから描く）。webFonts: false なら Google Fonts に繋がず、ページの @font-face だけを使う。
 * webFonts に URL を渡すと、Google Fonts の css2 の代わりにそこから取る（同じ形で答える社内の写しなど）。
 * DOM がなければ（Node、Web Worker）字幅の見積もりで決める（下書き）。
 * 同じ中身のページ（ページ、ページの並び、masters・layouts、書体が同じ）は描き直さず、前の結果を返す。resolveImage と resolveIcon は同じ参照に同じ URL を返すこと。
 * アイコンは resolveIcon を先に試し、null なら resolveImage に PNG の URL を渡す */
export function createRenderer(o: { masters?: Presentation["masters"]; layouts?: Presentation["layouts"]; resolveImage?: ResolveImage; resolveIcon?: ResolveIcon; webFonts?: boolean | string } = {}): Renderer {
  const { resolveIcon } = o, resolveImage: ResolveImage | undefined = resolveIcon ? (ref) => {
    const icon = iconOf(ref);
    return (icon && resolveIcon(icon.name, icon.color)) || o.resolveImage?.(ref);
  } : o.resolveImage;
  const glyphs = typeof document === "undefined" ? undefined : new DomGlyphs();
  const cache = new Map<string, RenderedPage>();
  return {
    pageCount: (deck) => deck.slides?.length ?? 0,
    async ready(deck) {
      if (!glyphs) return {};
      const { masters, layouts } = pageBases(deck, o), need = fontNeeds([deck.slides, masters, layouts]);
      const reasons = await loadWebFonts(need, o.webFonts);
      for (const k of need.keys()) glyphs.ready.add(k); // 届かなかった書体も、ブラウザーが代わりに描く書体で測る（描く幅と測る幅をそろえる）
      return reasons;
    },
    renderPage(deck, i) {
      // 同じオブジェクトを直して渡す場合も、ページの外の変更を見落とさない。書体が変われば（世代）描き直す
      const key = JSON.stringify([glyphs?.sync() ?? 0, pageBases(deck, o), deck.pageSize, deck.slides?.map((s) => s.objectId), i, deck.slides?.[i] ?? null]), hit = cache.get(key);
      if (hit) {
        cache.delete(key);
        cache.set(key, hit);
        return hit;
      }
      const warnings: string[] = [], fonts = new Set<string>();
      glyphs?.unready.clear();
      const svg = toSvg(deck, i, { masters: o.masters, layouts: o.layouts, resolveImage, warnings, fonts, glyphs });
      for (const f of glyphs?.unready ?? []) warnings.push(`書体 ${f} をそろえる前に描いた（字幅の見積もりで行を決めた。renderer.ready を待ってから描き直す）`);
      const page = { svg, notes: pageNotes(deck, i), warnings, fonts: [...fonts] };
      cache.set(key, page);
      if (cache.size > CACHE) cache.delete(cache.keys().next().value!);
      return page;
    },
  };
}
