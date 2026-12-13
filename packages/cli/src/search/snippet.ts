import { codePoints } from "@kumu/core/py";
import type { Field } from "./source-text.ts";
import { normalizeSearchText, type SearchTerm } from "./query.ts";

// ㍿ の展開や半角カナと濁点の結合があっても、原文の書記素の先頭に戻す。
function originalOffset(text: string, normalized: string, offset: number) {
  if (text === normalized) return offset;
  let pos = 0;
  for (const { segment, index } of new Intl.Segmenter().segment(text)) {
    pos += normalizeSearchText(segment).length;
    if (pos > offset) return index;
  }
  return text.length;
}

function excerptAt(field: Field, normalized: string, offset: number) {
  const pos = originalOffset(field.text, normalized, offset);
  const prefix = field.text.slice(0, pos).replace(/\s+/gu, " ");
  const start = Math.max(0, codePoints(prefix).length - 48), chars = codePoints(field.text.replace(/\s+/gu, " "));
  const snippet = (start ? "…" : "") + chars.slice(start, start + 180).join("") + (start + 180 < chars.length ? "…" : "");
  let line = field.line;
  if (line !== undefined && field.continuations) for (const start of field.continuations) {
    if (start > pos) break;
    line++;
  }
  return { pointer: field.pointer, line, snippet };
}

export function excerpt(fields: Field[], terms: SearchTerm[], findForm: (text: string, forms: string[]) => number) {
  for (const field of fields) {
    const text = normalizeSearchText(field.text);
    for (const { word } of terms) {
      const pos = text.indexOf(word);
      if (pos >= 0) return excerptAt(field, text, pos);
    }
  }
  const forms = terms.map((t) => t.forms).filter(Boolean);
  if (forms.length) for (const field of fields) {
    const text = normalizeSearchText(field.text), pos = findForm(text, forms);
    if (pos >= 0) return excerptAt(field, text, pos);
  }
  return excerptAt(fields[0]!, fields[0]!.text, 0);
}
