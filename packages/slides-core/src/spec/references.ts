// デッキの refs（台帳ファイルのパス）と、ページが頼る事実（factIds）を解く。出典行に何と書くかはページの citation（記法）が決める。
import { readJson, type VirtualFS } from "@kumu/core/fs";
import { KumuError } from "@kumu/core/errors";
import { getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { at, referenceIds, requireId, validateReferences, type PageReferenceMeta, type ReferenceScope } from "@kumu/core/references";

/** scope はこのデッキの refs が指す台帳（refs がなければ無い。内側のデッキは外側の台帳を引き継がない） */
export type ReferenceContext = { scope?: ReferenceScope; parent?: ReferenceContext; file?: string; origin?: SourceOrigin };
export type ReferenceWarning = { message: string; origin?: SourceOrigin };
export function loadReferences(deck: Record<string, unknown>, base: string, fs: VirtualFS, read: string[] | null, parent?: ReferenceContext): ReferenceContext {
  const origin = getOrigin(deck);
  if (!Object.hasOwn(deck, "refs")) return { parent, origin };
  if (typeof deck.refs !== "string" || !deck.refs.trim()) throw new KumuError("refs は台帳ファイル（refs/v1）1 つへのパスで書く（deck.json からの相対）", at(origin, "refs"));
  const file = fs.resolve(base, deck.refs);
  const data = readJson(file, fs);
  read?.push(file);
  return { scope: validateReferences(data, getOrigin(data) ?? { file, pointer: "" }, deck.refs), parent, file, origin };
}
export function resolveReferences(page: Record<string, any>, ctx?: ReferenceContext): { meta?: PageReferenceMeta; warnings: ReferenceWarning[] } {
  const origin = getOrigin(page), warnings: ReferenceWarning[] = [];
  const fail = (message: string): never => { throw new KumuError(message, at(origin, "factIds")); };
  if (page.factIds !== undefined && !ctx) fail("単体ページにはデッキの台帳がない。refs を書いた deck.json を渡して組む");
  if (page.factIds !== undefined && !referenceIds.check(page.factIds)) fail("factIds は 1 件以上の事実 ID の配列で書く");
  if (!ctx?.scope) {
    if (page.factIds === undefined) return { warnings };
    let outer = ctx?.parent;
    while (outer && !outer.scope) outer = outer.parent;
    fail(`このページを並べた deck.json に refs（台帳ファイルのパス）がない。factIds を書くなら refs を書く${outer ? "。内側のデッキは外側の refs を引き継がないので、同じ台帳を内側の deck.json にも refs で指す" : ""}`);
  }
  const scope = ctx!.scope!;
  const hint = (id: string) => {
    for (let parent = ctx!.parent; parent; parent = parent.parent) if (Object.hasOwn(parent.scope?.facts ?? {}, id)) return "。内側のデッキは外側の refs を引き継がない。同じ台帳を内側の deck.json にも refs で指す";
    return "";
  };
  page.factIds?.forEach((id: string, i: number) => {
    requireId(id, scope.facts ?? {}, "facts", at(origin, "factIds", i), hint(id));
    if (page.factIds.indexOf(id) !== i) warnings.push({ message: `factIds の ${id} が重複している。1 件にまとめる`, origin: at(origin, "factIds", i) });
  });
  return { meta: { scope, ...(page.factIds ? { factIds: [...new Set<string>(page.factIds)] } : {}), origin }, warnings };
}
