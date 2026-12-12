import { pathToFileURL } from "node:url";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { BUILTIN_COMPOSERS, resolveComposer, type Composer } from "@kumu/elements/composer";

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

/** --composer の値。組み込みの名前でなければ、モジュールのパスとして読む（default か composer を export したもの） */
export async function loadComposer(v: string): Promise<string | Composer> {
  const f = composerModulePath(v);
  if (f === null) return v;
  let m: Record<string, unknown>;
  try {
    m = await import(pathToFileURL(f).href);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const hint = (e as { code?: unknown }).code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX" ? "。Node は .ts の型を消すだけで読むので、enum・namespace・引数のプロパティは書けない（union の型か as const にする）"
      : /Cannot find (?:package|module) '@mats16\/kumu/.test(msg) ? "。composer のファイルのフォルダから @mats16/kumu が見えない。npm i -D @mats16/kumu で入れるか、import type { Composer } と satisfies Composer で書く（型だけなら入れなくても動く）" : "";
    throw new KumuError(`--composer ${v}: 読めない（${msg}）${hint}`);
  }
  const d = m.default ?? m.composer;
  if (d === undefined) throw new KumuError(`--composer ${v}: composer を export していない（export default defineComposer({ name: …, components: {…} })）`);
  resolveComposer(d as Composer); // 組む前に、場所を付けて確かめる
  return d as Composer;
}
