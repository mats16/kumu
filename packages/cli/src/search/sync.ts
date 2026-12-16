import { KumuError } from "@kumu/core/errors";
import { discover, fileStamp, readSource, type Issue, type Target } from "./discover.ts";
import type { Metadata } from "./extract.ts";
import { normalizeSearchText, type Tokenize } from "./query.ts";
import type { Index } from "./sqlite.ts";

export function syncFiles(index: Index, target: Target, dictionary: string | null, tokenize: Tokenize, rebuild: boolean) {
  const errors: Issue[] = [], files = new Map<string, Metadata>();
  const counts = { added: 0, updated: 0, deleted: 0, unchanged: 0 };
  const paths = discover(target, errors);
  const previous = index.previous();
  function sync(path: string) {
    const stamp = fileStamp(path, target.type, dictionary, errors);
    if (!stamp) return;
    const old = previous.get(path);
    let meta: Metadata;
    if (old && !rebuild && old.stamp === stamp) {
      meta = JSON.parse(old.meta);
      if (target.type === "ledger" && meta.type !== "ledger") throw new KumuError(`${path} is not a ledger. Pass a refs/v1 file`);
      counts.unchanged++;
    } else {
      const source = readSource(path, target.type, errors);
      if (!source) return;
      meta = source.meta;
      if (old) { index.remove(path); counts.updated++; }
      else counts.added++;
      index.insert(path, stamp, meta);
      for (const item of source.entries) {
        // 分かち書きで改行が消えるため、別の欄の語が連続しないように解析後に区切る。
        const fields = item.fields.map((f) => normalizeSearchText(f.text));
        index.insertEntry(path, item, fields.join("\n"), fields.map(tokenize).filter(Boolean).join("\n"));
      }
    }
    previous.delete(path);
    files.set(path, meta);
  }
  for (const path of paths) sync(path);
  for (const path of previous.keys()) {
    index.remove(path);
    counts.deleted++;
  }
  return { files, counts, errors };
}
