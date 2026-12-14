import { KumuError } from "@kumu/core/errors";
import { codePoints } from "@kumu/core/py";
import type { CanvasLine, CanvasPiece, CanvasText } from "@kumu/core/canvas";
import { emWidth, type Parts, type Style } from "@kumu/core/text";
import { scan, TEXT_RULES } from "@kumu/core/textlint";
import type { SceneDiagnostic } from "@kumu/core/scene";
import { getOrigin } from "@kumu/core/origin";
import { specBullets, specMd, specPlain, specColor } from "@kumu/elements/spec/md";
import { onGround } from "@kumu/elements/palette";
import { hexOf, type ElementTheme } from "@kumu/elements/theme";

type StyleOptions = {
  size?: number; bold?: boolean; color?: string; ground?: string; mono?: boolean; plain?: boolean;
  lineSpacing?: number; paragraphSpacing?: number;
  align?: CanvasText["align"]; expandForGlyph?: boolean;
};

export function canvasText(theme: ElementTheme, diagnostics: SceneDiagnostic[]) {
  const color = (role: string) => hexOf(specColor(role), theme).toUpperCase();

  function text(source: object, content: string, width: number, opts: StyleOptions = {}): CanvasText {
    const { size = 14, mono = false, plain = false } = opts;
    const font = mono ? theme.mono : theme.font;
    const [body, bullets] = plain ? [content, false] : specBullets(content);
    const [inkRole, accent] = onGround(opts.ground);
    const parts: Parts = plain ? body : specMd(bullets ? body.replace(/^/gm, "• ") : body, accent);
    const origin = getOrigin(source);
    const visible = specPlain(parts);
    for (const rule of TEXT_RULES) for (const [, match] of scan(visible, [[rule.id, rule.rx]]))
      diagnostics.push({ rule: `text/${rule.id}`, layer: "json", severity: rule.hard ? "error" : "warn", page: 0, message: `${rule.label}: ${match}`, origin });

    // 単語を優先して折り返し、箱より長い語だけを文字単位に分ける。
    const lines: CanvasLine[] = [];
    let pieces: CanvasPiece[] = [], w = 0, h = 0, largest = size;
    const finish = (last = false) => {
      lines.push({ pieces, w, baseline: h + largest * 1.02 });
      h += largest * 1.35 * (last ? 1 : (opts.lineSpacing ?? 100) / 100);
      pieces = []; w = 0; largest = size;
    };
    for (const part of typeof parts === "string" ? [parts] : parts) {
      const [value, style]: [string, Style] = typeof part === "string" ? [part, {}] : part;
      if (style.link && typeof style.link !== "string") throw new KumuError("Use HTTP or HTTPS URLs for Canvas links. Page links are unsupported", origin);
      const fontSize = style.size ?? size, bold = style.bold ?? opts.bold;
      if (!Number.isFinite(fontSize)) throw new KumuError("Font size too large. Use a finite value", origin);
      const ink = color(style.color ?? opts.color ?? inkRole);
      const href = typeof style.link === "string" && /^https?:\/\//i.test(style.link) ? style.link : undefined;
      const append = (word: string, advance: number) => {
        if (w && w + advance > width + 1e-6) finish();
        if (!mono && !w && word === " ") return;
        if (opts.expandForGlyph) width = Math.max(width, advance);
        if (advance > width + 1e-6) throw new KumuError("Text does not fit. Increase w or reduce the font size", origin);
        const last = pieces.at(-1);
        if (last && last.fontSize === fontSize && last.bold === bold && last.color === ink && last.href === href) last.text += word;
        else pieces.push({ text: word, fontSize, color: ink, bold, href });
        w += advance;
        largest = Math.max(largest, fontSize);
      };
      const measure = (word: string) => emWidth(word, mono, bold, font, theme.metrics) * fontSize;
      for (const word of value.match(/\r\n|[\x21-\x7e]+|./gsu) ?? []) {
        if (/^[\n\v\r]/.test(word)) { finish(); if (word !== "\v") h += opts.paragraphSpacing ?? 0; continue; }
        const advance = measure(word);
        if (advance <= width) append(word, advance);
        else for (const c of codePoints(word)) append(c, measure(c));
      }
    }
    finish(true);
    return { kind: "text", font, lines, rect: { x: 0, y: 0, w: Math.max(1, width), h }, align: opts.align };
  }
  return { color, text };
}

export type CanvasTypography = ReturnType<typeof canvasText>;
export const textWidth = (text: CanvasText): number => Math.max(1, ...text.lines.map((l) => l.w));
