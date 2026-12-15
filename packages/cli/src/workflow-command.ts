import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { KumuError } from "@kumu/core/errors";
import * as sdk from "./workflow.ts";
import { outputSchema, parseGraph } from "./workflow/graph.ts";
import { claimWorkflow, completeWorkflow, decide, startWorkflow, workflowStatus } from "./workflow/run.ts";
import { listRuns, trust } from "./workflow/store.ts";
import { helpOf } from "./commands.ts";

export async function workflowCommand([action, arg, step, token, result, output, note, ...extra]: string[]) {
  try {
    if (action === "list" && step === undefined) return listRuns(arg ?? process.cwd());
    if ((action === "start" || action === "trust") && arg && token === undefined) {
      const file = resolve(arg), root = realpathSync.native(step ?? dirname(file));
      if (!file.endsWith(".ts") || !statSync(file).isFile() || !statSync(root).isDirectory())
        throw new KumuError("Pass a trusted .ts workflow and a material directory.");
      const value = (await import(pathToFileURL(file).href)).default;
      const graph = parseGraph(typeof value === "function" ? await value(sdk) : value);
      if (action === "start") return startWorkflow({ graph, root });
      const definitionId = createHash("sha256").update(JSON.stringify({ graph, root })).digest("hex");
      trust(definitionId, { graph, root });
      return { definitionId, graph, root };
    }
    if (action === "status" && arg && step === undefined) return workflowStatus(arg);
    if (arg && step) {
      if (action === "claim" && token === undefined) return await claimWorkflow(arg, step);
      if (action === "complete" && token && result && !extra.length)
        return completeWorkflow(arg, step, token, result, output === undefined ? {} : outputSchema.parse(JSON.parse(output)), note);
      if ((action === "approve" || action === "reject" || action === "retry" || action === "release") && token && /^\d+$/.test(token) && output === undefined)
        return decide(arg, step, Number(token), action, result);
    }
    throw new KumuError(helpOf("workflow"));
  } catch (e) { throw e instanceof KumuError ? e : new KumuError((e as Error).message); }
}
