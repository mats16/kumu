// 出典の照合に使う Markdown（kumu facts）。台帳と書いたページの JSON を並べるだけで、中身が出典と合うかは判定しない。
import { KumuError } from "./errors.ts";
import { canonJson } from "./json.ts";
import { factIssues } from "./reference-lint.ts";
import type { SourceOrigin } from "./origin.ts";
import { factClosure, type Fact, type Reference, type ReferenceScope } from "./references.ts";

type Json = Record<string, unknown>;
/** factIds と sources は組むときと同じ検証（resolveReferences）を通した ID。spotlight は自分の JSON と、事実と出典を持つ元のページ（base）を持つ */
export type FactSheetPage = { page: number; file: string; json: Json; base?: { file: string; json: Json }; factIds: string[]; sources: string[] };
const escapeInline = (text: string) => text.replace(/[\\*`_[\]<>()~&]/gu, "\\$&");
const list = (xs: string[]) => xs.length ? xs.map(escapeInline).join("・") : "なし";
const fenced = (text: string) => { const f = "`".repeat(Math.max(3, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length + 1))); return `${f}json\n${text}\n${f}`; };

/** ledgers はデッキごとの台帳（入れ子も、ページのない親も） */
export function factSheet(input: FactSheetPage[], o: { file: string; ledgers: readonly { scope: ReferenceScope; origin?: SourceOrigin }[]; today?: string; pages?: readonly number[] }): string {
  // shortcut: 入れ子のデッキの台帳を ID で 1 つにまとめるので、同じ ID を別の定義にしたデッキは出せない. 別々の台帳を並べたい使い方が出たら台帳ごとに分ける
  const merged: Required<ReferenceScope> = { references: {}, facts: {} };
  for (const { scope, origin } of o.ledgers) for (const kind of ["references", "facts"] as const)
    for (const [id, v] of Object.entries(scope[kind] ?? {})) {
      if (Object.hasOwn(merged[kind], id) && canonJson(merged[kind][id]) !== canonJson(v)) throw new KumuError(`入れ子のデッキで ${kind} の ID「${id}」が別の定義になっている。同じ references_file を使うか、ID を分ける`, origin);
      (merged[kind] as Record<string, Reference | Fact>)[id] = v;
    }
  const pages = input.filter((p) => !o.pages || o.pages.includes(p.page)).map((p) => ({ ...p, deps: factClosure(merged.facts, p.factIds) }));
  const factIds = Object.keys(merged.facts).filter((id) => !o.pages || pages.some((p) => p.deps.includes(id)));
  const refIds = Object.keys(merged.references).filter((id) => !o.pages || factIds.some((f) => merged.facts[f]!.sources?.includes(id)) || pages.some((p) => p.sources.includes(id)));
  const pageList = (ps: typeof pages) => list(ps.map((p) => `p${p.page}`));
  const stale = new Set<string>();
  const factLines = factIds.map((id) => {
    const f = merged.facts[id]!, issues = factIssues(merged, id, o.today);
    issues.stale.forEach((s) => stale.add(s));
    const rules = issues.rules.map((r) => r === "stale-source" ? `ref/${r}（${list(issues.stale)}）` : `ref/${r}`);
    return `- ${escapeInline(id)} ${escapeInline(JSON.stringify(f.claim))} — category: ${f.category}・status: ${f.status ?? "unverified"}・sources: ${list(f.sources ?? [])}・derivedFrom: ${list(f.derivedFrom ?? [])}・pages: ${pageList(pages.filter((p) => p.deps.includes(id)))}${rules.length ? `・lint: ${rules.join("・")}` : ""}`;
  });
  const refLines = refIds.map((id) => {
    const r = merged.references[id]!, keys = (["category", "external", "checkedAt", "updatedAt"] as const).filter((k) => r[k] !== undefined).map((k) => `${k}: ${r[k]}`);
    return `- ${escapeInline(id)} ${escapeInline(r.title)}${r.url ? ` <${new URL(r.url).href}>` : ""} — ${[...keys, `facts: ${list(factIds.filter((f) => merged.facts[f]!.sources?.includes(id)))}`, `pages: ${pageList(pages.filter((p) => p.sources.includes(id)))}`].join("・")}${stale.has(id) ? "・lint: ref/stale-source" : ""}`;
  });
  return [
    `# 出典と事実: ${escapeInline(o.file)}${o.today ? `（${o.today}）` : ""}`,
    "",
    "kumu は台帳とページを並べるだけで、出典が事実を裏づけるか、ページが事実と同じことを言っているかは判定していない。facts の pages は factIds から derivedFrom でたどれるページ、references の pages は source に書いたページ（hidden も含む）。lint は事実と出典だけで決まる規則。",
    "",
    "## 事実（facts）",
    "",
    ...(factLines.length ? factLines : ["なし"]),
    "",
    "## 出典（references）",
    "",
    ...(refLines.length ? refLines : ["なし"]),
    "",
    "## ページ（書いた JSON。apiVersion・kind は除く）",
    ...pages.flatMap((p) => ["", `### p${p.page}（${escapeInline(p.file)}${p.base ? "・spotlight" : ""}）`, "", fenced(JSON.stringify(p.json, null, 2)),
      ...(p.base ? ["", `覆う前の元のページ（${escapeInline(p.base.file)}。factIds と source はこちら）:`, "", fenced(JSON.stringify(p.base.json, null, 2))] : [])]),
    "",
  ].join("\n");
}
