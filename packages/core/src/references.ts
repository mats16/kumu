// 参照台帳と事実の整合検証。ファイルや描画・lint には依存しない。
import { KumuError } from "./errors.ts";
import { childOrigin, type SourceOrigin } from "./origin.ts";
import { nearKey, s, validateObject, type SchemaType, type ObjectFields } from "./schema.ts";

export const REFERENCE_CATEGORIES = ["official", "article", "internal", "meeting", "chat", "data", "oral"] as const;
export const FACT_CATEGORIES = ["availability", "computed", "number", "customer", "name", "hypothesis"] as const;
/** public は「公開されていて、誰に見せてもよい」。省略は false と同じ */
export type Reference = { title: string; location?: string; note?: string; category?: typeof REFERENCE_CATEGORIES[number]; public?: boolean; checkedAt?: string; updatedAt?: string };
/** basis.refs は根拠の出典 ID。計算の事実も、元の値が頼る出典を直接並べ、計算は basis.note に書く（事実から事実はたどらない） */
export type Basis = { refs: string[]; note?: string };
export type Fact = { claim: string; category: typeof FACT_CATEGORIES[number]; basis?: Basis; status?: "unverified" | "checked" | "verified" };
export type ReferenceScope = { references: Record<string, Reference>; facts?: Record<string, Fact> };
/** ページと台帳のつながりは factIds だけ。画面に何と書くかはページの source（記法）が決める。sourceIds は描いた出典行の要素 */
export type PageReferenceMeta = { scope: ReferenceScope; factIds?: string[]; sourceIds?: string[]; origin?: SourceOrigin };
export type DeckReferenceMeta = Record<string, PageReferenceMeta>;
const dict = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const at = (o: SourceOrigin | undefined, ...keys: (string | number)[]) => keys.reduce<SourceOrigin | undefined>((a, k) => a && childOrigin(a, k), o);
export const validDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const oneLine = s.custom<string>("oneLine", "空でない 1 行の文字列", (v): v is string => typeof v === "string" && !!v.trim() && !/[\r\n\v\u2028\u2029]/u.test(v), () => ({ type: "string", minLength: 1, pattern: "^[^\\r\\n\\u000b\\u2028\\u2029]+$" }));
const date = s.custom<string>("date", "実在する YYYY-MM-DD の日付", validDate, () => ({ type: "string", format: "date" }));
const id = s.custom<string>("referenceId", "英数字で始まる ID（英数字・_・-）", (v): v is string => typeof v === "string" && ID.test(v), () => ({ type: "string", pattern: ID.source }));
export const referenceIds = s.array(id, { min: 1 });
const HTTP = /^https?:\/\//i;
/** ページのリンクになり得る location（読み手が開けるのは http(s) だけ）。社外向けの点検でページのリンクと突き合わせる */
export const linkOf = (r: Reference): string | undefined => r.location && HTTP.test(r.location) ? r.location : undefined;
// http(s) は書き損じ（https:example.com）を止めるため URL として読めるかも見る
const location = s.custom<string>("location", "出典を確かめに開く 1 行の場所（http(s) の URL・アプリのリンク・ファイルのパス・誰がいつ言ったか）。http(s) なら正しい URL", (v): v is string => {
  if (!oneLine.check(v)) return false;
  if (!/^https?:/i.test(v)) return true;
  try { return HTTP.test(v) && ["http:", "https:"].includes(new URL(v).protocol); } catch { return false; }
}, () => ({ type: "string", minLength: 1, pattern: "^[^\\r\\n\\u000b\\u2028\\u2029]+$" }));
const referenceNeed = { title: oneLine }, referenceOpt = { location, note: s.nonEmptyString(), category: s.enum(REFERENCE_CATEGORIES), public: s.boolean(), checkedAt: date, updatedAt: date };
const basisNeed = { refs: referenceIds }, basisOpt = { note: s.nonEmptyString() };
const objectSchema = (need: ObjectFields, opt: ObjectFields) => ({ type: "object", required: Object.keys(need), properties: Object.fromEntries(Object.entries({ ...need, ...opt }).map(([k, t]) => [k, t.jsonSchema?.() ?? {}])), additionalProperties: false });
const mapType = <T>(name: string, need: ObjectFields, opt: ObjectFields): SchemaType<Record<string, T>> => s.custom(name, "ID をキーにした定義マップ", (v): v is Record<string, T> => dict(v), () => ({ type: "object", propertyNames: { pattern: ID.source }, additionalProperties: objectSchema(need, opt) }));
const basis = s.custom<Basis>("basis", "{ refs: [出典 ID, …], note?: 根拠をどう読んだか }", (v): v is Basis => dict(v), () => objectSchema(basisNeed, basisOpt));
const factNeed = { claim: s.nonEmptyString(), category: s.enum(FACT_CATEGORIES) }, factOpt = { basis, status: s.enum(["unverified", "checked", "verified"] as const) };
export const referencesType = mapType<Reference>("references", referenceNeed, referenceOpt);
export const factsType = mapType<Fact>("facts", factNeed, factOpt);
export function requireId(id: string, values: object, kind: string, origin?: SourceOrigin, hint = ""): void {
  if (Object.hasOwn(values, id)) return;
  const keys = Object.keys(values), near = nearKey(id, keys);
  throw new KumuError(`${kind} に ID「${id}」がない${near ? `（${near} のことなら、そう書く）` : ""}。定義済み: ${keys.join("・") || "なし"}。${kind} に定義するか ID を直す${hint}`, origin);
}
export function checkReferenceSelection(v: Record<string, unknown>, origin?: SourceOrigin): void {
  if (Object.hasOwn(v, "references_file") && ["references", "facts"].some((k) => Object.hasOwn(v, k))) throw new KumuError("references_file は references・facts と同時に書けない。インライン定義か外部ファイルのどちらかを選ぶ", at(origin, "references_file"));
}
export function validateReferences(v: Record<string, unknown>, origin?: SourceOrigin, file = false): ReferenceScope {
  if (file) validateObject(v, { apiVersion: s.enum(["references/v1"]), kind: s.enum(["references"]), references: referencesType }, { facts: factsType, $schema: s.string() }, { loc: "参照ファイル", origin });
  const refs = Object.hasOwn(v, "references") ? v.references : {}, facts = v.facts;
  for (const [key, values, need, opt] of [["references", refs, referenceNeed, referenceOpt], ["facts", Object.hasOwn(v, "facts") ? facts : {}, factNeed, factOpt]] as const) {
    if (!dict(values)) throw new KumuError(`${key} は ID をキーにした定義マップで書く`, at(origin, key));
    for (const [name, value] of Object.entries(values)) {
      if (!ID.test(name)) throw new KumuError(`${key} の ID「${name}」は英数字で始め、英数字・_・- で書く`, at(origin, key, name));
      validateObject(value, need, opt, { loc: `${key}.${name}`, origin: at(origin, key, name) });
      if (key === "facts" && dict(value) && value.basis !== undefined) validateObject(value.basis, basisNeed, basisOpt, { loc: `facts.${name}.basis`, origin: at(origin, key, name, "basis") });
    }
  }
  const scope: ReferenceScope = { references: refs as Record<string, Reference>, ...(facts !== undefined ? { facts: facts as Record<string, Fact> } : {}) };
  for (const [name, f] of Object.entries(scope.facts ?? {}))
    f.basis?.refs.forEach((id, i) => requireId(id, scope.references, "references", at(origin, "facts", name, "basis", "refs", i)));
  return scope;
}
