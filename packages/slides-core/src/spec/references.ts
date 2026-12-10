// デッキごとの台帳と、ページが頼る事実（factIds）を解く。出典行に何と書くかはページの source（記法）が決める。
import { readJson, type VirtualFS } from "@kumu/core/fs";
import { KumuError } from "@kumu/core/errors";
import { getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { at, checkReferenceSelection, referenceIds, requireId, validateReferences, type PageReferenceMeta, type ReferenceScope } from "@kumu/core/references";

export type ReferenceContext = { scope: ReferenceScope; parent?: ReferenceContext; inline: boolean; origin?: SourceOrigin };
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
  return { scope, parent, inline: Object.hasOwn(deck, "references"), origin };
}
export function unusedReferences(ctx: ReferenceContext): ReferenceWarning[] {
  const used = new Set(Object.values(ctx.scope.facts ?? {}).flatMap((f) => f.basis?.refs ?? []));
  return ctx.inline ? Object.keys(ctx.scope.references).filter((id) => !used.has(id)).map((id) => ({ message: `references の ${id} はどの facts の basis.refs にも使われていない。使う定義だけを残す`, origin: at(ctx.origin, "references", id) })) : [];
}
export function resolveReferences(page: Record<string, any>, ctx?: ReferenceContext): { meta?: PageReferenceMeta; warnings: ReferenceWarning[] } {
  const origin = getOrigin(page), warnings: ReferenceWarning[] = [];
  const fail = (message: string): never => { throw new KumuError(message, at(origin, "factIds")); };
  if (page.factIds !== undefined && !ctx) fail("単体ページにはデッキの facts がない。deck.json を渡して組む");
  if (page.factIds !== undefined && !referenceIds.check(page.factIds)) fail("factIds は 1 件以上の事実 ID の配列で書く");
  if (!ctx) return { warnings };
  const hint = (id: string) => {
    for (let parent = ctx.parent; parent; parent = parent.parent) if (Object.hasOwn(parent.scope.facts ?? {}, id)) return "。内側のデッキは外側の facts を引き継がない。同じ references_file を内側にも指定する";
    return "";
  };
  page.factIds?.forEach((id: string, i: number) => {
    requireId(id, ctx.scope.facts ?? {}, "facts", at(origin, "factIds", i), hint(id));
    if (page.factIds.indexOf(id) !== i) warnings.push({ message: `factIds の ${id} が重複している。1 件にまとめる`, origin: at(origin, "factIds", i) });
  });
  return { meta: { scope: ctx.scope, ...(page.factIds ? { factIds: [...new Set<string>(page.factIds)] } : {}), origin }, warnings };
}
