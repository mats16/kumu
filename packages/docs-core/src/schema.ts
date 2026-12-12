// 文書マニフェストの単一スキーマと検証。
import { KumuError } from "@kumu/core/errors";
import { attachOrigins, childOrigin, getOrigin } from "@kumu/core/origin";
import { s, validateObject } from "@kumu/core/schema";
import { refsPath } from "@kumu/core/references";
import { remoteType } from "@kumu/core/remote";
import { suppressType, validateSuppressions, type Suppression } from "@kumu/core/suppress";
import { RULES } from "./lint.ts";
import { API_VERSION } from "./theme.ts";

const COVER_REQUIRED = { lines: s.array(s.nonEmptyString(), { min: 1 }) };
const COVER_OPTIONAL = { left: s.string(), logo: s.nonEmptyString() };
const APPROVAL_REQUIRED = { section: s.nonEmptyString(), reason: s.nonEmptyString() };
const objectSchema = (required: Record<string, { jsonSchema?: () => object }>, optional: Record<string, { jsonSchema?: () => object }>) => ({
  type: "object", required: Object.keys(required), additionalProperties: false,
  properties: Object.fromEntries(Object.entries({ ...required, ...optional }).map(([k, v]) => [k, v.jsonSchema?.() ?? {}])),
});
const REQUIRED = {
  apiVersion: s.enum([API_VERSION]), kind: s.enum(["document"]), name: s.nonEmptyString(),
  body: s.array(s.nonEmptyString("相対 .md パス"), { min: 1 }),
};
const OPTIONAL = {
  description: s.string("Google Drive のファイルの説明（文字列。省略で既存の説明を保ち、空文字で消す）"),
  theme: s.nonEmptyString(), lang: s.nonEmptyString(),
  cover: s.custom<Record<string, unknown>>("cover", '{"lines": ["題"], "left": "宛先", "logo": "logo.png"}', (v): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v), () => objectSchema(COVER_REQUIRED, COVER_OPTIONAL)),
  title: s.nonEmptyString(), subtitle: s.nonEmptyString(), template: s.nonEmptyString(), original: s.nonEmptyString(), refs: refsPath, remote: remoteType,
  omit: s.array(s.nonEmptyString()),
  skeletonOk: s.array(s.custom<Record<string, unknown>>("skeletonApproval", '{"section": "節名", "reason": "理由"}', (v): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v), () => objectSchema(APPROVAL_REQUIRED, {}))),
  suppress: suppressType(RULES),
};
export const documentSchema = () => ({
  $schema: "https://json-schema.org/draft/2020-12/schema", ...objectSchema(REQUIRED, OPTIONAL),
  allOf: [
    { not: { required: ["cover", "title"] } }, { not: { required: ["cover", "subtitle"] } },
    { if: { required: ["subtitle"] }, then: { required: ["title"] } },
  ],
});
export const documentBrief = () => [...Object.entries(REQUIRED).map(([k, v]) => `${k} (必須): ${v.label}`), ...Object.entries(OPTIONAL).map(([k, v]) => `${k}: ${v.label}`)].join("\n");
export function validateDocument(value: unknown, file: string) {
  const raw = value as Record<string, any> | null;
  if (raw?.apiVersion !== API_VERSION && (raw?.documentId || raw?.body?.content))
    throw new KumuError("Google Docs API の JSON（documents.get）です。入力の doc.json を渡し、Google 側の点検には --document <ファイルまたはURL> を指定してください", { file, pointer: "" });
  attachOrigins(value, file);
  const v = validateObject(value, REQUIRED, OPTIONAL, { loc: file, synonyms: { publish: ["remote"], source: ["original"], references: ["refs"], references_file: ["refs"] } });
  if (v.cover !== undefined) validateObject(v.cover, COVER_REQUIRED, COVER_OPTIONAL, { loc: `${file}.cover`, origin: getOrigin(v.cover) });
  for (const [i, entry] of (v.skeletonOk ?? []).entries()) validateObject(entry, APPROVAL_REQUIRED, {}, { loc: `${file}.skeletonOk[${i}]`, origin: getOrigin(entry) });
  const suppress = v.suppress !== undefined ? validateSuppressions(v.suppress, RULES, `${file}.suppress`, childOrigin(getOrigin(v)!, "suppress")) : undefined;
  if (v.cover && (v.title !== undefined || v.subtitle !== undefined)) throw new KumuError("cover と title / subtitle は一緒に書けない。表紙か先頭の題のどちらかを選ぶ", childOrigin(getOrigin(v)!, "cover"));
  if (v.subtitle && !v.title) throw new KumuError("subtitle には title も書く", childOrigin(getOrigin(v)!, "subtitle"));
  return { ...v, ...(suppress !== undefined ? { suppress } : {}) } as typeof v & { cover?: { lines: string[]; left?: string; logo?: string }; suppress?: Suppression[] };
}
