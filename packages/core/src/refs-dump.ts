// 出典の照合に使う Markdown（kumu refs-dump）。台帳と、書いたページ（Docs は節）を並べるだけで、中身が出典と合うかは判定しない。
import { KumuError } from "./errors.ts";
import { canonJson } from "./json.ts";
import { factIssues } from "./reference-lint.ts";
import type { SourceOrigin } from "./origin.ts";
import type { Fact, Reference, ReferenceScope } from "./references.ts";

/** 資料の 1 単位（Slides はページ、Docs は節）。name は p3・§2 のような短い名前、parts は並べる本文（lang は囲みの言語）。factIds は組むときと同じ検証を通した ID */
export type RefsDumpUnit = { name: string; title: string; parts: { label?: string; lang: string; text: string }[]; factIds: string[] };
export const escapeInline = (text: string) => text.replace(/[\\*`_[\]<>()~&]/gu, "\\$&");
export const list = (xs: string[]) => xs.length ? xs.map(escapeInline).join("・") : "なし";
// スキーム付きの場所は CommonMark の autolink にし、照合する人がそのまま開けるように \ でエスケープしない
const URI = /^[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*$/u, HTTP_LOC = /^https?:/i;
export const note = (key: string, x?: string) => x ? `・${key}: ${escapeInline(JSON.stringify(x))}` : "";
/** 出典の題と開ける場所（autolink）、それ以外の台帳の値（書いたキーだけ）。kumu refs-dump と kumu refs-search で同じ形にする */
export function sourceText(r: Reference): { head: string; keys: string[] } {
  const uri = r.location && (URI.test(r.location) || HTTP_LOC.test(r.location)) ? r.location : undefined;
  const keys = (["location", "category", "public", "checkedAt", "updatedAt"] as const).filter((k) => r[k] !== undefined && !(k === "location" && uri)).map((k) => `${k}: ${escapeInline(String(r[k]))}`);
  return { head: `${escapeInline(r.title)}${uri ? ` <${HTTP_LOC.test(uri) ? new URL(uri).href : uri}>` : ""}`, keys };
}
/** 事実の basis.quotes を出典ごとに 1 行ずつ（照合する人が出典を開く前に claim と見比べる） */
export const quoteLines = (f: Fact, indent = "  ") => Object.entries(f.basis?.quotes ?? {}).map(([sid, q]) => `${indent}- ${escapeInline(sid)} の原文: ${escapeInline(JSON.stringify(q))}`);
const fenced = (text: string, lang: string) => { const f = "`".repeat(Math.max(3, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length + 1))); return `${f}${lang}\n${text}\n${f}`; };

/** ledgers は資料が読む台帳（入れ子のデッキはそれぞれの台帳）。units が null なら台帳だけのダンプ（ページの欄を出さない）。
 *  filtered は units を --pages で絞ったか（絞ったら、そこから届く事実と出典だけを出す） */
export function refsDump(units: RefsDumpUnit[] | null, o: { file: string; ledgers: readonly { scope: ReferenceScope; origin?: SourceOrigin }[]; today?: string; filtered?: boolean; unit?: "ページ" | "節" }): string {
  // shortcut: 入れ子のデッキの台帳を ID で 1 つにまとめるので、同じ ID を別の定義にしたデッキは出せない. 別々の台帳を並べたい使い方が出たら台帳ごとに分ける
  const merged: Required<ReferenceScope> = { sources: {}, facts: {} };
  for (const { scope, origin } of o.ledgers) for (const kind of ["sources", "facts"] as const)
    for (const [id, v] of Object.entries(scope[kind] ?? {})) {
      if (Object.hasOwn(merged[kind], id) && canonJson(merged[kind][id]) !== canonJson(v)) throw new KumuError(`入れ子のデッキで ${kind} の ID「${id}」が別の定義になっている。同じ refs を指すか、kumu refs-merge で 1 つの台帳にまとめる`, origin);
      (merged[kind] as Record<string, Reference | Fact>)[id] = v;
    }
  const unit = o.unit ?? "ページ", shown = units ?? [];
  const factIds = Object.keys(merged.facts).filter((id) => !o.filtered || shown.some((p) => p.factIds.includes(id)));
  const cites = (f: string, id: string) => !!merged.facts[f]!.basis?.refs.includes(id);
  const relies = (p: RefsDumpUnit, id: string) => p.factIds.some((f) => cites(f, id));
  const refIds = Object.keys(merged.sources).filter((id) => !o.filtered || factIds.some((f) => cites(f, id)));
  const unitList = (ps: RefsDumpUnit[]) => units ? `・${unit}: ${list(ps.map((p) => p.name))}` : "";
  const stale = new Set<string>();
  const factLines = factIds.flatMap((id) => {
    const f = merged.facts[id]!, issues = factIssues(merged, id, o.today);
    issues.stale.forEach((s) => stale.add(s));
    const rules = issues.rules.map((r) => r === "stale-source" ? `ref/${r}（${list(issues.stale)}）` : r === "unverified-fact" && issues.reread.length ? `ref/${r}（${list(issues.reread)} を読み直した後）` : `ref/${r}`);
    return [`- ${escapeInline(id)} ${escapeInline(JSON.stringify(f.claim))} — category: ${f.category}・verifiedAt: ${f.verifiedAt ?? "なし"}・basis: ${list(f.basis?.refs ?? [])}${note("basis.note", f.basis?.note)}${unitList(shown.filter((p) => p.factIds.includes(id)))}${rules.length ? `・lint: ${rules.join("・")}` : ""}`, ...quoteLines(f)];
  });
  const refLines = refIds.map((id) => {
    const r = merged.sources[id]!, { head, keys } = sourceText(r);
    return `- ${escapeInline(id)} ${head} — ${[...keys, `facts: ${list(factIds.filter((f) => cites(f, id)))}`].join("・")}${unitList(shown.filter((p) => relies(p, id)))}${note("note", r.note)}${stale.has(id) ? "・lint: ref/stale-source" : ""}`;
  });
  const what = units ? `台帳と${unit}を並べるだけで、出典が事実を裏づけるか、${unit}が事実と同じことを言っているかは判定していない。facts の${unit}はその事実を紐付けた${unit}、sources の${unit}はその出典を basis.refs に持つ事実の${unit}（出典の行に何と書いたかは見ていない）。` : "台帳だけを並べる。出典が事実を裏づけるかは判定していない。";
  return [
    `# 出典と事実: ${escapeInline(o.file)}${o.today ? `（${o.today}）` : ""}`,
    "",
    `kumu は${what}原文は basis.quotes を写したもので、出典にあるかは出典を開いて確かめる。lint は事実と出典だけで決まる規則。`,
    "",
    "## 事実（facts）",
    "",
    ...(factLines.length ? factLines : ["なし"]),
    "",
    "## 出典（sources）",
    "",
    ...(refLines.length ? refLines : ["なし"]),
    ...(units ? ["", `## ${unit}（書いた本文）`, ...shown.flatMap((p) => ["", `### ${escapeInline(p.name)}（${escapeInline(p.title)}）`,
      ...p.parts.flatMap((x) => [...(x.label ? ["", escapeInline(x.label)] : []), "", fenced(x.text, x.lang)])])] : []),
    "",
  ].join("\n");
}
