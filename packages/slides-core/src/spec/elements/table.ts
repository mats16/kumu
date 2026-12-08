// table（表）。
import { KumuError } from "@kumu/core/errors";
import { sum } from "@kumu/core/py";
import { onGround } from "../../consts.ts";
import { tableGrid, tableH, type Cell } from "../../measure.ts";
import { specBullets, specColor, specMd } from "../md.ts";
import { has, isDict, specCheck, TABLE_CELL } from "../schema.ts";
import type { SpecPage, ElementOf } from "../page.ts";
import { show, truth } from "../util.ts";

/** JSON に書いたセル（文字だけのセルは tableGrid が {text} にする） */
type TableCell = Exclude<ElementOf<"table">["rows"][number][number], string>;

/** 表の列の数（1 行目のセルの colspan の合計）。 */
export function tableCols(e: ElementOf<"table">): number {
  return sum((e.rows[0] as unknown[]).map((c) => (isDict(c) ? (c.colspan ?? 1) : 1)));
}

/** 表の列の幅（in）と、Deck.table に渡す行（セルは dict）。 */
export function tableCells(sp: SpecPage, e: ElementOf<"table">, w: number, loc: string): [number[], Cell[][]] {
  const n = tableCols(e), nh = Number(e.headerRows ?? true);
  const ws: number[] = truth(e.columnRatios) ? e.columnRatios!.map((r) => (w * r) / sum(e.columnRatios!)) : Array(n).fill(w / n);
  const grid = tableGrid(e.rows, n)[Symbol.iterator]();
  const out: Cell[][] = [];
  (e.rows as unknown[][]).forEach((row, i) => {
    out.push([]);
    row.forEach((_src, j) => {
      const [r, c, cell0] = grid.next().value!, d = cell0 as TableCell;
      const l = `${loc}（table）.rows[${i}][${j}]`;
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

export function checkTable(e: ElementOf<"table">, loc: string): void {
  const rows = e.rows as unknown[][];
  rows.forEach((r, i) => r.forEach((c, j) => {
    if (isDict(c)) specCheck(c, TABLE_CELL, `${loc}（table）.rows[${i}][${j}]`);
  }));
  const n = tableCols(e);
  if ((e.columnRatios ?? Array(n).fill(1)).length !== n) throw new KumuError(`${loc}（table）: columnRatios の数（${e.columnRatios!.length}）が列の数（${n}。1 行目のセルの colspan の合計）と違う`);
  let grid: ReturnType<typeof tableGrid>;
  try {
    grid = tableGrid(rows, n);
  } catch (x) {
    if (x instanceof KumuError) throw new KumuError(`${loc}（table）.rows: ${x.message}`);
    throw x;
  }
  const covered = new Set<string>();
  for (const [r, c, d] of grid)
    for (let i = 0; i < (d.rowspan ?? 1); i++) for (let j = 0; j < (d.colspan ?? 1); j++) if (i || j) covered.add(`${r + i},${c + j}`);
  const fills = (e.backgroundColors ?? []) as unknown[][];
  let bad = fills.filter((f) => f[0] !== "all" && f[1] !== "all" && covered.has(`${(f[0] as number) - 1},${(f[1] as number) - 1}`));
  if (bad.length) throw new KumuError(`${loc}（table）.backgroundColors: ${show(bad)} は結合したセルが覆う位置（塗っても出ない）。結合したセルは、そのセルの backgroundColor に書く`);
  const nh = Number(e.headerRows ?? true);
  if (nh > rows.length) throw new KumuError(`${loc}（table）.headerRows: 見出しの行の数（${Number(e.headerRows)}）が行の数（${rows.length}）より多い`);
  // 文字の色は地の色から決まるので、地のあるセルには color を書かせない（zebra の淡い地と地のないセルは書ける）
  const ground = (r: number, c: number, d: Cell): string | null => {
    if (d.backgroundColor) return "セルの backgroundColor";
    const k = fills.map((f, i) => [f, i] as const).reverse().find(([[fr, fc]]) => (fr === "all" || fr === r + 1) && (fc === "all" || fc === c + 1));
    return k ? `表の backgroundColors の ${k[1] + 1} 番目 ${show(k[0])}` : r < nh ? "見出しの行" : null;
  };
  let at = 0;
  rows.forEach((row, i) => row.forEach((_c, j) => {
    const [r, c, d] = grid[at++]!, g = d.color ? ground(r, c, d) : null;
    if (g) throw new KumuError(`${loc}（table）.rows[${i}][${j}].color: このセルの地の色は ${g} で決まり、文字の色は地の色から決まる。color を外す。一部を強調するなら <mark>…</mark> と書く`);
  }));
  if ((e.columnAlign ?? Array(n).fill(null)).length !== n) throw new KumuError(`${loc}（table）: columnAlign の数が列の数（${n}）と違う`);
  if (Array.isArray(e.rowHeight) && e.rowHeight.length !== rows.length) throw new KumuError(`${loc}（table）.rowHeight: 行ごとに書くなら、行の数（${rows.length}）だけ並べる`);
  bad = fills.filter((f) => (f[0] !== "all" && (f[0] as number) > rows.length) || (f[1] !== "all" && (f[1] as number) > n));
  if (bad.length) throw new KumuError(`${loc}（table）.backgroundColors: 表にない行か列 ${show(bad)}（${rows.length} 行 ${n} 列。1 から数え、"all" はその列か行の全部）`);
}

export function measureTable(sp: SpecPage, e: ElementOf<"table">, w: number, loc: string): number {
  const size = e.fontSize ?? 11;
  const [ws, rows] = tableCells(sp, e, w, loc);
  return tableH(ws, rows, size, e.rowHeight ?? 0.36, e.headerRows ?? true, (e.monoColumns ?? []).map((c: number) => c - 1), e.headerColumn ?? true, sp.metrics);
}

export function placeTable(sp: SpecPage, e: ElementOf<"table">, x: number, y: number, w: number, loc: string): void {
  const [ws, rows] = tableCells(sp, e, w, loc);
  return sp.emit("table", loc, e, { x, y, widths: ws, rows, size: e.fontSize ?? 11, header: e.headerRows ?? true, first_col: e.headerColumn ?? true,
    zebra: e.zebra ?? true, align: e.columnAlign ?? null, valign: e.valign ?? "middle", borders: e.borders ?? "rows",
    mono_cols: (e.monoColumns ?? []).map((c: number) => c - 1), row_h: e.rowHeight ?? 0.36,
    fills: (e.backgroundColors ?? []).map(([r, c, col]) => [r === "all" ? null : (r as number) - 1, c === "all" ? null : (c as number) - 1, specColor(col)]) });
}
