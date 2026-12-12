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
const AUTHORITY = "merge 済みの refs.json を入力に入れているなら、それが正本（照合の日付や修正はそちらにある）。古い部分ファイルは入力から外す";

/** inputs は渡した順。同じ ID で中身も同じなら 1 つにし、違えば止める。止まったら何も返さない（呼び出し側は書き出さない） */
export function refsMerge(inputs: readonly { file: string; scope: ReferenceScope }[], locate: MergeLocate): { refs: MergedRefs; warnings: string[] } {
  const sources: Record<string, Reference> = {}, facts: Record<string, Fact> = {}, warnings: string[] = [];
  const from = new Map<string, { file: string; key?: string }>(), factFrom = new Map<string, string>();
  const docs = new Map<string, Set<string>>(); // 文書の鍵 → 「ID（ファイル）」
  for (const { file, scope } of inputs) {
    for (const [id, r] of Object.entries(scope.sources)) {
      const loc = r.location !== undefined ? locate(r.location, file) : undefined;
      if (loc?.unresolved) warnings.push(`${file} の ${id} の location「${r.location}」は、${file} のフォルダーから辿れないので文字のまま残した。出力先から見て同じものを指すか確かめる`);
      const out: Reference = loc ? { ...r, location: loc.location } : r;
      // 同じかどうかは location を解いた後の値で比べる（別のフォルダーの report.pdf は別の文書）
      const ident = (x: Reference, key?: string) => canonJson(key !== undefined ? { ...x, location: key } : x);
      const prev = from.get(id);
      if (prev) {
        if (ident(sources[id]!, prev.key) !== ident(r, loc?.key)) {
          const users = Object.entries(scope.facts ?? {}).filter(([, f]) => f.basis?.refs.includes(id)).map(([fid]) => fid);
          const keys = diffKeys({ ...sources[id]!, location: prev.key }, { ...r, location: loc?.key }).map((k) => k === "location" ? "location（解いた後の場所）" : k);
          throw new KumuError(`sources の ID「${id}」が ${prev.file} と ${file} で別の定義になっている（違うキー: ${keys.join("・")}）。${file} でこの ID を使う事実: ${users.join("・") || "なし"}（basis.refs・basis.quotes のキー）。直し方: ${file} の ID に接頭辞を付け（例: X-${id}）、その事実の basis.refs と basis.quotes のキーも直す。並列で書かせるときは、書き始める前に書き手ごとに ID の接頭辞を割り当てる。${AUTHORITY}`);
        }
        continue;
      }
      from.set(id, { file, key: loc?.key });
      sources[id] = out;
      if (loc && !loc.key.startsWith("text:")) docs.set(loc.key, (docs.get(loc.key) ?? new Set()).add(`${id}（${file}）`)); // 文字のままの場所は、同じ文書かを判定できない
    }
    for (const [id, f] of Object.entries(scope.facts ?? {})) {
      const prev = factFrom.get(id);
      if (prev) {
        if (canonJson(facts[id]) !== canonJson(f))
          throw new KumuError(`facts の ID「${id}」が ${prev} と ${file} で別の定義になっている（違うキー: ${diffKeys(facts[id]!, f).join("・")}）。直し方: ${file} の事実の ID に接頭辞を付け（例: X-${id}）、その事実を紐付けた資料（factIds・<!-- facts: … -->）も直す。並列で書かせるときは、書き始める前に書き手ごとに ID の接頭辞を割り当てる。${AUTHORITY}`);
        continue;
      }
      factFrom.set(id, file);
      facts[id] = f;
    }
  }
  for (const [key, ids] of docs) if (ids.size > 1 && new Set([...ids].map((x) => x.slice(0, x.indexOf("（")))).size > 1)
    warnings.push(`同じ文書の出典が別々の ID になっている: ${[...ids].join("・")}（${key.replace(/^\w+:/, "")}）。1 つに寄せるなら、残さない ID を使う事実の basis.refs と basis.quotes のキーも直す`);
  return { refs: { apiVersion: REFS_API, kind: "refs", sources, ...(Object.keys(facts).length ? { facts } : {}) }, warnings };
}
