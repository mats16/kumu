import { tableCols } from "@kumu/elements/spec/validate";
// table（表）。
import { sum } from "@kumu/core/py";
import { onGround } from "@kumu/elements/palette";
import { tableGrid, type Cell } from "@kumu/elements/spec/table";
import { tableH } from "../../measure.ts";
import { specBullets, specColor, specMd } from "@kumu/elements/spec/md";
import { has } from "@kumu/elements/spec/schema";
import type { ElementLayout } from "../element-layout.ts";
import type { ElementOf } from "@kumu/elements/spec/types";
import { truth } from "@kumu/elements/spec/util";

/** JSON に書いたセル（文字だけのセルは tableGrid が {text} にする） */
type TableCell = Exclude<ElementOf<"table">["rows"][number][number], string>;

/** 表の列の幅（in）と、Deck.table に渡す行（セルは dict）。 */
export function tableCells(sp: ElementLayout, e: ElementOf<"table">, w: number, loc: string): [number[], Cell[][]] {
  const n = tableCols(e), nh = Number(e.headerRows ?? true);
  const ws: number[] = truth(e.columnRatios) ? e.columnRatios!.map((r) => (w * r) / sum(e.columnRatios!)) : Array(n).fill(w / n);
  const grid = tableGrid(e.rows, n)[Symbol.iterator]();
  const out: Cell[][] = [];
  (e.rows as unknown[][]).forEach((row, i) => {
    out.push([]);
    row.forEach((_src, j) => {
      const [r, c, cell0] = grid.next().value!, d = cell0 as TableCell;
      const l = `${loc} (table).rows[${i}][${j}]`;
      const fill = d.backgroundColor || ([...(e.backgroundColors ?? [])].reverse().find(([fr, fc]) => (fr === "all" || fr === r + 1) && (fc === "all" || fc === c + 1))?.[2] ?? null);
      let on: string | null, emph: string;
      if (fill && onGround(fill)[0] !== "TEXT") [on, emph] = onGround(fill);
      else if (fill && r < nh) [on, emph] = ["TEXT", "ACCENT_TEXT"]; // 見出しの行の淡い塗り
      else [on, emph] = [null, r < nh ? "INVERSE_ACCENT" : "ACCENT_TEXT"]; // 文字の色は Deck.table の既定
      const [text, bul] = specBullets(d.text, l);
      const cell: Cell = { text: specMd(text, specColor(emph), l), bullets: bul, ...Object.fromEntries((["colspan", "rowspan", "align", "valign"] as const).filter((k) => has(d, k)).map((k) => [k, d[k]])) };
      if (d.backgroundColor) cell.fill = specColor(d.backgroundColor);
      const color = d.color || on;
      if (color) cell.color = specColor(color);
      out[out.length - 1]!.push(cell);
    });
  });
  return [ws, out];
}

export function measureTable(sp: ElementLayout, e: ElementOf<"table">, w: number, loc: string): number {
  const size = e.fontSize ?? 11;
  const [ws, rows] = tableCells(sp, e, w, loc);
  return tableH(ws, rows, size, e.rowHeight ?? 0.36, e.headerRows ?? true, (e.monoColumns ?? []).map((c: number) => c - 1), e.headerColumn ?? true, sp.metrics);
}

export function placeTable(sp: ElementLayout, e: ElementOf<"table">, x: number, y: number, w: number, loc: string): void {
  const [ws, rows] = tableCells(sp, e, w, loc);
  return sp.emit("table", loc, e, { x, y, widths: ws, rows, size: e.fontSize ?? 11, header: e.headerRows ?? true, first_col: e.headerColumn ?? true,
    zebra: e.zebra ?? true, align: e.columnAlign ?? null, valign: e.valign ?? "middle", borders: e.borders ?? "rows",
    mono_cols: (e.monoColumns ?? []).map((c: number) => c - 1), row_h: e.rowHeight ?? 0.36,
    fills: (e.backgroundColors ?? []).map(([r, c, col]) => [r === "all" ? null : (r as number) - 1, c === "all" ? null : (c as number) - 1, specColor(col)]) });
}
