// 明示された事実と出典だけを使うオフライン検証。
import { factClosure, type PageReferenceMeta, type Fact } from "./references.ts";
import { NUM_ALL } from "./textlint.ts";

const normalizeQuantity = (token: string) => token.replace(/\s/g, "").replace(/[0-9][0-9,.]*/g, (value) => {
  const number = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value) ? value.replaceAll(",", "") : value;
  if (!/^\d+(?:\.\d+)?$/.test(number)) return value;
  return number.includes(".") ? number.replace(/0+$/, "").replace(/\.$/, "") : number;
});
const numbers = (text: string) => Array.from(text.normalize("NFKC").matchAll(NUM_ALL), (m) => normalizeQuantity(m[0]));
export function findUnbackedNumbers(text: string, facts: Fact[]): string[] {
  const known = new Set(facts.flatMap((f) => numbers(f.claim)));
  return [...new Set(numbers(text).filter((n) => !known.has(n)))];
}
export type ReferenceRule = "internal-source" | "unbacked-number" | "missing-fact-source" | "weak-source" | "unverified-fact" | "sourceless-fact" | "stale-source";
export type ReferenceFinding = { rule: ReferenceRule; message: string };
const summary = (ids: string[]) => ids.slice(0, 5).join("・") + (ids.length > 5 ? ` ほか ${ids.length - 5} 件` : "");
export function lintReferences(meta: PageReferenceMeta, text: string, o: { external?: boolean; today?: string } = {}): ReferenceFinding[] {
  const out: ReferenceFinding[] = [], { scope, refs } = meta, facts = scope.facts ?? {}, external = o.external ?? scope.external;
  const hit = (rule: ReferenceRule, ids: string[], fix: string) => { if (ids.length) out.push({ rule, message: `${summary(ids)}。${fix}` }); };
  const internal = refs.filter((r) => !r.hidden && external && scope.references[r.id]!.external !== true);
  if (internal.length) out.push({ rule: "internal-source", message: internal.map((r) => `${r.id}（${scope.references[r.id]!.external === false ? "社外不可" : "社外可否（external）が未指定"}）`).join("・") + "。社外可の出典に替えるか hidden: true で非表示にする" });
  const dependency = factClosure(facts, meta.factIds ?? []);
  if (scope.facts) hit("unbacked-number", findUnbackedNumbers(text, (meta.factIds ? dependency : Object.keys(facts)).map((id) => facts[id]!)), "事実台帳の claim に数字と根拠を登録し、ページの factIds に対応する事実を指定する");
  if (!meta.factIds) return out;
  const sources = (id: string) => [...new Set(factClosure(facts, [id]).flatMap((f) => facts[f]!.sources ?? []))];
  if (meta.source !== "text") hit("missing-fact-source", meta.factIds.filter((id) => {
    const ids = sources(id).filter((s) => !external || scope.references[s]!.external === true);
    return ids.length > 0 && !ids.some((s) => refs.some((r) => r.id === s));
  }), "各事実の根拠出典を少なくとも 1 件、ページの source に書く（非表示なら hidden: true）");
  const weak = new Set(["article", "meeting", "chat", "oral"]);
  hit("weak-source", dependency.filter((id) => {
    const f = facts[id]!, ids = sources(id);
    return ["availability", "number", "name"].includes(f.category) && ids.length > 0 && ids.every((s) => weak.has(scope.references[s]!.category ?? ""));
  }), "製品事実を公式情報や一次データで裏付け、sources に追加する");
  hit("unverified-fact", dependency.filter((id) => (facts[id]!.status ?? "unverified") === "unverified"), "出典と照合して status を checked または verified に更新する");
  hit("sourceless-fact", dependency.filter((id) => { const f = facts[id]!; return f.category !== "hypothesis" && !f.sources?.length && !f.derivedFrom?.length; }), "sources または derivedFrom を付けるか、見立てなら category: hypothesis にする");
  const stale: string[] = [];
  for (const id of dependency) if (["availability", "number"].includes(facts[id]!.category)) for (const sid of sources(id)) {
    const ref = scope.references[sid]!;
    if (ref.checkedAt && (ref.updatedAt && ref.updatedAt > ref.checkedAt || o.today && Date.parse(o.today) - Date.parse(ref.checkedAt) > 14 * 86400000)) stale.push(`${sid}（${id}）`);
  }
  hit("stale-source", [...new Set(stale)], "出典の最新版を確認し、claim と checkedAt を更新する");
  return out;
}
