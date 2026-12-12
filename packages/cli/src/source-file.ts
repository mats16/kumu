import { createHash } from "node:crypto";
import { KumuError } from "@kumu/core/errors";

export class ConflictError extends KumuError {}
export class ForbiddenError extends KumuError {}

export const sha256 = (text: string): string => `sha256:${createHash("sha256").update(text).digest("hex")}`;

/** 既存 JSON ファイルのインデントと末尾改行を検出する。 */
function detectFormat(raw: string): { indent: string | number; trailingNewline: boolean } {
  const trailingNewline = raw.endsWith("\n");
  for (const line of raw.split(/\r?\n/)) {
    const m = /^(\t+| +)\S/.exec(line);
    if (m) return { indent: m[1]!.startsWith("\t") ? "\t" : m[1]!.length, trailingNewline };
  }
  return { indent: 2, trailingNewline: true };
}

export function formatJsonLike(value: unknown, raw: string): string {
  const { indent, trailingNewline } = detectFormat(raw);
  return JSON.stringify(value, null, indent) + (trailingNewline ? "\n" : "");
}
