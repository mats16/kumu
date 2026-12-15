import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { current, finish, newRun, parseGraph } from "../src/workflow/graph.ts";
import { CHROME, japaneseHome, openChrome, ROOT, startLive } from "./live-server.ts";

const graph = {
  name: "Deck review",
  steps: {
    review: { kind: "approval", prompt: "Validate", dependsOn: ["check", "sources"], on: { reject: { type: "revise", target: "draft" } } },
    check: { kind: "command", run: ["kumu", "lint", "input.json", "--brief"], dependsOn: ["draft"], on: { failure: { type: "revise", target: "draft" } } },
    sources: { kind: "agent", prompt: "Read" },
    draft: { kind: "agent", prompt: "Write", verify: [{ fileExists: "input.json" }], maxVisits: 2 },
  },
};
const cli = join(ROOT, "packages/cli/src/cli.ts");

test("工程名、条件、未知の設定、依存の循環を検査する", () => {
  const parse = (changes: object) => parseGraph({ ...graph, steps: { ...graph.steps, last: { kind: "agent", prompt: "Go", ...changes } } });
  expect(() => parse({ dependsOn: ["draff"] })).toThrow("Did you mean draft");
  expect(() => parse({ dependOn: [] })).toThrow("Did you mean dependsOn");
  expect(() => parse({ dependsOn: ["last"] })).toThrow("cycle");
  expect(() => parse({ when: { field: "draft.result", eq: "done" } })).toThrow("draft");
  expect(() => parse({ dependsOn: ["draft"], when: { field: "draft.result", gt: 1 } })).toThrow("type");
  expect(() => parse({ on: { fail: { type: "revise", target: "draft" } } })).toThrow("draft");
});

test("差し戻し先は並行コマンドの終了を待ち、古い結果と担当権を破棄する", () => {
  const command = { kind: "command", run: ["kumu", "lint", "deck.json"], dependsOn: ["draft"], on: { failure: { type: "revise", target: "draft" } } };
  const run = newRun(parseGraph({ name: "Parallel", steps: {
    draft: { kind: "agent", prompt: "Write", output: { pages: "number" } },
    a: command, b: command, review: { kind: "agent", prompt: "Read", dependsOn: ["draft"] },
  } }), ".", "test");
  expect(() => finish(run, "draft", "done", "", { pages: "two" })).toThrow("number");
  finish(run, "draft", "done", "", { pages: 2 });
  for (const key of ["a", "b", "review"]) run.states[key] = { status: "running", visits: 1, claim: key };
  finish(run, "a", "failure");
  expect(current(run).ready).toEqual([]);
  expect(run.states.review!.claim).toBeUndefined();
  expect(run.states.draft!.output).toBeUndefined();
  finish(run, "b", "success");
  expect(current(run).ready).toEqual(["draft"]);
  expect(run.history.at(-1)?.result).toBe("discarded");
  expect(run.states.b!.status).toBe("waiting");
});

test("MCP と CLI が同じ状態を共有し、検証、差し戻し、停止、再開を経て完了する", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-run-")), home = japaneseHome(cwd);
  const env = { ...process.env, KUMU_HOME: home };
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [cli, "workflow", ...args], { cwd, env, encoding: "utf8" }));
  const client = new Client({ name: "workflow-test", version: "1" });
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]!.text;
    if (res.isError) throw new Error(text);
    return JSON.parse(text);
  };
  try {
    mkdirSync(join(cwd, "material"));
    writeFileSync(join(cwd, "flow.ts"), "export default " + JSON.stringify(graph));
    const { definitionId } = run("trust", "flow.ts", "material");
    writeFileSync(join(cwd, "flow.ts"), 'throw Error("changed")');
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], cwd, env: { KUMU_HOME: home } }));
    const { runId, ready } = await call("workflow_start", { definitionId });
    expect(ready.sort()).toEqual(["draft", "sources"]);
    const claim = (step: string) => call("workflow_claim", { runId, step });
    const done = (step: string, claim: string) => call("workflow_complete", { runId, step, claim, result: "done" });
    expect(await call("workflow_list", {})).toHaveLength(1);
    expect(run("list", home)).toEqual([]);
    const [{ claim: draft }, { claim: sources }] = await Promise.all([claim("draft"), claim("sources")]);
    await expect(claim("draft")).rejects.toThrow("ready");
    await expect(done("draft", draft)).rejects.toThrow("required file");
    expect(JSON.stringify(await call("workflow_status", { runId }))).not.toContain(draft);
    const file = join(cwd, "material/input.json");
    writeFileSync(file, '{"apiVersion":"canvas/v1"}');
    expect(run("complete", runId, "draft", draft, "done").ready).toEqual(["check"]);
    await expect(done("draft", draft)).rejects.toThrow("Stale");
    const attempts = await Promise.allSettled([claim("check"), claim("check")]);
    expect(attempts.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(run("status", runId).ready).toEqual(["draft"]);
    writeFileSync(file, '{"apiVersion":"refs/v1","kind":"refs","sources":{}}');
    await done("draft", (await claim("draft")).claim);
    expect((await claim("check")).ready).toEqual([]);
    const gate = await done("sources", sources);
    expect(gate.ready).toEqual(["review"]);
    await expect(claim("review")).rejects.toThrow("approval");
    const paused = run("reject", runId, "review", String(gate.revision));
    expect(paused.status).toBe("paused");
    expect(paused.states.sources.status).toBe("completed");
    expect(run("retry", runId, "draft", String(paused.revision)).ready).toEqual(["draft"]);
    await done("draft", (await claim("draft")).claim);
    const again = await claim("check");
    expect(run("approve", runId, "review", String(again.revision)).status).toBe("completed");
    await client.close();
    expect(run("status", runId).status).toBe("completed");
  } finally { await client.close(); rmSync(cwd, { recursive: true, force: true }); }
}, 30000);

test.skipIf(!existsSync(CHROME))("Live の一覧から実行状況を開き CLI の更新と指摘を自動表示する", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-workflows-")), home = japaneseHome(cwd);
  const env = { ...process.env, KUMU_HOME: home };
  const start = await startLive(["live", "--no-open"], { cwd, home });
  const chrome = await openChrome(join(cwd, ".profile"));
  try {
    writeFileSync(join(cwd, "flow.ts"), "export default " + JSON.stringify(graph));
    writeFileSync(join(cwd, "input.json"), "{}");
    const { runId } = JSON.parse(execFileSync(process.execPath, [cli, "workflow", "start", "flow.ts"], { cwd, env, encoding: "utf8" }));
    await chrome.open(start.url);
    const link = await chrome.evaluate<string>('document.querySelector("a[href$=workflows]").href');
    await chrome.open(link);
    await chrome.until('document.querySelector(".workflows article")?.textContent.includes("Write")', "現在の工程が表示されない");
    const invoke = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [cli, "workflow", ...args], { cwd, env, encoding: "utf8" }));
    const { claim } = invoke("claim", runId, "draft");
    invoke("complete", runId, "draft", claim, "done", "{}", "修正内容");
    await chrome.until('document.querySelector(".workflows li")?.textContent.includes("修正内容")', "更新されない");
    expect(await chrome.evaluate("document.querySelectorAll('.workflow-graph g').length")).toBe(4);
    writeFileSync(join(cwd, "input.json"), '{"apiVersion":"refs/v1","kind":"refs","sources":{}}');
    invoke("complete", runId, "sources", invoke("claim", runId, "sources").claim, "done");
    invoke("claim", runId, "check");
    await chrome.until('document.body.innerText.includes("Validate")', "承認待ちにならない");
    expect(await chrome.evaluate('document.querySelector(".workflow-graph path[stroke-dasharray] title")?.textContent')).toBe("reject → draft");
    await chrome.evaluate('window.prompt = () => "OK"; document.querySelector(".workflows section button").click()');
    await chrome.until('document.querySelector(".workflows .pick-badge").classList.contains("completed")', "承認できない");
    expect(invoke("status", runId).status).toBe("completed");
  } finally { await chrome.close(); await start.stop(); rmSync(cwd, { recursive: true, force: true }); }
}, 30000);
