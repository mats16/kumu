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
  body: s.array(s.nonEmptyString("relative .md path"), { min: 1 }),
};
const OPTIONAL = {
  description: s.string("Google Drive file description (string). Omit to preserve the current description or use an empty string to clear it."),
  theme: s.nonEmptyString(), lang: s.nonEmptyString(),
  cover: s.custom<Record<string, unknown>>("cover", '{"lines": ["Title"], "left": "Recipient", "logo": "logo.png"}', (v): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v), () => objectSchema(COVER_REQUIRED, COVER_OPTIONAL)),
  title: s.nonEmptyString(), subtitle: s.nonEmptyString(), template: s.nonEmptyString(), original: s.nonEmptyString(), refs: refsPath, remote: remoteType,
  omit: s.array(s.nonEmptyString()),
  skeletonOk: s.array(s.custom<Record<string, unknown>>("skeletonApproval", '{"section": "Section name", "reason": "Reason"}', (v): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v), () => objectSchema(APPROVAL_REQUIRED, {}))),
  suppress: suppressType(RULES),
};
export const documentSchema = () => ({
  $schema: "https://json-schema.org/draft/2020-12/schema", ...objectSchema(REQUIRED, OPTIONAL),
  allOf: [
    { not: { required: ["cover", "title"] } }, { not: { required: ["cover", "subtitle"] } },
    { if: { required: ["subtitle"] }, then: { required: ["title"] } },
  ],
});
export function documentBrief(): string {
  const fields: Record<keyof typeof REQUIRED | keyof typeof OPTIONAL, string> = {
    apiVersion: API_VERSION, kind: "document", name: "nonempty string", body: "nonempty array of relative Markdown (.md) paths",
    description: "Google Drive description. Omit to preserve it or set an empty string to clear it",
    theme: "nonempty string", lang: "nonempty string", cover: '{"lines": ["Title"], "left": "Recipient", "logo": "logo.png"}',
    title: "nonempty string", subtitle: "nonempty string", template: "nonempty string", original: "nonempty string",
    refs: "relative path to one refs/v1 ledger", remote: '{"google": {"fileId": "ID"}}', omit: "array of nonempty strings",
    skeletonOk: '[{"section": "Heading", "reason": "Justification"}]', suppress: "array of {rule, reason, match?} for warnings only",
  };
  return Object.entries(fields).map(([k, v]) => `${k}${Object.hasOwn(REQUIRED, k) ? " (required)" : ""}: ${v}`).join("\n");
}
export function validateDocument(value: unknown, file: string) {
  const raw = value as Record<string, any> | null;
  if (raw?.apiVersion !== API_VERSION && (raw?.documentId || raw?.body?.content))
    throw new KumuError("This is a Google Docs API response (documents.get). Pass the source doc.json and use --document <file-or-URL> to check the Google document.", { file, pointer: "" });
  attachOrigins(value, file);
  const v = validateObject(value, REQUIRED, OPTIONAL, { loc: file, synonyms: { publish: ["remote"], source: ["original"], references: ["refs"], references_file: ["refs"] } });
  if (v.cover !== undefined) validateObject(v.cover, COVER_REQUIRED, COVER_OPTIONAL, { loc: `${file}.cover`, origin: getOrigin(v.cover) });
  for (const [i, entry] of (v.skeletonOk ?? []).entries()) validateObject(entry, APPROVAL_REQUIRED, {}, { loc: `${file}.skeletonOk[${i}]`, origin: getOrigin(entry) });
  const suppress = v.suppress !== undefined ? validateSuppressions(v.suppress, RULES, `${file}.suppress`, childOrigin(getOrigin(v)!, "suppress")) : undefined;
  if (v.cover && (v.title !== undefined || v.subtitle !== undefined)) throw new KumuError("Cannot combine cover with title or subtitle. Choose a cover or an opening title.", childOrigin(getOrigin(v)!, "cover"));
  if (v.subtitle && !v.title) throw new KumuError("subtitle requires title", childOrigin(getOrigin(v)!, "subtitle"));
  return { ...v, ...(suppress !== undefined ? { suppress } : {}) } as typeof v & { cover?: { lines: string[]; left?: string; logo?: string }; suppress?: Suppression[] };
}
