import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { KumuError } from "@kumu/core/errors";
import { completeWorkflow, resumeWorkflow, startFile, startWorkflow, workflowStatus } from "./workflow/run.ts";
import { listRuns } from "./workflow/store.ts";
import { helpOf } from "./commands.ts";

export async function workflowCommand([action, arg, value, result, note, ...extra]: string[]) {
  try {
    if (action === "list" && value === undefined) return listRuns(arg ?? process.cwd());
    if (action === "start" && arg && result === undefined) {
      const file = resolve(arg);
      // 信頼したモジュールを実行できるのは明示的に起動した CLI だけ。
      if (/\.(mjs|ts)$/.test(file)) return startWorkflow((await import(pathToFileURL(file).href)).default, value ?? dirname(file));
      return startFile(file, value);
    }
    if (action === "status" && arg && value === undefined) return workflowStatus(arg);
    if (arg && value && /^\d+$/.test(value)) {
      if (action === "complete" && result && !extra.length) return await completeWorkflow(arg, Number(value), result, note);
      if (action === "resume" && result === undefined) return resumeWorkflow(arg, Number(value));
    }
    throw new KumuError(helpOf("workflow"));
  } catch (e) { throw e instanceof KumuError ? e : new KumuError((e as Error).message); }
}
