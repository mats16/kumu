import { expect, test } from "bun:test";
import { symlinkSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { current, finish, newRun, parseGraph } from "../src/workflow/graph.ts";
import { CHROME, japaneseHome, openChrome, ROOT, startLive } from "./live-server.ts";

const graph = {
  name: "Deck review",
  steps: {
    review: { group: "Final review", approval: "Validate", dependsOn: ["check", "sources"], on: { reject: { revise: "draft" } } },
    check: { group: "Prepare slides", command: ["kumu", "lint", "input.json", "--brief"], dependsOn: ["draft"], on: { failure: { revise: "draft" } } },
    sources: { group: "Prepare slides", agent: "Read" },
    draft: { group: "Prepare slides", agent: "Write", files: ["input.json"], maxVisits: 2 },
  },
};
const cli = join(ROOT, "packages/cli/src/cli.ts");

test("配列の順序、並行工程の合流、分岐全体の除外をグラフに変換する", () => {
  const graph = parseGraph({ name: "Draft", steps: [
    { id: "plan", agent: "Plan", results: ["slides", "document"], output: { pages: "number" } },
    { when: { plan: "slides", "plan.pages": { gt: 10 } }, then: [
      { id: "trial", agent: "Test" },
      { id: "lint", command: ["kumu", "lint", "deck.json"], on: { failure: { revise: "trial" } } },
    ], else: { id: "short", agent: "Short" } },
    { parallel: [[{ id: "draft", agent: "Draft" }, { id: "render", agent: "Render" }], { id: "sources", agent: "Sources" }] },
    { id: "review", agent: "Review" },
  ] });
  expect(graph.steps.review!.dependsOn).toEqual(["render", "sources"]);
  const run = newRun(graph, ".", "test");
  finish(run, "plan", "slides", "", { pages: 10 });
  expect(current(run).ready).toEqual(["short"]);
  expect(run.states.lint!.status).toBe("skipped");
  finish(run, "short", "done");
  expect(current(run).ready).toEqual(["draft", "sources"]);
  finish(run, "draft", "done");
  finish(run, "render", "done");
  expect(current(run).ready).toEqual(["sources"]);
  finish(run, "sources", "done");
  expect(current(run).ready).toEqual(["review"]);
});

test("明示的な依存は宣言順に依存せず、重複した工程名や空の分岐は拒否する", () => {
  const draft = { id: "draft", agent: "Write" };
  const graph = parseGraph({ name: "DAG", steps: { check: { agent: "Check", dependsOn: ["draft"] }, draft: { agent: "Write" } } });
  expect(current(newRun(graph, ".", "test")).ready).toEqual(["draft"]);
  const parse = (...steps: unknown[]) => parseGraph({ name: "Invalid", steps });
  expect(() => parse(draft, draft)).toThrow("Duplicate");
  expect(() => parse({ parallel: [] })).toThrow("parallel");
  expect(() => parse(draft, { when: { draft: "don" }, then: { id: "check", agent: "Read" } })).toThrow("done");
  expect(() => parse({ ...draft, command: ["echo"] })).toThrow("command");
  expect(() => parse({ ...draft, when: {} })).toThrow("when");
  expect(() => parse({ ...draft, results: ["ok", "ok"] })).toThrow("only once");
  expect(() => parse({ ...draft, on: { done: "retry" } })).toThrow("only once");
  expect(() => parse({ ...draft, dependsOn: [] })).toThrow("dependsOn");
});

test("差し戻しだけ指定した工程は done で完了でき、条件外のコマンドは実行しない", () => {
  const graph = parseGraph({ name: "Example", steps: [
    { id: "draft", agent: "Write", results: ["internal", "public"] },
    { id: "review", agent: "Check", on: { fix: { revise: "draft" } } },
    { id: "publish", command: ["publish"], when: { draft: "public" } },
  ] });
  const run = newRun(graph, ".", "test");
  finish(run, "draft", "internal");
  finish(run, "review", "fix");
  expect(current(run).ready).toEqual(["draft"]);
  finish(run, "draft", "internal");
  finish(run, "review", "done");
  expect(run.states.publish!.status).toBe("skipped");
  expect(current(run).status).toBe("completed");
});

test("対象外の工程への差し戻しは再承認に進まず停止する", () => {
  const graph = parseGraph({ name: "Review", steps: [
    { id: "plan", agent: "Plan", results: ["small", "large"] },
    { id: "trial", agent: "Try", when: { plan: "large" } },
    { id: "review", approval: "Accept?", on: { reject: { revise: "trial" } } },
  ] });
  const run = newRun(graph, ".", "test");
  finish(run, "plan", "small");
  finish(run, "review", "reject");
  expect(current(run).status).toBe("paused");
  expect(run.history.at(-1)?.note).toContain("skipped step");
});

test("グループの入れ子は表示名だけを変え、実行順を変えない", () => {
  const steps = [{ id: "Read", agent: "Read" }, { id: "Write", agent: "Write" }];
  const plain = parseGraph({ name: "Notes", steps });
  const grouped = parseGraph({ name: "Notes", steps: [{ group: "Draft", steps: [{ group: "Notes", steps }] }] });
  for (const { id } of steps)
    expect(grouped.steps[id]).toEqual({ ...plain.steps[id], group: "Draft / Notes" });
  expect(() => parseGraph({ name: "Notes", steps: [{ route: "Draft", steps }] })).toThrow("group");
});

test("スペースと日本語を含む ID を条件、合流、差し戻しで同じように扱う", () => {
  const graph = parseGraph({ name: "Slides", steps: [
    { group: "Plan slides", steps: [{ id: "Count slides", agent: "Count", output: { pages: "number" } }] },
    { group: "Review", steps: [
      { id: "内容を 確認", agent: "Read", when: { "Count slides.pages": { gt: 0 } } },
      { id: "Review slides", approval: "Accept?", on: { reject: { revise: "Count slides" } } },
    ] },
  ] });
  expect(graph.steps["Review slides"]!.group).toBe("Review");
  const run = newRun(graph, ".", "test");
  finish(run, "Count slides", "done", "", { pages: 3 });
  expect(current(run).ready).toEqual(["内容を 確認"]);
  finish(run, "内容を 確認", "done");
  finish(run, "Review slides", "reject");
  expect(current(run).ready).toEqual(["Count slides"]);
  for (const id of [" foo", "foo ", "foo  bar", "foo.bar", "foo\tbar", "constructor"])
    expect(() => parseGraph({ name: "Bad", steps: [{ id, agent: "Write" }] })).toThrow();
  expect(() => parseGraph({ name: "Bad", steps: { "A  B": { agent: "Write" } } })).toThrow("single spaces");
});

test("工程名、条件、未知の設定、依存の循環を検査する", () => {
  const parse = (changes: object) => parseGraph({ ...graph, steps: { ...graph.steps, last: { agent: "Go", ...changes } } });
  expect(() => parse({ dependsOn: ["check"], when: { check: "failure" } })).toThrow("success");
  expect(() => parse({ dependsOn: ["draff"] })).toThrow("Did you mean draft");
  expect(() => parse({ dependOn: [] })).toThrow("Did you mean dependsOn");
  expect(() => parse({ dependsOn: ["last"] })).toThrow("cycle");
  expect(() => parse({ when: { draft: "done" } })).toThrow("draft");
  expect(() => parse({ dependsOn: ["draft"], when: { draft: { gt: 1 } } })).toThrow("type");
  expect(() => parse({ on: { fail: { revise: "draft" } } })).toThrow("draft");
});

test("差し戻し先は並行コマンドの終了を待ち、古い結果と担当権を破棄する", () => {
  const command = { command: ["kumu", "lint", "deck.json"], dependsOn: ["draft"], on: { failure: { revise: "draft" } } };
  const run = newRun(parseGraph({ name: "Parallel", steps: {
    draft: { agent: "Write", output: { pages: "number" } },
    a: command, b: command, review: { agent: "Read", dependsOn: ["draft"] },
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

async function connect(cwd: string, home: string) {
  const client = new Client({ name: "workflow-test", version: "1" });
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]!.text;
    if (res.isError) throw new Error(text);
    return JSON.parse(text);
  };
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], cwd, env: { KUMU_HOME: home } }));
  return { client, call };
}

function install(home: string, maxVisits = 2) {
  mkdirSync(join(home, "workflows"));
  const file = join(home, "workflows/review.workflow.json");
  writeFileSync(file, JSON.stringify({ ...graph, steps: { ...graph.steps, draft: { ...graph.steps.draft, maxVisits } } }));
  return file;
}

test("MCP だけで定義を読み込み、検証、差し戻し、停止、再開を経て完了する", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-run-")), home = japaneseHome(cwd);
  const { client, call } = await connect(cwd, home);
  try {
    mkdirSync(join(cwd, "material"));
    const definition = install(home);
    expect((await call("workflow_schema", {})).properties.steps).toBeDefined();
    expect((await call("workflow_validate", { name: "review" })).steps.review.dependsOn).toEqual(["check", "sources"]);
    expect(await call("workflow_list", {})).toHaveLength(0);
    await expect(call("workflow_start", { name: "../review" })).rejects.toThrow("without a path");
    const { runId, ready } = await call("workflow_start", { name: "review", directory: "material" });
    writeFileSync(definition, 'throw Error("changed")');
    await expect(call("workflow_start", { name: "review" })).rejects.toThrow("Line 1");
    const status = () => call("workflow_status", { runId });
    const decide = (step: string, revision: number, action: string) =>
      call("workflow_decide", { runId, step, revision, action, note: "User feedback" });
    expect(ready.sort()).toEqual(["draft", "sources"]);
    const claim = (step: string) => call("workflow_claim", { runId, step });
    const done = (step: string, claim: string) => call("workflow_complete", { runId, step, claim, result: "done" });
    expect(await call("workflow_list", {})).toHaveLength(1);
    expect(await call("workflow_list", { directory: home })).toEqual([]);
    const [{ claim: draft }, { claim: sources }] = await Promise.all([claim("draft"), claim("sources")]);
    await expect(claim("draft")).rejects.toThrow("ready");
    await expect(done("draft", draft)).rejects.toThrow("required file");
    expect(JSON.stringify(await call("workflow_status", { runId }))).not.toContain(draft);
    const file = join(cwd, "material/input.json");
    writeFileSync(file, '{"apiVersion":"canvas/v1"}');
    expect((await done("draft", draft)).ready).toEqual(["check"]);
    await expect(done("draft", draft)).rejects.toThrow("Stale");
    const attempts = await Promise.allSettled([claim("check"), claim("check")]);
    expect(attempts.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await status()).ready).toEqual(["draft"]);
    writeFileSync(file, '{"apiVersion":"refs/v1","kind":"refs","sources":{}}');
    await done("draft", (await claim("draft")).claim);
    expect((await claim("check")).ready).toEqual([]);
    const gate = await done("sources", sources);
    expect(gate.ready).toEqual(["review"]);
    await expect(claim("review")).rejects.toThrow("approval");
    await expect(decide("review", gate.revision - 1, "approve")).rejects.toThrow("Stale");
    const paused = await decide("review", gate.revision, "reject");
    expect(paused.status).toBe("paused");
    expect(paused.states.sources.status).toBe("completed");
    expect((await decide("draft", paused.revision, "retry")).ready).toEqual(["draft"]);
    await done("draft", (await claim("draft")).claim);
    const again = await claim("check");
    expect((await decide("review", again.revision, "approve")).status).toBe("completed");
    const other = await connect(cwd, home);
    try { expect((await other.call("workflow_status", { runId })).status).toBe("completed"); }
    finally { await other.client.close(); }
  } finally { await client.close(); rmSync(cwd, { recursive: true, force: true }); }
}, 30000);

test("JSON の読み込みでコードを実行せず、指示は定義の配下だけを読み開始時に固定する", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "workflow-instructions-")), home = japaneseHome(cwd);
  const { client, call } = await connect(cwd, home);
  try {
    const dir = join(home, "workflows");
    mkdirSync(dir);
    writeFileSync(join(dir, "sample.workflow.ts"), 'throw Error("executed")');
    const start = () => call("workflow_start", { name: "sample" });
    await expect(start()).rejects.toThrow("sample.workflow.json");
    writeFileSync(join(dir, "sample.workflow.json"), '{"name":"Test","steps":{"Check":{"agent":"Read"},"Check":{"command":["node"]}}}');
    await expect(start()).rejects.toThrow('Duplicate key "Check"');
    const put = (instruction: string) => writeFileSync(join(dir, "sample.workflow.json"),
      JSON.stringify({ name: "Notes", steps: { "Write notes": { agent: { instruction } } } }));
    writeFileSync(join(home, "outside.md"), "Private");
    symlinkSync(home, join(dir, "outside"));
    for (const bad of ["../outside.md", "outside/outside.md", join(home, "outside.md"), "missing.md"]) {
      put(bad);
      await expect(start()).rejects.toThrow("inside");
    }
    put("task.md");
    writeFileSync(join(dir, "task.md"), "Original");
    const { runId } = await start();
    writeFileSync(join(dir, "task.md"), "Updated");
    expect((await call("workflow_status", { runId })).graph.steps["Write notes"].prompt).toBe("Original");
    expect((await start()).graph.steps["Write notes"].prompt).toBe("Updated");
  } finally { await client.close(); rmSync(cwd, { recursive: true, force: true }); }
}, 30000);

test.skipIf(!existsSync(CHROME))("Live で MCP の進捗を確認し、却下、再試行、承認を記録する", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-workflows-")), home = japaneseHome(cwd);
  const { client, call } = await connect(cwd, home);
  const start = await startLive(["live", "--no-open"], { cwd, home });
  const chrome = await openChrome(join(cwd, ".profile"));
  try {
    install(home, 1);
    writeFileSync(join(cwd, "input.json"), "{}");
    const { runId } = await call("workflow_start", { name: "review" });
    const claim = (step: string) => call("workflow_claim", { runId, step });
    mkdirSync(join(cwd, "team"));
    await chrome.open(start.url + "?dir=team");
    expect(await chrome.evaluate('document.querySelector("a[href*=workflows]").search')).toBe("?dir=team");
    const scoped = new URL("/api/workflows?dir=team", start.url);
    expect((await (await fetch(scoped)).json()).runs).toEqual([]);
    await chrome.open(start.url);
    const link = await chrome.evaluate<string>('document.querySelector("a[href$=workflows]").href');
    await chrome.open(link);
    await chrome.until('document.querySelector(".workflows article")?.textContent.includes("Write")', "現在の工程が表示されない");
    await call("workflow_complete", { runId, step: "draft", claim: (await claim("draft")).claim, note: "修正内容" });
    await chrome.until('document.querySelector(".workflows li")?.textContent.includes("修正内容")', "更新されない");
    await chrome.until('document.querySelector(".workflow-group")?.textContent.includes("1 / 3")', "進捗が違う");
    const toggle = () => chrome.evaluate('document.querySelector(".workflow-group").click()');
    await toggle();
    await chrome.until('document.querySelectorAll(".workflow-graph g").length === 0', "折りたためない");
    await toggle();
    await chrome.until('document.querySelectorAll(".workflow-graph g").length === 3', "再展開できない");
    writeFileSync(join(cwd, "input.json"), '{"apiVersion":"refs/v1","kind":"refs","sources":{}}');
    await call("workflow_complete", { runId, step: "sources", claim: (await claim("sources")).claim });
    const { revision } = await claim("check");
    expect((await fetch(scoped, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId, step: "review", action: "approve", revision }) })).status).toBe(400);
    await chrome.until('document.body.innerText.includes("Validate")', "承認待ちにならない");
    expect(await chrome.evaluate('document.querySelectorAll(".workflow-group")[1].getAttribute("aria-expanded")')).toBe("true");
    expect(await chrome.evaluate('document.querySelector(".workflow-graph path[stroke-dasharray] title")?.textContent')).toBe("reject → draft");
    const click = (index: number) => chrome.evaluate(`window.prompt = () => "Feedback"; document.querySelectorAll(".workflows section button")[${index}].click()`);
    await click(1);
    await chrome.until('document.querySelector(".workflows .pick-badge").classList.contains("paused")', "差し戻しで停止しない");
    const url = new URL("/api" + new URL(link).pathname, link);
    const post = (action: string) => fetch(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ runId, revision, step: "review", action }),
    });
    expect((await post("approve")).ok).toBe(false);
    expect((await post("release")).ok).toBe(false);
    await click(0);
    await chrome.until('document.querySelector(".workflows .pick-badge").classList.contains("running")', "再試行できない");
    await call("workflow_complete", { runId, step: "draft", claim: (await claim("draft")).claim });
    await claim("check");
    await chrome.until('document.body.innerText.includes("Validate")', "再承認待ちにならない");
    await click(0);
    await chrome.until('document.querySelector(".workflows .pick-badge").classList.contains("completed")', "承認結果が表示されない");
    expect((await call("workflow_status", { runId })).history.at(-1)).toMatchObject({ result: "approve", note: "Feedback" });
  } finally { await client.close(); await chrome.close(); await start.stop(); rmSync(cwd, { recursive: true, force: true }); }
}, 30000);
