// 本文の塊を貯める。Google の API は new・apply まで呼ばない（塊の期待値は fixtures/docs/expected）。
import { inlineTokens, type InlineToken } from "@kumu/core/inline";
import { defaultFs, type VirtualFS } from "@kumu/core/fs";
import { formatOrigin, type SourceOrigin } from "@kumu/core/origin";
import { KumuError } from "@kumu/core/errors";
import { png } from "@kumu/core/icons";
import { imageSize } from "@kumu/core/image";
import { roundHalfEven } from "@kumu/core/py";
import type { Suppression } from "@kumu/core/suppress";
import type { ReferenceScope } from "@kumu/core/references";
import { SMALL_PT, type StyleName, type Theme } from "./theme.ts";

export type RunStyle = { bold?: true; red?: true; code?: true; link?: { url: string } };
export type Run = [string, RunStyle];
export type ParaOpt = { keep?: true; quote?: true; small?: true };
type Origin = { readonly origin?: SourceOrigin };
export type ListItem = { level: 1 | 2; runs: Run[] };
export type DocBlock = Origin & (
  | { kind: "heading"; level: 1 | 2 | 3; runs: Run[] }
  | { kind: "paragraph"; runs: Run[]; keepWithNext?: boolean }
  | { kind: "title" | "subtitle" | "quote" | "citation"; runs: Run[] }
  | { kind: "list"; ordered: boolean; items: ListItem[] }
  | { kind: "code"; text: string }
  | { kind: "table"; rows: Run[][][]; caption: string | null; widths: number[] | null }
  | { kind: "image"; src: string; caption: string | null; widthMm: number; diagram?: boolean }
  | { kind: "cover"; lines: string[]; left: string | null; logo: string | null }
  | { kind: "pageBreak" }
);
export type Block = DocBlock;
export type DocumentWarning = { message: string; origin?: SourceOrigin; rule?: string };
export type SkeletonApproval = { section: string; reason: string };
export type DocumentMeta = Record<string, string | string[] | SkeletonApproval[]> & { description?: string; skeletonOk?: SkeletonApproval[] };
/** 節と台帳の事実の紐付け。block は節の頭（見出しか本文ファイルの先頭）、null はテンプレート照合で本文を省いた節。ID の検証は省かない。 */
export type FactBinding = { block: number | null; ids: string[]; origin: SourceOrigin };
export interface DocumentIR {
  readonly format: "kumu-doc/1";
  readonly name: string;
  readonly themeName: string;
  readonly theme: Theme;
  readonly lang: string;
  readonly base: string;
  readonly meta: DocumentMeta;
  readonly suppress?: readonly Suppression[];
  readonly manifestFile?: string;
  readonly blocks: readonly DocBlock[];
  readonly warnings: readonly DocumentWarning[];
  readonly readFiles: readonly string[];
  /** doc.json の refs が指す台帳 */
  readonly refs?: ReferenceScope;
  readonly factBindings: readonly FactBinding[];
  /** 本文ファイルごとの最初のブロック（節はここと見出しで区切る） */
  readonly fileStarts: readonly number[];
}
export const paragraphStyle = (b: Extract<DocBlock, { runs: Run[] }>): StyleName => b.kind === "heading" ? `HEADING_${b.level}` : b.kind === "title" ? "TITLE" : b.kind === "subtitle" ? "SUBTITLE" : "NORMAL_TEXT";

const key = (x: RunStyle) => JSON.stringify([x.bold, x.red, x.code, x.link?.url]);

/** 本文の中の書き方: **太字**、<mark>強調</mark>、[文字](URL)、`コード`、記号そのものは \* のように \ を付ける。太字・強調の中にはリンクとコードを、リンクの中にはコードを入れられる。 */
export function runs(s: string, st: RunStyle = {}, origin?: SourceOrigin): Run[] {
  return styledRuns(inlineTokens(s, "docs"), st, origin);
}

function styledRuns(tokens: InlineToken[], st: RunStyle, origin?: SourceOrigin): Run[] {
  const out: Run[] = [];
  const add = (t: string, x: RunStyle) => {
    if (!t) return;
    if (out.length && key(out.at(-1)![1]) === key(x)) out.at(-1)![0] += t; // 同じ書式は 1 つにつなぐ（組んだ文書の JSON と同じ形）
    else out.push([t, x]);
  };
  for (const t of tokens) {
    if (t.kind === "tag") throw new KumuError(/^<\/?mark\b/i.test(t.text)
      ? `Invalid markup: ${t.text}. Close <mark>…</mark> within one paragraph. Use nonempty content without attributes or nested tags.`
      : `Unsupported markup ${t.text}. Use **bold**, <mark>emphasis</mark>, [label](URL) or <br>.`, origin);
    const inner: Run[] = t.kind === "text" || t.kind === "escape" ? [[t.text, st]]
      : t.kind === "code" ? [[t.text, { ...st, code: true }]]
      : t.kind === "mark" ? styledRuns(t.children, { ...st, bold: true, red: true }, origin)
      : t.kind === "bold" ? styledRuns(t.children, { ...st, bold: true }, origin)
      : t.kind === "link" ? styledRuns(t.children, { ...st, link: { url: t.url } }, origin) : [];
    for (const [text, style] of inner) add(text, style);
  }
  return out;
}

const URLISH = /^https?:\/\//;
const SOURCE = /^(出典|Sources?)[：:]/;
/** PNG の幅（画素）。Mermaid の PNG だけを受け取る。 */
export const imagePx = (path: string, fs: VirtualFS): number => {
  const size = imageSize(fs.readBytes(path), { allow: ["png"] });
  if (!size) throw new KumuError(`Could not read PNG dimensions for ${path}`);
  return size.w;
};

export interface DocOptions {
  theme: Theme;
  applyTheme?: boolean;
  fs?: VirtualFS;
  /** 図表の題の言語（ja なら「表 1　…」、ほかは「Table 1. …」） */
  lang?: string;
  /** 手元の画像のパスを解くフォルダ（doc.json のフォルダ） */
  base?: string;
  /** doc.json のフォルダにない画像を探すフォルダ（ワークスペースの assets/ など） */
  assetsDirs?: string[];
  /** mermaid の図を PNG に描き、base からのパスを返す（mermaid.ts の mermaidPng） */
  renderDiagram?: (code: string, theme: Theme) => string;
}

export class Doc implements DocumentIR {
  readonly format = "kumu-doc/1";
  themeName = "standard";
  readFiles: string[] = [];
  suppress?: readonly Suppression[];
  manifestFile?: string;
  origin?: SourceOrigin;
  imageBase?: string;
  fileStart = 0;
  fileStarts: number[] = [];
  refs?: ReferenceScope;
  factBindings: FactBinding[] = [];
  readonly fs: VirtualFS;
  blocks: DocBlock[] = [];
  warnings: DocumentWarning[] = [];
  meta: DocumentMeta = {}; // doc.json の先頭（compileDocument）
  fig = 0;
  tab = 0;
  readonly name: string;
  readonly o: DocOptions;
  readonly theme: Theme;
  readonly lang: string;
  readonly base: string;
  constructor(name: string, o: DocOptions) {
    this.name = name;
    this.o = o;
    this.fs = o.fs ?? defaultFs;
    this.theme = o.theme;
    this.lang = o.lang ?? "ja";
    this.base = o.base ?? ".";
  }

  warn(msg: string, rule?: string): void {
    this.warnings.push({ message: msg, ...(rule ? { rule } : {}), ...(this.origin ? { origin: this.origin } : {}) });
  }

  para(text: string | Run[], style: StyleName = "NORMAL_TEXT", opt: ParaOpt = {}): void {
    const rs = typeof text === "string" ? runs(text, {}, this.origin) : text;
    const block: DocBlock = style.startsWith("HEADING_") ? { kind: "heading", level: Number(style.at(-1)) as 1 | 2 | 3, runs: rs }
      : style === "TITLE" ? { kind: "title", runs: rs } : style === "SUBTITLE" ? { kind: "subtitle", runs: rs }
      : opt.quote ? { kind: "quote", runs: rs } : opt.small ? { kind: "citation", runs: rs }
      : { kind: "paragraph", runs: rs, ...(opt.keep ? { keepWithNext: true } : {}) };
    this.add(block);
  }

  add(block: DocBlock): void { this.blocks.push(this.origin ? { ...block, origin: this.origin } : block); }

  /** 表紙のページ。題の行を中央に大きく置き、その下に左の語（社名など）と自社のロゴ（なければ置かない）を並べ、改ページする。 */
  cover(lines: string[], left: string | null = null, logo: string | null = null): void {
    if (logo && !URLISH.test(logo)) logo = this.asset(logo);
    this.add({ kind: "cover", lines, left, logo: logo || null });
    this.pagebreak();
  }

  h1(text: string): void { this.para(text, "HEADING_1"); }
  h2(text: string): void { this.para(text, "HEADING_2"); }
  h3(text: string): void { this.para(text, "HEADING_3"); }
  p(text: string): void { this.para(text); }

  /** 直前の本文の段落（「次のとおりです。」などの前置き）を、次の箇条書き・表と同じページに置く。 */
  keepLead(): void {
    const b = this.blocks.at(-1);
    if (this.blocks.length > this.fileStart && b?.kind === "paragraph" && !b.keepWithNext) b.keepWithNext = true;
  }

  bullets(items: string[], numbered = false): void {
    this.keepLead();
    this.add({ kind: "list", ordered: numbered, items: items.map((x) => ({ level: x.startsWith("\t") ? 2 : 1, runs: runs(x.replace(/^\t+/, ""), {}, this.origin) })) });
  }

  /** コードやコマンド。英数字は等幅の mono、和文は本文の書体（mono に和文の字形はない）。 */
  code(text: string): void {
    this.add({ kind: "code", text: text.replace(/^\n+|\n+$/g, "") });
  }

  quote(text: string): void { this.para(text, "NORMAL_TEXT", { quote: true }); }

  /** 出典の行（表と図の下）。「出典:」「Source:」がなければ、資料の言語のものを付ける。 */
  src(text: string): void {
    if (!SOURCE.test(text)) text = (this.lang === "ja" ? "出典: " : "Source: ") + text;
    this.para(text, "NORMAL_TEXT", { small: true });
  }

  /** 表。rows の 1 行目は見出しの行。widths は列の幅の比で、合計を本文の幅に合わせて伸び縮みさせる（省くと均等）。 */
  table(rows: string[][], caption: string | null = null, widths: number[] | null = null): void {
    const n = Math.max(0, ...rows.map((r) => r.length));
    if (!rows.length || !n) throw new KumuError("A table needs at least one row and one column");
    const T = this.theme.textMm;
    this.keepLead();
    if (widths && (!widths.length || widths.some((x) => !Number.isFinite(x) || x <= 0))) throw new KumuError("Table column widths must be finite positive numbers");
    if (widths && widths.length !== n) {
      this.warn(`Column widths [${widths.join(", ")}] do not match the column count (${n}). Using equal widths.`);
      widths = null;
    }
    if (widths) {
      let s = 0;
      for (const x of widths) s += x;
      if (!Number.isFinite(s)) throw new KumuError("Sum of table column widths is too large");
      widths = widths.map((x) => roundHalfEven((x * T) / s, 1));
      if (widths.some((x) => !Number.isFinite(x) || x <= 0)) throw new KumuError("Table column width is too small or too large");
    }
    if (caption) caption = (this.lang === "ja" ? `表 ${++this.tab}　` : `Table ${++this.tab}. `) + caption;
    this.add({ kind: "table", rows: rows.map((r) => [...r.map((c) => runs(c, {}, this.origin)), ...Array.from({ length: n - r.length }, (): Run[] => [])]), caption, widths });
  }

  /** 図。src は URL（SVG は PNG にする）か、doc.json のフォルダからのパスか、assets の中のパス。width は mm（本文の幅 150 mm で書く）。 */
  image(src: string, caption: string | null = null, width = 120): void {
    if (!Number.isFinite(width) || width <= 0) throw new KumuError("Figure width must be a finite positive number");
    const T = this.theme.textMm;
    width = roundHalfEven(width * this.theme.scale, 1);
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(T) || T <= 0) throw new KumuError("Scaled figure width is too small or the theme has an invalid text width");
    if (width > T) {
      this.warn(`Figure width ${width} mm exceeds the text width of ${T} mm. Reduced to ${T} mm.`, "layout/wide-figure");
      width = T;
    }
    if (URLISH.test(src)) src = /\.svg($|\?)/i.test(src) ? png(src) : src;
    else src = this.asset(src);
    if (caption) caption = (this.lang === "ja" ? `図 ${++this.fig}　` : `Figure ${++this.fig}. `) + caption;
    this.add({ kind: "image", src, caption, widthMm: width });
  }

  /** mermaid の図。PNG に描いて図として置く。width を省くと、図の文字が本文と同じ大きさになる幅（本文の幅を超えるなら本文の幅）。 */
  mermaid(code: string, caption: string | null = null, width: number | null = null): void {
    if (width !== null && (!Number.isFinite(width) || width <= 0)) throw new KumuError("Figure width must be a finite positive number");
    const path = this.o.renderDiagram?.(code, this.theme) ?? "";
    if (!path || !this.fs.exists(this.path(path))) {
      this.warn("Skipped text size and width checks for the unrendered Mermaid diagram. Run kumu render doc.json --out <dir> and check again.", "build/diagram-unrendered");
      if (caption) caption = (this.lang === "ja" ? `図 ${++this.fig}　` : `Figure ${++this.fig}. `) + caption;
      this.add({ kind: "image", src: path, caption, widthMm: Math.min((width ?? 120) * this.theme.scale, this.theme.textMm), diagram: true });
      return;
    }
    const natural = (imagePx(this.path(path), this.fs) / MERMAID_SCALE) * 25.4 / 96; // 文字を本文の大きさで描いたときの幅（mm）
    const w = Math.min(width ? width * this.theme.scale : natural, this.theme.textMm);
    const got = (this.theme.styles.NORMAL_TEXT[0] * w) / natural;
    if (got < SMALL_PT) this.warn(`Scaling the Mermaid diagram to ${roundHalfEven(w).toFixed(0)} mm reduces its text to ${roundHalfEven(got, 1).toFixed(1)}pt (below 9pt). Change direction (flowchart LR to TB) or split the diagram.`, "layout/min-size");
    const previous = this.imageBase;
    this.imageBase = this.base;
    try { this.image(path, caption, w / this.theme.scale); } finally { this.imageBase = previous; }
  }

  pagebreak(): void {
    this.add({ kind: "pageBreak" });
  }

  /** 手元の画像のパス（doc.json のフォルダから）。 */
  path(p: string): string {
    return this.fs.resolve(this.base, p);
  }

  private asset(p: string): string {
    const abs = this.fs.resolve(this.imageBase ?? this.base, p);
    if (this.fs.exists(abs)) {
      const base = this.fs.resolve(this.base);
      this.readFiles.push(abs);
      const parts: string[] = [];
      let at = abs;
      while (at !== base) {
        const parent = this.fs.dirname(at);
        if (parent === at) return abs;
        parts.unshift(this.fs.basename(at));
        at = parent;
      }
      return parts.join("/");
    }
    const dirs = this.o.assetsDirs ?? [];
    for (const d of dirs) if (this.fs.exists(this.fs.resolve(d, p))) { const abs = this.fs.resolve(d, p); this.readFiles.push(abs); return abs; }
    throw new KumuError(`Asset not found: ${p} (searched ${[this.base, ...dirs].join(", ")})`);
  }
}

export const MERMAID_SCALE = 3; // 描く倍率（PNG の画素 / CSS の画素）。印刷してもにじまない
