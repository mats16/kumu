export type Scalar = string | number | boolean;
export type Output = Record<string, Scalar>;
type Action = { type: "complete" | "retry" | "pause" | "fail" } | { type: "revise"; target: string };
export const complete = (): Action => ({ type: "complete" });
export const retry = (): Action => ({ type: "retry" });
export const pause = (): Action => ({ type: "pause" });
export const fail = (): Action => ({ type: "fail" });
export const revise = (target: string): Action => ({ type: "revise", target });

export type Condition = { field: string; eq: Scalar } | { field: string; gt: number } | { field: string; lte: number }
  | { all: Condition[] } | { any: Condition[] } | { not: Condition };

type Options = { dependsOn?: string[]; maxVisits?: number; on?: Record<string, Action> };
type Outputs = Record<string, "string" | "number" | "boolean">;
type Step = Options & { when?: Condition; verify?: { fileExists: string }[] } & (
  | { kind: "agent"; prompt: string; output?: Outputs }
  | { kind: "approval"; prompt: string }
  | { kind: "command"; run: string[] }
);
export type Workflow = { name: string; steps: Record<string, Step> };

type Node = { id: string; step: Step };
export type Route = Node | Route[] | { parallel: Route[] } | { test: Condition; yes: Route; no?: Route };
type Checks = Options & { files?: string[] };
type AgentOptions = Checks & { results?: string[]; output?: Outputs };

const checks = (files?: string[]) => files?.map(fileExists => ({ fileExists }));
export function agent(id: string, prompt: string, { files, results, on, ...options }: AgentOptions = {}): Node {
  const outcomes = results ? { ...Object.fromEntries(results.map(r => [r, complete()])), ...on } : on;
  return { id, step: { ...options, kind: "agent", prompt, on: outcomes, verify: checks(files) } };
}
export function approval(id: string, prompt: string, { files, ...options }: Checks = {}): Node {
  return { id, step: { ...options, kind: "approval", prompt, verify: checks(files) } };
}
export function command(id: string, run: string[], { files, ...options }: Checks = {}): Node {
  return { id, step: { ...options, kind: "command", run, verify: checks(files) } };
}
export const parallel = (...branches: Route[]): Route => ({ parallel: branches });

type Match = Record<string, Scalar | Scalar[] | { gt: number } | { lte: number }>;
export function when(match: Match, yes: Route, no?: Route): Route {
  const tests = Object.entries(match).map(([key, value]): Condition => {
    const field = key.includes(".") ? key : key + ".result";
    if (Array.isArray(value)) return { any: value.map(eq => ({ field, eq })) };
    return typeof value === "object" ? { field, ...value } : { field, eq: value };
  });
  return { test: tests.length === 1 ? tests[0]! : { all: tests }, yes, no };
}

// 各ブロックの終点だけを次の工程に渡す。分岐の条件は内側の全工程に引き継ぐ。
export function workflow(name: string, route: Route): Workflow {
  const steps: Workflow["steps"] = Object.create(null);
  function build(part: Route, parents: string[], guard?: Condition): string[] {
    if (Array.isArray(part)) {
      if (!part.length) throw new Error("Provide at least one step in each sequence.");
      return part.reduce<string[]>((previous, item) => build(item, previous, guard), parents);
    }
    if ("parallel" in part) {
      if (!part.parallel.length) throw new Error("Provide branches to parallel().");
      return part.parallel.flatMap(branch => build(branch, parents, guard));
    }
    if ("test" in part) {
      const branch = (body: Route, test: Condition) => build(body, parents, guard ? { all: [guard, test] } : test);
      const ends = branch(part.yes, part.test);
      if (part.no !== undefined) ends.push(...branch(part.no, { not: part.test }));
      return ends;
    }
    const { id, step } = part;
    if (Object.hasOwn(steps, id)) throw new Error(`Duplicate workflow step "${id}". Choose a unique name.`);
    const dependsOn = [...new Set([...parents, ...(step.dependsOn ?? [])])];
    steps[id] = { ...step, dependsOn, when: guard };
    return [id];
  }
  build(route, []);
  return { name, steps };
}
