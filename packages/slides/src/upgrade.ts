// raw に書いた Deck の引数を形のキーに書き換える。書き換える前と後で組む要求が同じかを確かめ、違えば何も書かない。
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { OdError } from "kumu-core/errors";
import { loadDeck, type LoadOpts } from "./engine.ts";
import { parseJson } from "./spec/json.ts";
import { isDict, specPromoteRaw } from "./spec/schema.ts";
import { specFiles } from "./spec/files.ts";
import { compile } from "./compile.ts";
import { useFiles } from "./read.ts";

/** 仮想ファイルのキーと、書き込みで変わる実ファイルの ID。 */
function rawFile(input: string): { path: string; id: string } {
  const path = resolve(input);
  try {
    const requested = realpathSync.native(input);
    let normalized: string | undefined;
    try { normalized = realpathSync.native(path); } catch { /* 正規化先が存在しないこともある */ }
    if (requested !== normalized)
      throw new OdError(`${input}: パスを正規化すると参照先が変わるので、書き換えなかった。実際のファイル ${requested} を指定する`);
    const stat = statSync(input, { bigint: true });
    return { path, id: `${stat.dev}:${stat.ino}` };
  } catch (e) {
    if (e instanceof OdError) throw e;
    throw new OdError(`${input}: 読めない（${(e as Error).message}）`);
  }
}

/** raw を形のキーに昇格し、組む要求と画像が変わらないときだけ保存する。 */
export async function upgradeRaw(paths: string[], o: LoadOpts, say: (s: string) => void = console.log): Promise<number> {
  const sources: Record<string, string> = {};
  const inputs = new Map<string, string>(), counts = new Map<string, number>(), decks = new Set<string>();
  const targets = new Map<string, { path: string; source: string; next: string | null }>();
  for (const input of paths) {
    const { path, id } = rawFile(input);
    if (inputs.has(path)) continue;
    let value: unknown;
    try {
      sources[path] = readFileSync(input, "utf8");
      value = parseJson(sources[path]);
    } catch (e) {
      throw new OdError(`${input}: 読めない（${(e as Error).message}）`);
    }
    inputs.set(path, id);
    if (isDict(value) && value.kind === "deck") decks.add(path);
    const n = specPromoteRaw(value), previous = targets.get(id);
    if (previous && previous.source !== sources[path])
      throw new OdError(`${path}: 確認中に原稿が変わったので、書き換えなかった`);
    counts.set(path, previous ? 0 : n);
    if (!previous) targets.set(id, { path, source: sources[path]!, next: n ? JSON.stringify(value, null, 1) + "\n" : null });
  }
  if ([...targets.values()].some((t) => t.next !== null)) {
    const virtualFiles = Object.fromEntries(Object.entries(o.files ?? {}).map(([path, value]) => [resolve(path), value]));
    const beforeFiles = { ...virtualFiles, ...sources }, afterFiles = { ...beforeFiles };
    const identities = new Map(inputs);
    const dependencies = await compile(async () => {
      useFiles(beforeFiles);
      return new Map([...inputs.keys()].map((path) => {
        const files: string[] = [];
        Array.from(specFiles(path, null, null, false, files));
        return [path, files] as const;
      }));
    });
    const snapshots = new Map<string, string>();
    const physical = new Map<string, Set<string>>(), logical = new Map<string, Set<string>>();
    for (const [root, files] of dependencies) {
      const ids = new Set<string>(), keys = new Set<string>();
      for (const file of files) {
        const key = resolve(file);
        keys.add(key);
        // 呼ぶ側の仮想ファイルは、同名のディスクの変更から独立している。
        if (key in virtualFiles && !(key in sources)) continue;
        const { path, id } = rawFile(file);
        if (identities.has(path) && identities.get(path) !== id)
          throw new OdError(`${path}: 確認中に参照先が変わったので、書き換えなかった`);
        identities.set(path, id);
        ids.add(id);
        const target = targets.get(id);
        if (!target) continue;
        if (readFileSync(file, "utf8") !== target.source)
          throw new OdError(`${file}: 確認中に原稿が変わったので、書き換えなかった`);
        snapshots.set(path, target.source);
        beforeFiles[path] = target.source;
        afterFiles[path] = target.next ?? target.source;
      }
      physical.set(root, ids);
      logical.set(root, keys);
    }
    // デッキの相対参照の起点はパスごとに保ち、ページの包含は実体で判定する。
    const roots = [...decks].filter((path) => ![...logical].some(([parent, files]) => parent !== path && files.has(path)));
    const covered = new Set(roots.flatMap((path) => [...physical.get(path)!]));
    for (const [path, id] of inputs) if (!decks.has(path) && !covered.has(id)) roots.push(path);
    const checked = new Set(roots.flatMap((path) => [...physical.get(path)!]));
    for (const [id, target] of targets) if (target.next !== null && !checked.has(id))
      throw new OdError(`${target.path}: 検証するデッキを特定できないので、書き換えなかった`);
    for (const path of roots) {
      const before = await loadDeck(path, { ...o, run: "r0", files: beforeFiles });
      const after = await loadDeck(path, { ...o, run: "r0", files: afterFiles });
      if (!isDeepStrictEqual([after.requests, after.deck.images], [before.requests, before.deck.images]))
        throw new OdError(`${path}: raw を形のキーに書き換えると組む要求が変わるので、書き換えなかった`);
    }
    for (const [path, id] of identities) if (rawFile(path).id !== id)
      throw new OdError(`${path}: 確認中に参照先が変わったので、書き換えなかった`);
    for (const [path, source] of snapshots) if (readFileSync(path, "utf8") !== source)
      throw new OdError(`${path}: 確認中に原稿が変わったので、書き換えなかった`);
    for (const target of targets.values()) if (target.next !== null) writeFileSync(target.path, target.next);
  }
  for (const [path, n] of counts) say(`${path}: ${n} 個を形のキーに書き換えた`);
  return [...counts.values()].reduce((a, b) => a + b, 0);
}
