// 書き出し先（deck.json・doc.json の remote）。種類ごとに 1 つだけ持つので、配列ではなく種類を名前にしたオブジェクトにする。
import { nearKey, showValue, type SchemaType } from "./schema.ts";

/** Google Slides・Docs の URL（…/d/<ID>/…）から file ID を取り出す。URL でなければそのまま返す。 */
export const fileId = (s: string): string => /\/d\/([\w-]+)/.exec(s)?.[1] ?? s;

export type Remote = { google?: { fileId: string } };
export const REMOTE_KINDS = ["google"] as const;
const ID = /^[\w-]+$/;
const isDict = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** 合わない値の直し方。合えば undefined。 */
function problem(v: unknown): string | undefined {
  if (!isDict(v)) return `Invalid value ${showValue(v)} (expected {"google": {"fileId": "<ID>"}})`;
  for (const k of Object.keys(v)) {
    if ((REMOTE_KINDS as readonly string[]).includes(k)) continue;
    const near = nearKey(k, REMOTE_KINDS);
    return `Unknown destination ${k} (${near ? `Did you mean ${near}? ` : ""}Allowed destinations: ${REMOTE_KINDS.join(", ")})`;
  }
  const g = v.google;
  if (g === undefined) return undefined;
  if (!isDict(g)) return `google: Invalid value ${showValue(g)} (expected {"fileId": "<ID>"})`;
  const bad = Object.keys(g).filter((k) => k !== "fileId");
  if (bad.length) return `google: Unknown key ${bad.join(", ")} (${nearKey(bad[0]!, ["fileId"]) ? "Did you mean fileId? " : ""}Allowed keys: fileId)`;
  if (typeof g.fileId !== "string") return "Missing google.fileId. Specify the Google file ID.";
  if (ID.test(g.fileId)) return undefined;
  const id = fileId(g.fileId);
  return id !== g.fileId && ID.test(id) ? `Use the ID from the URL for google.fileId: "fileId": "${id}"` : `Invalid google.fileId ${showValue(g.fileId)}. Use only letters, digits, _ and - from the ID after /d/ in the URL.`;
}

export const remoteType: SchemaType<Remote> = {
  name: "remote",
  label: 'destination {"google": {"fileId": "<ID>"}} for Google Slides (deck.json) or Docs (doc.json)',
  check: (v): v is Remote => problem(v) === undefined,
  explain: problem,
  jsonSchema: () => ({
    type: "object", additionalProperties: false, description: "Destination. kumu new writes the ID. apply and the Slides plan command read it here.",
    properties: { google: { type: "object", required: ["fileId"], additionalProperties: false,
      properties: { fileId: { type: "string", pattern: "^[\\w-]+$", description: "Google Drive file ID after /d/ in the URL" } } } },
  }),
};
