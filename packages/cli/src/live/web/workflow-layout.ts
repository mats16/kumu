import type { Graph } from "../../workflow/definition.ts";

const jobHeight = 44, gap = 6, branch = 32, jobWidth = 226;
export function workflowLayout(steps: Graph["steps"], states: Record<string, { dispatches?: unknown[] }> = {}) {
  const nodes = new Map(steps.map(step => [step.id, step]));
  const rows: string[][] = [], depths = new Map<string, number>();
  function depth(id: string): number {
    const known = depths.get(id);
    if (known !== undefined) return known;
    const row = 1 + Math.max(-1, ...nodes.get(id)!.depends_on.map(depth));
    depths.set(id, row);
    return row;
  }
  for (const { id } of steps) (rows[depth(id)] ??= []).push(id);
  const count = (id: string) => states[id]?.dispatches?.length ?? 0;
  const lane = 204 + (steps.some(s => count(s.id)) ? branch + jobWidth : 0);
  const width = Math.max(...rows.map(row => row.length)) * lane + 16;
  const positions = new Map<string, { x: number; y: number; width: number; height: number; top: number; bottom: number;
    jobs: { x: number; y: number; width: number; height: number }[] }>();
  let top = 10;
  for (const row of rows) {
    const height = Math.max(58, Math.max(...row.map(count)) * (jobHeight + gap) - gap);
    for (const [i, id] of row.entries()) {
      const x = (width - row.length * lane) / 2 + i * lane + 6;
      const jobs = Array.from({ length: count(id) }, (_, j) => ({
        x: x + 192 + branch, y: top + (height + gap - count(id) * (jobHeight + gap)) / 2 + j * (jobHeight + gap),
        width: jobWidth, height: jobHeight,
      }));
      positions.set(id, { x, y: top + (height - 58) / 2, width: 192, height: 58, top, bottom: top + height, jobs });
    }
    top += height + 24;
  }
  return { width, height: top - 10, positions };
}
