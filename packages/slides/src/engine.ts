import { compile } from "./compile.ts";
// JSON のデッキを解いて組む要求にする。
import { cwd, dirname, isAbsolute, join, resolve } from "#host";
import { segment } from "kumu-core/budoux";
import { OdError } from "kumu-core/errors";
import { phrasePrefetch } from "kumu-core/text";
import { Deck, makeDeck } from "./deck.ts";
import { resolveComponents, type CustomComponents } from "./custom-components.ts";
import { localJson } from "./local.ts";
import { isFile, readJson, useFiles } from "./read.ts";
import { prepareSpec } from "./spec/files.ts";
import { env } from "./spec/page.ts";
import { deckContext, hexOf, resolved, state, useBrand, type Dict, type Pages } from "./theme.ts";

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
  /** false なら組む警告を stderr に出さず、deck.warnings・warningSources への記録だけ行う（既定 true） */
  logWarnings?: boolean;
  /** 組む先の Google のデッキの masters・layouts。テーマのファイルの代わりに、その値（themeFrom）で組む（ほかの人のテーマのデッキ） */
  themeFromDeck?: Pick<Pages, "masters" | "layouts">;
  /** パス → 中身。ページの JSON・手元の画像・テーマ（とその画像）・asset を、ホストのファイルより先にここから読む（ブラウザーではここだけ） */
  files?: Record<string, string | Uint8Array>;
  /** 組み方（custom components）。プリセットの名前か defineComponents で作ったもの。書かなければ default（skills/kumu-slides-custom-components/references/api.md） */
  components?: string | CustomComponents;
};

export type Loaded = { deck: Deck; pages: Dict; requests: Dict[]; theme: string };
export type DeckInput = string | Dict | (string | Dict)[];

/** deck.json（か 1 ページの JSON）を解いて組む。Google は呼ばない。
 * input はファイルのパスか、JSON の値そのもの（ページ・ページの並び・デッキ）。値で渡したときは、中のパスと assetsDirs をカレントディレクトリから解く */
export function loadDeck(input: DeckInput, o: LoadOpts): Promise<Loaded> {
  return loadDeckWithReads(input, o);
}

/** serve 用。組版が途中で止まっても、読み込みを試した依存先を残す。公開入口からは出さない。 */
export async function loadDeckWithReads(input: DeckInput, o: LoadOpts, attempted?: Set<string>): Promise<Loaded> {
  return compile(async () => {
    if ("deck" in o) throw new OdError("LoadOpts の deck は themeFromDeck に改めた。{ themeFromDeck: { masters, layouts } } と書く");
    useFiles(o.files, attempted); // 組み終わると compile が空にする
    const file = typeof input === "string" ? resolve(input) : null;
    const data = file ? readJson(file) : input;
    const name: string = data?.kind === "deck" && typeof data.name === "string" ? data.name : "dry";
    const theme = o.theme ?? (data?.kind === "deck" && typeof data.theme === "string" ? data.theme : "navy");
    useBrand(o.copyright, o.company ?? "");
    const [, , pages] = deckContext(theme, { themeFiles: o.themeFiles, themeFromDeck: o.themeFromDeck });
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
    const deck = makeDeck(make, name, { run: o.run, radius: state.radius, logWarnings: o.logWarnings });
    deck.components = components.name;
    const requests = resolved(deck, pages);
    return { deck, pages, requests, theme };
  });
}

/** 組む要求を presentations.get の形にする（描画のため、表の行の高さと罫線も入れる）。 */
export const presentationOf = (l: Loaded): Dict => localJson(l.requests, l.deck, l.pages, { full: true });
