// デッキごとの台帳と、ページが表示・参照する出典を解く。
import { readJson, type VirtualFS } from "@kumu/core/fs";
import { KumuError } from "@kumu/core/errors";
import { getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { at, checkReferenceSelection, checkSourceRef, referenceIds, requireId, sourceType, validateReferences, type PageReferenceMeta, type ReferenceScope, type SourceRef } from "@kumu/core/references";
import type { Part } from "@kumu/core/text";

export type ReferenceContext = { scope: ReferenceScope; parent?: ReferenceContext; inline: boolean; used: Set<string>; origin?: SourceOrigin };
export type ReferenceWarning = { message: string; origin?: SourceOrigin };
export function loadReferences(deck: Record<string, unknown>, base: string, fs: VirtualFS, read: string[] | null, parent?: ReferenceContext): ReferenceContext {
  const origin = getOrigin(deck);
  checkReferenceSelection(deck, origin);
  let scope: ReferenceScope;
  if (Object.hasOwn(deck, "references_file")) {
    if (typeof deck.references_file !== "string" || !deck.references_file.trim()) throw new KumuError("references_file は空でないファイルパスで書く", at(origin, "references_file"));
    const file = fs.resolve(base, deck.references_file);
    const data = readJson(file, fs);
    read?.push(file);
    scope = validateReferences(data, getOrigin(data) ?? { file, pointer: "" }, true);
  } else scope = validateReferences(deck, origin);
  scope.external = parent?.scope.external === true || deck.external === true;
  const used = new Set(Object.values(scope.facts ?? {}).flatMap((f) => f.sources ?? []));
  return { scope, parent, inline: Object.hasOwn(deck, "references"), used, origin };
}
export function unusedReferences(ctx: ReferenceContext): ReferenceWarning[] {
  return ctx.inline ? Object.keys(ctx.scope.references).filter((id) => !ctx.used.has(id)).map((id) => ({ message: `references の ${id} はページの source にも facts の sources にも使われていない。使う定義だけを残す`, origin: at(ctx.origin, "references", id) })) : [];
}
export function resolveReferences(page: Record<string, any>, ctx?: ReferenceContext): { meta?: PageReferenceMeta; parts?: Part[]; warnings: ReferenceWarning[] } {
  const origin = getOrigin(page), warnings: ReferenceWarning[] = [];
  const fail = (message: string, ...keys: (string | number)[]): never => { throw new KumuError(message, at(origin, ...keys)); };
  const warn = (message: string, ...keys: (string | number)[]) => warnings.push({ message, origin: at(origin, ...keys) });
  if ((Array.isArray(page.source) || page.factIds !== undefined) && !ctx) fail("単体ページにはデッキの references・facts がない。deck.json を渡すか source に文字列で書く", page.factIds !== undefined ? "factIds" : "source");
  if (!sourceType.check(page.source ?? "")) fail("source は記法文字列か 1 件以上の出典 ID の配列で書く", "source");
  if (page.factIds !== undefined && !referenceIds.check(page.factIds)) fail("factIds は 1 件以上の事実 ID の配列で書く", "factIds");
  if (!ctx) return { warnings };
  const hint = (id: string, kind: "references" | "facts") => {
    let parent = ctx.parent;
    while (parent) { if (Object.hasOwn(parent.scope[kind] ?? {}, id)) return `。内側のデッキは外側の ${kind} を引き継がない。同じ references_file を内側にも指定する`; parent = parent.parent; }
    return "";
  };
  const refs = new Map<string, { id: string; hidden: boolean; notes: string[] }>();
  let parts: Part[] | undefined;
  if (Array.isArray(page.source)) {
    page.source.forEach((value: SourceRef, i: number) => {
      if (typeof value !== "string") checkSourceRef(value, at(origin, "source", i));
      const r = typeof value === "string" ? { id: value } : value;
      requireId(r.id, ctx.scope.references, "references", at(origin, "source", i, ...(typeof value === "string" ? [] : ["id"])), hint(r.id, "references"));
      ctx.used.add(r.id);
      if (r.hidden && r.note) warn(`source の ${r.id} は hidden: true のため note を描画しない。表示するなら hidden を外す`, "source", i);
      const old = refs.get(r.id);
      if (old) warn(`source の ${r.id} が重複している。1 件にまとめる`, "source", i);
      const notes = r.hidden || !r.note ? [] : [r.note];
      refs.set(r.id, { id: r.id, hidden: old ? old.hidden && r.hidden === true : r.hidden === true, notes: [...new Set([...(old?.notes ?? []), ...notes])] });
    });
    parts = [];
    for (const r of refs.values()) if (!r.hidden) {
      if (parts.length) parts.push("・");
      const ref = ctx.scope.references[r.id]!;
      parts.push(ref.url ? [ref.title, { link: ref.url }] : ref.title);
      if (r.notes.length) parts.push(`（${r.notes.join("・")}）`);
    }
  } else if (typeof page.source === "string" && Object.hasOwn(ctx.scope.references, page.source)) warn(`source が出典 ID と一致する。参照するなら ["${page.source}"] と配列で書く`, "source");
  const factIds = page.factIds === undefined ? undefined : [...new Set<string>(page.factIds)];
  page.factIds?.forEach((id: string, i: number) => {
    requireId(id, ctx.scope.facts ?? {}, "facts", at(origin, "factIds", i), hint(id, "facts"));
    if (page.factIds.indexOf(id) !== i) warn(`factIds の ${id} が重複している。1 件にまとめる`, "factIds", i);
  });
  return { meta: { scope: ctx.scope, source: Array.isArray(page.source) ? "refs" : typeof page.source === "string" ? "text" : "none", refs: [...refs.values()].map(({ id, hidden }) => ({ id, hidden })), ...(factIds ? { factIds } : {}), origin }, parts, warnings };
}
