// gantt（ガント）。
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin } from "@kumu/core/origin";
import { sum } from "@kumu/core/py";
import { emWidth, estLines, type TextMetrics } from "@kumu/core/text";
import { ACCENT, deckShape, G_BAR, G_COL, G_COL_MIN, G_HEAD, G_INSET, G_LANE, G_MARK, G_MARK_GAP, G_NOTE, G_PAD, GANTT_STATUS, INSET, MUTED, ON_FILL, SHAPES } from "../../consts.ts";
import { tableH } from "../../measure.ts";
import { checkNoEmphasis, specColor, specMd, specPlain } from "../md.ts";
import { GANTT_BAR, GANTT_MARK, GANTT_ROW, has, specCheck, type Obj } from "../schema.ts";
import type { SpecPage, ElementOf } from "../page.ts";
import { fixed, show } from "../util.ts";

type GanttRow = ElementOf<"gantt">["rows"][number];
type GanttBar = NonNullable<GanttRow["bars"]>[number];
type GanttMark = NonNullable<GanttRow["marks"]>[number];
/** 行の段の (段, 何番目, バーか節目) */
type Lane = [number, number, GanttBar | GanttMark];

export function checkGantt(e: ElementOf<"gantt">, loc: string): void {
  const n = e.periods.length;
  const MDISH = /\*\*|`|\]\(|<br>/;
  e.periods.forEach((s, i) => checkNoEmphasis(s, `${loc}（gantt）.periods[${i}]`));
  const badCol = (e.periods as string[]).find((c) => MDISH.test(c));
  if (badCol) throw new KumuError(`${loc}（gantt）.periods: ガントの列の名前には記法を書けない: ${show(badCol)}`);
  (e.rows as Obj[]).forEach((r, i) => {
    const l = `${loc}（gantt）.rows[${i}]`;
    specCheck(r, GANTT_ROW, l);
    for (const k of ["name", "note"]) checkNoEmphasis(r[k] ?? "", `${l}.${k}`);
    const k = ["name", "note"].find((k) => MDISH.test(r[k] ?? ""));
    if (k && r[k]) throw new KumuError(`${l}: ガントの項目と補足には記法を書けない（改行は \\n）: ${show(r[k])}`);
    (r.bars ?? []).forEach((b: unknown, j: number) => {
      specCheck(b, GANTT_BAR, `${l}.bars[${j}]`);
      if (!(b.from <= b.to && b.to <= n)) throw new KumuError(`${l}.bars[${j}]: from・to は 1〜${n}（periods の何列目か。両端を含む）で、from ≤ to`);
      if ((b.text ?? "").split("\n").length - 1 > 1) throw new KumuError(`${l}.bars[${j}].text: バーの文字は 2 行まで（1 行 5 字ほど。改行の位置は \\n で決める。slides-pages-010）`);
    });
    (r.marks ?? []).forEach((m: unknown, j: number) => {
      specCheck(m, GANTT_MARK, `${l}.marks[${j}]`);
      checkNoEmphasis(m.text, `${l}.marks[${j}].text`);
      if (!(1 <= m.at && m.at <= n + 1)) throw new KumuError(`${l}.marks[${j}].at: 1〜${n + 1}（today と同じ。1 が 1 列目の左端、1.5 が 1 列目の中ほど）`);
      if (m.text.includes("\n")) throw new KumuError(`${l}.marks[${j}].text: 節目の言葉は 1 行（短い名前にし、詳しいことは補足の列に書く）`);
      if (MDISH.test(m.text)) throw new KumuError(`${l}.marks[${j}].text: 節目の言葉には記法を書けない: ${show(m.text)}`);
    });
  });
  if (has(e, "today") && !(1 <= e.today! && e.today! <= n + 1)) throw new KumuError(`${loc}（gantt）.today: 1〜${n + 1}（1 が 1 列目の左端、1.5 が 1 列目の中ほど）`);
}

/** ガントの列の幅、月の列の幅、表のセル、見出しの行の高さ、行の高さ（余りを足す前）、行ごとの (段の数, [(段, 何番目, バー)])。 */
export function ganttLayout(sp: SpecPage, e: ElementOf<"gantt">, w: number, loc: string): [number[], number, string[][], number, number[], [number, Lane[]][]] {
  const n = e.periods.length, note = e.rows.some((r) => has(r, "note"));
  const cw = note ? Math.min(G_COL, (w - G_HEAD - G_NOTE) / n) : (w - G_HEAD) / n;
  if (cw < G_COL_MIN) throw new KumuError(`${loc}（gantt）: 列が多くて 1 列が ${fixed(cw)} in になる（${G_COL_MIN} in 以上。期間を分けるか、週を月にまとめる）`);
  const widths = [G_HEAD, ...Array(n).fill(cw), ...(note ? [w - G_HEAD - n * cw] : [])];
  const rows: string[][] = [["", ...e.periods, ...(note ? [""] : [])], ...e.rows.map((r) => [r.name, ...Array(n).fill(""), ...(note ? [r.note ?? ""] : [])])];
  const hs: number[] = [], lanes: [number, Lane[]][] = [];
  e.rows.forEach((r, ri) => {
    const cells = rows[ri + 1]!;
    // バーと節目が占める [左, 右)。左から順に、空いたいちばん上の段に置く
    const spans: [number, number, number, GanttBar | GanttMark][] = [...(r.bars ?? []).map((b, j): [number, number, number, GanttBar] => [b.from, b.to + 1, j, b]),
      ...(r.marks ?? []).map((m, j): [number, number, number, GanttMark] => { const g = ganttMark(m, cw, n, sp.metrics); return [g[0], g[1], j, m]; })];
    const ends: number[] = [], lane: Lane[] = [];
    for (const [a, z, j, o] of [...spans].sort((p, q) => p[0] - q[0])) {
      let k = ends.findIndex((end) => end <= a + 1e-9);
      if (k < 0) k = ends.length;
      ends.splice(k, 1, z);
      lane.push([k, j, o]);
    }
    const nl = Math.max(ends.length, 1);
    hs.push(Math.max(nl * G_BAR + (nl - 1) * G_LANE + 2 * G_PAD, tableH(widths, [cells], 11, 0.36, false, [], true, sp.metrics)));
    lanes.push([nl, lane]);
  });
  return [widths, cw, rows, tableH(widths, rows.slice(0, 1), 11, 0.36, true, [], true, sp.metrics), hs, lanes];
}

/** 節目の印と言葉が占める [左, 右)、言葉の幅（in）、言葉を印の左に置くか。 */
export function ganttMark(m: GanttMark, cw: number, n: number, metrics?: TextMetrics): [number, number, number, boolean] {
  const tw = (emWidth(m.text, false, false, undefined, metrics) * 11) / 72 + 0.1;
  const side = (G_MARK / 2 + G_MARK_GAP + tw) / cw;
  const left = m.at + side > n + 1;
  return left ? [m.at - side, m.at + G_MARK / 2 / cw, tw, true] : [m.at - G_MARK / 2 / cw, m.at + side, tw, false];
}

/** [slides-component-025] ガント */
export function placeGantt(sp: SpecPage, e: ElementOf<"gantt">, x: number, y: number, w: number, h: number, loc: string): void {
  const [widths, cw, rows, hd, hs0, lanes] = ganttLayout(sp, e, w, loc);
  const n = e.periods.length;
  const hs = hs0.map((v) => v + Math.max(h - hd - sum(hs0), 0) / hs0.length);
  sp.emit("table", loc, e, { x, y, widths, rows, size: 11, header: true, first_col: true, zebra: false, align: ["left", ...Array(n).fill("center"), ...Array(widths.length - n - 1).fill("left")],
    mono_cols: [], row_h: [hd, ...hs], fills: [], vlines: [1, n] });
  const x0 = x + G_HEAD;
  let top = y + hd;
  if (has(e, "today")) { // バーの下に引く
    const tx = x0 + (e.today! - 1) * cw;
    sp.emit("arrow", `${loc}.today`, null, { x1: tx, y1: top, x2: tx, y2: top + sum(hs), color: ACCENT, head: false, weight: 1.5 });
  }
  lanes.forEach(([nl, lane], i) => {
    const rh = hs[i]!;
    const by = top + (rh - nl * G_BAR - (nl - 1) * G_LANE) / 2;
    for (const [k, j, b] of lane) {
      const ly = by + k * (G_BAR + G_LANE);
      if ("at" in b) { // 節目
        const l = `${loc}.rows[${i}].marks[${j}]`, [a, , tw, left] = ganttMark(b, cw, n, sp.metrics);
        const mx = x0 + (b.at - 1) * cw;
        if (left && a < 1 - 1e-9) sp.warn(`${l}.text: 節目の言葉「${b.text}」が表の月の列に収まらない見込み。短くする`);
        sp.emit("box", l, b, { x: mx - G_MARK / 2, y: ly + (G_BAR - G_MARK) / 2, w: G_MARK, h: G_MARK, fill: specColor("ACCENT"), kind: "DIAMOND" });
        sp.emit("text", `${l}.text`, null, { x: left ? mx - G_MARK / 2 - G_MARK_GAP - tw : mx + G_MARK / 2 + G_MARK_GAP, y: ly, w: tw, h: G_BAR,
          parts: b.text, size: 11, color: specColor("TEXT"), align: left ? "END" : "START", valign: "MIDDLE", spacing: 100, edge: true }, getOrigin(b) && childOrigin(getOrigin(b)!, "text"));
        continue;
      }
      const l = `${loc}.rows[${i}].bars[${j}]`, status = b.status ?? "plan";
      const fill = GANTT_STATUS[status]!, tbd = status === "tbd";
      const [on, emph] = status === "critical" ? ["ACCENT_TEXT", "ACCENT_TEXT"] : (ON_FILL[fill] ?? ["TEXT", "ACCENT_TEXT"]);
      const parts = specMd(b.text ?? "", specColor(emph), l);
      const bw = (b.to - b.from + 1) * cw - 2 * G_INSET;
      if (sum(specPlain(parts).split("\n").map((ln) => estLines(ln, bw - 2 * INSET, 9, false, true, sp.metrics))) > 2)
        sp.warn(`${l}.text: バーの文字が 3 行以上に折り返す見込み「${specPlain(parts)}」。短くするか、\\n で 2 行に分ける（1 行 5 字ほど）`);
      sp.emit("text", l, b, { x: x0 + (b.from - 1) * cw + G_INSET, y: ly, w: bw, h: G_BAR,
        parts, size: 9, color: specColor(on), bold: true, align: "CENTER", valign: "MIDDLE", spacing: 100, fill: specColor(fill), line: tbd ? MUTED : null, dash: tbd, ...(has(e, "shape") ? { kind: SHAPES[deckShape(e.shape!)] } : {}) });
    }
    top += rh;
  });
}

export function measureGantt(sp: SpecPage, e: ElementOf<"gantt">, w: number, loc: string): number {
  const [, , , hd, hs] = ganttLayout(sp, e, w, loc);
  return hd + sum(hs);
}
