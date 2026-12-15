import { Hono } from "hono";
import { current } from "../../workflow/graph.ts";
import { runsUnder } from "../../workflow/store.ts";
import { sendShell } from "./app.ts";

export function mountWorkflows(app: Hono, root: string, prefix = "") {
  const path = prefix + "/workflows";
  app.get(path, c => sendShell(c, "kumu Live", { workflows: true }));
  const api = new Hono().get("/workflows", c => c.json(runsUnder(root).map(run => ({ ...current(run), history: run.history })), 200, { "cache-control": "no-store" }));
  app.route("/api" + prefix, api);
  return api;
}
export type WorkflowApi = ReturnType<typeof mountWorkflows>;
