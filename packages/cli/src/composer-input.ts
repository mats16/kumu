import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { BUILTIN_COMPOSERS } from "@kumu/slides-core/composer";

/** 診断と実行で同じ入力を受け付けるため、モジュールを評価せずに検証する。組み込みなら null。 */
export function composerModulePath(v: string): string | null {
  if (Object.hasOwn(BUILTIN_COMPOSERS, v)) return null;
  if (/\.json$/i.test(v)) throw new KumuError(`--composer ${v}: --composer に渡すのは、defineComposer で作った .ts・.mjs・.js（PHP の composer.json やスライドの JSON ではない）。kind: element の JSON は、deck.json の位置に渡す（kumu render part.json --out render。足した部品を使う JSON なら kumu render part.json --composer ./composer.ts --out render）`);
  if (!/[\\/]|\.(m?js|cjs|m?ts)$/.test(v)) throw new KumuError(`--composer ${v}: 組み込みの composer にない（${Object.keys(BUILTIN_COMPOSERS).join("・")}）。自分の composer はモジュールのパス（./composer.ts）で渡す`);
  const file = resolve(v);
  if (!existsSync(file)) throw new KumuError(`--composer ${v}: ファイルがない（${file}）`);
  if (!statSync(file).isFile()) throw new KumuError(`--composer ${v}: ファイルではない（${file}）。モジュールのファイルを指定する`);
  return file;
}
