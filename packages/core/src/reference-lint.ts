// 明示された事実と出典だけを使うオフライン検証。Slides のページと Docs の節で同じ判定を使う。
import { linkOf, referenceLinkKey, type PageReferenceMeta, type Fact, type ReferenceScope } from "./references.ts";
import { NUM_ALL } from "./textlint.ts";

const normalizeQuantity = (token: string) => token.replace(/\s/g, "").replace(/[0-9][0-9,.]*/g, (value) => {
  const number = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value) ? value.replaceAll(",", "") : value;
  if (!/^\d+(?:\.\d+)?$/.test(number)) return value;
  return number.includes(".") ? number.replace(/0+$/, "").replace(/\.$/, "") : number;
});
const numbers = (text: string) => Array.from(text.normalize("NFKC").matchAll(NUM_ALL), (m) => normalizeQuantity(m[0]));
export const hasNumbers = (text: string) => numbers(text).length > 0;
export function findUnbackedNumbers(text: string, facts: Fact[]): string[] {
  const known = new Set(facts.flatMap((f) => numbers(f.claim)));
  return [...new Set(numbers(text).filter((n) => !known.has(n)))];
}
export type ReferenceRule = "nonpublic-source" | "unbacked-number" | "no-facts" | "weak-source" | "unverified-fact" | "sourceless-fact" | "stale-source";
export type ReferenceFinding = { rule: ReferenceRule; message: string };
const WEAK = new Set(["article", "meeting", "chat", "oral"]);
/** ページによらず事実 1 件だけで決まる規則と、その事実で鮮度切れの出典 ID・照合の後に読み直した出典 ID。lint とダンプの両方がこれで判定する */
export function factIssues(scope: ReferenceScope, id: string, today?: string): { rules: ReferenceRule[]; stale: string[]; reread: string[] } {
  const f = scope.facts![id]!, ids = f.basis?.refs ?? [], rules: ReferenceRule[] = [];
  if (["availability", "number", "name"].includes(f.category) && ids.length > 0 && ids.every((s) => WEAK.has(scope.sources[s]!.category ?? ""))) rules.push("weak-source");
  // 出典を読み直した（checkedAt を進めた）のに照合し直していなければ、照合は古い中身に対するもの
  const reread = f.verifiedAt ? ids.filter((s) => (scope.sources[s]!.checkedAt ?? "") > f.verifiedAt!) : [];
  if (f.category !== "hypothesis" && (!f.verifiedAt || reread.length)) rules.push("unverified-fact"); // 見立ては照らす出典がないので、ページで見立てと分かる形にする
  if (f.category !== "hypothesis" && !f.basis) rules.push("sourceless-fact");
  const stale = !["availability", "number"].includes(f.category) ? [] : ids.filter((sid) => {
    const ref = scope.sources[sid]!;
    return !!ref.checkedAt && (!!ref.updatedAt && ref.updatedAt > ref.checkedAt || !!today && Date.parse(today) - Date.parse(ref.checkedAt) > 14 * 86400000);
  });
  if (stale.length) rules.push("stale-source");
  return { rules, stale, reread };
}
/** 事実 1 件だけで決まる規則の直し方。ページの lint と台帳の lint で同じ文にする */
const FIX = {
  "weak-source": "Back product claims with official sources or primary data and add them to basis.refs.",
  "unverified-fact": "Open every source in basis.refs and check the claim (subject, numbers, conditions and qualifiers) and quotes. Record the verification date in verifiedAt.",
  "sourceless-fact": "Add supporting sources to basis.refs or mark an assumption as category: hypothesis.",
  "stale-source": "Check the latest source, update claim and checkedAt, then verify again.",
} as const;
const rereadNote = (reread: string[]) => reread.length ? ` (not verified since rechecking ${reread.join(", ")})` : "";
/** 台帳だけの点検。ページの lint と違い、どのページも使っていない事実も含めて、事実ごとに 1 件ずつ出す */
export function lintLedger(scope: ReferenceScope, today?: string): (ReferenceFinding & { id: string })[] {
  return Object.keys(scope.facts ?? {}).flatMap((id) => {
    const { rules, stale, reread } = factIssues(scope, id, today), head = `${id} "${scope.facts![id]!.claim}"`;
    return rules.map((rule) => ({ id, rule, message: `${head}${rule === "stale-source" ? ` uses stale sources ${stale.join(", ")}` : rule === "unverified-fact" ? rereadNote(reread) : ""}. ${FIX[rule as keyof typeof FIX]}` }));
  });
}
const summary = (ids: string[]) => ids.slice(0, 5).join(", ") + (ids.length > 5 ? ` and ${ids.length - 5} more` : "");
/** ページの対応づけに頼らず、渡された台帳の非公開リンクだけを点検する。出典 ID は台帳ごとに独立して扱う */
export function lintNonpublicLinks(scopes: readonly ReferenceScope[], links: readonly string[]): ReferenceFinding[] {
  const shown = new Set(links.map(referenceLinkKey));
  const hidden = [...new Set(scopes.flatMap((scope) => Object.entries(scope.sources).flatMap(([id, r]) => {
    const url = linkOf(r);
    return r.public !== true && url && shown.has(referenceLinkKey(url)) ? [`Link to ${id} (${r.public === false ? "not public" : "public unset"}) <${url}>`] : [];
  })))];
  return hidden.length ? [{ rule: "nonpublic-source", message: hidden.join(", ") + ". Use a public source or remove the link." }] : [];
}
// shortcut: 候補は数字ごとに 3 件まで。評価で、読む手間と選び損ねのどちらが多いかを見て値を決め直す
const CANDIDATES_MAX = 3;
/** 数字ごとに、その数字を claim に持つ事実（except は除く）。数字が同じでも別の主張がありうるので、claim の全文と出典の題を添えて選ばせる */
function candidates(scope: ReferenceScope, nums: string[], except: readonly string[], bind: string): string {
  const facts = Object.entries(scope.facts ?? {}).filter(([id]) => !except.includes(id));
  const found = nums.some((n) => facts.some(([, f]) => numbers(f.claim).includes(n)));
  const list = nums.map((n) => {
    const hit = facts.filter(([, f]) => numbers(f.claim).includes(n));
    if (!hit.length) return `"${n}" (missing from ledger)`;
    const shown = hit.slice(0, CANDIDATES_MAX).map(([id, f]) => `${id} "${f.claim}" (${(f.basis?.refs ?? []).map((s) => scope.sources[s]!.title).join(", ") || "no sources"})`);
    return `Candidates for "${n}": ${shown.join(", ")}${hit.length > CANDIDATES_MAX ? ` and ${hit.length - CANDIDATES_MAX} more` : ""}`;
  }).join(". ");
  return `${list}. ${found ? "Link a candidate only if its claim matches the subject and conditions. If only the number matches, add a new fact to the ledger and link it" : "Add a fact to the ledger whose claim gives the number, subject and conditions, then link it"} (${bind}).`;
}
/** links はページに描いたリンクの URL。社外向けでは、台帳で public でない出典の location へのリンクを止める。
 *  bind はエラーの文に出す紐付けの書き方（Slides は factIds、Docs は <!-- facts: … -->） */
export function lintReferences(meta: PageReferenceMeta, text: string, o: { external?: boolean; today?: string; links?: readonly string[]; bind?: string } = {}): ReferenceFinding[] {
  const out: ReferenceFinding[] = [], { scope } = meta, facts = scope.facts ?? {}, bind = o.bind ?? "page factIds";
  const hit = (rule: ReferenceRule, ids: string[], fix: string) => { if (ids.length) out.push({ rule, message: `${summary(ids)}. ${fix}` }); };
  if (o.external) out.push(...lintNonpublicLinks([scope], o.links ?? []));
  if (!meta.factIds) {
    // 紐付けを付け忘れたページは、頼る事実の照合（下の 4 規則）が丸ごと抜けるので、数字があれば知らせる
    const nums = [...new Set(numbers(text))];
    if (nums.length) out.push({ rule: "no-facts", message: `Numbers found without ${bind}. ${candidates(scope, nums, [], bind)}` });
    return out;
  }
  const dependency = meta.factIds;
  const unbacked = findUnbackedNumbers(text, dependency.map((id) => facts[id]!));
  if (unbacked.length) out.push({ rule: "unbacked-number", message: `Numbers missing from the claims linked via ${bind}. ${candidates(scope, unbacked, dependency, bind)}` });
  const issues = dependency.map((id) => [id, factIssues(scope, id, o.today)] as const);
  const having = (rule: ReferenceRule) => issues.filter(([, x]) => x.rules.includes(rule)).map(([id]) => id);
  hit("weak-source", having("weak-source"), FIX["weak-source"]);
  hit("unverified-fact", having("unverified-fact").map((id) => `${id}${rereadNote(issues.find(([x]) => x === id)![1].reread)}`), FIX["unverified-fact"]);
  hit("sourceless-fact", having("sourceless-fact"), FIX["sourceless-fact"]);
  hit("stale-source", [...new Set(issues.flatMap(([id, x]) => x.stale.map((sid) => `${sid} (${id})`)))], FIX["stale-source"]);
  return out;
}
