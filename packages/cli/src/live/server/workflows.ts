import { Hono } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { current } from "../../workflow/graph.ts";
import { cancelWorkflow, decide } from "../../workflow/run.ts";
import { dispatchTimes, readJournal, runsUnder } from "../../workflow/store.ts";
import { jsonBody, liveError, sendShell, type LiveWeb } from "./app.ts";

const decision = z.strictObject({
  runId: z.string().uuid(), revision: z.int().nonnegative(), step: z.string(), action: z.enum(["answer", "retry", "release", "cancel"]),
  text: z.string(),
});

export function mountWorkflows(app: Hono, web: LiveWeb | undefined, directory: (path?: string) => string, prefix = "", previewId = "") {
  app.get(prefix + "/workflows", c => sendShell(c, web, "kumu Live", { workflows: true }));
  const scope = validator("query", (_, c) => directory(c.req.query("dir")));
  const api = new Hono()
    .get("/workflows", scope, c => {
      const runs = runsUnder(c.req.valid("query")).map(current);
      const selected = runs.find(run => run.runId === c.req.query("runId")) ?? runs[0];
      const runId = selected?.runId;
      const times = selected && Object.values(selected.states).some(s => s.dispatches?.length) ? dispatchTimes(selected.runId) : undefined;
      const limit = Number(c.req.query("limit"));
      const journal = runId ? readJournal(runId, { limit: Number.isSafeInteger(limit) && limit > 0 ? limit : 50 }) : undefined;
      return c.json({ previewId, runs, runId, journal, times }, 200, { "cache-control": "no-store" });
    })
    .post("/workflows", scope, jsonBody, c => {
      const input = decision.safeParse(c.req.valid("json"));
      if (!input.success || !runsUnder(c.req.valid("query")).some(r => r.runId === input.data.runId))
        throw liveError("Select a run in this folder.", "このフォルダの実行を選択してください。");
      const { runId, revision, step, action, text } = input.data;
      return c.json(action === "cancel" ? cancelWorkflow(runId, revision, text) : decide(runId, step, revision, action, text));
    });
  app.route("/api" + prefix, api);
  return api;
}
export type WorkflowApi = ReturnType<typeof mountWorkflows>;
