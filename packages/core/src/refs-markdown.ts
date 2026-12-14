import type { Fact, Reference } from "./references.ts";
import type { ReferenceMatches } from "./refs-search.ts";

export const escapeInline = (text: string) => text.replace(/[\\*`_[\]<>()~&]/gu, "\\$&");
export const list = (xs: string[]) => xs.length ? xs.map(escapeInline).join(", ") : "none";
// スキーム付きの場所は CommonMark の autolink にし、照合する人がそのまま開けるように \ でエスケープしない
const URI = /^[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*$/u, HTTP_LOC = /^https?:/i;
export const note = (key: string, x?: string) => x ? `, ${key}: ${escapeInline(JSON.stringify(x))}` : "";
/** 出典の題と開ける場所（autolink）、それ以外の台帳の値（書いたキーだけ）。kumu refs-dump と kumu search --kind refs で同じ形にする */
export function sourceText(r: Reference): { head: string; keys: string[] } {
  const uri = r.location && (URI.test(r.location) || HTTP_LOC.test(r.location)) ? r.location : undefined;
  const keys = (["location", "category", "public", "checkedAt", "updatedAt"] as const).filter((k) => r[k] !== undefined && !(k === "location" && uri)).map((k) => `${k}: ${escapeInline(String(r[k]))}`);
  return { head: `${escapeInline(r.title)}${uri ? ` <${HTTP_LOC.test(uri) ? new URL(uri).href : uri}>` : ""}`, keys };
}
/** 事実の basis.quotes を出典ごとに 1 行ずつ（照合する人が出典を開く前に claim と見比べる） */
export const quoteLines = (f: Fact, indent = "  ") => Object.entries(f.basis?.quotes ?? {}).map(([sid, q]) => `${indent}- Quote from ${escapeInline(sid)}: ${escapeInline(JSON.stringify(q))}`);

// 複数の台帳から出典と事実を語で探す Markdown（kumu search --kind refs）。読むのはモデルなので、1 件を 1 行に収め、新しい記録を先に出す。
export function refsSearchMarkdown(query: string, result: ReferenceMatches & {
  displayFiles?: ReadonlyMap<string, string>;
  unreadable?: readonly { file: string; message: string }[];
}): string {
  const display = (file: string) => result.displayFiles?.get(file) ?? file;
  const sources = result.sources.map((uses) => {
    const { head, keys } = sourceText(uses[0]!.r);
    const used = list(uses.map((u) => `${display(u.file)}#${u.id}${u.r.checkedAt ? ` (${u.r.checkedAt})` : ""}`));
    return `- ${head} — ${[...keys, `in: ${used}`].join(", ")}${note("note", uses[0]!.r.note)}`;
  });
  const facts = result.facts.map(({ file, id, fact: f, basis: refs }) => {
    const basis = refs.length ? refs.map((x) => `${escapeInline(x.id)} ${escapeInline(x.title)}`).join(", ") : "none";
    return [`- ${escapeInline(JSON.stringify(f.claim))} — category: ${f.category}, verifiedAt: ${f.verifiedAt ?? "none"}, basis: ${basis}${note("basis.note", f.basis?.note)}, in: ${escapeInline(`${display(file)}#${id}`)}`, ...quoteLines(f)];
  });
  return [
    `# Ledger search: ${escapeInline(JSON.stringify(query))} (ledgers: ${result.ledgerCount}, sources: ${sources.length}, facts: ${facts.length})`,
    "",
    "Matches include all whitespace-separated terms in refs/v1 ledgers, ignoring case and character width. With a dictionary, Japanese base forms also match. Source fields: ID, title, location, note and category. Fact fields: ID, claim, category, basis.note and basis.quotes. Sources are grouped across ledgers by URL (Google file ID for Google files) or local file (absolute path, ~/, file:// or a path relative to the ledger). Other locations are grouped only within a ledger. Each group shows the latest checkedAt record. The in field lists ledgers and IDs. Results are sorted by newest checkedAt, using the supporting sources for facts.",
    "",
    "## Sources",
    "",
    ...(sources.length ? sources : ["none"]),
    "",
    "## Facts",
    "",
    ...(facts.length ? facts.flat() : ["none"]),
    ...(result.unreadable?.length ? ["", "## Unreadable ledgers skipped. Run kumu lint <file> for details and fixes.", "", ...result.unreadable.map((u) => `- ${escapeInline(u.file)}: ${escapeInline(u.message)}`)] : []),
    "",
  ].join("\n");
}
