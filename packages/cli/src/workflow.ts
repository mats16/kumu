export type Scalar = string | number | boolean;
export type Output = Record<string, Scalar>;
type Action = { type: "complete" | "retry" | "pause" | "fail" } | { type: "revise"; target: string };
export const complete = (): Action => ({ type: "complete" });
export const retry = (): Action => ({ type: "retry" });
export const pause = (): Action => ({ type: "pause" });
export const fail = (): Action => ({ type: "fail" });
export const revise = (target: string): Action => ({ type: "revise", target });

export type Condition = { field: string; eq: Scalar } | { field: string; gt: number }
  | { all: Condition[] } | { any: Condition[] } | { not: Condition };
export const eq = (field: string, value: Scalar): Condition => ({ field, eq: value });
export const gt = (field: string, value: number): Condition => ({ field, gt: value });
export const all = (...conditions: Condition[]): Condition => ({ all: conditions });
export const any = (...conditions: Condition[]): Condition => ({ any: conditions });
export const not = (condition: Condition): Condition => ({ not: condition });

export const fileExists = (path: string) => ({ fileExists: path });
type Options = {
  dependsOn?: string[];
  when?: Condition;
  maxVisits?: number;
  verify?: ReturnType<typeof fileExists>[];
  on?: Record<string, Action>;
};
type Task = Options & { prompt: string; output?: Record<string, "string" | "number" | "boolean"> };
export const agent = (options: Task) => ({ ...options, kind: "agent" as const });
export const approval = (options: Options & { prompt: string }) => ({ ...options, kind: "approval" as const });
export const command = (options: Options & { run: string[] }) => ({ ...options, kind: "command" as const });
export type Step = ReturnType<typeof agent | typeof approval | typeof command>;
export type Workflow = { name: string; steps: Record<string, Step> };
export const defineWorkflow = <T extends Workflow>(graph: T): T => graph;
