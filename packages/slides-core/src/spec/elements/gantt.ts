// gantt（ガント）。
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin } from "@kumu/core/origin";
import { sum } from "@kumu/core/py";
import { emWidth, estLines, type TextMetrics } from "@kumu/core/text";
import { ACCENT, GANTT_STATUS, MUTED, ON_FILL } from "@kumu/elements/palette";
import { G_BAR, G_COL, G_COL_MIN, G_HEAD, G_INSET, G_LANE, G_MARK, G_MARK_GAP, G_NOTE, G_PAD, INSET, SHAPES } from "../../layout/constants.ts";
import { tableH } from "../../measure.ts";
import { specColor, specMd, specPlain } from "@kumu/elements/spec/md";
import { has } from "@kumu/elements/spec/schema";
import type { ElementLayout } from "../element-layout.ts";
import type { ElementOf } from "@kumu/elements/spec/types";
import { fixed } from "@kumu/elements/spec/util";

type GanttRow = ElementOf<"gantt">["rows"][number];
type GanttBar = NonNullable<GanttRow["bars"]>[number];
type GanttMark = NonNullable<GanttRow["marks"]>[number];
/** 行の段の (段, 何番目, バーか節目) */
type Lane = [number, number, GanttBar | GanttMark];

/** ガントの列の幅、月の列の幅、表のセル、見出しの行の高さ、行の高さ（余りを足す前）、行ごとの (段の数, [(段, 何番目, バー)])。 */
export function ganttLayout(sp: ElementLayout, e: ElementOf<"gantt">, w: number, loc: string): [number[], number, string[][], number, number[], [number, Lane[]][]] {
  const n = e.periods.length, note = e.rows.some((r) => has(r, "note"));
  const cw = note ? Math.min(G_COL, (w - G_HEAD - G_NOTE) / n) : (w - G_HEAD) / n;
  if (cw < G_COL_MIN) throw new KumuError(`${loc} (gantt): too many columns leave only ${fixed(cw)} in per column (minimum ${G_COL_MIN} in). Split the period or group weeks into months.`);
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
export function placeGantt(sp: ElementLayout, e: ElementOf<"gantt">, x: number, y: number, w: number, h: number, loc: string): void {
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
        if (left && a < 1 - 1e-9) sp.warn(`${l}.text: milestone label "${b.text}" may exceed the month column. Shorten it.`);
        sp.emit("box", l, b, { x: mx - G_MARK / 2, y: ly + (G_BAR - G_MARK) / 2, w: G_MARK, h: G_MARK, fill: specColor("ACCENT"), kind: "DIAMOND" });
        sp.emit("text", `${l}.text`, null, { x: left ? mx - G_MARK / 2 - G_MARK_GAP - tw : mx + G_MARK / 2 + G_MARK_GAP, y: ly, w: tw, h: G_BAR,
          parts: b.text, size: 11, color: specColor("TEXT"), align: left ? "END" : "START", valign: "MIDDLE", spacing: 100, edge: true }, getOrigin(b) && childOrigin(getOrigin(b)!, "text"));
        continue;
      }
      const l = `${loc}.rows[${i}].bars[${j}]`, status = b.status ?? "plan";
      const style = sp.styles?.elements.get(e)?.bars?.get(b);
      const fill = style?.fill ?? GANTT_STATUS[status]!, tbd = status === "tbd";
      const [on, emph] = status === "critical" && !style?.fill ? ["ACCENT_TEXT", "ACCENT_TEXT"] : (ON_FILL[fill] ?? ["TEXT", "ACCENT_TEXT"]);
      const parts = specMd(b.text ?? "", specColor(emph), l);
      const bw = (b.to - b.from + 1) * cw - 2 * G_INSET;
      if (sum(specPlain(parts).split("\n").map((ln) => estLines(ln, bw - 2 * INSET, 9, false, true, sp.metrics))) > 2)
        sp.warn(`${l}.text: bar label "${specPlain(parts)}" may wrap to three or more lines. Shorten it or use \\n to split it into two lines of about five characters each.`);
      sp.emit("text", l, b, { x: x0 + (b.from - 1) * cw + G_INSET, y: ly, w: bw, h: G_BAR,
        parts, size: 9, color: specColor(style?.color ?? on), bold: true, align: "CENTER", valign: "MIDDLE", spacing: 100, fill: specColor(fill), line: tbd ? MUTED : null, dash: tbd, ...(has(e, "shape") ? { kind: SHAPES[e.shape!] } : {}) });
    }
    top += rh;
  });
}

export function measureGantt(sp: ElementLayout, e: ElementOf<"gantt">, w: number, loc: string): number {
  const [, , , hd, hs] = ganttLayout(sp, e, w, loc);
  return hd + sum(hs);
}
