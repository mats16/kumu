import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep, isAbsolute } from "node:path";
import { promisify } from "node:util";
import { parseJson } from "@kumu/core/json";
import { KumuError } from "@kumu/core/errors";
import { cliArgs } from "../cli-args.ts";
import { ENV } from "../config.ts";
import { advance, current, parseGraph } from "./graph.ts";
import { readRun, saveRun, stale } from "./store.ts";

export function startWorkflow(value: unknown, dir: string) {
  const graph = parseGraph(value);
  const root = realpathSync.native(dir);
  if (!statSync(root).isDirectory()) throw new KumuError("Pass a material directory.");
  return saveRun({ runId: randomUUID(), root, graph, step: graph.initial, revision: 0, history: [],
    status: graph.steps[graph.initial]!.final ? "completed" : "running", updatedAt: new Date().toISOString() });
}

export function startFile(file: string, dir = dirname(file)) {
  let value;
  try {
    if (!statSync(file).isFile()) throw new KumuError("Specify a regular JSON file.");
    value = parseJson(readFileSync(file, "utf8"));
  }
  catch (e) { throw new KumuError(`Cannot read workflow JSON at ${file}: ${(e as Error).message}`); }
  return startWorkflow(value, dir);
}

export function workflowStatus(id: string) {
  const run = readRun(id);
  return { ...current(run), history: run.history };
}

function artifact(root: string, path: string) {
  const file = resolve(root, path);
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new KumuError(`Create the required file before continuing: ${file}`);
  const rel = relative(root, realpathSync.native(file));
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) throw new KumuError(`Keep workflow files inside ${root}: ${file}`);
  return file;
}

export async function completeWorkflow(id: string, revision: number, result: string, note?: string, settings = process.env) {
  const run = readRun(id);
  if (run.revision !== revision) throw stale();
  if (run.status !== "running" || result === "@resume") throw new KumuError(`Cannot complete this step. Check kumu workflow status ${id}.`);
  const step = run.graph.steps[run.step]!;
  for (const path of step.files ?? []) artifact(run.root, path);
  if (step.lint) {
    if (result !== "lint") throw new KumuError("Submit lint as the result. The engine checks the file.");
    const file = artifact(run.root, step.lint);
    const env = { ...process.env };
    for (const key of Object.values(ENV)) env[key] = settings[key];
    try {
      await promisify(execFile)(process.execPath, [...cliArgs(), "lint", file, "--brief"], { cwd: run.root, env, timeout: 30000 });
      result = "success";
    } catch (error) {
      const e = error as Error & { code?: number; stdout?: string; stderr?: string };
      if (e.code !== 1) throw new KumuError(`Cannot lint ${file}. Fix the error and retry: ${e.stderr || e.message}`);
      result = "failure";
      note = [note, e.stdout?.trim()].filter(Boolean).join("\n");
    }
  }
  advance(run, result, note);
  return saveRun(run);
}

export function resumeWorkflow(id: string, revision: number) {
  const run = readRun(id);
  if (run.revision !== revision) throw stale();
  advance(run, "@resume");
  return saveRun(run);
}
