import { layoutParagraphs, type Faces, type ResolvedColor, type TextRun, type TextParagraph } from "@kumu/core/scene";
import { lineBreaks, type TextMetrics } from "@kumu/core/text";
import { codePoints } from "@kumu/core/py";
import type { HtmlPart } from "@kumu/render/viewer-input";
import { inlineTag } from "./source.ts";
import { fail, px, type Styles } from "./css.ts";

export type Ink = Omit<TextRun, "text">;
export type Style = { vars: Styles; values: Styles; raw: Styles; ink: Ink; align: TextParagraph["align"]; lineHeight: string; whiteSpace: string };
export const collapsible = /[ \r\n\t\f]+/g;
export const inline = (e: Element) => inlineTag(e.localName);

export function typography(e: Element, s: Styles, inherited: Ink, color: ResolvedColor, font: string, mono: string): Ink {
  const tag = e.localName;
  const family = s["font-family"]?.replace(/^(['"])(.*)\1$/, "$2") ?? (tag === "code" || tag === "pre" ? mono : inherited.fontFamily);
  if (family !== font && family !== mono) fail("Use --font-body or --font-mono for editable text.");
  const size = s["font-size"] ? px(s["font-size"]) : inherited.fontSize / 0.75;
  if (!(size > 0)) fail("Use positive font-size and line-height.");
  const weight = s["font-weight"];
  if (weight && !/^(400|700|normal|bold)$/.test(weight)) fail("Use regular or bold text.");
  if (s["font-style"] && !/^(normal|italic)$/.test(s["font-style"])) fail("Use normal or italic text.");
  const deco = s["text-decoration"];
  if (deco && !/^(none|underline|line-through)$/.test(deco)) fail("Use underline, line-through or none.");
  const href = e.getAttribute("href");
  return {
    fontFamily: family,
    fontSize: size * 0.75,
    color,
    bold: weight ? /^(bold|700)$/.test(weight) : !!inherited.bold || /^(h[1-6]|th|strong|b)$/.test(tag),
    italic: s["font-style"] ? s["font-style"] === "italic" : !!inherited.italic || /^(i|em)$/.test(tag),
    underline: deco ? deco === "underline" : tag === "a" || tag === "u" || !!inherited.underline,
    strikethrough: deco ? deco === "line-through" : tag === "s" || !!inherited.strikethrough,
    link: href ? (href.startsWith("#") ? { pageName: href.slice(1) } : { url: href }) : inherited.link,
  };
}

export function paragraph(
  el: Element,
  style: Style,
  childStyle: (e: Element, p: Style) => Style,
  faces: Faces,
  metrics: TextMetrics,
  width: number,
  pages: string[],
) {
  const authored: TextRun[] = [];
  // 通常の空白だけを次の文字まで保留し、行末では捨てる。pre-wrap の空白は確定した本文。
  let pending: Ink | undefined, previous: Ink | undefined;
  const normalSpaces = new Set<number>();
  let points = 0;
  const append = (text: string, ink: Ink, normal = false) => {
    if (!text) return;
    for (const c of text) {
      if (normal && c === " ") normalSpaces.add(points);
      points++;
    }
    const last = authored.at(-1);
    if (last && previous === ink) authored[authored.length - 1] = { ...last, text: last.text + text };
    else authored.push({ ...ink, text });
    previous = ink;
  };
  function visit(e: Element, s: Style) {
    for (const n of Array.from(e.childNodes)) {
      if (n.nodeType === 3) {
        let text = n.textContent ?? "";
        const normal = s.whiteSpace === "normal";
        if (normal) {
          text = text.replace(collapsible, " ");
          if (text.startsWith(" ") && authored.length && !authored.at(-1)!.text.endsWith("\v")) pending ??= s.ink;
        } else {
          if (text.includes("\t")) fail("Replace tabs with spaces in preformatted text.");
          text = text.replace(/\n/g, "\v");
        }
        const body = normal ? text.replace(/^ | $/g, "") : text;
        if (!body) continue;
        if (pending && !body.startsWith("\v")) append(" ", pending, true);
        append(body, s.ink, normal);
        pending = normal && text.endsWith(" ") ? s.ink : undefined;
      } else if (n.nodeType === 1) {
        const child = n as Element;
        if (!inline(child)) fail("Put bare text and block children in separate paragraphs.");
        const st = childStyle(child, s);
        if (child.localName === "br") {
          append("\v", st.ink);
          pending = undefined;
        } else visit(child, st);
      }
    }
  }
  visit(el, style);
  const hasLine = authored.length > 0;
  // DOM は末尾の改行で行を閉じる。シーンでは段落終端にその書式を移し、余分な行を作らない。
  const runs = authored.slice();
  const end = previous && runs.at(-1)?.text.endsWith("\v") ? previous : undefined;
  const last = runs.at(-1);
  if (end && last) {
    runs.pop();
    if (last.text.length > 1) runs.push({ ...last, text: last.text.slice(0, -1) });
  }
  if (!runs.length) runs.push({ ...(end ?? style.ink), text: "" });
  // 丸の大きさは行内の最大文字サイズで決まるため、折り返す前に装飾した文字も含めて幅を確保する。
  const bullet = el.localName === "li";
  const indentFirstLine = bullet ? Math.max(18, 0.75 * runs.reduce((size, r) => Math.max(size, r.fontSize), style.ink.fontSize)) : 0;
  const indentStart = 2 * indentFirstLine;
  width -= indentStart;
  if (bullet && width <= 0) fail("Increase the list item width to leave room for text after the bullet.");
  const text = runs.map(r => r.text).join("");
  const chars = codePoints(text);
  const widths = runs.flatMap(r => codePoints(r.text).map(c => faces.glyph(c, r.fontFamily, r.bold ? 700 : 400)[1] * r.fontSize));
  const breaks = widths.reduce((a, b) => a + b, 0) <= width + 0.001 ? [] : lineBreaks(chars, widths, width, metrics);
  const fixed = style.lineHeight.endsWith("px") ? px(style.lineHeight) * 0.75 : undefined;
  const leading = fixed ? 1.2 : Number(style.lineHeight);
  const basic: TextParagraph = { runs, ...(end && { end }), align: style.align, lineSpacing: (leading / 1.2) * 100 };
  const graphemes = new Set(Array.from(new Intl.Segmenter().segment(text), g => g.index));
  const offsets = [0];
  for (const c of chars) offsets.push(offsets.at(-1)! + c.length);
  // 改行候補は装飾の境界ではなく、正規化後の本文で決める。枠より長い語は従来の分割に任せる。
  const noBreakBefore = new Set<number>();
  const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60\p{Extended_Pictographic}]/u;
  const glue = /[\u00a0\u2011\u202f\u2060\ufeff]/u;
  for (let i = 0; i < chars.length;) {
    const start = i++;
    let w = widths[start]!;
    while (i < chars.length) {
      const a = chars[i - 1]!, b = chars[i]!;
      if (a === "\v" || b === "\v" || a === " " || b === " ") break;
      if (!glue.test(a + b) && eastAsian.test(a + b)) break;
      w += widths[i++]!;
    }
    if (w <= width) for (let j = start + 1; j < i; j++) noBreakBefore.add(offsets[j]!);
  }
  function measured(cuts: number[]): TextParagraph {
    const measuredWraps = cuts.map(i => normalSpaces.has(i) ? i + 1 : i);
    if (measuredWraps.some(i => !graphemes.has(offsets[i]!))) fail("Increase the width to fit a complete grapheme.");
    const collapsedWrapSpaces = measuredWraps.map(i => i - 1).filter(i => normalSpaces.has(i));
    return { ...basic, measuredWraps, ...(collapsedWrapSpaces.length ? { collapsedWrapSpaces } : {}) };
  }
  let p = breaks.length && breaks.every(i => graphemes.has(offsets[i]!) && !noBreakBefore.has(offsets[i]!)) ? measured(breaks) : undefined;
  let layout = p && layoutParagraphs(faces, [p], width);
  if (!p || !layout || layout.lines.some(l => l.w > width + 0.75)) {
    const auto = layoutParagraphs(faces, [basic], width, false, { noBreakBefore });
    const wraps = auto.lines.filter(l => l.soft).map(l => offsets.indexOf(l.at));
    p = measured(wraps);
    layout = wraps.length ? layoutParagraphs(faces, [p], width) : auto;
  }
  if (fixed) {
    // 折り返しで消えた空白を除いた行の文字サイズから倍率を決める。
    p = { ...p, lineSpacing: (fixed / layout.lines[0]!.height) * 100 };
    layout = layoutParagraphs(faces, [p], width);
    if (layout.lines.some(line => Math.abs(line.height - fixed) > 0.01))
      fail("Use separate paragraphs for different font sizes with a fixed line height.");
  }
  const cuts = new Set(p.measuredWraps);
  const spaces = new Set(p.collapsedWrapSpaces);
  const children: HtmlPart[] = [];
  let at = 0;
  for (const r of authored) {
    let value = "";
    for (const c of r.text) {
      const point = at++;
      if (spaces.has(point)) continue;
      value += c === "\v" ? "\n" : c;
      if (cuts.has(at) || spaces.has(at)) value += "\n";
    }
    const href = r.link && ("url" in r.link ? r.link.url : "pageName" in r.link ? "#p" + (pages.indexOf(r.link.pageName) + 1) : undefined);
    children.push({
      tag: href ? "a" : "span",
      href,
      style: {
        color: "#" + r.color.hex,
        "font-family": r.fontFamily,
        "font-size": r.fontSize / 0.75 + "px",
        "font-weight": r.bold ? "700" : "400",
        "font-style": r.italic ? "italic" : "normal",
        "text-decoration": [r.underline ? "underline" : "", r.strikethrough ? "line-through" : ""].join(" ").trim() || "none",
      },
      children: [value],
    });
  }
  // Google の最終段落を閉じる改行は本文の範囲外なので、空行の書式を枠全体に置く。
  const baseStyle = text.endsWith("\v") ? end : undefined;
  if (bullet) p = { ...p, bullet, indentStart, indentFirstLine };
  return { p, children, hasLine, baseStyle, ...layout };
}
