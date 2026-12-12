// 明示された事実と出典だけを使うオフライン検証。Slides のページと Docs の節で同じ判定を使う。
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
  "weak-source": "製品事実を公式情報や一次データで裏付け、basis.refs に追加する",
  "unverified-fact": "basis.refs の出典をすべて開いて claim（対象・数字・条件・限定表現）と quotes を照らし、照合した日を verifiedAt に書く",
  "sourceless-fact": "basis.refs に根拠の出典を書くか、見立てなら category: hypothesis にする",
  "stale-source": "出典の最新版を確認し、claim と checkedAt を更新してから照合し直す",
} as const;
const rereadNote = (reread: string[]) => reread.length ? `（${reread.join("・")} を読み直した後に照合していない）` : "";
/** 台帳だけの点検。ページの lint と違い、どのページも使っていない事実も含めて、事実ごとに 1 件ずつ出す */
export function lintLedger(scope: ReferenceScope, today?: string): (ReferenceFinding & { id: string })[] {
  return Object.keys(scope.facts ?? {}).flatMap((id) => {
    const { rules, stale, reread } = factIssues(scope, id, today), head = `${id}「${scope.facts![id]!.claim}」`;
    return rules.map((rule) => ({ id, rule, message: `${head}${rule === "stale-source" ? `の出典 ${stale.join("・")}` : rule === "unverified-fact" ? rereadNote(reread) : ""}。${FIX[rule as keyof typeof FIX]}` }));
  });
}
const summary = (ids: string[]) => ids.slice(0, 5).join("・") + (ids.length > 5 ? ` ほか ${ids.length - 5} 件` : "");
/** ページの対応づけに頼らず、渡された台帳の非公開リンクだけを点検する。出典 ID は台帳ごとに独立して扱う */
export function lintNonpublicLinks(scopes: readonly ReferenceScope[], links: readonly string[]): ReferenceFinding[] {
  const shown = new Set(links.map(sameLink));
  const hidden = [...new Set(scopes.flatMap((scope) => Object.entries(scope.sources).flatMap(([id, r]) => {
    const url = linkOf(r);
    return r.public !== true && url && shown.has(sameLink(url)) ? [`${id}（${r.public === false ? "公開でない" : "public が未指定"}）へのリンク <${url}>`] : [];
  })))];
  return hidden.length ? [{ rule: "nonpublic-source", message: hidden.join("・") + "。公開の出典に替えるか、リンクを外す" }] : [];
}
// shortcut: 候補は数字ごとに 3 件まで。評価で、読む手間と選び損ねのどちらが多いかを見て値を決め直す
const CANDIDATES_MAX = 3;
/** 数字ごとに、その数字を claim に持つ事実（except は除く）。数字が同じでも別の主張がありうるので、claim の全文と出典の題を添えて選ばせる */
function candidates(scope: ReferenceScope, nums: string[], except: readonly string[], bind: string): string {
  const facts = Object.entries(scope.facts ?? {}).filter(([id]) => !except.includes(id));
  const found = nums.some((n) => facts.some(([, f]) => numbers(f.claim).includes(n)));
  const list = nums.map((n) => {
    const hit = facts.filter(([, f]) => numbers(f.claim).includes(n));
    if (!hit.length) return `「${n}」（台帳にない）`;
    const shown = hit.slice(0, CANDIDATES_MAX).map(([id, f]) => `${id}「${f.claim}」（${(f.basis?.refs ?? []).map((s) => scope.sources[s]!.title).join("・") || "出典なし"}）`);
    return `「${n}」の候補: ${shown.join("・")}${hit.length > CANDIDATES_MAX ? ` ほか ${hit.length - CANDIDATES_MAX} 件` : ""}`;
  }).join("。");
  return `${list}。${found ? "候補の claim の対象・条件がこの文と同じなら、その事実を紐付ける。違えば（数字だけが同じなら）台帳に新しい事実を登録して紐付ける" : "台帳に、この数字を対象・条件まで書いた claim の事実を登録して紐付ける"}（${bind}）`;
}
/** links はページに描いたリンクの URL。社外向けでは、台帳で public でない出典の location へのリンクを止める。
 *  bind はエラーの文に出す紐付けの書き方（Slides は factIds、Docs は <!-- facts: … -->） */
export function lintReferences(meta: PageReferenceMeta, text: string, o: { external?: boolean; today?: string; links?: readonly string[]; bind?: string } = {}): ReferenceFinding[] {
  const out: ReferenceFinding[] = [], { scope } = meta, facts = scope.facts ?? {}, bind = o.bind ?? "ページの factIds";
  const hit = (rule: ReferenceRule, ids: string[], fix: string) => { if (ids.length) out.push({ rule, message: `${summary(ids)}。${fix}` }); };
  if (o.external) out.push(...lintNonpublicLinks([scope], o.links ?? []));
  if (!meta.factIds) {
    // 紐付けを付け忘れたページは、頼る事実の照合（下の 4 規則）が丸ごと抜けるので、数字があれば知らせる
    const nums = [...new Set(numbers(text))];
    if (nums.length) out.push({ rule: "no-facts", message: `数字があるのに ${bind} がない。${candidates(scope, nums, [], bind)}` });
    return out;
  }
  const dependency = meta.factIds;
  const unbacked = findUnbackedNumbers(text, dependency.map((id) => facts[id]!));
  if (unbacked.length) out.push({ rule: "unbacked-number", message: `${bind} の事実の claim にない数字。${candidates(scope, unbacked, dependency, bind)}` });
  const issues = dependency.map((id) => [id, factIssues(scope, id, o.today)] as const);
  const having = (rule: ReferenceRule) => issues.filter(([, x]) => x.rules.includes(rule)).map(([id]) => id);
  hit("weak-source", having("weak-source"), FIX["weak-source"]);
  hit("unverified-fact", having("unverified-fact").map((id) => `${id}${rereadNote(issues.find(([x]) => x === id)![1].reread)}`), FIX["unverified-fact"]);
  hit("sourceless-fact", having("sourceless-fact"), FIX["sourceless-fact"]);
  hit("stale-source", [...new Set(issues.flatMap(([id, x]) => x.stale.map((sid) => `${sid}（${id}）`)))], FIX["stale-source"]);
  return out;
}
