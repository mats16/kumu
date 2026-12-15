import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { parseGraph } from "../src/workflow/graph.ts";
import { CHROME, japaneseHome, openChrome, ROOT, startLive } from "./live-server.ts";

const graph = {
  name: "Deck review", initial: "draft",
  steps: {
    draft: { prompt: "Write", files: ["input.json"], next: "check" },
    check: { prompt: "Validate", lint: "input.json", on: { success: "review", failure: "draft" } },
    review: { prompt: "Read", maxVisits: 1, on: { revise: "draft", approve: "end" } },
    end: { final: true },
  },
};
const cli = join(ROOT, "packages/cli/src/cli.ts");

test("工程名の誤り、未知の設定、終了できない循環を拒否する", () => {
  expect(() => parseGraph({ ...graph, initial: "draff" })).toThrow("Did you mean draft");
  expect(() => parseGraph({ ...graph, initil: "draft" })).toThrow("Did you mean initial");
  expect(() => parseGraph({ ...graph, steps: { draft: { prompt: "Write", next: "draft" } } })).toThrow("final step");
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
    writeFileSync(join(cwd, "flow.json"), JSON.stringify(graph));
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], cwd, env: { KUMU_HOME: home } }));
    const { runId } = await call("workflow_start", { file: "flow.json", directory: "material" });
    const complete = (revision: number, result: string) => call("workflow_complete", { runId, revision, result });
    expect(await call("workflow_list", {})).toHaveLength(1);
    expect(run("list", home)).toEqual([]);
    writeFileSync(join(cwd, "flow.json"), "{}");
    await expect(complete(0, "done")).rejects.toThrow("required file");
    const file = join(cwd, "material/input.json");
    writeFileSync(file, '{"apiVersion":"canvas/v1"}');
    expect(run("complete", runId, "0", "done").step).toBe("check");
    await expect(complete(0, "done")).rejects.toThrow("Stale");
    await expect(complete(1, "success")).rejects.toThrow("lint");
    const attempts = await Promise.allSettled([complete(1, "lint"), complete(1, "lint")]);
    expect(attempts.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(run("status", runId)).toMatchObject({ revision: 2, step: "draft", previous: { result: "failure" } });
    writeFileSync(file, '{"apiVersion":"refs/v1","kind":"refs","sources":{}}');
    await complete(2, "done");
    expect((await complete(3, "lint")).step).toBe("review");
    await complete(4, "revise");
    await complete(5, "done");
    expect((await complete(6, "lint")).status).toBe("paused");
    await expect(complete(7, "approve")).rejects.toThrow("Cannot complete");
    expect(run("resume", runId, "7").status).toBe("running");
    expect((await complete(8, "approve")).status).toBe("completed");
    expect((await call("workflow_status", { runId })).history).toHaveLength(9);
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
    execFileSync(process.execPath, [cli, "workflow", "complete", runId, "0", "done", "修正内容"], { cwd, env });
    await chrome.until('document.querySelector(".workflows li")?.textContent.includes("修正内容")', "更新されない");
    expect(await chrome.evaluate("document.body.innerText")).toContain("Validate");
  } finally { await chrome.close(); await start.stop(); rmSync(cwd, { recursive: true, force: true }); }
}, 30000);
