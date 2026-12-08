// 記法つきの文字（spec_md）、いちばん広い行の幅（widest_em）、箇条書き（spec_bullets）、色の名前（spec_color）。
import { KumuError } from "@kumu/core/errors";
import type { SourceOrigin } from "@kumu/core/origin";
import { strip } from "@kumu/core/py";
import { DEFAULT_TEXT_METRICS, emWidth, type Part, type Parts, type Style, type TextMetrics } from "@kumu/core/text";
import { COLOR_VALUE, ACCENT_TEXT } from "../consts.ts";

/** 色の名前なら値、ほかはそのまま。 */
export function specColor<T>(c: T): T | string {
  return typeof c === "string" && Object.hasOwn(COLOR_VALUE, c) ? COLOR_VALUE[c]! : c;
}

const asciiDigits = (s: string): string => s.replace(/\p{Nd}/gu, (c) => String(c.codePointAt(0)! - 0x30 < 10 ? c.codePointAt(0)! - 0x30 : (c.codePointAt(0)! - 0xff10 >= 0 && c.codePointAt(0)! - 0xff10 < 10 ? c.codePointAt(0)! - 0xff10 : Number(c.normalize("NFKC")))));

// 強調の閉じタグは、コードスパンとエスケープの外だけで読む。
export const MD = /\\([\\*`[\]<>{}])|<mark>((?:\\[\\*`[\]<>{}]|`[^`\n]+`|[^\n\\`]|\\(?![\\*`[\]<>{}])|`(?![^`\n]+`))+?)<\/mark>|\*\*([^\n]+?)\*\*|\{(\p{Nd}+(?:\.\p{Nd}+)?):([^\n]+?)\}|`([^`]+)`|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|<br>/gu;
const PAGE_LINK = /^#[\p{L}\p{N}_.-]+$/u;
const HTML_TAG = /<\/?(?:mark|span|b|strong|i|em|u|s|del|ins|font|sup|sub|small|big|code|kbd|a|p|div)(?=[>\s/])[^>]*>|<br\s*\/>/iu;

/** 記法を読まない欄に、強調のタグをそのまま表示させない。 */
export function checkNoEmphasis(s: string, loc: string, origin?: SourceOrigin): void {
  if (/<\/?mark(?=[>\s/])[^>]*>/iu.test(s))
    throw new KumuError(`${loc}: この欄では強調の記法（<mark>）は使えない。記法を外し、強調する本文は text に書く`, origin);
}

/** 記法つきの文字を Deck の parts にする（**太字**、<mark>強調</mark>、{32:文字}、[名前](URL)、[名前](#p12)、<br>、\n）。 */
export function specMd(s: string, emph: string = ACCENT_TEXT, loc = ""): Parts {
  const out: Part[] = [];
  const add = (t: string, st: Style | null = null): void => {
    if (!t) return;
    if (st) out.push([t, st]);
    else if (out.length && typeof out[out.length - 1] === "string") out[out.length - 1] += t;
    else out.push(t);
  };
  const plain = (t: string): void => {
    const tag = HTML_TAG.exec(t)?.[0];
    if (tag) throw new KumuError(`${loc}: ` + (/^<\/?mark\b/i.test(tag)
      ? `<mark>…</mark> は空にせず、属性・入れ子・段落をまたぐ改行なしで閉じる: ${tag}`
      : `${tag} は使えない。**太字**・<mark>強調</mark>・[名前](URL)・<br> で書く`));
    add(t);
  };
  const inner = (t: string, st: Style): void => { // 中を読み、外の書式を重ねる（中の書式が勝つ）
    const parts = specMd(t, emph, loc);
    for (const p of typeof parts === "string" ? [parts] : parts) {
      if (typeof p === "string") add(p, st);
      else add(p[0], { ...st, ...p[1] });
    }
  };
  let i = 0;
  for (const m of s.matchAll(MD)) {
    plain(s.slice(i, m.index));
    const [, esc, mark, bold, size, sized, code, name, url] = m;
    if (esc) add(esc);
    else if (mark) inner(mark, { bold: true, color: emph });
    else if (bold) inner(bold, { bold: true });
    else if (size) inner(sized!, { size: Number(asciiDigits(size)) });
    else if (code) add(code);
    else if (name) {
      if (url!.startsWith("#") && !PAGE_LINK.test(url!)) throw new KumuError(`${loc}: ページへのリンクは [名前](#<ページのファイル名>) の形（p12.json なら #p12）: ${url}`);
      inner(name, { link: (url!.startsWith("#") ? { page: url!.slice(1) } : url) as Style["link"] });
    } else add("\v");
    i = m.index + m[0].length;
  }
  plain(s.slice(i));
  return out.length === 1 && typeof out[0] === "string" ? out[0] : out;
}

export const specPlain = (parts: Parts): string => (typeof parts === "string" ? parts : parts.map((p) => (typeof p === "string" ? p : p[0])).join(""));

/** 記法つきの文字の、いちばん広い行の幅（em）。段落と <br> で行を分ける。太字の run は太字の幅で測る。 */
export function widestEm(s: string, loc = "", metrics: TextMetrics = DEFAULT_TEXT_METRICS): number {
  const md = specMd(s, ACCENT_TEXT, loc);
  const ws = [0.0];
  for (const p of typeof md === "string" ? [md] : md) {
    const [t, b] = typeof p === "string" ? [p, false] : [p[0], p[1].bold ?? false];
    t.split(/[\n\v]/).forEach((piece, k) => {
      if (k) ws.push(0.0);
      ws[ws.length - 1]! += emWidth(piece, false, b, undefined, metrics);
    });
  }
  return Math.max(...ws);
}

/** 段落がすべて「- 」で始まるなら、先頭を外して箇条書きにする。「- 」の段落とほかの段落が交ざっていたら止める。 */
export function specBullets(s: string, loc = ""): [string, boolean] {
  const ps = s.split("\n").filter((p) => strip(p));
  const marked = ps.map((p) => p.startsWith("- "));
  if (marked.some(Boolean) && !marked.every(Boolean))
    throw new KumuError(`${loc}: 「- 」で始まる段落（箇条書き）とほかの段落が交ざっている。箇条書きと地の文は、別の text に分ける`);
  if (ps.length && marked.every(Boolean)) return [ps.map((p) => p.slice(2)).join("\n"), true]; // 箇条の間の空の段落は落とす
  return [s, false];
}
