// JSON のデッキを解いて、Google Slides に送る要求にする（Node 向け。ブラウザーは compile-deck.ts）。
import type { Metrics } from "@kumu/core/font";
import { encodeDeck, type BuiltDeck } from "./google/deck.ts";
import { compileToSceneDetailed, type DeckInput, type LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { localJson } from "./local.ts";
import { nodeFs } from "@kumu/core/fs-node";
import type { Dict, Pages } from "@kumu/slides-core/theme";
import { resolved } from "./google/theme.ts";

// shortcut: requests は Slides API の要求の形を型にしていない（google/encode.ts も Dict で組む）。encode に要求の型を入れるときに直す
export type Loaded = { deck: BuiltDeck; pages: Pages; requests: Dict[]; theme: string };
export type Prepared = ReturnType<typeof prepareDeck>;

/** HTML は書体を取得してから行を決めるため、Google 要求を作る前の結果を受け取る。 */
export function prepareDeck(input: DeckInput, o: LoadOptions, attempted?: Set<string>) {
  return { ...compileToSceneDetailed(input, { ...o, fs: o.fs ?? nodeFs() }, attempted), run: o.run };
}

/** deck.json（か 1 ページの JSON）を解いて組む。Google は呼ばない。
 * input はファイルのパスか、JSON の値そのもの（ページ・ページの並び・デッキ）。値で渡したときは、中のパスと assetsDirs をカレントディレクトリから解く */
export async function loadDeck(input: DeckInput, o: LoadOptions, attempted?: Set<string>): Promise<Loaded> {
  const { meta, scene, pages, theme } = prepareDeck(input, o, attempted);
  const deck = encodeDeck(scene, meta, o.run);
  return { deck, pages, requests: resolved(deck, pages), theme };
}

/** Google に送る要求の行の切れ目に \v を入れる（書体のファイルの字幅で行を決める）。l.requests を置き換え、入れた \v の数を返す */
export function breakLines(l: Loaded, metrics: Metrics[]): number {
  const count = (rs: Dict[]) => rs.reduce((n, r) => n + (r.insertText?.text.match(/\v/g)?.length ?? 0), 0);
  const before = count(l.requests);
  l.deck = encodeDeck(l.deck.scene, l.deck.meta, l.deck.run, metrics);
  l.requests = resolved(l.deck, l.pages);
  return count(l.requests) - before;
}

/** 組む要求を presentations.get の形にする（描画のため、表の行の高さと罫線も入れる）。 */
export const presentationOf = (l: Loaded): Dict => localJson(l.requests, l.deck, l.pages, { full: true });
