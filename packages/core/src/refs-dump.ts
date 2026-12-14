// 出典の照合に使う Markdown（kumu refs-dump）。台帳と、書いたページ（Docs は節）を並べるだけで、中身が出典と合うかは判定しない。
import { KumuError } from "./errors.ts";
import { canonJson } from "./json.ts";
import { escapeInline, list, note, quoteLines, sourceText } from "./refs-markdown.ts";
import { factIssues } from "./reference-lint.ts";
import type { SourceOrigin } from "./origin.ts";
import type { Fact, Reference, ReferenceScope } from "./references.ts";

/** 資料の 1 単位（Slides はページ、Docs は節）。name は p3・§2 のような短い名前、parts は並べる本文（lang は囲みの言語）。factIds は組むときと同じ検証を通した ID */
export type RefsDumpUnit = { name: string; title: string; parts: { label?: string; lang: string; text: string }[]; factIds: string[] };
const fenced = (text: string, lang: string) => { const f = "`".repeat(Math.max(3, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length + 1))); return `${f}${lang}\n${text}\n${f}`; };

/** ledgers は資料が読む台帳（入れ子のデッキはそれぞれの台帳）。units が null なら台帳だけのダンプ（ページの欄を出さない）。
 *  filtered は units を --pages で絞ったか（絞ったら、そこから届く事実と出典だけを出す） */
export function refsDump(units: RefsDumpUnit[] | null, o: { file: string; ledgers: readonly { scope: ReferenceScope; origin?: SourceOrigin }[]; today?: string; filtered?: boolean; unit?: "pages" | "sections" }): string {
  // shortcut: 入れ子のデッキの台帳を ID で 1 つにまとめるので、同じ ID を別の定義にしたデッキは出せない. 別々の台帳を並べたい使い方が出たら台帳ごとに分ける
  const merged: Required<ReferenceScope> = { sources: {}, facts: {} };
  for (const { scope, origin } of o.ledgers) for (const kind of ["sources", "facts"] as const)
    for (const [id, v] of Object.entries(scope[kind] ?? {})) {
      if (Object.hasOwn(merged[kind], id) && canonJson(merged[kind][id]) !== canonJson(v)) throw new KumuError(`Nested decks define ${kind} ID "${id}" differently. Use the same refs file or combine the ledgers with kumu refs-merge.`, origin);
      (merged[kind] as Record<string, Reference | Fact>)[id] = v;
    }
  const unit = o.unit ?? "pages", shown = units ?? [];
  const factIds = Object.keys(merged.facts).filter((id) => !o.filtered || shown.some((p) => p.factIds.includes(id)));
  const cites = (f: string, id: string) => !!merged.facts[f]!.basis?.refs.includes(id);
  const relies = (p: RefsDumpUnit, id: string) => p.factIds.some((f) => cites(f, id));
  const refIds = Object.keys(merged.sources).filter((id) => !o.filtered || factIds.some((f) => cites(f, id)));
  const unitList = (ps: RefsDumpUnit[]) => units ? `, ${unit}: ${list(ps.map((p) => p.name))}` : "";
  const stale = new Set<string>();
  const factLines = factIds.flatMap((id) => {
    const f = merged.facts[id]!, issues = factIssues(merged, id, o.today);
    issues.stale.forEach((s) => stale.add(s));
    const rules = issues.rules.map((r) => r === "stale-source" ? `ref/${r} (${list(issues.stale)})` : r === "unverified-fact" && issues.reread.length ? `ref/${r} (rechecked: ${list(issues.reread)})` : `ref/${r}`);
    return [`- ${escapeInline(id)} ${escapeInline(JSON.stringify(f.claim))} — category: ${f.category}, verifiedAt: ${f.verifiedAt ?? "none"}, basis: ${list(f.basis?.refs ?? [])}${note("basis.note", f.basis?.note)}${unitList(shown.filter((p) => p.factIds.includes(id)))}${rules.length ? `, lint: ${rules.join(", ")}` : ""}`, ...quoteLines(f)];
  });
  const refLines = refIds.map((id) => {
    const r = merged.sources[id]!, { head, keys } = sourceText(r);
    return `- ${escapeInline(id)} ${head} — ${[...keys, `facts: ${list(factIds.filter((f) => cites(f, id)))}`].join(", ")}${unitList(shown.filter((p) => relies(p, id)))}${note("note", r.note)}${stale.has(id) ? ", lint: ref/stale-source" : ""}`;
  });
  const what = units ? `Each fact lists the ${unit} linked to it. Each source lists the ${unit} linked through basis.refs, regardless of visible citations. Check the facts against the sources and the ${unit} against the facts.` : "This report lists the ledger without verifying whether the sources support the facts.";
  return [
    `# Sources and facts: ${escapeInline(o.file)}${o.today ? ` (${o.today})` : ""}`,
    "",
    `${what} Quotes are copied from basis.quotes. Open the sources to verify them. Only lint rules based on facts and sources are included.`,
    "",
    "## Facts",
    "",
    ...(factLines.length ? factLines : ["none"]),
    "",
    "## Sources",
    "",
    ...(refLines.length ? refLines : ["none"]),
    ...(units ? ["", `## Original ${unit}`, ...shown.flatMap((p) => ["", `### ${escapeInline(p.name)} (${escapeInline(p.title)})`,
      ...p.parts.flatMap((x) => [...(x.label ? ["", escapeInline(x.label)] : []), "", fenced(x.text, x.lang)])])] : []),
    "",
  ].join("\n");
}
