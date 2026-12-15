import { KumuError } from "@kumu/core/errors";
import type { Condition, Graph, Output } from "./types.ts";
import { expand, invalid } from "./definition.ts";

export function outcomes(step: Graph["steps"][string]) {
  return step.kind === "approval" ? ["approve", "reject"] : step.kind === "command" ? ["success", "failure"]
    : step.on ? Object.keys(step.on) : ["done"];
}

export function parseGraph(value: unknown, instruction = (file: string): string => {
  throw new KumuError(`Cannot load instruction "${file}" without a workflow directory.`);
}): Graph {
  const { name, steps } = expand(value, instruction);
  const sorted: Graph["steps"] = {};
  const ancestors = new Map<string, Set<string>>();
  function visit(key: string): Set<string> {
    if (!Object.hasOwn(steps, key)) throw invalid(key, Object.keys(steps));
    const step = steps[key]!;
    if (ancestors.has(key)) {
      if (!sorted[key]) throw new KumuError(`Dependency cycle at ${key}. Use revise for a return.`);
      return ancestors.get(key)!;
    }
    const parents = new Set<string>();
    ancestors.set(key, parents);
    for (const dep of step.dependsOn ?? []) {
      parents.add(dep);
      for (const parent of visit(dep)) parents.add(parent);
    }
    function check(c: Condition): void {
      if ("not" in c) return check(c.not);
      if (!("field" in c)) return ("all" in c ? c.all : c.any).forEach(check);
      const [source, field, ...rest] = c.field.split(".");
      if (!source || !parents.has(source)) throw invalid(source ?? "", [...parents]);
      const input = steps[source]!;
      const types: Record<string, string> = { ...(input.kind === "agent" ? input.output : {}), result: "string" };
      if (!field || rest.length || !Object.hasOwn(types, field)) throw invalid(field ?? "", Object.keys(types));
      if (types[field] !== ("eq" in c ? typeof c.eq : "number"))
        throw new KumuError(`Check the value type for ${c.field}.`);
      if (field === "result" && "eq" in c) {
        const choices = input.kind === "agent" ? outcomes(input).filter(r => input.on?.[r]?.type === "complete")
          : [input.kind === "command" ? "success" : "approve"];
        if (!choices.includes(String(c.eq))) throw invalid(String(c.eq), choices);
      }
    }
    if (step.when) check(step.when);
    if (step.kind === "agent" && step.output?.result) throw new KumuError(`${key}: result is reserved. Rename the output.`);
    for (const action of Object.values(step.on ?? {})) {
      if (action.type === "revise" && !parents.has(action.target)) throw invalid(action.target, [...parents]);
    }
    sorted[key] = step;
    return parents;
  }
  if (!Object.keys(steps).length) throw new KumuError("Define at least one workflow step.");
  Object.keys(steps).forEach(visit);
  return { name, steps: sorted };
}

type State = {
  status: "waiting" | "ready" | "running" | "completed" | "skipped" | "paused" | "failed";
  visits: number; claim?: string; result?: string; output?: Output;
  invalidated?: boolean; waitingFor?: string[];
};
export type Run = {
  runId: string; root: string; graph: Graph; states: Record<string, State>; revision: number; updatedAt: string;
  history: { at: string; step: string; result: string; to?: string; note?: string; output?: Output }[];
};

function matches(run: Run, c: Condition): boolean {
  if ("not" in c) return !matches(run, c.not);
  if ("all" in c) return c.all.every(test => matches(run, test));
  if ("any" in c) return c.any.some(test => matches(run, test));
  const [key, field] = c.field.split(".");
  const state = run.states[key!]!;
  const value = field === "result" ? state.result : state.output?.[field!];
  return "eq" in c ? value === c.eq : typeof value === "number" && ("gt" in c ? value > c.gt : value <= c.lte);
}

function refresh(run: Run) {
  for (const [key, step] of Object.entries(run.graph.steps)) {
    const state = run.states[key]!;
    if (state.status !== "waiting" || step.dependsOn?.some(dep => !["completed", "skipped"].includes(run.states[dep]!.status))) continue;
    if (state.waitingFor?.some(name => run.states[name]!.invalidated)) continue;
    delete state.waitingFor;
    state.status = step.when && !matches(run, step.when) ? "skipped" : state.visits >= (step.maxVisits ?? 3) ? "paused" : "ready";
  }
}

export function newRun(graph: Graph, root: string, runId: string): Run {
  const run: Run = { graph, root, runId, states: {}, revision: 0, history: [], updatedAt: new Date().toISOString() };
  for (const key of Object.keys(graph.steps)) run.states[key] = { status: "waiting", visits: 0 };
  refresh(run);
  return run;
}

export function current(run: Run) {
  const states = Object.fromEntries(Object.entries(run.states).map(([key, { claim, ...state }]) => [key, state]));
  const ready = Object.keys(states).filter(key => states[key]!.status === "ready");
  const statuses = Object.values(states).map(s => s.status);
  const status: State["status"] = statuses.includes("failed") ? "failed" : statuses.includes("running") || ready.length ? "running"
    : statuses.includes("paused") ? "paused" : "completed";
  return { ...run, states, ready, status, name: run.graph.name };
}

export function record(run: Run, step: string, result: string, note?: string, to?: string, output?: Output) {
  run.updatedAt = new Date().toISOString();
  run.revision++;
  run.history.push({ step, result, note, to, output, at: run.updatedAt });
}

export function discardCommand(run: Run, key: string, note?: string) {
  run.states[key] = { status: "waiting", visits: run.states[key]!.visits };
  record(run, key, "discarded", note);
  refresh(run);
}

export function finish(run: Run, key: string, result: string, note?: string, output: Output = {}) {
  const step = run.graph.steps[key]!, state = run.states[key]!;
  if (!outcomes(step).includes(result)) throw invalid(result, outcomes(step));
  if (state.invalidated) return discardCommand(run, key, note);
  const action = step.on?.[result] ?? { type: result === "failure" || result === "reject" ? "fail" : "complete" };
  const types = step.kind === "agent" ? step.output ?? {} : {};
  for (const field of Object.keys(output)) if (!Object.hasOwn(types, field)) throw invalid(field, Object.keys(types));
  if (action.type === "complete") for (const [field, type] of Object.entries(types))
    if (typeof output[field] !== type) throw new KumuError(`Provide output ${field} as a ${type}.`);
  delete state.claim;
  if (action.type === "revise" && run.states[action.target]!.status === "skipped") {
    state.status = "paused";
    record(run, key, result, [note, `Cannot revise skipped step "${action.target}". Choose an active ancestor in the definition.`].filter(Boolean).join("\n"), "pause");
    return;
  }
  record(run, key, result, note, action.type === "revise" ? action.target : action.type, output);
  if (action.type === "complete") Object.assign(state, { status: "completed", result, output });
  else if (action.type === "pause" || action.type === "fail") state.status = action.type === "pause" ? "paused" : "failed";
  else {
    const target = action.type === "revise" ? action.target : key;
    const reset = new Set([target]);
    const waitingFor: string[] = [];
    for (const [name, node] of Object.entries(run.graph.steps)) {
      if (!reset.has(name) && !node.dependsOn?.some(dep => reset.has(dep))) continue;
      reset.add(name);
      const previous = run.states[name]!;
      // 実行中のコマンドが書き込み終わるまで、差し戻し先を再開しない。
      if (name !== key && node.kind === "command" && previous.status === "running") {
        previous.invalidated = true;
        waitingFor.push(name);
      } else run.states[name] = { status: "waiting", visits: previous.visits };
    }
    if (waitingFor.length) run.states[target]!.waitingFor = waitingFor;
  }
  refresh(run);
}
