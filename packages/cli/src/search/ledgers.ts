import { realpathSync, statSync } from "node:fs";
import { relative, sep } from "node:path";
import { inputFile } from "@kumu/core/fs";
import { matchingReferences, type MatchedLedger } from "@kumu/core/refs-search";
import { resolveReferenceFile } from "../reference-file.ts";
import type { Issue, Target } from "./discover.ts";
import type { Metadata } from "./extract.ts";
import type { Hit } from "./sqlite.ts";

type SearchResult = { files: Map<string, Metadata>; hits: Hit[]; errors: Issue[] };

function collectLedgers(files: Map<string, Metadata>, hits: Hit[]): MatchedLedger[] {
  const keys = new Map<string, Set<string>>();
  for (const { path, entry } of hits) {
    if (!entry.key) continue;
    const set = keys.get(path) ?? new Set<string>();
    set.add(entry.key);
    keys.set(path, set);
  }
  // 一致しなかった台帳にも、同じ出典のより新しい記録があり得る。
  return [...files].flatMap(([path, meta]) => meta.type === "ledger"
    ? [{ file: path, scope: meta.scope, matches: keys.get(path) ?? new Set<string>() }] : []);
}

// 参照先が失われても他の出典を検索できるように、実体の確認ができない出典は台帳内でだけまとめる。
function localFile(location: string, ledger: string) {
  try { return resolveReferenceFile(location, ledger); }
  catch { return undefined; }
}

export function ledgerMatches(files: Map<string, Metadata>, hits: Hit[]) {
  return matchingReferences(collectLedgers(files, hits), localFile);
}

export function searchLedgers(paths: string[], search: (target: Target) => SearchResult) {
  const all: MatchedLedger[] = [], unreadable: { file: string; message: string }[] = [];
  const displayFiles = new Map<string, string>();
  for (const path of paths) {
    const type = inputFile(path, () => statSync(path)).isDirectory() ? "directory" : "ledger";
    let root: string;
    try { root = realpathSync.native(path); }
    catch (e) { unreadable.push({ file: path, message: `Cannot read ${type === "ledger" ? "file" : "directory"} (${(e as Error).message})` }); continue; }
    // join はリンクの後の .. を消してしまう。入力時の別名に、実体からの相対部分だけを足す。
    const prefix = path === "." ? "" : path.endsWith(sep) ? path : path + sep;
    const display = (file: string) => file === root ? path : prefix + relative(root, file);
    const { files, hits, errors } = search({ type, path: root });
    for (const ledger of collectLedgers(files, hits)) {
      if (displayFiles.has(ledger.file)) continue;
      displayFiles.set(ledger.file, display(ledger.file));
      all.push(ledger);
    }
    for (const { file, kind, message } of errors) {
      if (displayFiles.has(file) || (type === "directory" && kind && kind !== "refs")) continue;
      const label = display(file);
      displayFiles.set(file, label);
      unreadable.push({ file: label, message: message.replaceAll(file, label) });
    }
  }
  return { ...matchingReferences(all, localFile), displayFiles, unreadable };
}
