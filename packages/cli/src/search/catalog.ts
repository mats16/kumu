import { statSync } from "node:fs";
import { join } from "node:path";
import { kumuHome } from "@kumu/core/home";
import { createTokenizerProvider } from "../japanese/tokenizer.ts";
import { readFolderMetadata, type Issue, type Target } from "./discover.ts";
import { ledgerMatches, searchLedgers } from "./ledgers.ts";
import { createMaterialLookup, type Material } from "./material-uses.ts";
import { prepareQuery } from "./query.ts";
import { excerpt } from "./snippet.ts";
import { withIndex } from "./sqlite.ts";
import { syncFiles } from "./sync.ts";

export type { Material } from "./material-uses.ts";

const directory = (path: string): Target => ({ type: "directory", path });

export function createCatalog(getTokenizer = createTokenizerProvider()) {
  const indexFile = join(kumuHome(), "search-index.sqlite");
  function report(rootDir: string, dictionary: string | null) {
    return { rootDir, indexFile, dictionary, files: 0, added: 0, updated: 0, deleted: 0, unchanged: 0, lastUpdated: null as string | null, errors: [] as Issue[], elapsedMs: 0 };
  }

  function stored(rootDir: string, action: "status" | "remove") {
    const started = Date.now(), result = report(rootDir, getTokenizer().dictionary);
    // 初回同期のロールバックや初期化中は空ファイルが残る。
    if (!statSync(indexFile, { throwIfNoEntry: false })?.size) return result;
    return withIndex(indexFile, directory(rootDir), action === "status", (index) => {
      if (action === "remove") result.deleted = index.clear();
      return { ...result, ...index.summary(), elapsedMs: Date.now() - started };
    });
  }

  function syncIndex(rootDir: string, rebuild = false) {
    const started = Date.now(), target = directory(rootDir), { dictionary, tokenize } = getTokenizer();
    return withIndex(indexFile, target, false, (index) => {
      const { counts, errors } = syncFiles(index, target, dictionary, tokenize, rebuild);
      return { ...report(rootDir, dictionary), ...index.summary(), ...counts, errors, elapsedMs: Date.now() - started };
    });
  }

  function syncAndSearch(target: Target, query: string) {
    const { dictionary, tokenize, findForm } = getTokenizer(), terms = prepareQuery(query, tokenize);
    return withIndex(indexFile, target, false, (index) => {
      const { files, errors } = syncFiles(index, target, dictionary, tokenize, false);
      return { dictionary, findForm, terms, files, errors, hits: index.lookup(terms) };
    });
  }

  function searchMaterials(rootDir: string, query: string, kind?: Material["kind"]) {
    const { files, hits, dictionary, errors, terms, findForm } = syncAndSearch(directory(rootDir), query);
    const { listMaterials, usesOf, factsWithUses } = createMaterialLookup(files);
    const matches = hits.flatMap(({ path, entry }) => {
      const meta = files.get(path)!;
      if (meta.kind === "refs" || (kind && meta.kind !== kind)) return [];
      return [{ kind: meta.kind, file: path, title: meta.title, ...excerpt(entry.fields, terms, findForm), uses: usesOf(path, meta.kind, meta.type === "html" && entry.key ? Number(entry.key) : undefined) }];
    });
    function references() {
      const { sources, facts } = ledgerMatches(files, hits);
      return {
        sources: sources.map((group) => ({ source: group[0]!.r, records: group.map(({ file, id }) => ({ file, id })) })),
        facts: factsWithUses(facts),
      };
    }
    return { listMaterials, matches, dictionary, errors: errors.filter((e) => !kind || !e.kind || e.kind === kind), references };
  }

  return {
    syncIndex,
    indexStatus: (dir: string) => stored(dir, "status"),
    removeFromIndex: (dir: string) => stored(dir, "remove"),
    listFolder: (dir: string) => createMaterialLookup(readFolderMetadata(dir)).listMaterials(() => true),
    searchMaterials,
    searchLedgers: (query: string, paths: string[]) => searchLedgers(paths, (target) => syncAndSearch(target, query)),
  };
}
