import { compile } from "./compile.ts";
// JSON のデッキを解いて組む要求にする。
import { cwd, dirname, isAbsolute, join, resolve } from "#host";
import { segment } from "@od/core/budoux";
import { OdError } from "@od/core/errors";
import { phrasePrefetch } from "@od/core/text";
import { Deck, makeDeck } from "./deck.ts";
import { resolveComponents, type CustomComponents } from "./custom-components.ts";
import { localJson } from "./local.ts";
import { inputFile, isFile, readJson, useFiles } from "./read.ts";
import { prepareSpec } from "./spec/files.ts";
import { env } from "./spec/page.ts";
import { deckContext, deckTheme, hexOf, resolved, state, useBrand, type Dict, type Pages } from "./theme.ts";

export type LoadOpts = {
  /** 著作権表示（全ページの左下）。テーマの copyright があればそれが勝つ */
  copyright: string;
  /** 表紙の左下の社名（"" なら置かない） */
  company?: string;
  /** ワークスペースのテーマのファイル（組み込みより勝つ） */
  themeFiles?: string[];
  /** asset("gcp/bigquery.png") を探すフォルダ（先にあるものが勝つ） */
  assetsDirs?: string[];
  /** テーマ（書かなければ deck.json の theme、それもなければ navy） */
  theme?: string;
  /** ID の先頭（既定は時刻から作る） */
  run?: string;
  /** 保存したテンプレートのフォルダ（saveTemplate の pages.json と画像）。その masters・layouts で組み、表紙・扉の装飾も描く */
  template?: string;
  /** 組む先の Google のデッキの masters・layouts。テーマのファイルの代わりに、その値（themeFrom）で組む（ほかの人のテーマのデッキ） */
  deck?: Pick<Pages, "masters" | "layouts">;
  /** パス → 中身。ページの JSON・手元の画像・テーマ・テンプレート・asset を、ホストのファイルより先にここから読む（ブラウザーではここだけ） */
  files?: Record<string, string | Uint8Array>;
  /** 組み方（custom components）。プリセットの名前か defineComponents で作ったもの。書かなければ default（docs/custom-components.md） */
  components?: string | CustomComponents;
};

export const PAGES_FILE = "pages.json";

/** 保存したテンプレートの masters・layouts。画像はフォルダの中のファイルだけを読む */
function templatePages(dir: string): { masters: Dict[]; layouts: Dict[]; images: [Dict, string][] } {
  const file = join(dir, PAGES_FILE);
  return inputFile(file, () => {
    if (!isFile(file)) throw new OdError(`${file} がない。template save <テンプレート> --out ${dir} で保存する`);
    const p = readJson(file);
    if (!Array.isArray(p?.masters) || !Array.isArray(p?.layouts) || !p.masters.length) throw new OdError(`${file} に masters・layouts がない`);
    const images: [Dict, string][] = [];
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
        if (k !== "contentUrl") walk(x);
        else if (typeof x === "string" && /^img-\d+\.(png|jpg|gif)$/.test(x) && isFile(join(dir, x))) images.push([v as Dict, join(dir, x)]);
        else throw new OdError(`${file} の画像 ${JSON.stringify(x)} が、フォルダの中の img-N.png・jpg・gif でない`);
      }
    };
    walk([p.masters, p.layouts]);
    return { masters: p.masters, layouts: p.layouts, images };
  });
}

export type Loaded = { deck: Deck; pages: Dict; requests: Dict[]; theme: string };
export type DeckInput = string | Dict | (string | Dict)[];

/** deck.json（か 1 ページの JSON）を解いて組む。Google は呼ばない。
 * input はファイルのパスか、JSON の値そのもの（ページ・ページの並び・デッキ）。値で渡したときは、中のパスと assetsDirs をカレントディレクトリから解く */
export async function loadDeck(input: DeckInput, o: LoadOpts): Promise<Loaded> {
  return compile(async () => {
    useFiles(o.files); // 組み終わると compile が空にする
    const file = typeof input === "string" ? resolve(input) : null;
    const data = file ? readJson(file) : input;
    const name: string = data?.kind === "deck" && typeof data.name === "string" ? data.name : "dry";
    const tpl = o.template ? templatePages(o.template) : null;
    const mark = tpl && inputFile(join(o.template!, PAGES_FILE), () => deckTheme(tpl));
    const theme = o.theme ?? (data?.kind === "deck" && typeof data.theme === "string" ? data.theme : mark ?? "navy");
    if (mark && mark !== theme) throw new OdError(`テーマは ${theme} だが、テンプレートのテーマは ${mark}。2 つをそろえる`);
    useBrand(o.copyright, o.company ?? "");
    const [, , pages] = deckContext(theme, { themeFiles: o.themeFiles, pages: tpl ?? undefined, deck: o.deck });
    env.hexOf = hexOf;
    env.asset = (p: string) => {
      for (const d of o.assetsDirs ?? []) {
        const f = isAbsolute(d) ? join(d, p) : join(file ? dirname(file) : cwd(), d, p);
        if (isFile(f)) return f;
      }
      throw new OdError(`assets にない: ${p}（${(o.assetsDirs ?? []).join("、") || "assetsDirs を渡していない"} を見た）`);
    };
    const components = resolveComponents(o.components);
    const make = prepareSpec(file ?? data, components);
    const prefetch = new Deck(name, { radius: state.radius });
    prefetch.warn = () => {}; // 収集用の組版の警告は、本組版で一度だけ出す。
    await phrasePrefetch(() => { make(prefetch); }, segment);
    const deck = makeDeck(make, name, { run: o.run, radius: state.radius });
    deck.components = components.name;
    for (const [node, f] of tpl?.images ?? []) { // テンプレートの画像も、ページの画像と同じく @IMG<番号> で引く
      deck.images.push(f);
      node.contentUrl = `@IMG${deck.images.length - 1}`;
    }
    const requests = tpl && !o.deck ? inputFile(join(o.template!, PAGES_FILE), () => resolved(deck, pages)) : resolved(deck, pages);
    return { deck, pages, requests, theme };
  });
}

/** 組む要求を presentations.get の形にする（描画のため、表の行の高さと罫線も入れる）。 */
export const presentationOf = (l: Loaded): Dict => localJson(l.requests, l.deck, l.pages, { full: true });
