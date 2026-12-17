import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { inputFile } from "@kumu/core/fs";
import { parseJson } from "@kumu/core/json";
import { kumuHome } from "@kumu/core/home";
import { line, parseGraph, strip } from "./definition.ts";
import { current, newRun, type Run } from "./graph.ts";
import { readRun, saveRun, stale, updateRun } from "./store.ts";

export const workflowsDir = () => join(kumuHome(), "workflows");

export function loadWorkflow(name: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new KumuError("Use a workflow name without a path or extension.");
  const file = join(workflowsDir(), name + ".workflow.json");
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile())
    throw new KumuError("Install a reviewed JSON workflow as a regular file at " + file + ".");
  return inputFile(file, () => parseGraph(parseJson(readFileSync(file, "utf8"), { rejectDuplicateKeys: true })));
}

export function startWorkflow(name: string, runId: string, directory: string) {
  const root = realpathSync.native(directory);
  if (!statSync(root).isDirectory()) throw new KumuError("Pass a working directory.");
  const graph = loadWorkflow(name);
  if (!graph.steps.length) throw new KumuError("Add a step before starting a draft workflow.");
  return saveRun(newRun(graph, name, root, runId));
}

export const workflowStatus = (id: string) => current(readRun(id));

const reopenLimit = 10;
const limitMessage = "Reopen limit reached. Inspect the journal, resolve the loop and use workflow_decide retry with a reason.";

function statusText(value: string) {
  if (Buffer.from(value).toString() !== value) throw new KumuError("Use valid Unicode in text.");
  return line(strip(value));
}

function invalidateDescendants(run: Run, key: string) {
  const affected = new Set([key]);
  for (const parent of affected) for (const step of run.graph.steps)
    if (step.depends_on.includes(parent)) affected.add(step.id);
  for (const child of affected) {
    const prior = run.states[child]!;
    if (prior.status === "started") throw new KumuError("Stop and release the downstream worker before reopening: " + child);
    if (child !== key) run.states[child] = { status: "waiting", visits: prior.visits, reopens: prior.reopens };
  }
}

function activeStep(run: Run, step: string, attempt: number) {
  const state = run.states[step];
  if (!Object.hasOwn(run.states, step) || state?.status !== "started" || state.visits !== attempt) throw stale();
  return state;
}

type Assignment = { runId: string; step: string; attempt: number };

export function writeDispatch({ runId, step, attempt, name, task }: Assignment & { name: string; task: string }) {
  return updateRun(runId, run => {
    const state = activeStep(run, step, attempt);
    const jobs = state.dispatches ??= [];
    const prior = jobs.findIndex(job => job.name === name);
    if (prior >= 0 && jobs[prior]!.status !== "failed")
      throw new KumuError("Dispatch name already used. Check workflow_status or choose a distinct name.");
    const dispatchId = randomUUID().replaceAll("-", "");
    const job = { dispatchId, name, task, status: "started" } as const;
    if (prior < 0) jobs.push(job);
    else jobs[prior] = job;
    return { kind: "dispatch", step, content: { dispatchId, attempt, name, task } };
  }).receipt;
}

export function writeDispatchResult({ runId, step, attempt, dispatchId, status, text }: Assignment & {
  dispatchId: string; status: "done" | "failed"; text: string;
}) {
  return updateRun(runId, run => {
    const state = activeStep(run, step, attempt);
    const job = state.dispatches?.find(item => item.dispatchId === dispatchId);
    if (!job || job.status !== "started") throw new KumuError("Unknown or finished dispatch. Check workflow_status for active dispatch IDs.");
    job.status = status;
    job.text = text;
    return { kind: "dispatch_result", step, content: { dispatchId, attempt, name: job.name, status, text } };
  }).receipt;
}

function cancelPendingDispatches(state: Run["states"][string]) {
  for (const job of state.dispatches ?? []) if (job.status === "started") job.status = "cancelled";
}

type Report = {
  runId: string; step?: string; status: "started" | "done" | "needs_input" | "failed";
  text?: string; attempt?: number; revision?: number;
};

export function writeStatus({ runId, step, status, text: explanation, attempt, revision }: Report) {
  const text = statusText(explanation ?? "");
  if (status === "started") {
    if (attempt !== undefined) throw new KumuError("Omit attempt for started.");
  } else {
    if (!text) throw new KumuError("Include the outcome, question or failure reason in text.");
    if (!attempt || revision !== undefined) throw new KumuError("Pass the attempt from started and omit revision.");
  }
  const { run, receipt } = updateRun(runId, run => {
    const key = step ?? (run.graph.steps.length === 1 ? run.graph.steps[0]!.id : undefined);
    if (!key || !Object.hasOwn(run.states, key)) throw new KumuError("Choose a step ID from workflow_status.");
    const state = run.states[key]!;
    if (status !== "started") {
      activeStep(run, key, attempt!);
      if (status !== "failed" && state.dispatches?.some(job => job.status !== "done"))
        throw new KumuError("Finish outstanding dispatches or retry failed ones by name before reporting done or requesting input. Check workflow_status.");
      cancelPendingDispatches(state);
      state.status = status;
      if (status === "done") delete state.lastNote;
      state.text = text;
      if (status === "done") for (const next of run.graph.steps) {
        const child = run.states[next.id]!;
        if (child.status !== "waiting" || !next.depends_on.every(dep => run.states[dep]!.status === "done")) continue;
        if ((child.reopens ?? 0) >= reopenLimit) {
          child.status = "failed";
          child.text = limitMessage;
        } else child.status = "ready";
      }
    } else {
      if (state.status === "done") {
        if (revision === undefined) throw new KumuError("To reopen a done step, pass the current revision from workflow_status.");
        if (revision !== run.revision) throw stale();
        invalidateDescendants(run, key);
        state.reopens = (state.reopens ?? 0) + 1;
        if (state.reopens >= reopenLimit) {
          delete state.startedAt;
          delete state.dispatches;
          state.status = "failed";
          state.text = limitMessage;
          return { kind: "status", step: key, content: { status: "failed", text: limitMessage } };
        }
        state.text = text || undefined;
      } else {
        if (revision !== undefined) throw new KumuError("Only reopening a done step takes a revision. Read workflow_status.");
        if (state.status !== "ready") throw new KumuError("Choose a ready step from workflow_status.");
        state.text ??= text || undefined;
      }
      delete state.dispatches;
      state.status = "started";
      state.visits++;
    }
    return { kind: "status", step: key, content: { status, text: text || null } };
  });
  if (status !== "started") return { ...receipt, next: current(run).ready };
  const task = step === undefined ? run.graph.steps[0]! : run.graph.steps.find(s => s.id === step)!;
  const state = run.states[task.id]!;
  if (state.status === "failed") return { ...receipt, step: task.id, status: state.status, text: state.text, next: current(run).ready };
  return { ...receipt, runId, step: task.id, attempt: state.visits, revision: run.revision, root: run.root,
    description: run.graph.description, task, text: state.text, lastNote: state.lastNote,
    dependencies: Object.fromEntries(task.depends_on.map(dep => [dep, run.states[dep]!.text ?? ""])) };
}

export function decide(id: string, key: string, revision: number, action: "answer" | "retry" | "release", text: string) {
  return current(updateRun(id, run => {
    const state = run.states[key];
    const expected = { answer: "needs_input", retry: "failed", release: "started" } as const;
    if (run.revision !== revision || !Object.hasOwn(run.states, key) || !state || state.status !== expected[action]) throw stale();
    if (!text.trim()) throw new KumuError("Provide an answer or reason.");
    cancelPendingDispatches(state);
    const decision = { kind: "note", step: key, action, content: { body: text } } as const;
    if (action === "retry") delete state.reopens;
    state.status = "ready";
    state.text = text;
    return decision;
  }).run);
}

export function cancelWorkflow(id: string, revision: number, text: string) {
  return current(updateRun(id, run => {
    if (run.revision !== revision || current(run).status === "completed") throw stale();
    for (const [key, state] of Object.entries(run.states)) {
      if (state.status === "started") throw new KumuError("Stop and release the worker before cancelling: " + key);
      if (state.status !== "done") state.status = "cancelled";
    }
    run.cancelled = true;
    return { kind: "note", step: null, action: "cancel", content: { body: text || "Run cancelled." } };
  }).run);
}
