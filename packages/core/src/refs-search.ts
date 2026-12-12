// 複数の台帳から出典と事実を語で探す Markdown（kumu refs-search）。読むのはモデルなので、1 件を 1 行に収め、新しい記録を先に出す。
import { escapeInline, list, note, quoteLines, sourceText } from "./refs-dump.ts";
import { sameLink } from "./reference-lint.ts";
import type { Reference, ReferenceScope } from "./references.ts";

/** file は表示に使う台帳の場所。unreadable は検証で止まった台帳（黙って落とすと「前に使っていない」と読み違えるため出す）。
 *  localFile は location が指す手元のファイルの正規の絶対パス（ファイルでなければ undefined）。ファイルシステムを読むので呼び出し側が渡す */
export type SearchInput = { query: string; ledgers: readonly { file: string; scope: ReferenceScope }[]; unreadable?: readonly { file: string; message: string }[]; localFile?: (location: string, ledger: string) => string | undefined };

const fold = (s: string) => s.normalize("NFKC").toLowerCase();
const newer = (a?: string, b?: string) => (b ?? "").localeCompare(a ?? "");

export function refsSearch(o: SearchInput): string {
  const words = fold(o.query).split(/\s+/u).filter(Boolean);
  const hit = (...xs: (string | undefined)[]) => { const text = fold(xs.filter((x) => x !== undefined).join("\n")); return words.every((w) => text.includes(w)); };
  type Use = { file: string; id: string; r: Reference };
  const groups = new Map<string, Use[]>();
  const facts: { lines: string[]; date?: string }[] = [];
  for (const { file, scope } of o.ledgers) {
    for (const [id, r] of Object.entries(scope.sources)) {
      // Interview: 定例 のようなメモも URL と解釈できるので、URL の集約は :// 形式だけに限る
      let key = JSON.stringify(["entry", file, id]);
      const url = r.location && /^[a-z][a-z\d+.-]*:\/\//i.test(r.location) && URL.canParse(r.location) ? new URL(r.location) : undefined;
      const path = r.location && (!url || url.protocol === "file:") ? o.localFile?.(r.location, file) : undefined;
      if (path) key = JSON.stringify(["file", path]);
      else if (r.location) key = JSON.stringify(url ? ["url", sameLink(r.location)] : ["local", file, r.location]);
      const uses = groups.get(key) ?? [];
      uses.push({ file, id, r });
      groups.set(key, uses);
    }
    for (const [id, f] of Object.entries(scope.facts ?? {})) {
      if (!hit(id, f.claim, f.category, f.basis?.note, ...Object.values(f.basis?.quotes ?? {}))) continue;
      const refs = f.basis?.refs ?? [], date = refs.map((x) => scope.sources[x]?.checkedAt).filter(Boolean).sort(newer)[0];
      const basis = refs.length ? refs.map((x) => `${escapeInline(x)} ${escapeInline(scope.sources[x]?.title ?? "")}`).join("・") : "なし";
      facts.push({ date, lines: [`- ${escapeInline(JSON.stringify(f.claim))} — category: ${f.category}・verifiedAt: ${f.verifiedAt ?? "なし"}・basis: ${basis}${note("basis.note", f.basis?.note)}・in: ${escapeInline(`${file}#${id}`)}`, ...quoteLines(f)] });
    }
  }
  // 1 つの記録が当たれば同じ文書の記録をすべて出す。当たった古い記録だけを出すと、題や note を書き直した新しい記録を読み落とすため
  const sources = [...groups.values()].filter((uses) => uses.some(({ id, r }) => hit(id, r.title, r.location, r.note, r.category))).map((uses) => uses.sort((a, b) => newer(a.r.checkedAt, b.r.checkedAt))).sort((a, b) => newer(a[0]!.r.checkedAt, b[0]!.r.checkedAt)).map((uses) => {
    const { head, keys } = sourceText(uses[0]!.r);
    const used = list(uses.map((u) => `${u.file}#${u.id}${u.r.checkedAt ? `（${u.r.checkedAt}）` : ""}`));
    return `- ${head} — ${[...keys, `in: ${used}`].join("・")}${note("note", uses[0]!.r.note)}`;
  });
  facts.sort((a, b) => newer(a.date, b.date));
  return [
    `# 台帳の検索: ${escapeInline(JSON.stringify(o.query))}（台帳 ${o.ledgers.length} 件・出典 ${sources.length} 件・事実 ${facts.length} 件）`,
    "",
    "探したのは台帳（apiVersion: refs/v1 のファイル）だけで、ページや文書の本文は探していない。空白で区切った語をすべて含むものを出す（大文字小文字・全角半角は区別しない）。出典は ID・title・location・note・category を、事実は ID・claim・category・basis.note・basis.quotes を見る。同じ scheme://… 形式の URL（Google の文書はファイルの ID）と、同じ手元のファイル（絶対パス・~/・file://、台帳のフォルダから辿れる相対パス）の出典は 1 行にまとめ、それ以外の場所は同じ台帳内だけでまとめる。値は checkedAt がいちばん新しい記録のものを出す。in は書いた台帳と ID。出典も事実も checkedAt の新しい順（事実は basis の出典の checkedAt）。",
    "",
    "## 出典（sources）",
    "",
    ...(sources.length ? sources : ["なし"]),
    "",
    "## 事実（facts）",
    "",
    ...(facts.length ? facts.flatMap((f) => f.lines) : ["なし"]),
    ...(o.unreadable?.length ? ["", "## 読めなかった台帳（探していない。kumu lint <ファイル> で場所と直し方が出る）", "", ...o.unreadable.map((u) => `- ${escapeInline(u.file)}: ${escapeInline(u.message)}`)] : []),
    "",
  ].join("\n");
}
