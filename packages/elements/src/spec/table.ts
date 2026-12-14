import { KumuError } from "@kumu/core/errors";
import type { Parts } from "@kumu/core/text";

export type Cell = { text?: Parts; colspan?: number; rowspan?: number; fill?: string; align?: string; valign?: string; color?: string; bullets?: boolean; [k: string]: unknown };

/** d.table の行を、置く位置ごとのセルにする。戻り: [行, 列, セル] の並び。 */
export function tableGrid(rows: unknown[][], n: number, pad = false): [number, number, Cell][] {
  const taken = new Set<string>();
  const key = (r: number, c: number) => `${r},${c}`;
  const out: [number, number, Cell][] = [];
  rows.forEach((row, r) => {
    let c = 0;
    for (const cell of row) {
      while (taken.has(key(r, c))) c++;
      const d: Cell = cell !== null && typeof cell === "object" && !Array.isArray(cell) ? { ...(cell as Cell) } : { text: cell as Parts };
      const rs = d.rowspan ?? 1, cs = d.colspan ?? 1;
      if (c + cs > n) throw new KumuError(`Row ${r + 1} exceeds the ${n} columns. Omit cells covered by rowspan or colspan from earlier rows.`);
      if (r + rs > rows.length) throw new KumuError(`Row ${r + 1}, column ${c + 1}: rowspan ${rs} extends past the last row (${rows.length})`);
      const cover: string[] = [];
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) cover.push(key(r + i, c + j));
      if (cover.some((k) => taken.has(k))) throw new KumuError(`Row ${r + 1}, column ${c + 1}: cell overlaps a rowspan from an earlier row`);
      cover.forEach((k) => taken.add(k));
      out.push([r, c, d]);
      c += cs;
    }
    if (pad)
      for (let j = 0; j < n; j++)
        if (!taken.has(key(r, j))) {
          taken.add(key(r, j));
          out.push([r, j, { text: "" }]);
        }
    let have = 0;
    for (let j = 0; j < n; j++) if (taken.has(key(r, j))) have++;
    if (have < n) throw new KumuError(`Row ${r + 1} covers only ${have} of ${n} columns. Count each colspan by the number of columns it spans.`);
  });
  return out;
}
