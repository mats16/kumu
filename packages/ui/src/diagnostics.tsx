import { tr } from "./i18n.ts";

export type LintCounts = { errors: number; warnings: number; deltaErrors?: number; deltaWarnings?: number };

/** 案の点検の件数。元の状態は差を出さない */
export function lintText(item: LintCounts, original: boolean): string {
  const delta = (d?: number) => (!d ? "" : d < 0 ? ` (${d})` : ` (+${d})`);
  if (item.errors > 0) return `${tr("Errors", "要修正")} ${item.errors}${original ? "" : delta(item.deltaErrors)}`;
  if (item.warnings > 0) return `${tr("Warnings", "確認")} ${item.warnings}${original ? "" : delta(item.deltaWarnings)}`;
  const saved = -((item.deltaErrors ?? 0) + (item.deltaWarnings ?? 0));
  return !original && saved > 0 ? `lint OK (-${saved})` : tr("Checked", "チェック済み");
}

export function LintBadge({ item, original, class: cls = "" }: { item: LintCounts; original: boolean; class?: string }) {
  const tone = item.errors > 0 ? "error" : item.warnings > 0 ? "warn" : "ok";
  return <span class={`kumu-lint kumu-lint-${tone} ${cls}`}>{lintText(item, original)}</span>;
}

export type DiagnosticLine = { severity: string; rule: string; message: string; where?: string; page?: number };

export const diagnosticLine = (d: DiagnosticLine): string =>
  `${d.severity === "error" ? tr("Error", "要修正") : tr("Warning", "要確認")} [${d.rule}] ${d.page === 0 ? tr("Deck: ", "デッキ: ") : ""}${d.message}${d.where ? tr(` (${d.where})`, `（${d.where}）`) : ""}`;

export function DiagnosticList({ items, class: cls = "" }: { items: DiagnosticLine[]; class?: string }) {
  return <pre class={`kumu-diagnostics ${cls}`}>{items.map(diagnosticLine).join("\n") || tr("No findings", "指摘なし")}</pre>;
}
