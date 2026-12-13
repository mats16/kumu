import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { initSync, loadDictionaryFromBytes, Mode, TokenizerBuilder } from "lindera-wasm";
import wasm from "lindera-wasm/lindera_wasm_bg.wasm" with { type: "file" };
import { dictionaryFile, readDictionary } from "./dictionary.ts";

function loadTokenizer(file: string) {
  const data = readDictionary(file);
  initSync({ module: readFileSync(/^\.\.?\//.test(wasm) ? fileURLToPath(new URL(wasm, import.meta.url)) : wasm) });
  const part = (key: string) => data["lindera-ipadic/" + key]!;
  const dict = loadDictionaryFromBytes(part("metadata.json"), part("dict.trie"), part("dict.valsidx"), part("dict.vals"),
    part("dict.wordsidx"), part("dict.words"), part("matrix.mtx"), part("char_def.bin"), part("unk.bin"));
  const builder = new TokenizerBuilder();
  builder.setDictionaryInstance(dict);
  builder.setMode(Mode.normal());
  builder.appendTokenFilter("japanese_base_form", {});
  return builder.build();
}

// Live は辞書の導入を次の検索で検出し、読み込んだ辞書は使い回す。
export function createTokenizerProvider() {
  const file = dictionaryFile();
  let tokenizer: ReturnType<typeof loadTokenizer> | undefined;
  return () => {
    const installed = existsSync(file);
    const japanese = (s: string) => installed && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(s);
    const get = () => tokenizer ??= loadTokenizer(file);
    const tokenize = (s: string) => japanese(s) ? " " + get().tokenizeSurfaces(s).join(" ") + " " : "";
    // 抜粋だけは基本形の長さではなく、変換前の UTF-8 バイト位置を使う。
    function findForm(s: string, forms: string[]) {
      if (!japanese(s)) return -1;
      const tokens: { surface: string; byteStart: number }[] = get().tokenize(s);
      const text = " " + tokens.map((t) => t.surface).join(" ") + " ";
      let offset = 0;
      for (const token of tokens) {
        if (forms.some((form) => text.startsWith(form, offset))) return Buffer.from(s).subarray(0, token.byteStart).toString().length;
        offset += token.surface.length + 1;
      }
      return -1;
    }
    return { dictionary: installed ? basename(file) : null, tokenize, findForm };
  };
}
