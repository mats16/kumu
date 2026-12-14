// 本文 Markdown を Doc の型付きブロックへ変換する。
// 本文: # ## ### は見出し、段落は空行で区切る（行は組むときにつなぐ）、「出典: 」で始まる段落は出典の行、> は引用、- と 1. は箇条書き（2 字以上下げると 2 段目）、
// 表の直前の「表: 題 {widths: 30 80 40}」、| の表、![題](画像){width=150}、``` はコード、```mermaid は図（直前の「図: 題 {width: 120}」）、\newpage、<br>、<!-- -->。
// 見出しのすぐ下とファイルの先頭の <!-- facts: F1 F2 --> は、その節が頼る台帳の事実（Slides のページの factIds に当たる）
import { inlineLiteralAt } from "@kumu/core/inline";
import { KumuError } from "@kumu/core/errors";
import { Doc, type DocOptions } from "./doc.ts";

const MD_CAPTION = /^(?:表|Table)[:：]\s*(.*)$/u;
const MD_FIGURE = /^(?:図|Figure)[:：]\s*(.*)$/u;
const MD_IMAGE = /^!\[([^\]]*)\]\(([^)\s]+)\)(.*)$/u;
const MD_ITEM = /^( *)([-*]|\d+\.) +(.*)$/u;
const MD_SEP = /^\|?(\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?$/u;
const ASCII = /^[ -~]$/;
const SOURCE = /^(出典|Sources?)[：:]/;
const HEADING = /^(#{1,3}) +(.+)$/u;
// 書き損じ（fact:・Facts・置き場所の違い）を普通のコメントとして読み飛ばすと、紐付けたつもりの節が点検から抜けるので、fact で始まるコメントはすべて見る
const FACTS_OPEN = /^<!--\s*facts?\b/iu;
const FACTS_FORM = /^<!-- ?facts: +([A-Za-z0-9][A-Za-z0-9_-]*(?: +[A-Za-z0-9][A-Za-z0-9_-]*)*) ?-->$/u;
const FACTS_HOW = "Use one <!-- facts: F1 F2 --> line per section, directly below the heading with only blank lines in between, or at the start of the file for text before the first heading.";

/** コメントを除いた行のブロック種別。インライン単位と実際のブロック解析で同じ境界を使う。 */
function blockKind(line: string, next: () => string): string {
  const s = line.trim();
  if (!s) return "empty";
  if (s.startsWith("```")) return "fence";
  if (HEADING.test(s)) return "heading";
  if (s === "\\newpage") return "pagebreak";
  if (s.startsWith(">")) return "quote";
  if (MD_CAPTION.test(s) && (s.startsWith("表") || next().startsWith("|"))) return "caption";
  if (MD_FIGURE.test(s) && next() === "```mermaid") return "figure";
  if (s.startsWith("|")) return "table";
  if (MD_IMAGE.test(s)) return "image";
  if (MD_ITEM.test(line)) return "item";
  return "paragraph";
}

/** 次の非空行は後ろから一度だけ求める。図表の先読みに本文の残りを複製しない。 */
function nextLines(lines: string[]): string[] {
  const next: string[] = new Array(lines.length + 1).fill("");
  for (let i = lines.length - 1; i >= 0; i--) next[i] = lines[i]!.trim() || next[i + 1]!;
  return next;
}

/** フェンスになり得る接頭辞だけを読む。閉じていない注記の開始ごとに行末まで再探索しない。 */
function fenceLine(line: string): boolean {
  let at = 0, ticks = 0;
  while (at < line.length) {
    if (!ticks && /\s/u.test(line[at]!)) { at++; continue; }
    if (line.startsWith("<!--", at)) {
      const end = line.indexOf("-->", at + 4);
      if (end < 0) return false;
      at = end + 3;
    } else if (line[at] === "`") {
      if (++ticks === 3) return true;
      at++;
    } else return false;
  }
  return false;
}

type MarkdownComment = { text: string; index: number };

/** コメントとコードを同じ走査で区別し、元の改行とコード内の文字を保つ。 */
function markdownComments(body: string, file: string): { text: string; comments: MarkdownComment[] } {
  const chunks: string[] = [], comments: MarkdownComment[] = [];
  let at = 0, fence = false, closing = false, line = "", list = false;
  const endLine = () => {
    fence = !closing && line.trim().startsWith("```"); closing = false;
    list = !!line.trim() && (MD_ITEM.test(line) || list && line.startsWith(" "));
    line = "";
  };
  const lines = body.split("\n"), starts: number[] = [];
  let offset = 0, row = 0;
  for (const raw of lines) { starts.push(offset); offset += raw.length + 1; }
  const next = nextLines(lines);
  const kinds = lines.map((raw, i) => fenceLine(raw) ? "fence" : blockKind(raw, () => next[i + 1] ?? ""));
  const paragraph: number[] = [], quote: number[] = [], item: number[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const end = starts[i]! + lines[i]!.length, following = lines[i + 1];
    // 後続行の注記は先に所有範囲を持つ。注記より前に閉じるコードだけは保つ。
    const note = following?.indexOf("<!--") ?? -1;
    const limit = note < 0 ? body.length : starts[i + 1]! + note;
    paragraph[i] = kinds[i + 1] === "paragraph" ? Math.min(paragraph[i + 1]!, limit) : end;
    quote[i] = kinds[i + 1] === "quote" ? Math.min(quote[i + 1]!, limit) : end;
    item[i] = following?.trim() && following.startsWith(" ") && kinds[i + 1] !== "item" ? Math.min(item[i + 1]!, limit) : end;
  }
  const inlineLimit = () => {
    while (row + 1 < starts.length && starts[row + 1]! <= at) row++;
    const end = starts[row]! + lines[row]!.length, current = line + body.slice(at, end);
    // フェンスの注記はインラインコードではない。注記を除いてできる区切りも同じ扱いにする。
    if (fenceLine(current)) return at;
    const kind = blockKind(current, () => next[row + 1] ?? "");
    if (kind === "table") {
      const pipe = /(?<!\\)\|/u.exec(body.slice(at, end));
      return pipe ? at + pipe.index : end;
    }
    if (kind === "item" || list && current.startsWith(" ")) return item[row]!;
    return kind === "paragraph" ? paragraph[row]! : kind === "quote" ? quote[row]! : end;
  };
  while (at < body.length) {
    if (fence) {
      const end = body.indexOf("\n", at), next = end < 0 ? body.length : end + 1;
      const raw = body.slice(at, next);
      if (raw.trim().startsWith("```")) { fence = false; closing = true; }
      else { chunks.push(raw); at = next; continue; }
    }
    const literal = body[at] === "`" || body[at] === "\\" ? inlineLiteralAt(body, at, "docs", inlineLimit()) : undefined;
    if (literal) {
      const raw = body.slice(at, literal.end);
      chunks.push(raw);
      for (const char of raw) { if (char === "\n") endLine(); else line += char; }
      at = literal.end;
    } else if (body.startsWith("<!--", at)) {
      const end = body.indexOf("-->", at + 4);
      if (end < 0) {
        const line = body.slice(0, at).split("\n").length;
        throw new KumuError(`Unclosed comment on line ${line}. ${FACTS_OPEN.test(body.slice(at)) ? FACTS_HOW : "Close the <!-- comment with -->."}`, { file, pointer: "", line });
      }
      const next = end + 3, comment = body.slice(at, next);
      comments.push({ text: comment, index: at });
      const blank = comment.replace(/[^\n]/g, "");
      chunks.push(blank);
      if (blank) endLine();
      at = next;
    } else {
      const char = body[at++]!;
      chunks.push(char);
      if (char === "\n") endLine(); else line += char;
    }
  }
  return { text: chunks.join(""), comments };
}

/** 本文の facts のコメント。キーは紐付ける見出しの行（ファイルの先頭なら 0） */
function factComments(body: string, file: string, text: string, comments: MarkdownComment[]): Map<number, { ids: string[]; line: number }> {
  const out = new Map<number, { ids: string[]; line: number }>();
  const lines = text.split("\n");
  for (const { text: comment, index } of comments) {
    if (!FACTS_OPEN.test(comment)) continue;
    const before = body.slice(0, index), line = before.split("\n").length, origin = { file, pointer: "", line };
    const lineStart = before.lastIndexOf("\n") + 1, rest = body.slice(index + comment.length), lineEnd = rest.indexOf("\n");
    const form = FACTS_FORM.exec(comment);
    if (!form || before.slice(lineStart).trim() || (lineEnd < 0 ? rest : rest.slice(0, lineEnd)).trim())
      throw new KumuError(`Invalid fact binding: ${comment.slice(0, 60)}. ${FACTS_HOW}`, origin);
    let prev = line - 2;
    while (prev >= 0 && !lines[prev]!.trim()) prev--;
    if (out.has(prev + 1) || prev >= 0 && !HEADING.test(lines[prev]!.trim())) throw new KumuError(`Misplaced fact binding on line ${line}. ${FACTS_HOW}`, origin);
    const ids = form[1]!.split(/ +/u);
    const dup = ids.find((x, i) => ids.indexOf(x) !== i);
    if (dup) throw new KumuError(`Duplicate ID ${dup} in <!-- facts: … -->. Keep one occurrence.`, origin);
    out.set(prev + 1, { ids, line });
  }
  return out;
}

/** 幅の属性は数値の妥当性とは別に切り出す。不正な値を本文や題として組まない。 */
function dimensions(text: string, multiple = false): [string, number[] | null] {
  const at = text.search(/\{widths?(?=$|[\s:=}+\-.\d])/u);
  if (at < 0) return [text.trim(), null];
  const attr = /^\{(widths?)\s*[:=]?\s*([^{}]*)\}\s*$/u.exec(text.slice(at));
  if (!attr || (!multiple && attr[1] !== "width")) throw new KumuError("Specify dimensions as {width: number} or {widths: list of numbers}");
  const raw = attr[2]!.trim();
  const tokens = multiple ? raw.split(",").flatMap((x) => x.trim().split(/\s+/u)) : [raw];
  const values = tokens.map(Number);
  if (tokens.some((x) => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u.test(x)) || values.some((x) => !Number.isFinite(x) || x <= 0))
    throw new KumuError("Figure and table widths must be finite positive numbers");
  return [text.slice(0, at).trim(), values];
}

/** 段落の行をつなぐ。英数字どうしの間だけ空白を入れる（和文は詰める）。<br> は段落の中の改行。 */
export function join(lines: string[], continuations?: number[]): string {
  let out = "", last = "";
  for (const [i, raw] of lines.entries()) {
    const ln = raw.trim();
    if (ln && ASCII.test(last) && ASCII.test(ln[0]!)) out += " ";
    if (i) continuations?.push(out.length);
    last = ln.at(-1) ?? last;
    out += ln.replaceAll("<br>", "\v");
  }
  return out;
}

export function cells(row: string): string[] {
  row = row.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((c) => c.trim().replaceAll("\\|", "|").replaceAll("<br>", "\v"));
}

export interface MdOptions extends Omit<DocOptions, "theme" | "base"> {
  /** テーマのファイル（名前はファイルの名前） */
  themeFiles?: string[];
  /** doc.json に theme がないときのテーマ */
  defaultTheme?: string;
  /** 表紙のロゴ（URL か assets の中のパス） */
  logo?: string;
  /** false はテンプレートを照合のために読むとき（テーマを入れず、mermaid の図を描かない） */
  applyTheme?: boolean;
}

/** 記法を解釈する単位の原稿と、結合した各継続行の開始位置を渡す。図表番号は含めない。 */
type SourceLine = (block: number, line: number, text: string, literal?: boolean, continuations?: number[]) => void;

/** 1 ファイルの末尾でブロックを閉じる。図表の番号は Doc が文書全体で保持する。 */
export function parseMarkdown(d: Doc, body: string, file: string, source?: SourceLine): void {
  d.fileStart = d.blocks.length;
  d.fileStarts.push(d.fileStart);
  const apply = d.o.applyTheme ?? true;
  const setLine = (line: number) => { d.origin = { file, pointer: "", line }; };
  const { text, comments } = markdownComments(body, file);
  if (/^\s*---\n[\s\S]*?\n---(?:\n|$)/.test(text)) throw new KumuError("Move front matter to doc.json. Keep only body text in the Markdown file.", { file, pointer: "", line: 1 });
  const facts = factComments(body, file, text, comments), lead = facts.get(0);
  let headings = 0, omittedBody = false;
  const bind = (key: number) => { const f = facts.get(key); facts.delete(key); if (f) d.factBindings.push({ block: d.blocks.length - 1, ids: f.ids, origin: { file, pointer: "", line: f.line } }); };
  const leadEnds = () => { // ファイルの先頭の紐付けは、最初の見出しより前の本文に付く。本文がなければどの節にも付かない
    if (!lead) return;
    const emitted = d.blocks.length > d.fileStart;
    if (!emitted && !omittedBody) throw new KumuError("No body text precedes the first heading for the initial <!-- facts: … --> comment. Move the comment directly below the heading.", { file, pointer: "", line: lead.line });
    // 図を省いた節の ID も検証するが、次の見出しやファイルのブロックには紐付けない。
    d.factBindings.push({ block: emitted ? d.fileStart : null, ids: lead.ids, origin: { file, pointer: "", line: lead.line } });
    facts.delete(0);
  };
  const L = text.split("\n");
  const para: string[] = [];
  let paraLine = 1, capLine = 0, figLine = 0;
  let i = 0, cap: [string | null, number[] | null] | null = null, fig: [string | null, number | null] | null = null;
  const joined = (lines: string[], line: number) => {
    const offsets: number[] | undefined = source && lines.length > 1 ? [] : undefined;
    const text = join(lines, offsets);
    source?.(d.blocks.length, line, text, false, offsets);
    return text;
  };
  const flush = () => {
    if (!para.length) return;
    const previous = d.origin;
    setLine(paraLine);
    const t = joined(para, paraLine);
    para.length = 0;
    if (SOURCE.test(t)) d.src(t);
    else d.p(t);
    d.origin = previous;
  };
  const next = nextLines(L);
  while (i < L.length) {
    setLine(i + 1);
    const ln = L[i]!, s = ln.trim(), kind = blockKind(ln, () => next[i + 1] ?? "");
    let g: RegExpExecArray | null;
    if (cap && s && !s.startsWith("|")) {
      d.warn(`Expected a table after the caption "${cap[0]}" on line ${i + 1}`);
      cap = null;
    }
    if (kind === "empty") {
      flush();
      i++;
    } else if (kind === "fence") {
      flush();
      let j = L.findIndex((x, k) => k > i && x.trim().startsWith("```"));
      if (j < 0) j = L.length;
      if (s === "```mermaid") {
        if (fig?.[0]) source?.(d.blocks.length, figLine, fig[0], true);
        if (apply) d.mermaid(L.slice(i + 1, j).join("\n"), ...(fig ?? [null, null])); // テンプレートを照合のために読むときは描かない
        else omittedBody = true;
        fig = null;
      } else {
        if (source) for (let k = i + 1; k < j; k++) source(d.blocks.length, k + 1, L[k]!, true);
        d.code(L.slice(i + 1, j).join("\n"));
      }
      i = j + 1;
    } else if (kind === "heading" && (g = HEADING.exec(s))) {
      flush();
      if (!headings++) leadEnds();
      source?.(d.blocks.length, i + 1, g[2]!.trim());
      d.para(g[2]!.trim(), (["HEADING_1", "HEADING_2", "HEADING_3"] as const)[g[1]!.length - 1]);
      bind(i + 1);
      i++;
    } else if (kind === "pagebreak") {
      flush();
      d.pagebreak();
      i++;
    } else if (kind === "quote") {
      flush();
      const q: string[] = [];
      while (i < L.length && L[i]!.trim().startsWith(">")) q.push(L[i++]!.trim().slice(1));
      d.quote(joined(q, i - q.length + 1));
    } else if (kind === "caption" && (g = MD_CAPTION.exec(s))) {
      flush();
      const [caption, widths] = dimensions(g[1]!, true);
      capLine = i + 1;
      cap = [caption || null, widths];
      i++;
    } else if (kind === "figure" && (g = MD_FIGURE.exec(s))) {
      flush();
      const [caption, widths] = dimensions(g[1]!);
      figLine = i + 1;
      fig = [caption || null, widths?.[0] ?? null];
      i++;
    } else if (kind === "table") {
      flush();
      const rows: string[][] = [];
      if (cap?.[0]) source?.(d.blocks.length, capLine, cap[0], true);
      for (; i < L.length && L[i]!.trim().startsWith("|"); i++) {
        if (MD_SEP.test(L[i]!.trim())) continue;
        const row = cells(L[i]!);
        if (source) for (const cell of row) source(d.blocks.length, i + 1, cell);
        rows.push(row);
      }
      d.table(rows, ...(cap ?? [null, null]));
      cap = null;
    } else if (kind === "image" && (g = MD_IMAGE.exec(s))) {
      flush();
      const [rest, widths] = dimensions(g[3]!);
      if (rest) throw new KumuError("Only {width=number} may follow an image");
      if (g[1]) source?.(d.blocks.length, i + 1, g[1], true);
      d.image(g[2]!, g[1] || null, widths?.[0] ?? 120);
      i++;
    } else if (kind === "item" && (g = MD_ITEM.exec(ln))) {
      flush();
      const items: string[] = [], numbered = /\d/.test(g[2]![0]!);
      while (i < L.length) {
        const x = MD_ITEM.exec(L[i]!);
        if (!x) break;
        const line = i + 1, lines = [x[3]!];
        i++;
        while (i < L.length && L[i]!.trim() && L[i]!.startsWith(" ") && !MD_ITEM.test(L[i]!)) lines.push(L[i++]!);
        items.push((x[1]!.length >= 2 ? "\t" : "") + joined(lines, line));
      }
      d.bullets(items, numbered);
    } else {
      if (!para.length) paraLine = i + 1;
      para.push(s);
      i++;
    }
  }
  flush();
  if (!headings) leadEnds();
  for (const f of facts.values()) throw new KumuError(`Fact binding on line ${f.line} has no heading. A # inside a code block does not count. ${FACTS_HOW}`, { file, pointer: "", line: f.line });
  if (cap) d.warn(`Expected a table after the caption "${cap[0]}" at the end of the file`);
}
