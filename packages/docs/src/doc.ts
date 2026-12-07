// 本文の塊を貯める。Google の API は build まで呼ばない（塊の期待値は fixtures/docs/expected）。
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { roundHalfEven } from "@kumu/core/py";
import { SMALL_PT, type StyleName, type Theme } from "./theme.ts";

export type RunStyle = { bold?: true; red?: true; code?: true; link?: { url: string } };
export type Run = [string, RunStyle];
export type ParaOpt = { keep?: true; quote?: true; small?: true };
export type Block =
  | ["p", StyleName, Run[], ParaOpt]
  | ["list", boolean, Run[][]] // 頭にタブを 1 つ付けた項目は 2 段目
  | ["code", string]
  | ["table", Run[][][], string | null, number[] | null]
  | ["image", string, string | null, number] // 画像（URL か doc.md のフォルダからのパスか assets の絶対パス）、題、幅（mm）
  | ["cover", string[], string | null, string | null]
  | ["break"];

// スライドの記法（slides の spec_md）のうち、ドキュメントで使うもの
const INLINE = /\\([\\*`\[\]])|\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gu;
const key = (x: RunStyle) => JSON.stringify([x.bold, x.red, x.code, x.link?.url]);

/** 本文の中の書き方: **太字**、***赤の太字***、[文字](URL)、`コード`、記号そのものは \* のように \ を付ける。太字・赤の中にはリンクとコードを、リンクの中にはコードを入れられる。 */
export function runs(s: string, st: RunStyle = {}): Run[] {
  const out: Run[] = [];
  const add = (t: string, x: RunStyle) => {
    if (!t) return;
    if (out.length && key(out.at(-1)![1]) === key(x)) out.at(-1)![0] += t; // 同じ書式は 1 つにつなぐ（組んだ文書の JSON と同じ形）
    else out.push([t, x]);
  };
  let i = 0;
  for (const m of s.matchAll(INLINE)) {
    add(s.slice(i, m.index), st);
    const [, esc, red, bold, code, label, url] = m;
    const inner: Run[] = esc ? [[esc, st]] : code !== undefined ? [[code, { ...st, code: true }]] : red !== undefined ? runs(red, { ...st, bold: true, red: true })
      : bold !== undefined ? runs(bold, { ...st, bold: true }) : runs(label!, { ...st, link: { url: url! } });
    for (const [t, x] of inner) add(t, x);
    i = m.index + m[0].length;
  }
  add(s.slice(i), st);
  return out;
}

const URLISH = /^https?:\/\//;
const SOURCE = /^(出典|Sources?)[：:]/;
const quotePlus = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%7E/g, "~").replace(/%20/g, "+");
/** SVG の URL を、Google が読める PNG の URL にする（wsrv.nl が幅 w px に描く）。 */
export const png = (url: string, w = 1024): string => "https://wsrv.nl/?" + [["url", url], ["output", "png"], ["w", String(w)]].map(([k, v]) => `${k}=${quotePlus(v!)}`).join("&");
/** PNG の幅（画素）。 */
export const imagePx = (path: string): number => readFileSync(path).readUInt32BE(16);
const isFile = (p: string) => existsSync(p) && statSync(p).isFile();

export interface DocOptions {
  theme: Theme;
  /** 図表の題の言語（ja なら「表 1　…」、ほかは「Table 1. …」） */
  lang?: string;
  /** 手元の画像のパスを解くフォルダ（doc.md のフォルダ） */
  base?: string;
  /** doc.md のフォルダにない画像を探すフォルダ（ワークスペースの assets/ など） */
  assetsDirs?: string[];
  /** mermaid の図を PNG に描き、base からのパスを返す（mermaid.ts の mermaidPng） */
  mermaid?: (code: string) => string;
}

export class Doc {
  blocks: Block[] = [];
  warnings: string[] = [];
  meta: Record<string, string | string[]> = {}; // doc.md の先頭（fromMd）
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
    this.theme = o.theme;
    this.lang = o.lang ?? "ja";
    this.base = o.base ?? ".";
  }

  warn(msg: string): void {
    this.warnings.push(`[塊 ${this.blocks.length}] ${msg}`);
  }

  para(text: string | Run[], style: StyleName = "NORMAL_TEXT", opt: ParaOpt = {}): void {
    this.blocks.push(["p", style, typeof text === "string" ? runs(text) : text, opt]);
  }

  /** 表紙の代わりの題と副題（日付・宛先など）。 */
  title(text: string, sub?: string | null): void {
    this.para(text, "TITLE");
    if (sub) this.para(sub, "SUBTITLE");
  }

  /** 表紙のページ。題の行を中央に大きく置き、その下に左の語（社名など）と自社のロゴ（なければ置かない）を並べ、改ページする。 */
  cover(lines: string[], left: string | null = null, logo: string | null = null): void {
    if (logo && !URLISH.test(logo)) logo = this.asset(logo);
    this.blocks.push(["cover", lines, left, logo || null]);
    this.pagebreak();
  }

  h1(text: string): void { this.para(text, "HEADING_1"); }
  h2(text: string): void { this.para(text, "HEADING_2"); }
  h3(text: string): void { this.para(text, "HEADING_3"); }
  p(text: string): void { this.para(text); }

  /** 直前の本文の段落（「次のとおりです。」などの前置き）を、次の箇条書き・表と同じページに置く。 */
  keepLead(): void {
    const b = this.blocks.at(-1);
    if (b?.[0] === "p" && b[1] === "NORMAL_TEXT" && !Object.keys(b[3]).length) b[3].keep = true;
  }

  bullets(items: string[], numbered = false): void {
    this.keepLead();
    this.blocks.push(["list", numbered, items.map((x) => runs(x))]);
  }

  /** コードやコマンド。英数字は等幅の mono、和文は本文の書体（mono に和文の字形はない）。 */
  code(text: string): void {
    this.blocks.push(["code", text.replace(/^\n+|\n+$/g, "")]);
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
    if (!rows.length || !n) throw new KumuError("表には 1 行以上・1 列以上のセルが要る");
    const T = this.theme.textMm;
    this.keepLead();
    if (widths && (!widths.length || widths.some((x) => !Number.isFinite(x) || x <= 0))) throw new KumuError("表の列の幅は、0 より大きい有限の数にする");
    if (widths && widths.length !== n) {
      this.warn(`表の列の幅 [${widths.join(", ")}] が、列の数 ${n} に合わない。均等にした`);
      widths = null;
    }
    if (widths) {
      let s = 0;
      for (const x of widths) s += x;
      if (!Number.isFinite(s)) throw new KumuError("表の列の幅の合計が大きすぎる");
      widths = widths.map((x) => roundHalfEven((x * T) / s, 1));
      if (widths.some((x) => !Number.isFinite(x) || x <= 0)) throw new KumuError("表の列の幅が小さすぎるか大きすぎる");
    }
    if (caption) caption = (this.lang === "ja" ? `表 ${++this.tab}　` : `Table ${++this.tab}. `) + caption;
    this.blocks.push(["table", rows.map((r) => [...r.map((c) => runs(c)), ...Array.from({ length: n - r.length }, (): Run[] => [])]), caption, widths]);
  }

  /** 図。src は URL（SVG は PNG にする）か、doc.md のフォルダからのパスか、assets の中のパス。width は mm（本文の幅 150 mm で書く）。 */
  image(src: string, caption: string | null = null, width = 120): void {
    if (!Number.isFinite(width) || width <= 0) throw new KumuError("図の幅は、0 より大きい有限の数にする");
    const T = this.theme.textMm;
    width = roundHalfEven(width * this.theme.scale, 1);
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(T) || T <= 0) throw new KumuError("拡縮後の図の幅が小さすぎるか、テーマの本文の幅が正しくない");
    if (width > T) {
      this.warn(`図の幅 ${width} mm が本文の幅 ${T} mm を超える。${T} mm にした`);
      width = T;
    }
    if (URLISH.test(src)) src = /\.svg($|\?)/i.test(src) ? png(src) : src;
    else src = this.asset(src);
    if (caption) caption = (this.lang === "ja" ? `図 ${++this.fig}　` : `Figure ${++this.fig}. `) + caption;
    this.blocks.push(["image", src, caption, width]);
  }

  /** mermaid の図。PNG に描いて図として置く。width を省くと、図の文字が本文と同じ大きさになる幅（本文の幅を超えるなら本文の幅）。 */
  mermaid(code: string, caption: string | null = null, width: number | null = null): void {
    if (width !== null && (!Number.isFinite(width) || width <= 0)) throw new KumuError("図の幅は、0 より大きい有限の数にする");
    if (!this.o.mermaid) throw new KumuError("mermaid の図を描く道具を渡していない（DocOptions.mermaid）");
    const path = this.o.mermaid(code);
    const natural = (imagePx(this.path(path)) / MERMAID_SCALE) * 25.4 / 96; // 文字を本文の大きさで描いたときの幅（mm）
    const w = Math.min(width ? width * this.theme.scale : natural, this.theme.textMm);
    const got = (this.theme.styles.NORMAL_TEXT[0] * w) / natural;
    if (got < SMALL_PT) this.warn(`mermaid の図を ${roundHalfEven(w).toFixed(0)} mm に縮めると、図の文字が ${roundHalfEven(got, 1).toFixed(1)}pt になる（9pt 未満）。向きを変える（flowchart LR → TB）か、図を分ける`);
    this.image(path, caption, w / this.theme.scale);
  }

  pagebreak(): void {
    this.blocks.push(["break"]);
  }

  /** 手元の画像のパス（doc.md のフォルダから）。 */
  path(p: string): string {
    return isAbsolute(p) ? p : join(this.base, p);
  }

  private asset(p: string): string {
    if (isFile(this.path(p))) return p;
    const dirs = this.o.assetsDirs ?? [];
    for (const d of dirs) if (isFile(join(d, p))) return resolve(d, p);
    throw new KumuError(`assets にない: ${p}（${[this.base, ...dirs].join("、")} を見た）`);
  }
}

export const MERMAID_SCALE = 3; // 描く倍率（PNG の画素 / CSS の画素）。印刷してもにじまない
