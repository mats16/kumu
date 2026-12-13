import { KumuError } from "@kumu/core/errors";
import { refsSearchMarkdown } from "@kumu/core/refs-markdown";
import { one, type Args } from "./args.ts";
import { need } from "./commands.ts";
import { resolveRootDir } from "./root-dir.ts";
import { out } from "./runtime.ts";
import { createCatalog } from "./search/catalog.ts";

export function searchCommand(a: Args) {
  need(a, 2);
  const query = a.pos[1]!.trim(), kind = one(a, "--kind"), paths = a.pos.slice(2);
  if (!query) throw new KumuError("検索語が空。kumu search に探す語を渡す");
  if ((kind !== undefined && kind !== "slides" && kind !== "canvas" && kind !== "docs" && kind !== "refs") || (a.flags.get("--kind")?.length ?? 0) > 1)
    throw new KumuError("--kind は slides・canvas・docs・refs のいずれか 1 つを指定する");
  if (paths.length && (kind !== "refs" || a.flags.has("--root-dir")))
    throw new KumuError('複数語は "語1 語2" とまとめ、フォルダは --root-dir で指定する。--kind refs では --root-dir の代わりに複数のフォルダや台帳を渡せる');
  const catalog = createCatalog();
  if (kind === "refs") return out(refsSearchMarkdown(query, catalog.searchLedgers(query, paths.length ? paths : [resolveRootDir(a)])));
  const rootDir = resolveRootDir(a);
  const { matches, dictionary, errors, references } = catalog.searchMaterials(rootDir, query, kind);
  out({ rootDir, query, dictionary, matches, errors, ...(!kind && references()) });
}
