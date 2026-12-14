// 台帳（refs/v1: 出典 sources と事実 facts）の形の検証。ファイルや描画・lint には依存しない。
import { KumuError } from "./errors.ts";
import { childOrigin, type SourceOrigin } from "./origin.ts";
import { nearKey, s, validateObject, type SchemaType, type ObjectFields } from "./schema.ts";

export const REFS_API = "refs/v1";
export const SOURCE_CATEGORIES = ["official", "article", "internal", "meeting", "chat", "data", "oral"] as const;
export const FACT_CATEGORIES = ["availability", "computed", "number", "customer", "name", "hypothesis"] as const;
/** public は「公開されていて、誰に見せてもよい」。省略は false と同じ */
export type Reference = { title: string; location?: string; note?: string; category?: typeof SOURCE_CATEGORIES[number]; public?: boolean; checkedAt?: string; updatedAt?: string };
/** basis.refs は根拠の出典 ID。計算の事実も、元の値が頼る出典を直接並べ、計算は basis.note に書く（事実から事実はたどらない）。
 *  quotes は出典 ID → その出典の該当箇所の原文（照合する人が出典を開く前に食い違いに気づき、開いたら読む場所が分かるように） */
export type Basis = { refs: string[]; quotes?: Record<string, string>; note?: string };
/** verifiedAt は照合した人が basis.refs の出典をすべて開いて claim と照らした日。無ければ未照合 */
export type Fact = { claim: string; category: typeof FACT_CATEGORIES[number]; basis?: Basis; verifiedAt?: string };
export type ReferenceScope = { sources: Record<string, Reference>; facts?: Record<string, Fact> };
/** ページ（Docs は節）と台帳のつながりは factIds だけ。画面に何と書くかはページの citation（記法）が決める。citationIds は描いた出典行の要素 */
export type PageReferenceMeta = { scope: ReferenceScope; factIds?: string[]; citationIds?: string[]; origin?: SourceOrigin };
export type DeckReferenceMeta = Record<string, PageReferenceMeta>;
const dict = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const at = (o: SourceOrigin | undefined, ...keys: (string | number)[]) => keys.reduce<SourceOrigin | undefined>((a, k) => a && childOrigin(a, k), o);
export const validDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const oneLine = s.custom<string>("oneLine", "nonempty single-line string", (v): v is string => typeof v === "string" && !!v.trim() && !/[\r\n\v\u2028\u2029]/u.test(v), () => ({ type: "string", minLength: 1, pattern: "^[^\\r\\n\\u000b\\u2028\\u2029]+$" }));
const date = s.custom<string>("date", "valid YYYY-MM-DD date", validDate, () => ({ type: "string", format: "date" }));
const id = s.custom<string>("referenceId", "ID starting with a letter or digit and containing only letters, digits, _ and -", (v): v is string => typeof v === "string" && ID.test(v), () => ({ type: "string", pattern: ID.source }));
export const referenceIds = s.array(id, { min: 1 });
/** 資料から台帳を指す refs の値（資料のファイルからの相対パス。台帳ファイル 1 つ） */
export const refsPath = s.custom<string>("refsPath", "relative path from this file to one refs/v1 ledger", (v): v is string => typeof v === "string" && !!v.trim(), () => ({ type: "string", minLength: 1 }));
const HTTP = /^https?:\/\//i;
/** ページのリンクになり得る location（読み手が開けるのは http(s) だけ）。社外向けの点検でページのリンクと突き合わせる */
export const linkOf = (r: Reference): string | undefined => r.location && HTTP.test(r.location) ? r.location : undefined;

// 同じ出典へのリンクか。Google の文書は /edit・/view・#slide= が違ってもファイルの ID で、ほかは #… と末尾の / を除いて比べる
export const referenceLinkKey = (u: string) => {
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
// http(s) は書き損じ（https:example.com）を止めるため URL として読めるかも見る
const location = s.custom<string>("location", "single-line source location (valid HTTP(S) URL, app link, file path or speaker and date)", (v): v is string => {
  if (!oneLine.check(v)) return false;
  if (!/^https?:/i.test(v)) return true;
  try { return HTTP.test(v) && ["http:", "https:"].includes(new URL(v).protocol); } catch { return false; }
}, () => ({ type: "string", minLength: 1, pattern: "^[^\\r\\n\\u000b\\u2028\\u2029]+$" }));
const quotesMap = s.custom<Record<string, string>>("quotes", "map from source ID to exact quote", (v): v is Record<string, string> => dict(v) && Object.keys(v).length > 0 && Object.values(v).every((x) => typeof x === "string" && !!x.trim()),
  () => ({ type: "object", minProperties: 1, propertyNames: { pattern: ID.source }, additionalProperties: { type: "string", minLength: 1 } }));
const sourceNeed = { title: oneLine }, sourceOpt = { location, note: s.nonEmptyString(), category: s.enum(SOURCE_CATEGORIES), public: s.boolean(), checkedAt: date, updatedAt: date };
const basisNeed = { refs: referenceIds }, basisOpt = { quotes: quotesMap, note: s.nonEmptyString() };
const objectSchema = (need: ObjectFields, opt: ObjectFields) => ({ type: "object", required: Object.keys(need), properties: Object.fromEntries(Object.entries({ ...need, ...opt }).map(([k, t]) => [k, t.jsonSchema?.() ?? {}])), additionalProperties: false });
const mapType = <T>(name: string, need: ObjectFields, opt: ObjectFields): SchemaType<Record<string, T>> => s.custom(name, "map of definitions keyed by ID", (v): v is Record<string, T> => dict(v), () => ({ type: "object", propertyNames: { pattern: ID.source }, additionalProperties: objectSchema(need, opt) }));
const basis = s.custom<Basis>("basis", "{ refs: [source ID, …], quotes?: { source ID: exact quote }, note?: interpretation of the evidence }", (v): v is Basis => dict(v), () => objectSchema(basisNeed, basisOpt));
const factNeed = { claim: s.nonEmptyString(), category: s.enum(FACT_CATEGORIES) }, factOpt = { basis, verifiedAt: date };
const sourcesType = mapType<Reference>("sources", sourceNeed, sourceOpt);
const factsType = mapType<Fact>("facts", factNeed, factOpt);
// 古い名前（references/v1）を書いたら、新しい名前を示して止める
const SYNONYMS = { references: ["sources"], status: ["verifiedAt"], references_file: ["refs"] };
/** refs/v1 の JSON Schema（kumu schema refs） */
export const refsSchema = () => ({
  $schema: "https://json-schema.org/draft/2020-12/schema", title: `kumu ledger (${REFS_API})`, type: "object", required: ["apiVersion", "kind", "sources"], additionalProperties: false,
  properties: { $schema: { type: "string" }, apiVersion: { const: REFS_API }, kind: { const: "refs" }, sources: sourcesType.jsonSchema!(), facts: factsType.jsonSchema!() },
});
export function requireId(id: string, values: object, kind: string, origin?: SourceOrigin, hint = ""): void {
  if (Object.hasOwn(values, id)) return;
  const keys = Object.keys(values), near = nearKey(id, keys);
  throw new KumuError(`Unknown ID "${id}" in ${kind}${near ? ` (did you mean ${near}?)` : ""}. Defined IDs: ${keys.join(", ") || "none"}. Define it in ${kind} or correct the ID${hint}`, origin);
}
/** 台帳ファイルか（kind か apiVersion が台帳のもの。古い references/v1 も含め、検証で新しい名前を示すため） */
export const isRefsFile = (v: unknown): v is Record<string, unknown> => dict(v) && (v.kind === "refs" || v.apiVersion === REFS_API || v.kind === "references" || v.apiVersion === "references/v1");
/** 台帳ファイル（refs/v1）を検証する。loc はエラーの頭に出す台帳の名前 */
export function validateReferences(v: unknown, origin?: SourceOrigin, loc = "ledger"): ReferenceScope {
  validateObject(v, { apiVersion: s.enum([REFS_API]), kind: s.enum(["refs"]), sources: sourcesType }, { facts: factsType, $schema: s.string() }, { loc, origin, synonyms: SYNONYMS });
  const raw = v as Record<string, unknown>;
  for (const [key, values, need, opt] of [["sources", raw.sources, sourceNeed, sourceOpt], ["facts", raw.facts ?? {}, factNeed, factOpt]] as const) {
    if (!dict(values)) throw new KumuError(`${loc}.${key} must be a map of definitions keyed by ID`, at(origin, key));
    for (const [name, value] of Object.entries(values)) {
      if (!ID.test(name)) throw new KumuError(`${loc}.${key}: ID "${name}" must start with a letter or digit and contain only letters, digits, _ and -`, at(origin, key, name));
      validateObject(value, need, opt, { loc: `${loc}.${key}.${name}`, origin: at(origin, key, name), synonyms: SYNONYMS });
      if (key === "facts" && dict(value) && value.basis !== undefined) validateObject(value.basis, basisNeed, basisOpt, { loc: `${loc}.facts.${name}.basis`, origin: at(origin, key, name, "basis") });
    }
  }
  const scope: ReferenceScope = { sources: raw.sources as Record<string, Reference>, ...(raw.facts !== undefined ? { facts: raw.facts as Record<string, Fact> } : {}) };
  for (const [name, f] of Object.entries(scope.facts ?? {})) {
    f.basis?.refs.forEach((id, i) => requireId(id, scope.sources, "sources", at(origin, "facts", name, "basis", "refs", i)));
    // どの原文がどの出典のものかを取り違えないよう、quotes のキーは basis.refs の出典だけ
    for (const q of Object.keys(f.basis?.quotes ?? {}))
      if (!f.basis!.refs.includes(q)) throw new KumuError(`${loc}.facts.${name}.basis.quotes: "${q}" is missing from basis.refs. Use source IDs from basis.refs (${f.basis!.refs.join(", ")}) as quote keys.`, at(origin, "facts", name, "basis", "quotes", q));
  }
  return scope;
}
