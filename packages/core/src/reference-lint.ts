// 明示された事実と出典だけを使うオフライン検証。
import { linkOf, type PageReferenceMeta, type Fact, type ReferenceScope } from "./references.ts";
import { NUM_ALL } from "./textlint.ts";

// 同じ出典へのリンクか。Google の文書は /edit・/view・#slide= が違ってもファイルの ID で、ほかは #… と末尾の / を除いて比べる
export const sameLink = (u: string) => {
  try {
    const url = new URL(u);
    const id = ["docs.google.com", "drive.google.com"].includes(url.hostname)
      ? /\/d\/([\w-]{20,})(?:\/|$)/.exec(url.pathname)?.[1] ?? url.searchParams.get("id") : null;
    if (id) return `google:${id}`;
    url.hash = "";
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.href;
  } catch { return u; }
};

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
export type ReferenceRule = "nonpublic-source" | "unbacked-number" | "weak-source" | "unverified-fact" | "sourceless-fact" | "stale-source";
export type ReferenceFinding = { rule: ReferenceRule; message: string };
const WEAK = new Set(["article", "meeting", "chat", "oral"]);
/** ページによらず事実 1 件だけで決まる規則と、その事実で鮮度切れの出典 ID。lint とシートの両方がこれで判定する */
export function factIssues(scope: ReferenceScope, id: string, today?: string): { rules: ReferenceRule[]; stale: string[] } {
  const f = scope.facts![id]!, ids = f.basis?.refs ?? [], rules: ReferenceRule[] = [];
  if (["availability", "number", "name"].includes(f.category) && ids.length > 0 && ids.every((s) => WEAK.has(scope.references[s]!.category ?? ""))) rules.push("weak-source");
  if (f.category !== "hypothesis" && (f.status ?? "unverified") === "unverified") rules.push("unverified-fact"); // 見立ては照らす出典がないので、ページで見立てと分かる形にする
  if (f.category !== "hypothesis" && !f.basis) rules.push("sourceless-fact");
  const stale = !["availability", "number"].includes(f.category) ? [] : ids.filter((sid) => {
    const ref = scope.references[sid]!;
    return !!ref.checkedAt && (!!ref.updatedAt && ref.updatedAt > ref.checkedAt || !!today && Date.parse(today) - Date.parse(ref.checkedAt) > 14 * 86400000);
  });
  if (stale.length) rules.push("stale-source");
  return { rules, stale };
}
/** 事実 1 件だけで決まる規則の直し方。ページの lint と台帳の lint で同じ文にする */
const FIX = {
  "weak-source": "製品事実を公式情報や一次データで裏付け、basis.refs に追加する",
  "unverified-fact": "出典と照合して status を checked または verified に更新する",
  "sourceless-fact": "basis.refs に根拠の出典を書くか、見立てなら category: hypothesis にする",
  "stale-source": "出典の最新版を確認し、claim と checkedAt を更新する",
} as const;
/** 台帳だけの点検。ページの lint と違い、どのページも使っていない事実も含めて、事実ごとに 1 件ずつ出す */
export function lintLedger(scope: ReferenceScope, today?: string): (ReferenceFinding & { id: string })[] {
  return Object.keys(scope.facts ?? {}).flatMap((id) => {
    const { rules, stale } = factIssues(scope, id, today), head = `${id}「${scope.facts![id]!.claim}」`;
    return rules.map((rule) => ({ id, rule, message: `${head}${rule === "stale-source" ? `の出典 ${stale.join("・")}` : ""}。${FIX[rule as keyof typeof FIX]}` }));
  });
}
const summary = (ids: string[]) => ids.slice(0, 5).join("・") + (ids.length > 5 ? ` ほか ${ids.length - 5} 件` : "");
/** ページの対応づけに頼らず、渡された台帳の非公開リンクだけを点検する。出典 ID は台帳ごとに独立して扱う */
export function lintNonpublicLinks(scopes: readonly ReferenceScope[], links: readonly string[]): ReferenceFinding[] {
  const shown = new Set(links.map(sameLink));
  const hidden = [...new Set(scopes.flatMap((scope) => Object.entries(scope.references).flatMap(([id, r]) => {
    const url = linkOf(r);
    return r.public !== true && url && shown.has(sameLink(url)) ? [`${id}（${r.public === false ? "公開でない" : "public が未指定"}）へのリンク <${url}>`] : [];
  })))];
  return hidden.length ? [{ rule: "nonpublic-source", message: hidden.join("・") + "。公開の出典に替えるか、リンクを外す" }] : [];
}
/** links はページに描いたリンクの URL。社外向けでは、台帳で public でない出典の location へのリンクを止める */
export function lintReferences(meta: PageReferenceMeta, text: string, o: { external?: boolean; today?: string; links?: readonly string[] } = {}): ReferenceFinding[] {
  const out: ReferenceFinding[] = [], { scope } = meta, facts = scope.facts ?? {};
  const hit = (rule: ReferenceRule, ids: string[], fix: string) => { if (ids.length) out.push({ rule, message: `${summary(ids)}。${fix}` }); };
  if (o.external) out.push(...lintNonpublicLinks([scope], o.links ?? []));
  const dependency = meta.factIds ?? [];
  if (scope.facts) hit("unbacked-number", findUnbackedNumbers(text, (meta.factIds ? dependency : Object.keys(facts)).map((id) => facts[id]!)), "事実台帳の claim に数字と根拠を登録し、ページの factIds に対応する事実を指定する");
  if (!meta.factIds) return out;
  const issues = dependency.map((id) => [id, factIssues(scope, id, o.today)] as const);
  const having = (rule: ReferenceRule) => issues.filter(([, x]) => x.rules.includes(rule)).map(([id]) => id);
  hit("weak-source", having("weak-source"), FIX["weak-source"]);
  hit("unverified-fact", having("unverified-fact"), FIX["unverified-fact"]);
  hit("sourceless-fact", having("sourceless-fact"), FIX["sourceless-fact"]);
  hit("stale-source", [...new Set(issues.flatMap(([id, x]) => x.stale.map((sid) => `${sid}（${id}）`)))], FIX["stale-source"]);
  return out;
}
