import { Hono } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { current } from "../../workflow/graph.ts";
import { decide } from "../../workflow/run.ts";
import { runsUnder } from "../../workflow/store.ts";
import { jsonBody, liveError, sendShell, type LiveWeb } from "./app.ts";

const decision = z.strictObject({
  runId: z.string().uuid(), revision: z.int().nonnegative(), step: z.string(), action: z.enum(["approve", "reject", "retry"]),
  note: z.string().optional(),
});

export function mountWorkflows(app: Hono, web: LiveWeb | undefined, directory: (path?: string) => string, prefix = "", previewId = "") {
  app.get(prefix + "/workflows", c => sendShell(c, web, "kumu Live", { workflows: true }));
  const scope = validator("query", (_, c) => directory(c.req.query("dir")));
  const api = new Hono()
    .get("/workflows", scope, c => c.json({ previewId, runs: runsUnder(c.req.valid("query")).map(current) }, 200, { "cache-control": "no-store" }))
    .post("/workflows", scope, jsonBody, c => {
      const input = decision.safeParse(c.req.valid("json"));
      if (!input.success || !runsUnder(c.req.valid("query")).some(r => r.runId === input.data.runId))
        throw liveError("Select a run in this folder.", "このフォルダの実行を選択してください。");
      const { runId, revision, step, action, note } = input.data;
      return c.json(decide(runId, step, revision, action, note));
    });
  app.route("/api" + prefix, api);
  return api;
}
export type WorkflowApi = ReturnType<typeof mountWorkflows>;
