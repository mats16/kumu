import type { Graph } from "./definition.ts";

export type Dispatch = {
  dispatchId: string; name: string; task: string;
  status: "started" | "done" | "failed" | "cancelled"; text?: string;
};

type State = {
  dispatches?: Dispatch[];
  status: "waiting" | "ready" | "started" | "needs_input" | "done" | "failed" | "cancelled";
  visits: number; reopens?: number;
  // 保存済みの旧実行に残る接続識別子は公開しない。
  claim?: string; text?: string;
  startedAt?: string; updatedAt?: string; lastNote?: { at: string; body: string };
};
export type Run = {
  runId: string; workflow: string; root: string; graph: Graph; states: Record<string, State>;
  revision: number; updatedAt: string; cancelled?: boolean;
};

export function newRun(graph: Graph, workflow: string, root: string, runId: string): Run {
  const states = Object.fromEntries(graph.steps.map(s => [s.id, { status: s.depends_on.length ? "waiting" : "ready", visits: 0 } as State]));
  return { graph, workflow, root, runId, states, revision: 0, updatedAt: new Date().toISOString() };
}

export function current(run: Run) {
  const states = Object.fromEntries(Object.entries(run.states).map(([key, { claim, reopens, ...state }]) => [key, state]));
  const ready = run.graph.steps.filter(s => states[s.id]!.status === "ready").map(s => s.id);
  const active = run.graph.steps.filter(s => states[s.id]!.status === "started").map(s => s.id);
  const attention = run.graph.steps.filter(s => ["needs_input", "failed"].includes(states[s.id]!.status)).map(s => s.id);
  const statuses = Object.values(states).map(s => s.status);
  const status = run.cancelled ? "cancelled" : ready.length || active.length ? "running"
    : statuses.includes("needs_input") ? "needs_input" : statuses.includes("failed") ? "failed" : "completed";
  return { ...run, states, ready, active, attention, status, name: run.graph.name };
}
