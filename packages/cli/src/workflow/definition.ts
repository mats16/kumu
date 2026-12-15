import { z } from "zod";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";
import type { Action, Condition, Graph } from "./types.ts";

const id = z.string().max(64).regex(/^\p{L}[\p{L}\p{M}\p{N}_-]*(?: [\p{L}\p{M}\p{N}_-]+)*$/u,
  "Start with a letter. Use letters, digits, hyphens, underscores and single spaces between words.").refine(key => !(key in Object.prototype));
const field = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/).refine(key => !(key in Object.prototype));
const text = z.string().trim().min(1);
const scalar = z.union([z.string(), z.number(), z.boolean()]);
export const outputSchema = z.record(field, scalar);
const match = z.record(z.string().min(1), z.union([scalar, z.array(scalar).min(1), z.strictObject({ gt: z.number() }), z.strictObject({ lte: z.number() })]))
  .refine(value => Object.keys(value).length > 0, "Provide at least one condition.");
const reaction = z.union([z.enum(["retry", "pause", "fail"]), z.strictObject({ revise: id })]);
const common = {
  group: id.optional(), dependsOn: z.array(id).optional(), when: match.optional(), maxVisits: z.int().positive().optional(), files: z.array(text).optional(),
};
const agent = z.strictObject({ ...common, agent: z.union([text, z.strictObject({ instruction: z.string().regex(/\.md$/i) })]), results: z.array(field).min(1).optional(),
  output: z.record(field, z.enum(["string", "number", "boolean"])).optional(), on: z.record(field, reaction).optional() });
const approval = z.strictObject({ ...common, approval: text, on: z.strictObject({ reject: reaction.optional() }).optional() });
const command = z.strictObject({ ...common, command: z.array(z.string()).min(1).refine(args => args[0]?.trim()),
  on: z.strictObject({ failure: reaction.optional() }).optional() });
const object = z.record(z.string(), z.unknown());
const sequence = z.array(z.unknown()).min(1);
const branch = z.strictObject({ when: match, then: z.nonoptional(z.unknown()), else: z.unknown().optional() });
const parallel = z.strictObject({ parallel: sequence });
const group = z.strictObject({ group: id, steps: sequence });
const definition = z.strictObject({ $schema: text.optional(), name: text, steps: z.nonoptional(z.unknown()) });

// 読み込み時は各ノードを個別に検証し、エラーに工程の位置を含める。
export function workflowSchema() {
  const steps = [agent, approval, command] as const;
  const item: z.ZodType = z.lazy(() => z.union([
    ...steps.map((step: z.ZodObject) => step.omit({ dependsOn: true, group: true }).extend({ id })),
    list, parallel.extend({ parallel: list }), group.extend({ steps: list }),
    branch.extend({ then: item, else: item.optional() }),
  ]));
  const list = z.array(item).min(1);
  return z.toJSONSchema(definition.extend({ steps: z.union([list, z.record(id, z.union(steps))]) }), { reused: "ref" });
}

export function invalid(key: string, choices: string[]) {
  const near = nearKey(key, choices);
  return new KumuError(`Unknown workflow key "${key}". ${near ? "Did you mean " + near + "? " : ""}Choose from: ${choices.join(", ")}.`);
}

function read<T>(schema: z.ZodType<T>, value: unknown, path: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  if (issue.code === "unrecognized_keys" && schema instanceof z.ZodObject && !issue.path.length)
    throw new KumuError(`${path}: ${invalid(issue.keys[0]!, Object.keys(schema.shape)).message}`);
  throw new KumuError(`Invalid workflow at ${[path, ...issue.path].join(".")}: ${issue.message}`);
}

function condition(input: z.infer<typeof match>, parent?: Condition): Condition {
  const tests = Object.entries(input).map(([key, value]): Condition => {
    const field = key.includes(".") ? key : key + ".result";
    if (Array.isArray(value)) return { any: value.map(eq => ({ field, eq })) };
    return typeof value === "object" ? { field, ...value } : { field, eq: value };
  });
  if (parent) tests.unshift(parent);
  return tests.length === 1 ? tests[0]! : { all: tests };
}

export function expand(value: unknown, instruction: (path: string) => string): Graph {
  const { name, steps } = read(definition, value, "workflow");
  const graph: Graph["steps"] = Object.create(null);
  const groups: string[] = [];
  function add(key: string, input: Record<string, unknown>, parents?: string[], guard?: Condition) {
    if (Object.hasOwn(graph, key)) throw new KumuError(`Duplicate workflow step "${key}". Choose a unique name.`);
    const step = "agent" in input ? read(agent, input, key) : "approval" in input ? read(approval, input, key)
      : "command" in input ? read(command, input, key) : undefined;
    if (!step) throw new KumuError(`${key}: specify agent, command or approval.`);
    if (parents && step.dependsOn) throw new KumuError(`${key}: use a steps object for dependsOn, or use parallel in a sequence.`);
    if (parents && step.group) throw new KumuError(`${key}: put the step inside a group.`);
    const on: Record<string, Action> = Object.create(null);
    if ("agent" in step) {
      for (const result of step.results ?? ["done"]) {
        if (Object.hasOwn(on, result) || Object.hasOwn(step.on ?? {}, result))
          throw new KumuError(`${key}: declare "${result}" only once across results and on.`);
        on[result] = { type: "complete" };
      }
    }
    for (const [result, action] of Object.entries(step.on ?? {})) {
      if (action !== undefined) on[result] = typeof action === "string" ? { type: action } : { type: "revise", target: action.revise };
    }
    const body = "agent" in step ? { kind: "agent" as const, prompt: typeof step.agent === "string" ? step.agent : instruction(step.agent.instruction), output: step.output }
      : "command" in step ? { kind: "command" as const, run: step.command } : { kind: "approval" as const, prompt: step.approval };
    graph[key] = { ...body, group: step.group ?? (groups.length ? groups.join(" / ") : undefined),
      dependsOn: parents ?? step.dependsOn ?? [], maxVisits: step.maxVisits, when: step.when ? condition(step.when, guard) : guard,
      verify: step.files?.map(fileExists => ({ fileExists })), on: Object.keys(on).length ? on : undefined };
    return [key];
  }

  // 分岐の終点をすべて次の工程に渡す。対象外の枝も合流の前に確定する。
  function build(part: unknown, parents: string[], path: string, guard?: Condition): string[] {
    if (Array.isArray(part)) return read(sequence, part, path).reduce<string[]>((prev, item, i) => build(item, prev, path + "." + i, guard), parents);
    const node = read(object, part, path);
    if ("group" in node || "steps" in node) {
      const block = read(group, node, path);
      groups.push(block.group);
      const ends = build(block.steps, parents, path + ".steps", guard);
      groups.pop();
      return ends;
    }
    if ("parallel" in node) return read(parallel, node, path).parallel.flatMap((item, i) => build(item, parents, path + ".parallel." + i, guard));
    if ("then" in node || "else" in node) {
      const choice = read(branch, node, path);
      const ends = build(choice.then, parents, path + ".then", condition(choice.when, guard));
      if (choice.else !== undefined) {
        const not = { not: condition(choice.when) };
        ends.push(...build(choice.else, parents, path + ".else", guard ? { all: [guard, not] } : not));
      }
      return ends;
    }
    const { id: key, ...step } = node;
    return add(read(id, key, path + ".id"), step, parents, guard);
  }
  if (Array.isArray(steps)) build(steps, [], "steps");
  else for (const [key, step] of Object.entries(read(object, steps, "steps"))) {
    read(id, key, `steps["${key}"]`);
    add(key, read(object, step, key));
  }
  return { name, steps: graph };
}
