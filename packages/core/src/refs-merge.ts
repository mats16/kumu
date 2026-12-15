// 複数の台帳を 1 つにまとめる（kumu refs-merge）。ファイルは読まず、location の解き方は呼び出し側が渡す。
import { KumuError } from "./errors.ts";
import { canonJson } from "./json.ts";
import { REFS_API, requireId, type Fact, type Reference, type ReferenceScope } from "./references.ts";

/** location を出力先から見た形に直したもの（location）と、同じ文書かを比べる鍵（key）。
 *  key は url:… か file:… なら文書そのものを指し、text:… は文字のまま比べる場所（会話のメモなど。同じ文書かの警告には使わない）。
 *  unresolved は、入力の台帳から辿れない相対パスなどを文字のまま残し、入力と出力のフォルダーが違うもの */
export type MergeLocate = (location: string, ledger: string) => { location: string; key: string; unresolved?: boolean };
export type MergedRefs = { apiVersion: typeof REFS_API; kind: "refs"; sources: Record<string, Reference>; facts?: Record<string, Fact> };

const diffKeys = (a: object, b: object) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => canonJson((a as any)[k]) !== canonJson((b as any)[k]));
const AUTHORITY = "If the inputs include a merged refs.json, keep that copy with the latest verification dates and corrections. Remove older partial files from the inputs.";

export function selectFacts(scope: ReferenceScope, ids: string[], file: string): ReferenceScope {
  const facts = scope.facts ?? {}, selected = new Set(ids);
  for (const id of selected) requireId(id, facts, "facts", { file, pointer: "/facts" });
  const entries = Object.entries(facts).filter(([id]) => selected.has(id));
  const used = new Set(entries.flatMap(([, f]) => f.basis?.refs ?? []));
  return { sources: Object.fromEntries(Object.entries(scope.sources).filter(([id]) => used.has(id))), facts: Object.fromEntries(entries) };
}

type Rename = { file: string; kind: "sources" | "facts"; from: string; to: string };

function remapFact(f: Fact, ids: Map<string, string>): Fact {
  if (!f.basis || !ids.size) return f;
  const remap = (id: string) => ids.get(id) ?? id;
  const { refs, quotes } = f.basis;
  return { ...f, basis: { ...f.basis, refs: refs.map(remap),
    ...(quotes && { quotes: Object.fromEntries(Object.entries(quotes).map(([id, text]) => [remap(id), text])) }) } };
}

export function refsMerge(inputs: readonly { file: string; scope: ReferenceScope }[], locate: MergeLocate, renameConflicts = false): { refs: MergedRefs; warnings: string[]; renamed: Rename[] } {
  const renamed: Rename[] = [];
  const sources: Record<string, Reference> = {}, facts: Record<string, Fact> = {}, warnings: string[] = [];
  const from = new Map<string, { file: string; key?: string }>(), factFrom = new Map<string, string>();
  const docs = new Map<string, Set<string>>(); // 文書の鍵 → 「ID (ファイル)」
  for (const { file, scope } of inputs) {
    // 欠番よりも再取り込みを優先し、新しい番号は後続の台帳にもないものを選ぶ。
    function availableId(id: string, kind: Rename["kind"], canReuse: (key: string) => boolean): string {
      const merged = kind === "sources" ? sources : facts;
      const prefix = id + "-";
      for (const key of Object.keys(merged)) {
        if (!key.startsWith(prefix)) continue;
        if (/^(?:[2-9]|[1-9][0-9]+)$/.test(key.slice(prefix.length)) && canReuse(key)) return key;
      }
      for (let n = 2; ; n++) {
        const key = prefix + n;
        if (!Object.hasOwn(merged, key) && !inputs.some(input => Object.hasOwn(input.scope[kind] ?? {}, key))) return key;
      }
    }
    const ids = new Map<string, string>();
    for (const [original, r] of Object.entries(scope.sources)) {
      let id = original;
      const loc = r.location !== undefined ? locate(r.location, file) : undefined;
      if (loc?.unresolved) warnings.push(`${file}: Kept location "${r.location}" for ${id} unchanged because it could not be resolved relative to ${file}. Check that it points to the same source from the output folder.`);
      const out: Reference = loc ? { ...r, location: loc.location } : r;
      // 同じかどうかは location を解いた後の値で比べる（別のフォルダーの report.pdf は別の文書）
      const ident = (x: Reference, key?: string) => canonJson(key !== undefined ? { ...x, location: key } : x);
      const same = (key: string) => ident(sources[key]!, from.get(key)?.key) === ident(r, loc?.key);
      const prev = from.get(id);
      if (prev) {
        if (same(id)) continue;
        if (!renameConflicts) {
          const users = Object.entries(scope.facts ?? {}).filter(([, f]) => f.basis?.refs.includes(id)).map(([fid]) => fid);
          const keys = diffKeys({ ...sources[id]!, location: prev.key }, { ...r, location: loc?.key }).map((k) => k === "location" ? "location (resolved)" : k);
          throw new KumuError(`Conflicting definitions for source ID "${id}" in ${prev.file} and ${file} (different keys: ${keys.join(", ")}). Facts using this ID in ${file}: ${users.join(", ") || "none"}. Prefix the ID in ${file} (for example, X-${id}) and update basis.refs and basis.quotes keys in those facts. For independent ledgers, --rename-conflicts can assign new IDs. ${AUTHORITY}`);
        }
        // 追加分が同じ ID を維持する場合だけ予約する。別々の引用を一つのキーに潰さない。
        id = availableId(id, "sources", key => {
          if (!same(key)) return false;
          const other = scope.sources[key];
          return !other || ident(other, other.location === undefined ? undefined : locate(other.location, file).key) !== ident(r, loc?.key);
        });
        ids.set(original, id);
        renamed.push({ file, kind: "sources", from: original, to: id });
        if (from.has(id)) continue;
      }
      from.set(id, { file, key: loc?.key });
      sources[id] = out;
      if (loc && !loc.key.startsWith("text:")) docs.set(loc.key, (docs.get(loc.key) ?? new Set()).add(`${id} (${file})`)); // 文字のままの場所は、同じ文書かを判定できない
    }
    for (const [original, fact] of Object.entries(scope.facts ?? {})) {
      const f = remapFact(fact, ids);
      let id = original;
      const prev = factFrom.get(id);
      if (prev) {
        const same = (key: string) => canonJson(facts[key]) === canonJson(f);
        if (same(id)) continue;
        if (!renameConflicts)
          throw new KumuError(`Conflicting definitions for fact ID "${id}" in ${prev} and ${file} (different keys: ${diffKeys(facts[id]!, f).join(", ")}). Prefix the ID in ${file} (for example, X-${id}) and update the corresponding factIds and <!-- facts: … --> references. For independent ledgers, --rename-conflicts can assign new IDs. ${AUTHORITY}`);
        id = availableId(id, "facts", key => {
          if (!same(key)) return false;
          const other = scope.facts?.[key];
          return !other || canonJson(remapFact(other, ids)) !== canonJson(f);
        });
        renamed.push({ file, kind: "facts", from: original, to: id });
        if (factFrom.has(id)) continue;
      }
      factFrom.set(id, file);
      facts[id] = f;
    }
  }
  for (const [key, ids] of docs) if (ids.size > 1 && new Set([...ids].map((x) => x.slice(0, x.indexOf(" (")))).size > 1)
    warnings.push(`Multiple source IDs for the same document: ${[...ids].join(", ")} (${key.replace(/^\w+:/, "")}). If you consolidate them, update basis.refs and basis.quotes keys in facts that use the removed IDs.`);
  return { refs: { apiVersion: REFS_API, kind: "refs", sources, ...(Object.keys(facts).length ? { facts } : {}) }, warnings, renamed };
}
