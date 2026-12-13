import { referenceLinkKey, type Fact, type Reference, type ReferenceScope } from "./references.ts";

/** file は台帳の実体パス。表示用の別名は照合に使わない。 */
export type MatchedLedger = { file: string; scope: ReferenceScope; matches: ReadonlySet<string> };
export type ReferenceMatches = ReturnType<typeof matchingReferences>;

const newer = (a?: string, b?: string) => (b ?? "").localeCompare(a ?? "");

export function matchingReferences(ledgers: readonly MatchedLedger[], localFile?: (location: string, ledgerPath: string) => string | undefined) {
  type Use = { file: string; id: string; r: Reference; matched: boolean };
  const groups = new Map<string, Use[]>();
  const facts: { file: string; id: string; fact: Fact; basis: { id: string; title: string }[]; date?: string }[] = [];
  for (const { file, scope, matches } of ledgers) {
    for (const [id, r] of Object.entries(scope.sources)) {
      // Interview: 定例 のようなメモも URL と解釈できるので、URL の集約は :// 形式だけに限る
      let key = JSON.stringify(["entry", file, id]);
      const url = r.location && /^[a-z][a-z\d+.-]*:\/\//i.test(r.location) && URL.canParse(r.location) ? new URL(r.location) : undefined;
      const path = r.location && (!url || url.protocol === "file:") ? localFile?.(r.location, file) : undefined;
      if (path) key = JSON.stringify(["file", path]);
      else if (r.location) key = JSON.stringify(url ? ["url", referenceLinkKey(r.location)] : ["local", file, r.location]);
      const uses = groups.get(key) ?? [];
      uses.push({ file, id, r, matched: matches.has("sources/" + id) });
      groups.set(key, uses);
    }
    for (const [id, f] of Object.entries(scope.facts ?? {})) {
      if (!matches.has("facts/" + id)) continue;
      const refs = f.basis?.refs ?? [], date = refs.map((x) => scope.sources[x]?.checkedAt).filter(Boolean).sort(newer)[0];
      const basis = refs.map((id) => ({ id, title: scope.sources[id]?.title ?? "" }));
      facts.push({ file, id, fact: f, basis, date });
    }
  }
  // 1 つの記録が当たれば同じ文書の記録をすべて出す。当たった古い記録だけを出すと、題や note を書き直した新しい記録を読み落とすため
  const sources = [...groups.values()].filter((uses) => uses.some((u) => u.matched)).map((uses) => uses.sort((a, b) => newer(a.r.checkedAt, b.r.checkedAt))).sort((a, b) => newer(a[0]!.r.checkedAt, b[0]!.r.checkedAt));
  facts.sort((a, b) => newer(a.date, b.date));
  return { ledgerCount: ledgers.length, sources, facts };
}
