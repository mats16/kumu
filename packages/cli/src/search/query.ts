import { KumuError } from "@kumu/core/errors";

export type Tokenize = (s: string) => string;
export type SearchTerm = { word: string; forms: string };
export const normalizeSearchText = (s: string) => s.normalize("NFKC").toLowerCase();

export function prepareQuery(query: string, tokenize: Tokenize): SearchTerm[] {
  const words = [...new Set(normalizeSearchText(query).split(/\s+/u).filter(Boolean))];
  if (words.length > 128) throw new KumuError("Split the query into searches of at most 128 terms");
  // URL やパスなど記号を含む語は、末尾の日本語だけを活用させない。
  return words.map((word) => ({ word, forms: /^[\p{L}\p{M}\p{N}]+$/u.test(word) ? tokenize(word) : "" }));
}
