// JSON のデッキを解いて、Google Slides に送る要求にする（Node 向け。ブラウザーは compile-deck.ts）。
import type { Metrics } from "@kumu/core/font";
import type { Composer } from "./composer.ts";
import { Deck } from "./google/deck.ts";
import { compileToSceneDetailed } from "./layout/compile-scene.ts";
import { localJson } from "./local.ts";
import type { VirtualFS } from "./read.ts";
import { nodeFs } from "./read-node.ts";
import { resolved, type Dict, type Pages } from "./theme.ts";

export type LoadOptions = {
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
  /** 組み方（composer）。組み込みの名前か defineComposer で作ったもの。書かなければ default（skills/kumu-slides-composers/references/api.md） */
  composer?: string | Composer;
  /** 読むファイルシステム（compileDeck の既定は空の memoryFs、loadDeck の既定はホストの nodeFs） */
  fs?: VirtualFS;
};

export type Loaded = { deck: Deck; pages: Dict; requests: Dict[]; theme: string };
export type DeckInput = string | Dict | (string | Dict)[];

/** deck.json（か 1 ページの JSON）を解いて組む。Google は呼ばない。
 * input はファイルのパスか、JSON の値そのもの（ページ・ページの並び・デッキ）。値で渡したときは、中のパスと assetsDirs をカレントディレクトリから解く */
export async function loadDeck(input: DeckInput, o: LoadOptions, attempted?: Set<string>): Promise<Loaded> {
  const { builder: deck, scene, pages, theme } = compileToSceneDetailed(input, { ...o, fs: o.fs ?? nodeFs() }, attempted, (name, bo) => new Deck(name, { ...bo, run: o.run }));
  deck.scene = scene;
  deck.finish();
  return { deck, pages, requests: resolved(deck, pages), theme };
}

/** Google に送る要求の行の切れ目に \v を入れる（書体のファイルの字幅で行を決める）。l.requests を置き換え、入れた \v の数を返す */
export function breakLines(l: Loaded, metrics: Metrics[]): number {
  const count = (rs: Dict[]) => rs.reduce((n, r) => n + (r.insertText?.text.match(/\v/g)?.length ?? 0), 0);
  const before = count(l.requests);
  l.deck.finish(metrics);
  l.requests = resolved(l.deck, l.pages);
  return count(l.requests) - before;
}

/** 組む要求を presentations.get の形にする（描画のため、表の行の高さと罫線も入れる）。 */
export const presentationOf = (l: Loaded): Dict => localJson(l.requests, l.deck, l.pages, { full: true });
