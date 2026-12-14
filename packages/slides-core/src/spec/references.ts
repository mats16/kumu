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
  if (typeof deck.refs !== "string" || !deck.refs.trim()) throw new KumuError("Set refs to the path of one refs/v1 ledger relative to deck.json.", at(origin, "refs"));
  const file = fs.resolve(base, deck.refs);
  const data = readJson(file, fs);
  read?.push(file);
  return { scope: validateReferences(data, getOrigin(data) ?? { file, pointer: "" }, deck.refs), parent, file, origin };
}
export function resolveReferences(page: Record<string, any>, ctx?: ReferenceContext): { meta?: PageReferenceMeta; warnings: ReferenceWarning[] } {
  const origin = getOrigin(page), warnings: ReferenceWarning[] = [];
  const fail = (message: string): never => { throw new KumuError(message, at(origin, "factIds")); };
  if (page.factIds !== undefined && !ctx) fail("Standalone pages have no deck ledger. Build from a deck.json with refs.");
  if (page.factIds !== undefined && !referenceIds.check(page.factIds)) fail("Use a nonempty array of fact IDs for factIds.");
  const nestedHint = " Nested decks do not inherit refs. Set refs in the nested deck.json to point to the same ledger.";
  if (!ctx?.scope) {
    if (page.factIds === undefined) return { warnings };
    let outer = ctx?.parent;
    while (outer && !outer.scope) outer = outer.parent;
    fail(`The deck.json listing this page has no refs. Set refs to the ledger path to use factIds.${outer ? nestedHint : ""}`);
  }
  const scope = ctx!.scope!;
  const hint = (id: string) => {
    for (let parent = ctx!.parent; parent; parent = parent.parent) if (Object.hasOwn(parent.scope?.facts ?? {}, id)) return nestedHint;
    return "";
  };
  page.factIds?.forEach((id: string, i: number) => {
    requireId(id, scope.facts ?? {}, "facts", at(origin, "factIds", i), hint(id));
    if (page.factIds.indexOf(id) !== i) warnings.push({ message: `Duplicate fact ID ${id} in factIds. Keep only one occurrence.`, origin: at(origin, "factIds", i) });
  });
  return { meta: { scope, ...(page.factIds ? { factIds: [...new Set<string>(page.factIds)] } : {}), origin }, warnings };
}
