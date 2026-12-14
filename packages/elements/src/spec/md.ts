// 記法つきの文字（spec_md）、いちばん広い行の幅（widest_em）、箇条書き（spec_bullets）、色の名前（spec_color）。
import { inlineTokens, type InlineToken } from "@kumu/core/inline";
import { KumuError } from "@kumu/core/errors";
import type { SourceOrigin } from "@kumu/core/origin";
import { strip } from "@kumu/core/py";
import { DEFAULT_TEXT_METRICS, emWidth, type Part, type Parts, type Style, type TextMetrics } from "@kumu/core/text";
import { COLOR_VALUE, ACCENT_TEXT } from "../palette.ts";

/** 色の名前なら値、ほかはそのまま。 */
export function specColor<T>(c: T): T | string {
  return typeof c === "string" && Object.hasOwn(COLOR_VALUE, c) ? COLOR_VALUE[c]! : c;
}

const asciiDigits = (s: string): string => s.replace(/\p{Nd}/gu, (c) => String(c.codePointAt(0)! - 0x30 < 10 ? c.codePointAt(0)! - 0x30 : (c.codePointAt(0)! - 0xff10 >= 0 && c.codePointAt(0)! - 0xff10 < 10 ? c.codePointAt(0)! - 0xff10 : Number(c.normalize("NFKC")))));

const PAGE_LINK = /^#[\p{L}\p{N}_.-]+$/u;

/** 記法を読まない欄に、強調のタグをそのまま表示させない。 */
export function checkNoEmphasis(s: string, loc: string, origin?: SourceOrigin): void {
  if (/<\/?mark(?=[>\s/])[^>]*>/iu.test(s))
    throw new KumuError(`${loc}: this field does not support <mark>. Remove the markup or move the highlighted content to text.`, origin);
}

/** 記法つきの文字を Deck の parts にする（**太字**、<mark>強調</mark>、{32:文字}、[名前](URL)、[名前](#p12)、<br>、\n）。 */
export function specMd(s: string, emph: string = ACCENT_TEXT, loc = ""): Parts {
  return styledParts(inlineTokens(s, "slides"), emph, loc);
}

function styledParts(tokens: InlineToken[], emph: string, loc: string): Parts {
  const out: Part[] = [];
  const add = (t: string, st: Style | null = null): void => {
    if (!t) return;
    if (st) out.push([t, st]);
    else if (out.length && typeof out[out.length - 1] === "string") out[out.length - 1] += t;
    else out.push(t);
  };
  const inner = (children: InlineToken[], st: Style): void => { // 中を読み、外の書式を重ねる（中の書式が勝つ）
    const parts = styledParts(children, emph, loc);
    for (const p of typeof parts === "string" ? [parts] : parts) {
      if (typeof p === "string") add(p, st);
      else add(p[0], { ...st, ...p[1] });
    }
  };
  for (const t of tokens) {
    if (t.kind === "tag") throw new KumuError(`${loc}: ` + (/^<\/?mark\b/i.test(t.text)
      ? `Use a nonempty, closed <mark>…</mark> without attributes, nesting or paragraph breaks: ${t.text}`
      : `Unsupported markup ${t.text}. Use **bold**, <mark>highlight</mark>, [label](URL) or <br>.`));
    if (t.kind === "text" || t.kind === "escape" || t.kind === "code") add(t.text);
    else if (t.kind === "mark") inner(t.children, { bold: true, color: emph });
    else if (t.kind === "bold") inner(t.children, { bold: true });
    else if (t.kind === "size") inner(t.children, { size: Number(asciiDigits(t.size)) });
    else if (t.kind === "link") {
      if (t.url.startsWith("#") && !PAGE_LINK.test(t.url)) throw new KumuError(`${loc}: invalid page link ${t.url}. Use [label](#<page-file-stem>), e.g. #p12 for p12.json.`);
      inner(t.children, { link: t.url.startsWith("#") ? { page: t.url.slice(1) } : t.url });
    } else add("\v");
  }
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
    throw new KumuError(`${loc}: bullet paragraphs starting with "- " and plain paragraphs require separate text elements`);
  if (ps.length && marked.every(Boolean)) return [ps.map((p) => p.slice(2)).join("\n"), true]; // 箇条の間の空の段落は落とす
  return [s, false];
}
