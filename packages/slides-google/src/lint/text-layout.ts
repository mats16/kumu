import { FONT, MONO_DEFAULT } from "@kumu/core/brand";
import type { Metrics } from "@kumu/core/font";
import { codePoints, strip } from "@kumu/core/py";
import type { TextMetrics } from "@kumu/core/text";
import { EMU } from "@kumu/slides-core/layout/constants";
import { readParagraphs } from "../presentation/elements.ts";
import { pt } from "../presentation/geometry.ts";
import { CELL_X, Faces, layoutParagraphs, runWeight, shapeTextFrame, type TextParagraph } from "@kumu/core/scene";
import { toTextParagraphs } from "../presentation/decode.ts";
import type { Dict } from "@kumu/elements/theme";
import { cut, size, type Box } from "./shapes.ts";

// Google に \v を渡して行がそろうと確かめた書体（parity・samples・corpus・fit と、正の kern の見本。docs/rendering.md の「Google に改行を渡す」）
const VERIFIED = new Set([FONT, MONO_DEFAULT]);

type TableCell = { r: number; c: number; rs: number; cs: number; cell: Dict; w: number };
/** 表の列の幅（pt）と、結合で覆われたものを除いたセル（w は字に使える幅 pt。結合したセルは列の幅の和） */
export function tableCells(e: Dict): { cw: number[]; cells: TableCell[] } {
  const t = e.table, tw = pt(e.size?.width) || 300;
  const nc: number = t.columns ?? t.tableColumns?.length ?? 0;
  const cw = Array.from({ length: nc }, (_, j) => pt(t.tableColumns?.[j]?.columnWidth) || tw / nc);
  const cells: TableCell[] = [], covered = new Set<string>();
  (t.tableRows ?? []).forEach((row: Dict, r0: number) => (row.tableCells ?? []).forEach((cell: Dict, c0: number) => {
    const r = cell.location?.rowIndex ?? r0, c = cell.location?.columnIndex ?? c0;
    if (covered.has(`${r},${c}`)) return;
    const rs = cell.rowSpan ?? 1, cs = cell.columnSpan ?? 1;
    for (let i = r; i < r + rs; i++) for (let j = c; j < c + cs; j++) if (i !== r || j !== c) covered.add(`${i},${j}`);
    cells.push({ r, c, rs, cs, cell, w: cw.slice(c, c + cs).reduce((a, b) => a + b, 0) - 2 * CELL_X });
  }));
  return { cw, cells };
}

/** 1 回の lint で使う、scene の行（字幅は書体のファイルか見積もり） */
export class TextLayout {
  faces: Faces;
  measured: boolean;
  defaultFont: string;
  constructor(metrics: Metrics[], textMetrics: TextMetrics, defaultFont: string) { this.faces = new Faces(metrics, undefined, textMetrics); this.measured = metrics.length > 0; this.defaultFont = defaultFont; }
  /** 図形の文字の行の数と高さ（EMU）。大きさの分からない字（プレースホルダーの継承）があれば null */
  of(sh: Dict, width: number): { n: number; h: number } | null {
    const r = this.laid(sh, width);
    return r && { n: r.lines.length, h: (r.height / 72) * EMU };
  }
  /** 図形の文字の行（scene の行）。大きさの分からない字があれば null */
  laid(sh: Dict, width: number): ReturnType<typeof layoutParagraphs> | null {
    const avail = shapeTextFrame(sh.shapeType, { x: 0, y: 0, w: width / 12700, h: 0 }).w;
    return this.laidText(sh.text, avail);
  }
  laidText(text: Dict | undefined, avail: number, cell = false): ReturnType<typeof layoutParagraphs> | null {
    const ps = readParagraphs(text);
    if (!ps.length || ps.some((x) => x[1].some(([c, st]) => c && size(st) === undefined))) return null;
    if (avail <= 0) return null;
    return layoutParagraphs(this.faces, toTextParagraphs(text, { defaultFont: this.defaultFont }), avail, cell);
  }
  /** Google と行がそろうと確かめていない形の理由。なければ null。
   * avail は字に使える幅（pt）。cell は表のセル（共通の描画経路と同じ行にする）。
   * 確かめたのは、Noto Sans JP と Cascadia Mono の書体のファイルで測り、行の字がすべて書式の書体にあり、切れる所のない 1 字だけで枠より広い行がないもの */
  unverified(text: Dict | undefined, avail: number, cell = false): string | null {
    if (!this.measured || !text) return null;
    const readParagraphs = toTextParagraphs(text, { defaultFont: this.defaultFont });
    for (const p of readParagraphs) for (const r of p.runs) {
      const fam = r.fontFamily, wt = runWeight(r);
      const groups: { text: string; family: string; weight: number }[] = [];
      for (const c of codePoints(r.text)) {
        const [family, , weight] = this.faces.glyph(c, fam, wt);
        const last = groups.at(-1);
        if (last && last.family === family && last.weight === weight) last.text += c;
        else groups.push({ text: c, family, weight });
      }
      for (const q of groups) {
        if (!q.text.trim()) continue;
        if (q.family !== fam) return `"${cut(q.text, 10)}" is missing from ${fam} and will use ${q.family}`;
        const missing = codePoints(q.text).find((c) => /\S/u.test(c) && !this.faces.has(c, q.family, q.weight));
        if (missing) return `Estimated width for "${missing}" because the ${q.family} font file lacks a measurement`;
        if (!VERIFIED.has(q.family)) return `Line breaks for font ${q.family} have not been verified on Google`;
      }
    }
    const { lines } = layoutParagraphs(this.faces, readParagraphs, avail, cell);
    const wide = lines.find((l) => l.w > avail + 0.01);
    return wide ? `Unbreakable text "${cut(wide.pieces.map((q) => q.text).join(""), 10)}" is wider than its frame` : null;
  }
  /** 文字の下端の見込み（EMU）。上下の中央・下のそろえも見る */
  bottom(sh: Dict, b: Box): number | null {
    const t = this.of(sh, b[2]!);
    if (!t) return null;
    const a = sh.shapeProperties?.contentAlignment;
    const f = shapeTextFrame(sh.shapeType, { x: b[0]! / 12700, y: b[1]! / 12700, w: b[2]! / 12700, h: b[3]! / 12700 });
    const y = f.y * 12700, h = f.h * 12700;
    return a === "MIDDLE" ? y + (h + t.h) / 2 : a === "BOTTOM" ? y + h : y + t.h;
  }
  /** 文字と折り返しの書式を比べる。Google が分けた run や色の違いは行の切れ目に影響しない */
  sameText(a: Dict | undefined, b: Dict | undefined): boolean {
    const key = (text: Dict | undefined) => toTextParagraphs(text, { defaultFont: this.defaultFont }).map((p) => [
      p.align, p.lineSpacing, p.spaceAbove ?? 0, p.spaceBelow ?? 0, !!p.bullet, p.indentStart ?? 0, p.indentFirstLine ?? 0,
      p.runs.flatMap((r) => codePoints(r.text).map((c) => [c, r.fontFamily, r.fontSize, !!r.bold, !!r.italic, r.baselineOffset ?? ""])),
    ]);
    return JSON.stringify(key(a)) === JSON.stringify(key(b));
  }
  /** 自動で折り返した最終行が 1〜2 字の段落。現在の行を保ち、元段落は手動改行の由来だけに使う */
  orphans(text: Dict | undefined, avail: number, cell = false, source?: readonly TextParagraph[]): { para: string; last: string; len: number }[] {
    if (!text || avail <= 0) return [];
    const ps = readParagraphs(text);
    if (!ps.length || ps.some((x) => x[1].some(([c, st]) => c && size(st) === undefined))) return [];
    const paragraphs = toTextParagraphs(text, { defaultFont: this.defaultFont });
    // 呼び出し側で幅・本文・書式が原稿と一致したときだけ実測行を使う。
    const measured = source?.length && source.every(p => p.measuredWraps !== undefined) ? source : undefined;
    const { lines } = layoutParagraphs(this.faces, measured ?? paragraphs, avail, cell);
    const byPara = new Map<number, typeof lines>();
    for (const ln of lines) {
      const list = byPara.get(ln.paraIndex) ?? [];
      list.push(ln);
      byPara.set(ln.paraIndex, list);
    }
    const out: { para: string; last: string; len: number }[] = [];
    for (const [pi, plines] of byPara) {
      if (plines.length < 2) continue;
      const last = plines.at(-1)!;
      const ltxt = strip(last.pieces.map((q) => q.text).join(""));
      const len = codePoints(ltxt).length;
      if (len < 1 || len > 2) continue;
      let automatic = last.soft;
      if (!measured && !automatic && source?.[pi]) {
        const current = paragraphs[pi]!.runs.map((r) => r.text).join("");
        const authored = source[pi]!.runs.map((r) => r.text).join("");
        // pieces.at は段落内の UTF-16 位置。挿入された改行を除く同じ文字位置で、手動改行の有無を照合する。
        const start = last.pieces[0]!.at;
        const offset = codePoints(current.slice(0, start).replaceAll("\v", "")).length;
        let at = 0, manual = false;
        for (const c of codePoints(authored)) {
          if (c === "\v") { if (at === offset) manual = true; }
          else at++;
        }
        automatic = current[start - 1] === "\v" && !manual && current.replaceAll("\v", "") === authored.replaceAll("\v", "");
      }
      if (automatic) {
        const para = strip(plines.flatMap((l) => l.pieces.map((q) => q.text)).join(""));
        out.push({ para, last: ltxt, len });
      }
    }
    return out;
  }
}
