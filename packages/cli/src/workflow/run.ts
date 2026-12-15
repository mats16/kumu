import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve, sep, isAbsolute } from "node:path";
import { promisify } from "node:util";
import { KumuError } from "@kumu/core/errors";
import { cliArgs } from "../cli-args.ts";
import { ENV } from "../config.ts";
import { importLocalModule } from "../source-file.ts";
import { kumuHome } from "@kumu/core/home";
import * as sdk from "../workflow.ts";
import type { Output } from "../workflow.ts";
import { current, discardCommand, finish, newRun, parseGraph, record, type Run } from "./graph.ts";
import { readRun, saveRun, stale, updateRun } from "./store.ts";

export async function startWorkflow(name: string, directory: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new KumuError("Use a workflow name without a path or extension.");
  const root = realpathSync.native(directory);
  if (!statSync(root).isDirectory()) throw new KumuError("Pass a material directory.");
  const file = join(kumuHome(), "workflows", name + ".workflow.ts");
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile())
    throw new KumuError(`Install a reviewed workflow as a regular file at ${file}.`);
  const value = (await importLocalModule(file)).default;
  const graph = parseGraph(typeof value === "function" ? await value(sdk) : value);
  return saveRun(newRun(graph, root, randomUUID()));
}

export const workflowStatus = (id: string) => current(readRun(id));

function verify(run: Run, key: string) {
  for (const { fileExists } of run.graph.steps[key]!.verify ?? []) {
    const file = resolve(run.root, fileExists);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new KumuError(`Create the required file before continuing: ${file}`);
    const rel = relative(run.root, realpathSync.native(file));
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) throw new KumuError(`Keep workflow files inside ${run.root}: ${file}`);
  }
}

export async function claimWorkflow(id: string, key: string, settings = process.env) {
  const claim = randomUUID();
  const snapshot = updateRun(id, run => {
    const state = run.states[key], step = run.graph.steps[key];
    if (state?.status !== "ready" || !step) throw new KumuError("Choose a ready step from workflow_status.");
    if (step.kind === "approval") throw new KumuError("Ask the user for approval, then record their decision with workflow_decide.");
    state.status = "running";
    state.visits++;
    state.claim = claim;
    record(run, key, "claimed");
  });
  const step = snapshot.graph.steps[key]!;
  if (step.kind !== "command") return { ...snapshot, claim };
  const [program, ...args] = step.run;
  const env = { ...process.env };
  for (const key of Object.values(ENV)) env[key] = settings[key];
  let result = "success", note = "";
  try {
    if (realpathSync.native(snapshot.root) !== snapshot.root) throw new KumuError("Restore the trusted material directory.");
    const { stdout, stderr } = await promisify(execFile)(program === "kumu" ? process.execPath : program!,
      program === "kumu" ? [...cliArgs(), ...args] : args, { cwd: snapshot.root, env, timeout: 30000, maxBuffer: 1024 * 1024 });
    note = stdout + stderr;
    verify(readRun(id), key);
  } catch (error) {
    const e = error as Error & { stdout?: string; stderr?: string };
    result = "failure";
    note = [e.message, e.stdout, e.stderr].filter(Boolean).join("\n");
  }
  return updateRun(id, run => {
    if (run.states[key]?.claim !== claim) throw stale();
    finish(run, key, result, note.slice(-8192));
  });
}

export function completeWorkflow(id: string, key: string, claim: string, result: string, output?: Output, note?: string) {
  return updateRun(id, run => {
    if (run.graph.steps[key]?.kind !== "agent" || run.states[key]?.claim !== claim) throw stale();
    const action = run.graph.steps[key]!.on?.[result];
    if (!action || action.type === "complete") verify(run, key);
    finish(run, key, result, note, output);
  });
}

export function decide(id: string, key: string, revision: number, decision: "approve" | "reject" | "retry" | "release", note?: string) {
  return updateRun(id, run => {
    const state = run.states[key], step = run.graph.steps[key];
    if (run.revision !== revision || !Object.hasOwn(run.states, key) || !state || !step) throw stale();
    if (decision === "retry" || decision === "release") {
      if (decision === "release" ? state.status !== "running" : !["paused", "failed"].includes(state.status)) throw stale();
      if (state.invalidated) return discardCommand(run, key, note);
      delete state.claim;
      state.status = "ready";
      record(run, key, decision, note);
    } else {
      if (step.kind !== "approval" || state.status !== "ready") throw stale();
      if (decision === "approve") verify(run, key);
      state.visits++;
      finish(run, key, decision, note);
    }
  });
}
