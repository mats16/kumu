import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { resolve } from "node:path";
import { completeWorkflow, startFile, workflowStatus } from "../workflow/run.ts";
import { listRuns } from "../workflow/store.ts";
import { z } from "zod";
import { KumuError } from "@kumu/core/errors";
import { version } from "../../package.json";
import { liveInbox, pollLiveFeedback } from "../live-feedback.ts";
import { parseTarget } from "../variants/target.ts";
import type { LiveClient, Sessions } from "./sessions.ts";

const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
const session = { sessionId: z.string().uuid() };

export function liveMcp(live: Sessions, client: LiveClient) {
  const server = new McpServer({ name: "kumu", version });
  const attached = () => live.list().filter(s => s.clients.has(client) && s.notice.file);
  const find = (id: string) => {
    const s = attached().find(s => s.id === id);
    if (!s) throw new KumuError("Open the file with live_open on this connection first.");
    return s;
  };
  server.registerTool("live_open", {
    description: "Open or reuse a local kumu file. Share the returned URL. Slides and Canvas accept feedback. Docs is preview only.",
    inputSchema: z.strictObject({ file: z.string().min(1) }),
  }, async ({ file }) => result(await live.open(client, ["live", "--feedback", "--", file])));
  server.registerTool("live_list", {
    description: "List previews attached to this connection.", inputSchema: z.strictObject({}),
  }, async () => result(attached().map(s => ({ sessionId: s.id, file: s.file, url: s.notice.url }))));
  server.registerTool("live_close", {
    description: "Release this connection's preview. Other connected clients keep their preview.", inputSchema: z.strictObject(session),
  }, async ({ sessionId }) => {
    const s = find(sessionId);
    if (s.clients.size === 1) s.router.checkSwitch(new URL(s.notice.url).pathname.split("/").at(-1)!,
      "Finish pending edits and acknowledge handled feedback with live_ack before closing.");
    live.release(client, s);
    return result({ closed: true });
  });
  function request(id: string, signal: AbortSignal) {
    const s = find(id);
    return { url: s.notice.url, file: s.file!, signal: AbortSignal.any([signal, s.clients.get(client)!.signal]) };
  }
  async function feedback(id: string, cancel: AbortSignal, ack?: string) {
    const { url, signal } = request(id, cancel);
    if (url.endsWith("/docs")) throw new KumuError("Open Slides or Canvas to receive feedback.");
    const { next, ...data } = await pollLiveFeedback(url, liveInbox(url), ack, signal) as Record<string, unknown>;
    return result(data);
  }
  server.registerTool("live_wait", {
    description: "Wait up to 50 seconds for Slides or Canvas feedback. Repeat after timeout. Call live_ack after handling the instruction.",
    inputSchema: z.strictObject(session),
  }, ({ sessionId }, { signal }) => feedback(sessionId, signal));
  server.registerTool("live_ack", {
    description: "Acknowledge a handled feedback id.", inputSchema: z.strictObject({ ...session, id: z.string().regex(/^[a-f0-9]{12}$/) }),
  }, ({ sessionId, id }, { signal }) => feedback(sessionId, signal, id));
  server.registerTool("live_propose", {
    description: "Show slide alternatives at a target such as p1.json#/body/0. Omit variants to generate alternatives.",
    inputSchema: z.strictObject({ ...session, target: z.string().min(1), variants: z.array(z.unknown()).optional() }),
  }, async ({ sessionId, target, variants }, extra) => {
    const { url: address, file, signal } = request(sessionId, extra.signal);
    const url = new URL(address);
    if (!url.pathname.endsWith("/slides")) throw new KumuError("Open a slide deck to propose alternatives.");
    const body = { ...parseTarget(file, target, client.cwd), variants };
    const response = await fetch(new URL("/api" + url.pathname + "/proposals", url), {
      signal, method: "POST", headers: { "content-type": "application/json", "X-Kumu-Language": "en" }, body: JSON.stringify(body),
    });
    const data = await response.json() as { error?: string };
    signal.throwIfAborted();
    if (!response.ok) throw new KumuError(data.error ?? "Cannot propose alternatives.");
    return result(data);
  });
  const runId = z.string().uuid(), directory = z.string().min(1).optional();
  server.registerTool("workflow_start", {
    description: "Start a workflow JSON file. Work in directory (default: definition folder). Follow the current prompt using the CLI.",
    inputSchema: z.strictObject({ file: z.string().min(1), directory }),
  }, async ({ file, directory }) => result(startFile(resolve(client.cwd, file), directory && resolve(client.cwd, directory))));
  server.registerTool("workflow_list", {
    description: "Find saved workflow runs in a directory and its subfolders. Defaults to the client working directory.",
    inputSchema: z.strictObject({ directory }),
  }, async ({ directory }) => result(listRuns(resolve(client.cwd, directory ?? "."))));
  server.registerTool("workflow_status", {
    description: "Read the current prompt, allowed outcomes, revision and history of a saved run.",
    inputSchema: z.strictObject({ runId }),
  }, async args => result(workflowStatus(args.runId)));
  server.registerTool("workflow_complete", {
    description: "Report one allowed result for the current revision. Include findings in note. Follow the returned prompt until completed or paused.",
    inputSchema: z.strictObject({ runId, revision: z.int().nonnegative(), result: z.string().min(1), note: z.string().optional() }),
  }, async args => result(await completeWorkflow(args.runId, args.revision, args.result, args.note, client.env)));
  return server;
}
