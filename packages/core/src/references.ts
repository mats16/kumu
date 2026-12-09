// 参照台帳と事実の整合検証。ファイルや描画・lint には依存しない。
import { KumuError } from "./errors.ts";
import { childOrigin, type SourceOrigin } from "./origin.ts";
import { nearKey, s, validateObject, type SchemaType, type ObjectFields } from "./schema.ts";

export const REFERENCE_CATEGORIES = ["official", "article", "internal", "meeting", "chat", "data", "oral"] as const;
export const FACT_CATEGORIES = ["availability", "computed", "number", "customer", "name", "hypothesis"] as const;
export type Reference = { title: string; url?: string; category?: typeof REFERENCE_CATEGORIES[number]; external?: boolean; checkedAt?: string; updatedAt?: string };
export type Fact = { claim: string; category: typeof FACT_CATEGORIES[number]; sources?: string[]; derivedFrom?: string[]; status?: "unverified" | "checked" | "verified" };
export type ReferenceScope = { references: Record<string, Reference>; facts?: Record<string, Fact>; external?: boolean };
export type SourceRef = string | { id: string; note?: string; hidden?: boolean };
export type PageReferenceMeta = { scope: ReferenceScope; source: "text" | "refs" | "none"; refs: { id: string; hidden: boolean }[]; factIds?: string[]; sourceIds?: string[]; origin?: SourceOrigin };
export type DeckReferenceMeta = Record<string, PageReferenceMeta>;
const dict = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const at = (o: SourceOrigin | undefined, ...keys: (string | number)[]) => keys.reduce<SourceOrigin | undefined>((a, k) => a && childOrigin(a, k), o);
export const validDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const oneLine = s.custom<string>("oneLine", "空でない 1 行の文字列", (v): v is string => typeof v === "string" && !!v.trim() && !/[\r\n\v\u2028\u2029]/u.test(v), () => ({ type: "string", minLength: 1, pattern: "^[^\\r\\n\\u000b\\u2028\\u2029]+$" }));
const date = s.custom<string>("date", "実在する YYYY-MM-DD の日付", validDate, () => ({ type: "string", format: "date" }));
const id = s.custom<string>("referenceId", "英数字で始まる ID（英数字・_・-）", (v): v is string => typeof v === "string" && ID.test(v), () => ({ type: "string", pattern: ID.source }));
export const referenceIds = s.array(id, { min: 1 });
const url = s.custom<string>("httpUrl", "http:// または https:// の URL", (v): v is string => { try { return typeof v === "string" && /^https?:\/\//.test(v) && ["http:", "https:"].includes(new URL(v).protocol); } catch { return false; } }, () => ({ type: "string", format: "uri", pattern: "^https?://" }));
const referenceNeed = { title: oneLine }, referenceOpt = { url, category: s.enum(REFERENCE_CATEGORIES), external: s.boolean(), checkedAt: date, updatedAt: date };
const factNeed = { claim: s.nonEmptyString(), category: s.enum(FACT_CATEGORIES) }, factOpt = { sources: referenceIds, derivedFrom: referenceIds, status: s.enum(["unverified", "checked", "verified"] as const) };
const sourceNeed = { id }, sourceOpt = { note: oneLine, hidden: s.boolean() };
const objectSchema = (need: ObjectFields, opt: ObjectFields) => ({ type: "object", required: Object.keys(need), properties: Object.fromEntries(Object.entries({ ...need, ...opt }).map(([k, t]) => [k, t.jsonSchema?.() ?? {}])), additionalProperties: false });
const mapType = <T>(name: string, need: ObjectFields, opt: ObjectFields): SchemaType<Record<string, T>> => s.custom(name, "ID をキーにした定義マップ", (v): v is Record<string, T> => dict(v), () => ({ type: "object", propertyNames: { pattern: ID.source }, additionalProperties: objectSchema(need, opt) }));
export const referencesType = mapType<Reference>("references", referenceNeed, referenceOpt);
export const factsType = mapType<Fact>("facts", factNeed, factOpt);
export const sourceType = s.custom<string | SourceRef[]>("source", "記法文字列か 1 件以上の出典 ID／{ id, note?, hidden? } の配列", (v): v is string | SourceRef[] => typeof v === "string" || Array.isArray(v) && v.length > 0, () => ({ anyOf: [{ type: "string" }, { type: "array", minItems: 1, items: { anyOf: [id.jsonSchema!(), objectSchema(sourceNeed, sourceOpt)] } }] }));
export function checkSourceRef(v: unknown, origin?: SourceOrigin): asserts v is Exclude<SourceRef, string> { validateObject(v, sourceNeed, sourceOpt, { loc: "source", origin }); }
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
    }
  }
  const scope: ReferenceScope = { references: refs as Record<string, Reference>, ...(facts !== undefined ? { facts: facts as Record<string, Fact> } : {}), ...(typeof v.external === "boolean" ? { external: v.external } : {}) };
  for (const [name, f] of Object.entries(scope.facts ?? {})) {
    for (const [key, values, target] of [["sources", f.sources, scope.references], ["derivedFrom", f.derivedFrom, scope.facts!]] as const)
      values?.forEach((id, i) => requireId(id, target, key === "sources" ? "references" : "facts", at(origin, "facts", name, key, i)));
  }
  const done = new Set<string>(), active = new Set<string>();
  const visit = (id: string): void => {
    if (active.has(id)) throw new KumuError(`facts の derivedFrom が循環する: ${[...active, id].join(" → ")}。導出元から自分へ戻る参照を外す`, at(origin, "facts", [...active].at(-1)!, "derivedFrom"));
    if (done.has(id)) return;
    active.add(id);
    for (const next of scope.facts![id]!.derivedFrom ?? []) visit(next);
    active.delete(id); done.add(id);
  };
  Object.keys(scope.facts ?? {}).forEach(visit);
  return scope;
}
/** 事実 ID 自身と導出元を、初出順で 1 回ずつ返す（検証済み DAG）。 */
export function factClosure(facts: Record<string, Fact>, ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const visit = (id: string): void => { if (seen.has(id)) return; seen.add(id); for (const next of facts[id]?.derivedFrom ?? []) visit(next); };
  ids.forEach(visit);
  return [...seen];
}
