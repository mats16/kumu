import { z } from "zod";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";

const id = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/);
const text = z.string().trim().min(1);
const step = z.strictObject({
  prompt: text.optional(), next: id.optional(), on: z.record(id, id).optional(),
  final: z.literal(true).optional(), maxVisits: z.int().positive().optional(),
  files: z.array(text).optional(), lint: text.optional(),
});
const definition = z.strictObject({ name: text, initial: id, steps: z.record(id, step) });
type Step = z.infer<typeof step>;
export type Graph = z.infer<typeof definition>;

function invalid(key: string, choices: string[]) {
  const near = nearKey(key, choices);
  return new KumuError(`Unknown workflow key "${key}". ${near ? "Did you mean " + near + "? " : ""}Choose from: ${choices.join(", ")}.`);
}

function transitions(s: Step): Record<string, string> {
  return s.next ? { done: s.next } : s.on ?? {};
}

export function parseGraph(value: unknown): Graph {
  const result = definition.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    if (issue.code === "unrecognized_keys") throw invalid(issue.keys[0]!, Object.keys(issue.path.length ? step.shape : definition.shape));
    throw new KumuError(`Invalid workflow at ${issue.path.join(".") || "root"}: ${issue.message}`);
  }
  const { initial, steps } = result.data;
  const check = (name: string) => {
    if (!Object.hasOwn(steps, name)) throw invalid(name, Object.keys(steps));
  };
  check(initial);
  const finishing = new Set<string>();
  for (const [name, s] of Object.entries(steps)) {
    if (s.final) {
      if (s.on || s.next || s.files || s.lint || s.prompt || s.maxVisits) throw new KumuError(`${name}: a final step only accepts final: true.`);
      finishing.add(name);
      continue;
    }
    if (!s.prompt || !!s.next === !!s.on || !Object.keys(transitions(s)).length)
      throw new KumuError(`${name}: provide a prompt and either next or a nonempty on map.`);
    if (s.lint && (!s.on || Object.keys(s.on).sort().join() !== "failure,success"))
      throw new KumuError(`${name}: lint requires on.success and on.failure. The CLI decides the outcome.`);
    Object.values(transitions(s)).forEach(check);
  }
  // 循環は許すが、終了経路のないループは実行前に見つける。
  let size;
  do {
    size = finishing.size;
    for (const [name, s] of Object.entries(steps))
      if (Object.values(transitions(s)).some(to => finishing.has(to))) finishing.add(name);
  } while (size !== finishing.size);
  for (const name of Object.keys(steps)) if (!finishing.has(name)) throw new KumuError(`${name}: add a route to a final step.`);
  return result.data;
}

export type Run = {
  runId: string; root: string; graph: Graph; step: string; status: "running" | "paused" | "completed";
  revision: number; updatedAt: string;
  history: { step: string; result: string; to: string; at: string; note?: string }[];
};

export function current(run: Run) {
  const { runId, root, step, status, revision, updatedAt, graph, history } = run;
  const s = graph.steps[step]!;
  return { runId, root, name: graph.name, step, status, revision, updatedAt,
    visit: 1 + history.filter(h => h.step === step && h.result !== "@resume").length,
    maxVisits: s.maxVisits ?? 3, prompt: status === "running" ? s.prompt : undefined, files: s.files, lint: s.lint,
    resume: status === "paused" ? `kumu workflow resume ${runId} ${revision}` : undefined,
    outcomes: status !== "running" ? [] : s.lint ? ["lint"] : Object.keys(transitions(s)), previous: history.at(-1) };
}

export function advance(run: Run, result: string, note?: string) {
  const { step, graph, status } = run;
  const routes = transitions(graph.steps[step]!);
  const resume = result === "@resume";
  if (status !== (resume ? "paused" : "running")) throw new KumuError(`Workflow is ${status}. Check workflow status before continuing.`);
  if (!resume && !Object.hasOwn(routes, result)) throw invalid(result, Object.keys(routes));
  const to = resume ? step : routes[result]!;
  run.updatedAt = new Date().toISOString();
  run.history.push({ step, result, to, at: run.updatedAt, note });
  run.revision++;
  run.step = to;
  const next = current(run);
  run.status = graph.steps[to]!.final ? "completed" : !resume && next.visit > next.maxVisits ? "paused" : "running";
}
