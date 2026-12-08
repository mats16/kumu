// 文節の切れ目（BudouX 0.9.3 の JS。版を変えると改行の位置が変わる）。
import { loadDefaultJapaneseParser } from "budoux";

let parser: ReturnType<typeof loadDefaultJapaneseParser> | null = null;

/** 1 文字列の文節の切れ目の位置（コードポイントで数えた、各文節の終わり）の集合。 */
export function segmentText(text: string): ReadonlySet<number> {
  parser ??= loadDefaultJapaneseParser();
  let at = 0;
  const cuts = new Set<number>();
  for (const chunk of parser.parse(text)) cuts.add((at += Array.from(chunk).length));
  return cuts;
}

/** メモ化付きの同期文節分割関数を作る（コンパイル単位で使う）。 */
export function createSegmenter(): (text: string) => ReadonlySet<number> {
  const cache = new Map<string, ReadonlySet<number>>();
  return (text: string) => {
    let cuts = cache.get(text);
    if (!cuts) {
      cuts = segmentText(text);
      cache.set(text, cuts);
    }
    return cuts;
  };
}
