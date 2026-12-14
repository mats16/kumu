// 複数の台帳を 1 つにまとめる（kumu refs-merge）。ファイルは読まず、location の解き方は呼び出し側が渡す。
import { KumuError } from "./errors.ts";
import { canonJson } from "./json.ts";
import { REFS_API, type Fact, type Reference, type ReferenceScope } from "./references.ts";

/** location を出力先から見た形に直したもの（location）と、同じ文書かを比べる鍵（key）。
 *  key は url:… か file:… なら文書そのものを指し、text:… は文字のまま比べる場所（会話のメモなど。同じ文書かの警告には使わない）。
 *  unresolved は、入力の台帳から辿れない相対パスなどを文字のまま残し、入力と出力のフォルダーが違うもの */
export type MergeLocate = (location: string, ledger: string) => { location: string; key: string; unresolved?: boolean };
export type MergedRefs = { apiVersion: typeof REFS_API; kind: "refs"; sources: Record<string, Reference>; facts?: Record<string, Fact> };

const diffKeys = (a: object, b: object) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => canonJson((a as any)[k]) !== canonJson((b as any)[k]));
const AUTHORITY = "If the inputs include a merged refs.json, keep that copy with the latest verification dates and corrections. Remove older partial files from the inputs.";

/** inputs は渡した順。同じ ID で中身も同じなら 1 つにし、違えば止める。止まったら何も返さない（呼び出し側は書き出さない） */
export function refsMerge(inputs: readonly { file: string; scope: ReferenceScope }[], locate: MergeLocate): { refs: MergedRefs; warnings: string[] } {
  const sources: Record<string, Reference> = {}, facts: Record<string, Fact> = {}, warnings: string[] = [];
  const from = new Map<string, { file: string; key?: string }>(), factFrom = new Map<string, string>();
  const docs = new Map<string, Set<string>>(); // 文書の鍵 → 「ID (ファイル)」
  for (const { file, scope } of inputs) {
    for (const [id, r] of Object.entries(scope.sources)) {
      const loc = r.location !== undefined ? locate(r.location, file) : undefined;
      if (loc?.unresolved) warnings.push(`${file}: Kept location "${r.location}" for ${id} unchanged because it could not be resolved relative to ${file}. Check that it points to the same source from the output folder.`);
      const out: Reference = loc ? { ...r, location: loc.location } : r;
      // 同じかどうかは location を解いた後の値で比べる（別のフォルダーの report.pdf は別の文書）
      const ident = (x: Reference, key?: string) => canonJson(key !== undefined ? { ...x, location: key } : x);
      const prev = from.get(id);
      if (prev) {
        if (ident(sources[id]!, prev.key) !== ident(r, loc?.key)) {
          const users = Object.entries(scope.facts ?? {}).filter(([, f]) => f.basis?.refs.includes(id)).map(([fid]) => fid);
          const keys = diffKeys({ ...sources[id]!, location: prev.key }, { ...r, location: loc?.key }).map((k) => k === "location" ? "location (resolved)" : k);
          throw new KumuError(`Conflicting definitions for source ID "${id}" in ${prev.file} and ${file} (different keys: ${keys.join(", ")}). Facts using this ID in ${file}: ${users.join(", ") || "none"}. Prefix the ID in ${file} (for example, X-${id}) and update basis.refs and basis.quotes keys in those facts. Assign each parallel author a unique prefix before writing. ${AUTHORITY}`);
        }
        continue;
      }
      from.set(id, { file, key: loc?.key });
      sources[id] = out;
      if (loc && !loc.key.startsWith("text:")) docs.set(loc.key, (docs.get(loc.key) ?? new Set()).add(`${id} (${file})`)); // 文字のままの場所は、同じ文書かを判定できない
    }
    for (const [id, f] of Object.entries(scope.facts ?? {})) {
      const prev = factFrom.get(id);
      if (prev) {
        if (canonJson(facts[id]) !== canonJson(f))
          throw new KumuError(`Conflicting definitions for fact ID "${id}" in ${prev} and ${file} (different keys: ${diffKeys(facts[id]!, f).join(", ")}). Prefix the ID in ${file} (for example, X-${id}) and update the corresponding factIds and <!-- facts: … --> references. Assign each parallel author a unique prefix before writing. ${AUTHORITY}`);
        continue;
      }
      factFrom.set(id, file);
      facts[id] = f;
    }
  }
  for (const [key, ids] of docs) if (ids.size > 1 && new Set([...ids].map((x) => x.slice(0, x.indexOf(" (")))).size > 1)
    warnings.push(`Multiple source IDs for the same document: ${[...ids].join(", ")} (${key.replace(/^\w+:/, "")}). If you consolidate them, update basis.refs and basis.quotes keys in facts that use the removed IDs.`);
  return { refs: { apiVersion: REFS_API, kind: "refs", sources, ...(Object.keys(facts).length ? { facts } : {}) }, warnings };
}
