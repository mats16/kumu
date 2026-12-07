// doc.md（中身の正本）を読んで Doc にする。
// 頭（--- で挟む）: name、theme、template、omit、cover と cover_left、title と subtitle、source・skeleton_ok（テンプレートだけ）。
// 本文: # ## ### は見出し、段落は空行で区切る（行は組むときにつなぐ）、「出典: 」で始まる段落は出典の行、> は引用、- と 1. は箇条書き（2 字以上下げると 2 段目）、
// 表の直前の「表: 題 {widths: 30 80 40}」、| の表、![題](画像){width=150}、``` はコード、```mermaid は図（直前の「図: 題 {width: 120}」）、\newpage、<br>、<!-- -->
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { Doc, type DocOptions } from "./doc.ts";
import { mermaidPng } from "./mermaid.ts";
import { defaultTheme, themeIndex, themeNamed } from "./theme.ts";

const MD_CAPTION = /^(?:表|Table)[:：]\s*(.*)$/u;
const MD_FIGURE = /^(?:図|Figure)[:：]\s*(.*)$/u;
const MD_IMAGE = /^!\[([^\]]*)\]\(([^)\s]+)\)(.*)$/u;
const MD_ITEM = /^( *)([-*]|\d+\.) +(.*)$/u;
const MD_SEP = /^\|?(\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?$/u;
const ASCII = /^[ -~]$/;
const SOURCE = /^(出典|Sources?)[：:]/;

/** 幅の属性は数値の妥当性とは別に切り出す。不正な値を本文や題として組まない。 */
function dimensions(text: string, multiple = false): [string, number[] | null] {
  const at = text.search(/\{widths?(?=$|[\s:=}+\-.\d])/u);
  if (at < 0) return [text.trim(), null];
  const attr = /^\{(widths?)\s*[:=]?\s*([^{}]*)\}\s*$/u.exec(text.slice(at));
  if (!attr || (!multiple && attr[1] !== "width")) throw new KumuError("図表の幅の属性は {width: 数値} か {widths: 数値の並び} にする");
  const raw = attr[2]!.trim();
  const tokens = multiple ? raw.split(",").flatMap((x) => x.trim().split(/\s+/u)) : [raw];
  const values = tokens.map(Number);
  if (tokens.some((x) => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u.test(x)) || values.some((x) => !Number.isFinite(x) || x <= 0))
    throw new KumuError("図表の幅は、0 より大きい有限の数にする");
  return [text.slice(0, at).trim(), values];
}

export type Meta = Record<string, string | string[]>;

function* metaLines(head: string) {
  let key: string | null = null;
  for (const line of head.split("\n")) {
    if (!line.trim() || line.trimStart().startsWith("#")) {
      yield { line, key: null, item: false };
      continue;
    }
    const item = line.trimStart().startsWith("- ") && !!key;
    if (!item) key = line.split(":", 1)[0]!.trim();
    yield { line, key, item };
  }
}

/** front matter の「名前: 値」と、その下の「  - 値」の並び（YAML の一部だけ）。 */
export function metaOf(head: string): Meta {
  const m: Meta = {};
  for (const { line: ln, key, item } of metaLines(head)) {
    if (key === null) continue;
    if (item) {
      m[key] = [...((m[key] || []) as string[]), ln.trimStart().slice(2).trim()];
    } else {
      const i = ln.indexOf(":");
      m[key] = (i < 0 ? "" : ln.slice(i + 1)).replace(/\s+#\s.*$/u, "").trim().replace(/^"+|"+$/g, ""); // 行末の「  # 覚え書き」は値に入れない
    }
  }
  return m;
}

/** 解釈したキーと項目を外す。コメントはキーの途中や複数行にも置けるので、原文の行では判定しない。 */
export function omitMeta(head: string, keys: string[]): string {
  const parts = head.split(/(<!--.*?-->)/gs);
  const drop = [...metaLines(parts.filter((_, i) => i % 2 === 0).join(""))].map(({ key }) => key !== null && keys.includes(key));
  let line = 0;
  return parts.map((part, i) => i % 2 ? part : part.split("\n").map((text, j) => {
    if (j) line++;
    return drop[line] ? "" : text;
  }).join("\n")).join("");
}

/** 頭はコメントを除いて解釈し、テンプレートを写すために頭と本文の原文も返す。 */
export function readMd(path: string): { head: string | null; meta: Meta; body: string } {
  const text = readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
  const comments = [...text.matchAll(/<!--.*?-->/gs)];
  const m = /^---\n(.*?)\n---\n/s.exec(text.replace(/<!--.*?-->/gs, ""));
  const originalAt = (offset: number) => {
    for (const c of comments) {
      if (c.index! >= offset) break;
      offset += c[0].length;
    }
    return offset;
  };
  return {
    head: m ? text.slice(originalAt(4), originalAt(m[0].length - 4)).replace(/\n$/, "") : null,
    meta: m ? metaOf(m[1]!) : {},
    body: text.slice(m ? originalAt(m[0].length) : 0),
  };
}

/** 段落の行をつなぐ。英数字どうしの間だけ空白を入れる（和文は詰める）。<br> は段落の中の改行。 */
export function join(lines: string[]): string {
  let out = "";
  for (const ln of lines.map((x) => x.trim())) out += (out && ln && ASCII.test(out.at(-1)!) && ASCII.test(ln[0]!) ? " " : "") + ln;
  return out.replaceAll("<br>", "\v");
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
  /** doc.md に theme: がないときのテーマ */
  defaultTheme?: string;
  /** 表紙のロゴ（URL か assets の中のパス） */
  logo?: string;
  /** false はテンプレートを照合のために読むとき（テーマを入れず、mermaid の図を描かない） */
  applyTheme?: boolean;
}

/** doc.md を読んで Doc にする。 */
export function fromMd(path: string, o: MdOptions = {}): Doc {
  const { meta, body } = readMd(path);
  if (!meta.name) throw new KumuError(`${path} の先頭に name: がない`);
  const apply = o.applyTheme ?? true;
  const name = (meta.theme as string) || o.defaultTheme;
  const theme = name && apply ? themeNamed(name, themeIndex(o.themeFiles ?? [])) : defaultTheme();
  const base = dirname(path);
  const d = new Doc(meta.name as string, { ...o, theme, base, mermaid: o.mermaid ?? ((code) => mermaidPng(code, theme, base)) });
  d.meta = meta;
  const list = (v: string | string[]) => (Array.isArray(v) ? v : [v]);
  if (meta.cover) d.cover(list(meta.cover), (meta.cover_left as string) || null, o.logo ?? null);
  if (meta.title) d.title(meta.title as string, (meta.subtitle as string) || null);
  const L = body.replace(/<!--.*?-->/gs, "").split("\n");
  const para: string[] = [];
  let i = 0, cap: [string | null, number[] | null] | null = null, fig: [string | null, number | null] | null = null;
  const flush = () => {
    if (!para.length) return;
    const t = join(para);
    para.length = 0;
    if (SOURCE.test(t)) d.src(t);
    else d.p(t);
  };
  const nextLine = (from: number) => L.slice(from).map((x) => x.trim()).find((x) => x) ?? "";
  while (i < L.length) {
    const ln = L[i]!, s = ln.trim();
    let g: RegExpExecArray | null;
    if (cap && s && !s.startsWith("|")) {
      d.warn(`「表: ${cap[0]}」の次の行が表でない（${i + 1} 行目）`);
      cap = null;
    }
    if (!s) {
      flush();
      i++;
    } else if (s.startsWith("```")) {
      flush();
      let j = L.findIndex((x, k) => k > i && x.trim().startsWith("```"));
      if (j < 0) j = L.length;
      if (s === "```mermaid") {
        if (apply) d.mermaid(L.slice(i + 1, j).join("\n"), ...(fig ?? [null, null])); // テンプレートを照合のために読むときは描かない
        fig = null;
      } else d.code(L.slice(i + 1, j).join("\n"));
      i = j + 1;
    } else if ((g = /^(#{1,3}) +(.+)$/u.exec(s))) {
      flush();
      d.para(g[2]!.trim(), (["HEADING_1", "HEADING_2", "HEADING_3"] as const)[g[1]!.length - 1]);
      i++;
    } else if (s === "\\newpage") {
      flush();
      d.pagebreak();
      i++;
    } else if (s.startsWith(">")) {
      flush();
      const q: string[] = [];
      while (i < L.length && L[i]!.trim().startsWith(">")) q.push(L[i++]!.trim().slice(1));
      d.quote(join(q));
    } else if ((g = MD_CAPTION.exec(s)) && (s.startsWith("表") || nextLine(i + 1).startsWith("|"))) { // 次が表でない「Table: …」は本文の行（英語の文頭にもなる）
      flush();
      const [caption, widths] = dimensions(g[1]!, true);
      cap = [caption || null, widths];
      i++;
    } else if ((g = MD_FIGURE.exec(s)) && nextLine(i + 1) === "```mermaid") { // 次が図でない「図: …」は本文の行
      flush();
      const [caption, widths] = dimensions(g[1]!);
      fig = [caption || null, widths?.[0] ?? null];
      i++;
    } else if (s.startsWith("|")) {
      flush();
      const rows: string[][] = [];
      for (; i < L.length && L[i]!.trim().startsWith("|"); i++) if (!MD_SEP.test(L[i]!.trim())) rows.push(cells(L[i]!));
      d.table(rows, ...(cap ?? [null, null]));
      cap = null;
    } else if ((g = MD_IMAGE.exec(s))) {
      flush();
      const [rest, widths] = dimensions(g[3]!);
      if (rest) throw new KumuError("画像の後ろには {width=数値} だけを書ける");
      d.image(g[2]!, g[1] || null, widths?.[0] ?? 120);
      i++;
    } else if ((g = MD_ITEM.exec(ln))) {
      flush();
      const items: string[] = [], numbered = /\d/.test(g[2]![0]!);
      for (; i < L.length && L[i]!.trim(); i++) {
        const x = MD_ITEM.exec(L[i]!);
        if (x) items.push((x[1]!.length >= 2 ? "\t" : "") + x[3]!.trim());
        else if (L[i]!.startsWith(" ")) items[items.length - 1] = "\t".repeat(+items.at(-1)!.startsWith("\t")) + join([items.at(-1)!.replace(/^\t+/, ""), L[i]!]); // 項目の続きの行
        else break;
      }
      d.bullets(items.map((x) => x.replaceAll("<br>", "\v")), numbered);
    } else {
      para.push(s);
      i++;
    }
  }
  flush();
  return d;
}
