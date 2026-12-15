import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { sha256 } from "./source-file.ts";
import { BUILTIN_COMPOSERS, resolveComposer, type Composer } from "@kumu/elements/composer";

/** 診断と実行で同じ入力を受け付けるため、モジュールを評価せずに検証する。組み込みなら null。 */
export function composerModulePath(v: string): string | null {
  if (Object.hasOwn(BUILTIN_COMPOSERS, v)) return null;
  if (/\.json$/i.test(v)) throw new KumuError(`--composer ${v}: Pass a .ts, .mjs or .js module created with defineComposer. PHP composer.json and slide JSON are invalid here. Pass kind: element JSON as input, e.g. kumu render part.json --out render or kumu render part.json --composer ./composer.ts --out render for custom components.`);
  if (!/[\\/]|\.(m?js|cjs|m?ts)$/.test(v)) throw new KumuError(`--composer ${v}: Unknown built-in composer. Choose ${Object.keys(BUILTIN_COMPOSERS).join(", ")} or pass a module path such as ./composer.ts`);
  const file = resolve(v);
  if (!existsSync(file)) throw new KumuError(`--composer ${v}: File not found (${file})`);
  if (!statSync(file).isFile()) throw new KumuError(`--composer ${v}: Expected a module file (${file})`);
  return file;
}

/** --composer の値。組み込みの名前でなければ、モジュールのパスとして読む（default か composer を export したもの） */
export async function loadComposer(v: string): Promise<string | Composer> {
  const f = composerModulePath(v);
  if (f === null) return v;
  let m: Record<string, unknown>;
  try {
    // 共有ホストではプレビューを開き直しても ESM のキャッシュが残る。
    const url = pathToFileURL(f);
    url.searchParams.set("revision", sha256(readFileSync(f)));
    // Node の CommonJS キャッシュはクエリを含まない実パスがキー。
    if (!process.versions.bun) delete createRequire(import.meta.url).cache[realpathSync(f)];
    // Bun は file: URL のクエリをモジュールの識別に使わない。
    m = await import(process.versions.bun ? f + url.search : url.href);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const hint = (e as { code?: unknown }).code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX" ? ". Node strips TypeScript types only. Replace enums, namespaces and parameter properties with erasable syntax such as unions or as const."
      : /Cannot find (?:package|module) '@mats16\/kumu/.test(msg) ? ". Cannot resolve @mats16/kumu from the composer directory. Run npm i -D @mats16/kumu or use import type { Composer } and satisfies Composer for a type-only dependency." : "";
    throw new KumuError(`--composer ${v}: Cannot load module (${msg})${hint}`);
  }
  const d = m.default ?? m.composer;
  if (d === undefined) throw new KumuError(`--composer ${v}: Missing composer export. Use export default defineComposer({ name: ..., components: {...} })`);
  resolveComposer(d as Composer); // 組む前に、場所を付けて確かめる
  return d as Composer;
}
