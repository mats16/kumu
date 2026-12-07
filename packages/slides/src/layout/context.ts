// Scene Graph Layout 用の共通コンテキスト。公開語彙（RoleColor）と pt 変換・論理 ID・テキスト段落構築を提供する。
// 配置のテキスト見積もりと文節 \v 挿入は既存 @kumu/core/text をそのまま使う（契約 1）。
import { FONT } from "@kumu/core/brand";
import type { SourceOrigin } from "@kumu/core/origin";
import type { ResolvedColor, SceneDiagnostic, TextLink, TextParagraph, TextRun } from "@kumu/core/scene";
import { estLines, phraseParts, wrapLines, type Part, type Parts } from "@kumu/core/text";
import { EMPH_PT, INSET, NAMED, RED, ROLE_COLORS, SLOTS } from "../consts.ts";
import { allBold, specPlain } from "../measure.ts";
import { specColor } from "../spec/md.ts";
import { fixed, hexOf, type ThemeContext } from "../theme.ts";
import type { VirtualFS } from "../read.ts";

export const IN_PT = 72;

export class PageLayoutContext {
  readonly theme: ThemeContext;
  readonly fs: VirtualFS;
  readonly pageId: string;
  readonly pageNumber: number;
  readonly diagnostics: SceneDiagnostic[] = [];
  private seq = 0;

  constructor(theme: ThemeContext, fs: VirtualFS, pageId: string, pageNumber: number) {
    this.theme = theme;
    this.fs = fs;
    this.pageId = pageId;
    this.pageNumber = pageNumber;
  }

  nextId(): string {
    return `${this.pageId}_${++this.seq}`;
  }

  warn(message: string, origin?: SourceOrigin): void {
    this.diagnostics.push({ rule: "json/build", layer: "json", severity: "warn", page: this.pageNumber, message, ...(origin ? { origin } : {}) });
  }

  /** 公開 RoleColor 名または内部色名・6 桁 HEX を ResolvedColor へ変換する。 */
  resolveColor(input: string): ResolvedColor {
    const internal = Object.hasOwn(ROLE_COLORS, input) ? specColor(ROLE_COLORS[input as keyof typeof ROLE_COLORS]![0]) : specColor(input);
    const key = internal in this.theme.named ? this.theme.named[internal]! : fixed(NAMED[internal] ?? internal, this.theme);
    const hex = hexOf(internal, this.theme).toUpperCase();
    return (SLOTS as readonly string[]).includes(key) ? { role: key, hex } : { hex };
  }

  /** Deck.text と同一の規則で、Parts を文節 \v 付きの TextParagraph[] に変換する（契約 1）。 */
  buildParagraphs(
    rawParts: Parts,
    o: {
      availIn: number;
      fontSize: number;
      bold: boolean;
      color: ResolvedColor;
      align: "START" | "CENTER" | "END" | "JUSTIFIED";
      lineSpacing?: number | null;
      paragraphSpacing?: number;
      mono?: boolean;
      bullets?: boolean;
      fit?: boolean;
      origin?: SourceOrigin;
    },
  ): { paragraphs: TextParagraph[]; lineSpacing: number } {
    const metrics = this.theme.metrics;
    const list: Part[] = typeof rawParts === "string" ? [rawParts] : rawParts;
    const full0 = specPlain(list);
    if (o.fit !== false) {
      const over = new Set<string>();
      for (const p of list) {
        const [t, sz, b] = typeof p === "string" ? [p, o.fontSize, o.bold] : [p[0], p[1].size ?? o.fontSize, p[1].bold ?? o.bold];
        for (const ln of /[\n\v]/.test(t) ? t.split(/[\n\v]/) : []) {
          if (ln && estLines(ln, o.availIn, sz, !!o.mono, b, metrics) > 1) {
            over.add(ln);
            this.warn(`手で改行した行が枠に収まらない見込み「${ln}」`, o.origin);
          }
        }
      }
      for (const ln of full0.split(/[\n\v]/)) {
        const [n, last] = wrapLines(ln, o.availIn, o.fontSize, !!o.mono, allBold(list, o.bold), true, metrics);
        if (n > 1 && last <= 2 && !over.has(ln)) this.warn(`折り返した最終行が 2 字以下の見込み「${ln}」（${n} 行。言い換えか <br> で行を決める）`, o.origin);
      }
    }
    const lineSpacing = o.lineSpacing || (estLines(full0.replace(/^\n+|\n+$/g, ""), o.availIn, o.fontSize, !!o.mono, allBold(list, o.bold), metrics) > 1 ? 125 : 100);
    const phrased = phraseParts(list, o.availIn, o.fontSize, o.bold, !!o.mono, metrics);
    const parts: Part[] = typeof phrased === "string" ? [phrased] : phrased;

    // 段落（\n 区切り）へ分割しつつ、文節 \v はテキスト内に保持する
    const paraRuns: TextRun[][] = [[]];
    for (const p of parts) {
      const [s, st] = typeof p === "string" ? [p, {}] : p;
      const runColor = st.color ? this.resolveColor(st.color) : o.color;
      const link: TextLink | undefined = typeof st.link === "string"
        ? { url: st.link }
        : typeof st.link === "number"
          ? { pageIndex: st.link - 1 }
          : st.link && typeof st.link === "object"
            ? { pageName: st.link.page }
            : undefined;
      const chunks = s.split("\n");
      chunks.forEach((chunk, ci) => {
        if (ci > 0) paraRuns.push([]);
        if (chunk.length > 0 || chunks.length === 1) {
          paraRuns.at(-1)!.push({
            text: chunk,
            fontFamily: FONT,
            fontSize: st.size ?? o.fontSize,
            ...(st.bold !== undefined ? { bold: st.bold } : o.bold ? { bold: true } : {}),
            ...(link ? { underline: true, link } : {}),
            color: runColor,
          });
        }
      });
    }

    const paragraphs: TextParagraph[] = paraRuns.map((runs, idx) => ({
      runs,
      align: o.align,
      lineSpacing,
      ...(o.paragraphSpacing && idx < paraRuns.length - 1 ? { spaceBelow: o.paragraphSpacing } : {}),
      ...(o.bullets ? { bullet: true, indentStart: o.fontSize * 1.3, indentFirstLine: o.fontSize / 2 } : {}),
    }));

    return { paragraphs, lineSpacing };
  }

  strokeWidth(borderColor: string | undefined, borderWidth: number | undefined): number {
    if (borderWidth !== undefined) return borderWidth;
    const internal = borderColor && Object.hasOwn(ROLE_COLORS, borderColor) ? specColor(ROLE_COLORS[borderColor as keyof typeof ROLE_COLORS]![0]) : borderColor;
    return internal === RED ? EMPH_PT : 0.75;
  }

  get insetPt(): number {
    return INSET * IN_PT;
  }
}
