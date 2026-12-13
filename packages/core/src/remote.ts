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
  if (!isDict(v)) return `${showValue(v)} は書けない（{"google": {"fileId": "<ID>"}} の形で書く）`;
  for (const k of Object.keys(v)) {
    if ((REMOTE_KINDS as readonly string[]).includes(k)) continue;
    const near = nearKey(k, REMOTE_KINDS);
    return `知らない書き出し先 ${k}（${near ? `近いもの: ${near}。` : ""}書けるもの: ${REMOTE_KINDS.join("・")}）`;
  }
  const g = v.google;
  if (g === undefined) return undefined;
  if (!isDict(g)) return `google: ${showValue(g)} は書けない（{"fileId": "<ID>"} で書く）`;
  const bad = Object.keys(g).filter((k) => k !== "fileId");
  if (bad.length) return `google: 知らないキー ${bad.join(", ")}（${nearKey(bad[0]!, ["fileId"]) ? "近いもの: fileId。" : ""}書けるもの: fileId）`;
  if (typeof g.fileId !== "string") return "google.fileId がない（Google のファイルの ID を書く）";
  if (ID.test(g.fileId)) return undefined;
  const id = fileId(g.fileId);
  return id !== g.fileId && ID.test(id) ? `google.fileId には URL ではなく ID を書く: "fileId": "${id}"` : `google.fileId ${showValue(g.fileId)} は ID の形でない（英数字・_・- だけ。URL なら /d/ の後ろ）`;
}

export const remoteType: SchemaType<Remote> = {
  name: "remote",
  label: '書き出し先（{"google": {"fileId": "<ID>"}}。Google は deck.json なら Slides、doc.json なら Docs）',
  check: (v): v is Remote => problem(v) === undefined,
  explain: problem,
  jsonSchema: () => ({
    type: "object", additionalProperties: false, description: "Destination. kumu new writes the ID. apply and the Slides plan command read it here.",
    properties: { google: { type: "object", required: ["fileId"], additionalProperties: false,
      properties: { fileId: { type: "string", pattern: "^[\\w-]+$", description: "Google Drive file ID after /d/ in the URL" } } } },
  }),
};
