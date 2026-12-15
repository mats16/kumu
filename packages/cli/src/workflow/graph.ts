import { z } from "zod";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";
import type { Condition, Output, Workflow } from "../workflow.ts";

const id = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/).refine(key => !(key in Object.prototype));
const text = z.string().trim().min(1);
const scalar = z.union([z.string(), z.number(), z.boolean()]);
export const outputSchema = z.record(id, scalar);
const condition: z.ZodType<Condition> = z.lazy(() => z.union([
  z.strictObject({ field: text, eq: scalar }), z.strictObject({ field: text, gt: z.number() }),
  z.strictObject({ field: text, lte: z.number() }),
  z.strictObject({ all: z.array(condition).min(1) }), z.strictObject({ any: z.array(condition).min(1) }),
  z.strictObject({ not: condition }),
]));
const action = z.union([z.strictObject({ type: z.enum(["complete", "pause", "retry", "fail"]) }),
  z.strictObject({ type: z.literal("revise"), target: id })]);
const common = {
  dependsOn: z.array(id).optional(), when: condition.optional(), maxVisits: z.int().positive().optional(),
  verify: z.array(z.strictObject({ fileExists: text })).optional(), on: z.record(id, action).optional(),
};
const kinds = [
  z.strictObject({ ...common, kind: z.literal("agent"), prompt: text, output: z.record(id, z.enum(["string", "number", "boolean"])).optional() }),
  z.strictObject({ ...common, kind: z.literal("approval"), prompt: text }),
  z.strictObject({ ...common, kind: z.literal("command"), run: z.array(z.string()).min(1).refine(args => args[0]?.trim()) }),
] as const;
const definition = z.strictObject({ name: text, steps: z.record(id, z.discriminatedUnion("kind", kinds)) });

function invalid(key: string, choices: string[]) {
  const near = nearKey(key, choices);
  return new KumuError(`Unknown workflow key "${key}". ${near ? "Did you mean " + near + "? " : ""}Choose from: ${choices.join(", ")}.`);
}

export function outcomes(step: Workflow["steps"][string]) {
  return step.kind === "approval" ? ["approve", "reject"] : step.kind === "command" ? ["success", "failure"]
    : step.on ? Object.keys(step.on) : ["done"];
}

export function parseGraph(value: unknown): Workflow {
  const parsed = definition.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    if (issue.code === "unrecognized_keys") throw invalid(issue.keys[0]!, issue.path.length
      ? [...new Set(kinds.flatMap(k => Object.keys(k.shape)))] : Object.keys(definition.shape));
    throw new KumuError(`Invalid workflow at ${issue.path.join(".") || "root"}: ${issue.message}`);
  }
  const { name, steps } = parsed.data;
  const sorted: Workflow["steps"] = {};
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
      if (field === "result" && "eq" in c && !outcomes(input).includes(String(c.eq))) throw invalid(String(c.eq), outcomes(input));
    }
    if (step.when) check(step.when);
    if (step.kind === "agent" && step.output?.result) throw new KumuError(`${key}: result is reserved. Rename the output.`);
    if (!outcomes(step).length) throw new KumuError(`${key}: specify an outcome or omit on.`);
    for (const [result, action] of Object.entries(step.on ?? {})) {
      if (!outcomes(step).includes(result)) throw invalid(result, outcomes(step));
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
  runId: string; root: string; graph: Workflow; states: Record<string, State>; revision: number; updatedAt: string;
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

export function newRun(graph: Workflow, root: string, runId: string): Run {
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
