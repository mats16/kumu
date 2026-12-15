import type { Run } from "../../workflow/graph.ts";

type Box = { header?: number; x: number; y: number; width: number; height: number };
type Group = Box & { name: string; keys: string[]; expanded: boolean; done: number; total: number };
type Block = { name: string; rows: string[][]; index: number; width: number; height: number; expanded: boolean };

// Group の境界を越えるたびに段を分ける。A → B → A の依存でも工程の順序を保つ。
export function workflowLayout(run: Pick<Run, "graph" | "states">, expanded: Map<string, boolean>, active: string) {
  const bands: Map<string, Block>[] = [];
  const membership = new Map<string, { block: Block; row: number }>();
  for (const [key, step] of Object.entries(run.graph.steps)) {
    const name = step.group ?? "";
    const parents = (step.dependsOn ?? []).map(dep => membership.get(dep)!);
    const index = Math.max(0, ...parents.map(({ block }) => block.index + Number(block.name !== name)));
    const band = bands[index] ??= new Map();
    const block = band.get(name) ?? { name, index, rows: [], width: 0, height: 0, expanded: false };
    band.set(name, block);
    const row = Math.max(0, ...parents.filter(p => p.block === block).map(p => p.row + 1));
    (block.rows[row] ??= []).push(key);
    membership.set(key, { block, row });
  }

  const groups: Group[] = [], positions = new Map<string, Box>(), hidden = new Set<string>();
  const widths = bands.map(band => {
    let width = 0;
    for (const block of band.values()) {
      const busy = block.rows.flat().some(key => key === active || ["ready", "running", "paused", "failed"].includes(run.states[key]!.status));
      block.expanded = !block.name || (expanded.get(block.name) ?? busy);
      const columns = block.expanded ? Math.max(...block.rows.map(row => row.length)) : 0;
      block.width = Math.max(block.name ? 244 : 0, columns * 204 + 16);
      block.height = (block.name ? 42 : 0) + (block.expanded ? block.rows.length * 82 : 0);
      width += block.width + 16;
    }
    return width;
  });
  const width = Math.max(0, ...widths);
  let y = 6;
  for (const [index, band] of bands.entries()) {
    let left = (width - widths[index]!) / 2 + 8;
    for (const block of band.values()) {
      const { name, rows, expanded, height, width } = block;
      if (name) {
        const keys = rows.flat(), states = keys.map(key => run.states[key]!.status);
        groups.push({ name, keys, expanded, x: left, y, width, height, done: states.filter(s => s === "completed").length,
          total: states.filter(s => s !== "skipped").length });
      }
      for (const [r, row] of rows.entries()) {
        for (const [i, key] of row.entries()) {
          if (!expanded) hidden.add(key);
          positions.set(key, expanded
            ? { x: left + (width - row.length * 204) / 2 + i * 204 + 6, y: y + (name ? 42 : 0) + r * 82 + 10, width: 192, height: 58, header: name && !r ? 52 : 0 }
            : { x: left, y, width, height });
        }
      }
      left += width + 16;
    }
    y += Math.max(...[...band.values()].map(block => block.height)) + 24;
  }
  return { width, height: y, groups, positions, hidden };
}
