import { z } from "zod";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";

// Omnigent の Python str.split / strip と空白の範囲を合わせる。
const spaces = /[\p{White_Space}\u001c-\u001f]+/gu;
export const strip = (s: string) => s.replace(new RegExp("^" + spaces.source + "|" + spaces.source + "$", "gu"), "");
const text = z.string().refine(s => Buffer.from(s).toString() === s, "Use valid Unicode text.").transform(strip);
export const line = (s: string) => s.replace(spaces, " ");
const name = text.transform(line).refine(s => !!s && [...s].length <= 80, "Use a name of 1–80 characters.");
const pattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const id = text.pipe(z.string().regex(pattern)).meta({ pattern: pattern.source });
const step = z.strictObject({
  id, name, goal: text.nullish().transform(s => s || null), depends_on: z.array(id).default([]).meta({ uniqueItems: true, default: [] }),
});
const definition = z.strictObject({
  name, description: text.refine(s => !!s && [...s].length <= 2000, "Use a description of 1–2000 characters."),
  steps: z.array(step).max(100).default([]),
});
export type Graph = z.output<typeof definition>;

export const workflowSchema = () => z.toJSONSchema(definition, { io: "input" });

export function parseGraph(input: unknown): Graph {
  const parsed = definition.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    if (issue.code === "unrecognized_keys") {
      const choices = Object.keys(issue.path.length ? step.shape : definition.shape);
      const key = issue.keys[0]!, near = nearKey(key, choices);
      throw new KumuError("Unknown workflow key " + key + ". " + (near ? "Did you mean " + near + "? " : "") + "Choose from: " + choices.join(", ") + ".");
    }
    throw new KumuError("Invalid workflow at " + issue.path.join(".") + ": " + issue.message);
  }
  const { name, steps } = parsed.data;
  const ids = new Set<string>();
  for (const { id, depends_on } of steps) {
    if (ids.has(id)) throw new KumuError("Duplicate step ID: " + id);
    ids.add(id);
    if (new Set(depends_on).size !== depends_on.length) throw new KumuError("Duplicate depends_on entry in " + id);
  }
  for (const step of steps) for (const dep of step.depends_on)
    if (!ids.has(dep)) {
      const near = nearKey(dep, [...ids]);
      throw new KumuError("Unknown depends_on ID " + dep + " in " + step.id + "." + (near ? " Did you mean " + near + "?" : ""));
    }
  if (Buffer.byteLength(JSON.stringify({ name, source: "workflow", steps })) > 32768)
    throw new KumuError("Keep the normalized workflow plan within 32 KiB.");
  while (ids.size) {
    const before = ids.size;
    for (const step of steps) if (!step.depends_on.some(dep => ids.has(dep))) ids.delete(step.id);
    if (before === ids.size) throw new KumuError("Dependency cycle blocking: " + [...ids].join(", "));
  }
  return parsed.data;
}
