// レイアウトや外部の composer は実行せず、書かれた本文とファイル間の参照を別々に保存する。
import { htmlSummary } from "@kumu/slides-html/source";
import { defaultFs } from "@kumu/core/fs";
import { isRefsFile, validateReferences, type ReferenceScope } from "@kumu/core/references";
import { Doc } from "@kumu/docs-core/doc";
import { docSections } from "@kumu/docs-core/sections";
import { parseMarkdown } from "@kumu/docs-core/md";
import { defaultTheme } from "@kumu/docs-core/theme";
import { isDict } from "@kumu/elements/spec/schema";
import { inlineFields, jsonFields, type Field } from "./source-text.ts";

type DeckLinks = { type: "deck"; pages: string[]; refs?: string };
type PageLinks = { type: "page"; base?: string };
export type Metadata = { title: string } & (
  | { kind: "slides"; type: "html"; pageCount: number }
  | (DeckLinks & { kind: "slides" })
  | (PageLinks & { kind: "slides"; factIds: string[] })
  | { kind: "canvas"; type: "canvas"; nodeCount: number }
  | { kind: "docs"; type: "document"; factIds: string[]; refs?: string; subtitle: string }
  | { kind: "refs"; type: "ledger"; scope: ReferenceScope }
);
export type Kind = Metadata["kind"];
export type Entry = { fields: Field[]; key?: string };
export type Extracted = { meta: Metadata; entries: Entry[] };

const ledgerFields = (...values: (string | undefined)[]): Field[] => values.flatMap((text) => text ? [{ text }] : []);

const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const string = (v: unknown) => typeof v === "string" ? v : "";

// 探索範囲の内外を問わず同じ参照をたどる。範囲外では本文と事実 ID を読み取らない。
export function slideLinks(v: unknown): DeckLinks | PageLinks | undefined {
  if (!isDict(v) || v.apiVersion !== "slides/v1") return;
  if (v.kind === "deck") return { type: "deck", pages: strings(v.pages), refs: string(v.refs) || undefined };
  if (v.kind === "page" || v.kind === "element")
    return { type: "page", base: v.type === "spotlight" ? string(v.base) : undefined };
}

type DocumentMetadata = Extract<Metadata, { type: "document" }>;

export function documentMetadata(v: Record<string, unknown>): DocumentMetadata | undefined {
  if (v.apiVersion !== "docs/v1" || v.kind !== "document") return;
  return {
    kind: "docs", type: "document", title: string(v.title) || string(v.name), subtitle: string(v.subtitle),
    refs: string(v.refs) || undefined, factIds: [],
  };
}

export function jsonMetadata(v: unknown): Exclude<Metadata, { type: "document" | "ledger" | "html" }> | undefined {
  if (!isDict(v)) return;
  const title = string(v.title) || string(v.name);
  const links = slideLinks(v);
  if (links) {
    return links.type === "deck" ? { kind: "slides", title, ...links }
      : { kind: "slides", title, ...links, factIds: strings(v.factIds) };
  } else if (v.apiVersion === "canvas/v1" && v.kind === "canvas") {
    return { kind: "canvas", type: "canvas", title, nodeCount: Array.isArray(v.nodes) ? v.nodes.length : 0 };
  }
}

export function htmlSource(text: string): Extracted | undefined {
  const doc = htmlSummary(text);
  if (!doc) return;
  return {
    meta: { kind: "slides", type: "html", title: doc.title, pageCount: doc.pageCount },
    entries: [{ fields: ledgerFields(doc.title) }, ...doc.fields().map((page, i) => ({ key: String(i + 1), fields: page.map(text => ({ text })) }))],
  };
}

export function jsonSource(v: unknown, file: string): Extracted | undefined {
  if (!isDict(v)) return;
  if (isRefsFile(v)) {
    const scope = validateReferences(v, { file, pointer: "" }, file);
    return { meta: { kind: "refs", type: "ledger", title: "", scope }, entries: [
      ...Object.entries(scope.sources).map(([id, r]) => ({ key: "sources/" + id, fields: ledgerFields(id, r.title, r.location, r.note, r.category) })),
      ...Object.entries(scope.facts ?? {}).map(([id, f]) => ({
        key: "facts/" + id, fields: ledgerFields(id, f.claim, f.category, f.basis?.note, ...Object.values(f.basis?.quotes ?? {})),
      })),
    ] };
  }
  const meta = jsonMetadata(v);
  if (!meta) return;
  const fields = jsonFields(v, v.kind === "element" ? "element" : meta.type);
  return { meta, entries: [{ fields }] };
}

export function markdownSource(text: string, file: string, data: Record<string, unknown>): Extracted | undefined {
  const meta = documentMetadata(data);
  if (!meta) return;
  // 原稿の索引に画像の実体は不要。図を描画せず題だけを読む。
  const d = new Doc(file, { theme: defaultTheme(), fs: { ...defaultFs, exists: () => true } });
  const blocks: Field[][] = [];
  parseMarkdown(d, text, file, (block, line, raw, literal, starts) => {
    if (!raw) return;
    const fields = blocks[block] ??= [];
    if (literal) fields.push({ line, text: raw });
    else fields.push(...inlineFields(raw, "docs", { line }, starts));
  });
  const sections = docSections(d);
  const entries: Entry[] = sections.map(({ start, end }) => ({ fields: blocks.slice(start, end).flat() }));
  const factIds = sections.flatMap((e) => e.factIds ?? []);
  return { meta: { ...meta, factIds }, entries: [{ fields: jsonFields(data, "document") }, ...entries] };
}
