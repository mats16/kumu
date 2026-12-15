export type Scalar = string | number | boolean;
export type Output = Record<string, Scalar>;
export type Condition = { field: string; eq: Scalar } | { field: string; gt: number } | { field: string; lte: number }
  | { all: Condition[] } | { any: Condition[] } | { not: Condition };
export type Action = { type: "complete" | "retry" | "pause" | "fail" } | { type: "revise"; target: string };
type GraphStep = {
  group?: string; dependsOn: string[]; maxVisits?: number; when?: Condition; verify?: { fileExists: string }[]; on?: Record<string, Action>;
} & (
  | { kind: "agent"; prompt: string; output?: Record<string, "string" | "number" | "boolean"> }
  | { kind: "approval"; prompt: string }
  | { kind: "command"; run: string[] }
);
export type Graph = { name: string; steps: Record<string, GraphStep> };
