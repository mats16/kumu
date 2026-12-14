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
  if (!query) throw new KumuError("Empty query. Pass a search term to kumu search");
  if ((kind !== undefined && kind !== "slides" && kind !== "canvas" && kind !== "docs" && kind !== "refs") || (a.flags.get("--kind")?.length ?? 0) > 1)
    throw new KumuError("Choose one --kind from slides, canvas, docs or refs");
  if (paths.length && (kind !== "refs" || a.flags.has("--root-dir")))
    throw new KumuError('Quote multiple terms together as "term1 term2" and specify the directory with --root-dir. With --kind refs, pass directories or ledgers instead of --root-dir.');
  const catalog = createCatalog();
  if (kind === "refs") return out(refsSearchMarkdown(query, catalog.searchLedgers(query, paths.length ? paths : [resolveRootDir(a)])));
  const rootDir = resolveRootDir(a);
  const { matches, dictionary, errors, references } = catalog.searchMaterials(rootDir, query, kind);
  out({ rootDir, query, dictionary, matches, errors, ...(!kind && references()) });
}
