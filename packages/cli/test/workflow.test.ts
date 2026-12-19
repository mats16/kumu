import { expect, test } from "bun:test";
import { symlinkSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { readSkillBundle } from "../src/skills.ts";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { parseGraph, workflowSchema } from "../src/workflow/definition.ts";
import { workflowLayout } from "../src/live/web/workflow-layout.ts";
import { CHROME, japaneseHome, openChrome, ROOT, startLive } from "./live-server.ts";

const graph = {
  name: "Check", description: "Verify a draft",
  steps: [
    { id: "review", name: "Review", goal: "Inspect both checks", depends_on: ["check", "sources"] },
    { id: "check", name: "Check", depends_on: ["draft"] },
    { id: "draft", name: "下書き", goal: null },
    { id: "sources", name: "Verify" },
  ],
};
const cli = join(ROOT, "packages/cli/src/cli.ts");

test("省略と null を正規化し、前方参照と複数の終端を許す", () => {
  const { steps } = parseGraph(graph);
  expect(steps[2]).toEqual({ id: "draft", name: "下書き", goal: null, depends_on: [] });
  expect(steps[3]!.goal).toBeNull();
  const layout = workflowLayout(steps);
  expect(layout.positions.get("review")!.y).toBeGreaterThan(layout.positions.get("check")!.y);
  expect(layout.positions.get("draft")!.y).toBe(layout.positions.get("sources")!.y);
  const expanded = workflowLayout(steps, { draft: { dispatches: [1, 2, 3] } }).positions;
  const draft = expanded.get("draft")!, last = draft.jobs[2]!;
  expect(last.y + last.height).toBeLessThan(expanded.get("check")!.y);
  expect(last.x + last.width).toBeLessThan(expanded.get("sources")!.x);
  expect(parseGraph({ ...graph, steps: graph.steps.slice(1) }).steps).toHaveLength(3);
  expect(Object.keys(workflowSchema().properties ?? {})).toEqual(["name", "description", "steps"]);
});

test("共通形式以外のキー、無効な ID、重複、循環、存在しない依存先を拒否する", () => {
  const a = { id: "a", name: "A" }, b = { id: "b", name: "B", depends_on: ["a"] };
  const parse = (...steps: unknown[]) => parseGraph({ ...graph, steps });
  for (const key of ["parallel", "group", "when", "command", "files", "results", "output", "approval", "on", "agent", "maxVisits"])
    expect(() => parse({ ...a, [key]: true })).toThrow(key);
  expect(() => parseGraph({ ...graph, reviewer: "ai" })).toThrow("reviewer");
  expect(() => parse({ ...a, dependsOn: [] })).toThrow("depends_on");
  expect(() => parse({ ...a, id: "A B" })).toThrow("id");
  expect(() => parse(a, a)).toThrow("Duplicate");
  expect(() => parse(b)).toThrow("Unknown");
  expect(() => parse(a, { ...b, depends_on: ["a", "a"] })).toThrow("Duplicate");
  expect(() => parse({ ...a, depends_on: ["b"] }, b)).toThrow("cycle");
  expect(() => parse({ ...a, depends_on: ["a"] })).toThrow("cycle");
  expect(() => parse(...Array(101).fill(a))).toThrow("100");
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

function install(home: string, definition: unknown = graph) {
  mkdirSync(join(home, "workflows"), { recursive: true });
  const file = join(home, "workflows/review.workflow.json");
  writeFileSync(file, JSON.stringify(definition));
  return file;
}

const name = "review";
test("ワークフロー未登録でも同梱スキルと相対リンク先を MCP だけで読み、バイト列とダイジェストが一致する", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-bundled-skills-")), home = japaneseHome(cwd);
  const { client } = await connect(cwd, home);
  try {
    const bundle = readSkillBundle();
    const listed = (await client.listResources()).resources;
    const schema = z.object({ uri: z.string(), frontmatter: z.object({ name: z.string(), description: z.string() }),
      resources: z.array(z.object({ uri: z.string(), digest: z.string(), size: z.number() })) });
    const { skills } = await client.request({ method: "skills/list" }, z.object({ skills: z.array(schema) }));
    expect(skills.map(s => s.frontmatter.name)).toEqual([...bundle.keys()]);
    expect(listed).toHaveLength([...bundle.values()].reduce((n, s) => n + s.files.size, 0));
    for (const skill of skills) {
      expect(client.getInstructions()).toContain(skill.uri);
      expect((await client.request({ method: "skills/get", params: { uri: skill.uri } }, z.object({ skill: schema }))).skill).toEqual(skill);
      const files = bundle.get(skill.frontmatter.name)!.files;
      for (const resource of skill.resources) {
        expect(listed.some(r => r.uri === resource.uri)).toBe(true);
        const content = (await client.readResource({ uri: resource.uri })).contents[0]!;
        const bytes = "text" in content ? Buffer.from(content.text) : Buffer.from(content.blob, "base64");
        const path = decodeURIComponent(new URL(resource.uri).pathname).split("/").slice(2).join("/");
        expect(bytes).toEqual(Buffer.from(files.get(path)!));
        expect(resource.size).toBe(bytes.byteLength);
        expect(resource.digest).toBe("sha256:" + new Bun.CryptoHasher("sha256").update(bytes).digest("hex"));
        if (path === "SKILL.md") expect(Bun.YAML.parse(bytes.toString().split("---\n")[1]!)).toMatchObject(skill.frontmatter);
      }
    }
    const slides = "skill://kumu/kumu-slides/SKILL.md";
    for (const link of ["references/visual-review.md", "../kumu-core/SKILL.md", "../kumu-recipes/SKILL.md#select-recipes",
      "references/html-slides.md#icon-cards"]) {
      expect((await client.readResource({ uri: new URL(link, slides).href })).contents[0]).toHaveProperty("text");
    }
    const anchored = new URL("../kumu-recipes/SKILL.md#select-recipes", slides).href;
    expect((await client.request({ method: "skills/get", params: { uri: anchored } }, z.object({ skill: schema }))).skill)
      .toEqual(skills.find(s => s.frontmatter.name === "kumu-recipes")!);
    const componentsUri = "skill://kumu/kumu-slides-composers/references/components.md";
    const components = (await client.readResource({ uri: componentsUri })).contents[0]!;
    if (!("text" in components)) throw Error("部品のガイド本文がない");
    const galleryLink = components.text.match(/\]\((\.\.\/examples\/gallery\/[^)]*)\)/)?.[1];
    expect(galleryLink).toBeDefined();
    const galleryUri = new URL(galleryLink!, componentsUri).href;
    const gallery = (await client.readResource({ uri: galleryUri })).contents[0]!;
    if (!("text" in gallery)) throw Error("ギャラリーの一覧本文がない");
    const pages = JSON.parse(gallery.text).pages as string[];
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) expect(listed.some(r => r.uri === new URL(page, galleryUri).href)).toBe(true);
    for (const path of ["../config.json", "%2e%2e/config.json", "/etc/passwd", "SKILL.md?extra=1", "missing.md", "missing.md#section"]) {
      await expect(client.readResource({ uri: `skill://kumu/kumu-slides/${path}` })).rejects.toMatchObject({ code: -32602 });
    }
    install(home);
    writeFileSync(join(home, "workflows/kumu-slides.workflow.json"), JSON.stringify(graph));
    expect((await client.listResources()).resources.filter(r => r.uri === slides)).toHaveLength(1);
    expect((await client.readResource({ uri: slides })).contents[0]).toMatchObject({ text: expect.stringContaining("# Create slides with HTML and CSS") });
    expect(existsSync(join(home, "state/live.json"))).toBe(false);
  } finally {
    await client.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}, 15000);

test("MCP スキルとリソースは同じ定義を公開し、再接続せず変更と削除を反映する", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-skills-")), home = japaneseHome(cwd);
  const definition = { ...graph, description: "原稿: #1\n---\n確認\x7f\x80\x9f\ufffe\uffff" };
  const path = install(home, definition);
  const dir = join(home, "workflows");
  symlinkSync(path, join(dir, "link.workflow.json"));
  writeFileSync(join(dir, "draft.workflow.json"), JSON.stringify({ name, description: "Draft" }));
  writeFileSync(join(dir, "broken.workflow.json"), "{");
  const { client } = await connect(cwd, home);
  try {
    const uri = "skill://kumu/review/SKILL.md";
    expect(client.getServerCapabilities()?.extensions?.["io.modelcontextprotocol/skills"]).toEqual({});
    expect(client.getInstructions()).toContain(uri);
    const frontmatter = { name: "review", description: "Check — 原稿: #1 --- 確認\x7f\x80\x9f\ufffe\uffff" };
    expect((await client.listResources()).resources.filter(r => r.uri === uri)).toEqual([{ uri, mimeType: "text/markdown", ...frontmatter }]);
    const content = (await client.readResource({ uri })).contents[0]!;
    if (!("text" in content)) throw Error("スキル本文がない");
    const { text } = content;
    expect(text).not.toMatch(/[\x7f-\x9f\ufffe\uffff]/);
    expect(Bun.YAML.parse(text.split("---\n")[1]!)).toEqual(frontmatter);
    expect(text).toContain('workflow_start with name "review"');
    const digest = "sha256:" + new Bun.CryptoHasher("sha256").update(text).digest("hex");
    const skill = { uri, frontmatter, resources: [{ uri, digest, size: Buffer.byteLength(text) }] };
    const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
    const cached = z.object({
      resultType: z.literal("complete"), ttlMs: z.literal(0), cacheScope: z.literal("private"),
      _meta: z.object({ "io.modelcontextprotocol/serverInfo": z.object({ name: z.literal("kumu"), version: z.string() }) }),
    });
    const discovery = await client.request({ method: "server/discover", params: { _meta } },
      cached.extend({ supportedVersions: z.array(z.string()), capabilities: z.object({ extensions: z.record(z.string(), z.unknown()) }) }));
    expect(discovery.supportedVersions).toContain("2026-07-28");
    expect(discovery.capabilities.extensions["io.modelcontextprotocol/skills"]).toEqual({});
    const list = async () => {
      const result = await client.request({ method: "skills/list", params: { _meta } }, cached.extend({ skills: z.array(z.object({ uri: z.string() }).passthrough()) }));
      return { ...result, skills: result.skills.filter(s => s.uri === uri) };
    };
    const get = () => client.request({ method: "skills/get", params: { uri, _meta } }, cached.extend({ skill: z.unknown() }));
    expect(await list()).toMatchObject({ skills: [skill] });
    expect(await get()).toMatchObject({ skill });
    install(home, { ...definition, steps: definition.steps.map(s => s.id === "review" ? { ...s, goal: "New goal" } : s) });
    const changed = (await client.readResource({ uri })).contents[0]!;
    if (!("text" in changed)) throw Error("更新後のスキル本文がない");
    const nextDigest = "sha256:" + new Bun.CryptoHasher("sha256").update(changed.text).digest("hex");
    expect(nextDigest).not.toBe(digest);
    expect(await get()).toMatchObject({ skill: { frontmatter, resources: [{ digest: nextDigest }] } });
    expect(await list()).toMatchObject({ skills: [(await get()).skill] });
    expect((await client.listTools()).tools.some(t => t.name === name)).toBe(false);
    install(home);
    expect((await client.readResource({ uri })).contents[0]).toMatchObject({ text: expect.stringContaining(graph.description) });
    rmSync(path);
    expect(await list()).toMatchObject({ skills: [] });
    await expect(get()).rejects.toMatchObject({ code: -32602 });
    await expect(client.readResource({ uri })).rejects.toMatchObject({ code: -32602 });
    writeFileSync(join(dir, "2026.workflow.json"), JSON.stringify(graph));
    const numeric = await client.request({ method: "resources/read", params: { uri: "skill://kumu/2026/SKILL.md", _meta } },
      cached.extend({ contents: z.array(z.object({ text: z.string() })) }));
    expect(Bun.YAML.parse(numeric.contents[0]!.text.split("---\n")[1]!)).toMatchObject({ name: "2026" });
  } finally {
    await client.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

async function session() {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-run-")), home = japaneseHome(cwd);
  const { client, call } = await connect(cwd, home);
  const runId = crypto.randomUUID();
  const start = (args = {}) => call("workflow_start", { name, runId, ...args });
  const status = () => call("workflow_status", { runId });
  const attempt = (step: string) => call("journal_write_status", { status: "started", runId, step });
  const finish = async (step: string, text = "Checked") => {
    await call("journal_write_status", { status: "done", runId, step, attempt: (await attempt(step)).attempt, text });
    return status();
  };
  async function close() { await client.close(); rmSync(cwd, { recursive: true, force: true }); }
  return { cwd, home, runId, call, start, status, attempt, finish, close };
}

test("レシピの一覧は本文を出さず、同名の個人用とプロジェクト用を選んで開ける", async () => {
  const { cwd, home, call, close } = await session();
  try {
    for (const root of [home, cwd]) {
      const dir = join(root, "recipes", "explain", "method");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "RECIPE.md"), `---\r\ndescription: 例: 境界\r\ntargets: [slides]\r\n---\r\n本文 ${root}`);
    }
    const id = "project/explain/method", root = ".";
    expect(await call("recipes_lint", {})).toEqual({ valid: 1 });
    const menu = await call("recipes_list", { root });
    expect(menu.items.map((item: { id: string }) => item.id)).toEqual([id, "user/explain/method"]);
    expect(menu.items[0].frontmatter.description).toBe("例: 境界");
    expect(JSON.stringify(menu)).not.toContain("本文");
    await expect(call("recipes_read", { id })).rejects.toThrow("Unknown recipe");
    const first = await call("recipes_read", { root, id });
    expect(first.body).toBe("本文 " + cwd);
    writeFileSync(first.path, "---\ndescription: '例: 境界'\ntargets: [slides]\n---\n更新");
    expect((await call("recipes_read", { root, id })).revision).not.toBe(first.revision);
    expect(await call("recipes_list", { root })).toEqual(menu);
    await expect(call("recipes_read", { root, id: "project/../explain/method" })).rejects.toThrow("Unknown recipe");
  } finally { await close(); }
}, 15000);

test("定義を実行せず検証し、下書きの開始やパスの逸脱を拒み、開始時の内容を保持する", async () => {
  const { home, call, start, status, close } = await session();
  try {
    await expect(start({ name: "../review" })).rejects.toThrow("without a path");
    await expect(start()).rejects.toThrow("review.workflow.json");
    expect((await call("workflow_schema", {})).properties.steps).toBeDefined();
    const path = install(home, { name, description: "Draft" });
    expect((await call("workflow_validate", { name })).steps).toEqual([]);
    await expect(start()).rejects.toThrow("draft");
    symlinkSync(path, join(home, "workflows/link.workflow.json"));
    await expect(start({ name: "link" })).rejects.toThrow("regular file");
    writeFileSync(path, '{"name":"a","name":"b"}');
    await expect(start()).rejects.toThrow("Duplicate key");
    install(home);
    await expect(start({ model: "opus" })).rejects.toThrow();
    await start();
    install(home, { ...graph, description: "Changed" });
    await expect(start()).rejects.toThrow("Conflicting");
    expect((await status()).graph.description).toBe(graph.description);
  } finally { await close(); }
});

test("同じ場所の独立した実行と、別クライアントからの再送を区別する", async () => {
  const { cwd, home, runId, call, start, close } = await session();
  const b = await connect(cwd, home);
  try {
    install(home);
    await expect(call("workflow_start", { name })).rejects.toThrow("runId");
    const [first, retry] = await Promise.all([start(), b.call("workflow_start", { name, runId: runId.toUpperCase() })]);
    expect(first.runId).toBe(retry.runId);
    expect(first.reused).not.toBe(retry.reused);
    const second = await b.call("workflow_start", { name, runId: crypto.randomUUID() });
    expect(second.runId).not.toBe(first.runId);
    expect((await call("journal_write_status", { runId, step: "draft", status: "started" })).step).toBe("draft");
    expect((await start()).ready).toEqual(["sources"]);
    expect((await start()).active).toEqual(["draft"]);
    const report = { runId, step: "draft", status: "done", attempt: 1, text: "Other" };
    expect((await b.call("journal_write_status", report)).next).toContain("check");
    await expect(call("journal_write_status", report)).rejects.toThrow("Stale");
    expect((await start({ runId: second.runId })).ready).toEqual(["draft", "sources"]);
    await expect(start({ directory: home })).rejects.toThrow("Conflicting");
    expect(await call("workflow_list", {})).toHaveLength(2);
    expect(await call("workflow_list", { directory: home })).toEqual([]);
  } finally { await b.client.close(); await close(); }
});

test("単一工程だけ ID を省略でき、開始、完了、差し戻しの引数を混同しない", async () => {
  const { home, runId, call, start, status, close } = await session();
  try {
    install(home);
    await start();
    const report = (args: object) => call("journal_write_status", { runId, ...args });
    await expect(report({ status: "started" })).rejects.toThrow("step ID");
    await expect(report({ status: "started", step: "draft", attempt: 1 })).rejects.toThrow("Omit attempt");
    await expect(report({ status: "started", step: "draft", revision: 0 })).rejects.toThrow("revision");
    expect((await status()).revision).toBe(0);
    install(home, { name, description: "One", steps: [{ id: "one", name: "Only step" }] });
    const single = await start({ runId: crypto.randomUUID() });
    const begin = { runId: single.runId, status: "started" };
    const first = await report(begin);
    expect(first).toMatchObject({ step: "one", position: 1 });
    const done = { runId: single.runId, status: "done", text: "Checked" };
    await expect(report(done)).rejects.toThrow("attempt");
    await expect(report({ ...done, attempt: first.attempt, revision: 1 })).rejects.toThrow("revision");
    expect((await report({ ...done, attempt: first.attempt })).position).toBe(2);
    await expect(report(begin)).rejects.toThrow("revision");
    const reopened = await report({ ...begin, revision: 2 });
    expect(reopened.attempt).not.toBe(first.attempt);
    expect(reopened.position).toBe(3);
  } finally { await close(); }
});

test("状態の説明を必須にし、受領証と引き継ぎから履歴や担当権を除く", async () => {
  const { home, runId, call, start, status, attempt, close } = await session();
  try {
    install(home);
    await start();
    await start();
    const step = "draft";
    const job = await call("journal_write_status", { status: "started", runId, step, text: "  In  progress " });
    const args = { runId, step, attempt: job.attempt };
    for (const status of ["done", "needs_input", "failed"]) {
      await expect(call("journal_write_status", { ...args, status })).rejects.toThrow("text");
      await expect(call("journal_write_status", { ...args, status, text: " \t\n　" })).rejects.toThrow("text");
    }
    const receipt = await call("journal_write_status", { status: "done", ...args, text: "  Saved\n draft.md " });
    expect(receipt).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/), position: 2, next: ["check", "sources"] });
    await expect(call("journal_write_status", { status: "done", ...args, text: "Again" })).rejects.toThrow("Stale");
    expect((await attempt("check")).dependencies).toEqual({ draft: "Saved draft.md" });
    expect(await status()).not.toHaveProperty("history");
    const { entries } = await call("journal_read", { runId });
    expect(entries).toHaveLength(4);
    expect(entries[0]).toMatchObject({ position: 0, kind: "plan", step: null, content: { name: graph.name, source: "workflow", version: 1 } });
    expect(entries[1].content).toEqual({ status: "started", text: "In progress" });
    expect(entries[2]).toMatchObject({ id: receipt.id, position: receipt.position, step, kind: "status", content: { status: "done", text: "Saved draft.md" } });
    expect(entries[3].content).toEqual({ status: "started", text: null });
    expect(job).not.toHaveProperty("claim");
    expect(JSON.stringify(entries)).not.toContain("claim");
  } finally { await close(); }
});

test("複数のメモは状態を変えず、UTF-8 の上限、工程絞り込み、ページの境界を守る", async () => {
  const { home, runId, call, start, status, close } = await session();
  try {
    install(home);
    await start();
    const write = (body: string, step?: string) => call("journal_write_note", { runId, body, step });
    const read = (args = {}) => call("journal_read", { runId, kind: "note", ...args });
    const before = await status(), body = "あ".repeat(1365) + "x";
    await expect(write(body + "x")).rejects.toThrow("4096");
    await expect(write("  ")).rejects.toThrow("nonempty");
    await expect(write("Hi", "missing")).rejects.toThrow("Unknown step");
    expect((await write(body)).position).toBe(1);
    const [one, two] = await Promise.all([write(" **A**\n\nB  ", "draft"), write("Again", "draft")]);
    expect([one.position, two.position].sort()).toEqual([2, 3]);
    expect(await status()).toEqual(before);
    const latest = await read({ limit: 2 });
    expect(latest.page).toEqual({ has_more: true, next_cursor: 2 });
    expect(latest.entries).toEqual((await read({ step: "draft" })).entries);
    expect(latest.entries.find((e: { id: string }) => e.id === one.id).content).toEqual({ body: "**A**\n\nB" });
    await write("New");
    const older = await read({ cursor: latest.page.next_cursor });
    expect(older.page.has_more).toBe(false);
    expect(older.entries).toHaveLength(1);
    expect(older.entries[0]).toMatchObject({ kind: "note", step: null, content: { body } });
    const other = await start({ runId: crypto.randomUUID() });
    expect((await read({ runId: other.runId })).entries).toEqual([]);
  } finally { await close(); }
});

test("回答まで後続を止め、回答を再開時に渡し、別の枝は進める", async () => {
  const { home, runId, call, start, attempt, status, finish, close } = await session();
  try {
    install(home);
    await start();
    const step = "draft", { attempt: token } = await attempt(step);
    expect((await status()).states.draft).not.toHaveProperty("claim");
    await expect(attempt(step)).rejects.toThrow("ready");
    const wait = { runId, step, attempt: token, status: "needs_input" };
    await expect(call("journal_write_status", wait)).rejects.toThrow("text");
    await call("journal_write_status", { ...wait, text: "Scope?" });
    const waiting = await status();
    expect(waiting.ready).toEqual(["sources"]);
    expect(waiting.attention).toEqual(["draft"]);
    expect((await call("workflow_list", {}))[0].attention).toEqual(["draft"]);
    await expect(attempt("check")).rejects.toThrow("ready");
    const other = await finish("sources");
    expect(other.status).toBe("needs_input");
    const answer = { runId, step, action: "answer", text: "Internal" };
    await expect(call("workflow_decide", { ...answer, revision: waiting.revision })).rejects.toThrow("Stale");
    await call("workflow_decide", { ...answer, revision: other.revision });
    await expect(call("journal_write_status", { ...wait, text: "Late" })).rejects.toThrow("Stale");
    expect(await call("journal_write_status", { runId, step: "draft", status: "started" })).toMatchObject({ step, text: "Internal" });
  } finally { await close(); }
});

test("差し戻しは完了した子孫の結果を失効し、独立した枝と履歴を保つ", async () => {
  const { home, call, runId, start, attempt, finish, status, close } = await session();
  try {
    install(home);
    await start();
    await finish("sources", "Independent");
    await finish("draft");
    await finish("check", "Old result");
    const review = await attempt("review");
    expect(review.dependencies).toEqual({ check: "Old result", sources: "Independent" });
    const reopen = (revision: number) => call("journal_write_status", { status: "started", runId, step: "draft", revision, text: "Revise" });
    await expect(reopen(review.revision)).rejects.toThrow("downstream");
    expect((await status()).states.check.text).toBe("Old result");
    await call("journal_write_status", { status: "done", runId, step: "review", attempt: review.attempt, text: "Accepted" });
    const done = await status();
    expect(await start()).toMatchObject({ reused: true, status: "completed" });
    await expect(reopen(review.revision)).rejects.toThrow("Stale");
    const revised = await reopen(done.revision);
    const run = await status();
    expect(run.states.draft.status).toBe("started");
    expect(run.states.sources.status).toBe("done");
    expect(run.states.review.status).toBe("waiting");
    expect(run.states.check).toEqual({ status: "waiting", visits: 1 });
    const history = await call("journal_read", { runId, step: "check", kind: "status" });
    expect(history.entries.at(-1).content).toEqual({ status: "done", text: "Old result" });
    await call("journal_write_status", { status: "done", runId, step: "draft", attempt: revised.attempt, text: "Revised" });
    await finish("check", "New result");
    expect((await attempt("review")).dependencies).toEqual({ check: "New result", sources: "Independent" });
    await expect(call("journal_write_status", { status: "done", runId, step: "review", attempt: review.attempt, text: "Late" })).rejects.toThrow("Stale");
  } finally { await close(); }
});

test("並行委任を合流し、失敗分だけを再委任する。別接続の報告を受け付け、古い結果を拒否する", async () => {
  const { cwd, home, runId, call, start, attempt, status, close } = await session();
  const other = await connect(cwd, home);
  try {
    install(home);
    await start();
    const tools = (await other.client.listTools()).tools;
    for (const name of ["journal_write_dispatch", "journal_write_dispatch_result"])
      expect(tools.find(tool => tool.name === name)?.description).toContain("4096 UTF-8 bytes");
    const step = "draft", job = await attempt(step);
    const scope = { runId, step, attempt: job.attempt };
    const assign = (name: string, task = name + ".md") => call("journal_write_dispatch", { ...scope, name, task });
    const report = (dispatchId: string, status = "done") =>
      call("journal_write_dispatch_result", { ...scope, dispatchId, status, text: "Checked" });
    const finish = () => call("journal_write_status", { ...scope, status: "done", text: "Merged" });
    const startedAt = (await status()).states.draft.startedAt;
    await expect(assign("a", "　")).rejects.toThrow();
    await expect(assign("a", "あ".repeat(1366))).rejects.toThrow();
    const [a, b] = await Promise.all([assign("a"), assign("b")]);
    await expect(assign("a")).rejects.toThrow("already used");
    const result = { ...scope, dispatchId: a.id, status: "done", text: "Checked" };
    await expect(other.call("journal_write_dispatch_result", { ...result, attempt: 2 })).rejects.toThrow("Stale");
    await expect(finish()).rejects.toThrow("dispatch");
    await report(b.id, "failed");
    await other.call("journal_write_dispatch_result", result);
    await expect(report(a.id)).rejects.toThrow("finished");
    await expect(finish()).rejects.toThrow("dispatch");
    const retry = await other.call("journal_write_dispatch", { ...scope, name: "b", task: "b.md" });
    await expect(report(b.id)).rejects.toThrow("finished");
    await report(retry.id);
    await expect(report(retry.id)).rejects.toThrow("finished");
    const state = (await status()).states.draft;
    expect(state.startedAt).toBe(startedAt);
    expect(state.dispatches.map((d: { dispatchId: string }) => d.dispatchId).sort()).toEqual([a.id, retry.id].sort());
    expect((await finish()).next).toContain("check");
    const results = await call("journal_read", { runId, step, kind: "dispatch_result" });
    expect(results.entries.map((e: { content: { status: string } }) => e.content.status)).toEqual(["failed", "done", "done"]);
    expect((await call("journal_read", { runId, kind: "dispatch" })).entries).toHaveLength(3);
    await expect(assign("late")).rejects.toThrow("Stale");
    await call("journal_write_status", { runId, step, status: "started", revision: (await status()).revision });
    expect((await status()).states.draft.dispatches).toBeUndefined();
    await expect(report(a.id)).rejects.toThrow("Stale");
    const pending = await call("journal_write_dispatch", { ...scope, attempt: 2, name: "c", task: "Check c" });
    await expect(call("journal_write_status", { ...scope, attempt: 2, status: "needs_input", text: "Why?" })).rejects.toThrow("dispatch");
    const released = await call("workflow_decide", { runId, step, revision: (await status()).revision, action: "release", text: "Stopped" });
    expect(released.states.draft.dispatches[0].status).toBe("cancelled");
    await attempt(step);
    await expect(call("journal_write_dispatch_result", { ...scope, attempt: 3, dispatchId: pending.id, status: "done", text: "Late" })).rejects.toThrow("finished");
  } finally { await other.client.close(); await close(); }
});

test("autonomous-deck は試作の修正と全体の再点検を工程内で記録できる", async () => {
  const { home, call, runId, start, status, close } = await session();
  try {
    install(home, await Bun.file(join(ROOT, "skills/kumu-flow-builder/examples/autonomous-deck.workflow.json")).json());
    let run = await start();
    for (const step of ["prepare", "outline", "samples", "write", "inspect", "review", "deliver", "record"]) {
      expect(run.ready).toEqual([step]);
      const { attempt } = await call("journal_write_status", { runId, step, status: "started" });
      if (step === "samples" || step === "review") {
        await call("journal_write_note", { runId, step, body: "Fix p4" });
        expect((await status()).active).toEqual([step]);
      }
      const result = await call("journal_write_status", { runId, step, attempt, status: "done", text: "Checked" });
      run = await status();
      expect(result.next).toEqual(run.ready);
      expect(run.states[step].visits).toBe(1);
    }
    expect(run.status).toBe("completed");
  } finally { await close(); }
});

test("失敗、再試行、担当解除、中止と再送を記録する", async () => {
  const { home, call, runId, start, attempt, status, close } = await session();
  try {
    install(home);
    await start();
    const step = "draft", text = "Stopped", first = await attempt(step);
    await call("journal_write_status", { runId, step, attempt: first.attempt, status: "failed", text });
    await call("workflow_decide", { runId, step, revision: (await status()).revision, action: "retry", text });
    const next = await attempt(step);
    await expect(call("workflow_cancel", { runId, revision: next.revision, text })).rejects.toThrow("worker");
    const released = await call("workflow_decide", { runId, step, revision: next.revision, action: "release", text });
    await call("workflow_cancel", { runId, revision: released.revision, text });
    expect(await start()).toMatchObject({ status: "cancelled", reused: true });
    await expect(attempt(step)).rejects.toThrow("Stale");
  } finally { await close(); }
});

test("定義側に回数指定がなくても差し戻しループを止める", async () => {
  const { home, call, runId, start, finish, status, close } = await session();
  try {
    install(home);
    await start();
    await finish("draft");
    const step = "check";
    const reviseDraft = async (revision: number) => {
      const { attempt } = await call("journal_write_status", { status: "started", runId, step: "draft", revision });
      await call("journal_write_status", { status: "done", runId, step: "draft", attempt, text: "Updated" });
    };
    let run = await finish(step);
    for (let i = 1; i < 10; i++) {
      const reopen = call("journal_write_status", { status: "started", runId, step, revision: run.revision, text: "Again" });
      await call("journal_write_status", { status: "done", runId, step, attempt: (await reopen).attempt, text: "Revised" });
      run = await status();
    }
    await reviseDraft(run.revision);
    run = await finish(step);
    const stopped = await call("journal_write_status", { status: "started", runId, step, revision: run.revision, text: "Again" });
    expect(stopped).toMatchObject({ status: "failed", text: expect.stringContaining("limit") });
    expect(stopped).not.toHaveProperty("attempt");
    expect((await status()).states.check).not.toHaveProperty("startedAt");
    await reviseDraft((await status()).revision);
    expect((await status()).states.check.status).toBe("failed");
    await call("workflow_decide", { runId, step, revision: (await status()).revision, action: "retry", text: "Resolved" });
    const retried = await finish(step);
    expect(retried.states.check).toMatchObject({ visits: 12, startedAt: expect.any(String) });
    expect(await call("journal_write_status", { status: "started", runId, step, revision: retried.revision })).toMatchObject({ attempt: 13 });
  } finally { await close(); }
});

test.skipIf(!existsSync(CHROME))("Live で前方参照を表示し、対象フォルダーでの回答と担当解除から再開する", async () => {
  const { cwd, home, runId, call, start, attempt, status, close } = await session();
  const live = await startLive(["live", "--no-open"], { cwd, home });
  const chrome = await openChrome(join(cwd, ".profile"));
  try {
    install(home);
    await start();
    const { attempt: token } = await attempt("draft");
    await call("journal_write_status", { runId, step: "draft", attempt: token, status: "needs_input", text: "Scope?" });
    const { revision } = await status();
    await call("journal_write_note", { runId, body: "Read me" });
    mkdirSync(join(cwd, "team"));
    const scoped = new URL("/api/workflows?dir=team", live.url);
    expect((await (await fetch(scoped)).json()).runs).toEqual([]);
    expect((await fetch(scoped, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId, step: "draft", action: "answer", revision, text: "Wrong" }) })).status).toBe(400);
    const another = await start({ runId: crypto.randomUUID() });
    await chrome.open(live.url);
    const link = await chrome.evaluate<string>('document.querySelector("a[href$=workflows]").href');
    const resize = (width: number) => chrome.send("Emulation.setDeviceMetricsOverride", { width, height: 640, deviceScaleFactor: 1, mobile: false });
    await resize(1280);
    await chrome.open(link);
    await chrome.until('document.querySelectorAll(".workflow-runs button").length === 2', "実行一覧が見えない");
    expect(await chrome.evaluate('document.querySelector(".workflow-runs").getBoundingClientRect().right <= document.querySelector("article").getBoundingClientRect().left')).toBe(true);
    expect(await chrome.evaluate('document.querySelector("header select, header button")')).toBeNull();
    await chrome.click(".workflow-runs button:first-of-type");
    await chrome.until(`document.querySelector('.workflow-runs [aria-current=true]').textContent.includes('${another.runId.slice(-8)}')`, "新しい実行が選択されない");
    await chrome.click(".workflow-runs button:last-of-type");
    await chrome.until('document.querySelector(".workflow-history")?.textContent.includes("Scope?")', "質問が見えない");
    await chrome.until('document.querySelector(".workflows li")?.textContent.includes("Read me")', "メモが見えない");
    expect(await chrome.evaluate('document.querySelector(".workflow-history time").textContent')).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(await chrome.evaluate('document.querySelector(".workflow-history time").title')).toMatch(/[0-9]{4}/);
    expect(await chrome.evaluate('document.querySelector(".workflow-graph g.needs_input .workflow-id")?.textContent')).toBe("下書き");
    expect(await chrome.evaluate('document.querySelectorAll(".workflow-graph g").length')).toBe(4);
    const summary = ".workflow-history li:first-child summary";
    expect(await chrome.evaluate('document.querySelector(".workflow-history details[open]")')).toBeNull();
    await chrome.click(summary);
    await chrome.until('document.querySelector(".workflow-history details[open] p")?.innerText === "Read me"', "メモを展開できない");
    await chrome.click(summary);
    expect(await chrome.evaluate('document.querySelector(".workflow-history details[open]")')).toBeNull();
    const bounds = () => chrome.evaluate(`(() => {
      const graph = document.querySelector(".workflow-graph");
      const { x, y, width, height } = graph.getBoundingClientRect();
      return [x, y, width, height, graph.scrollTop, graph.scrollLeft];
    })()`);
    await chrome.click(".workflow-map summary");
    await chrome.until('document.querySelector(".workflow-map details[open] p")?.textContent === "Verify a draft"', "図の上に実行の詳細が開かない");
    const unselected = () => chrome.until('!document.querySelector(".workflow-info, .workflow-graph [aria-pressed=true]") && document.querySelector(".workflow-history").clientHeight > 0', "未選択の履歴に戻れない");
    await unselected();
    expect(await chrome.evaluate('document.querySelector(".workflow-graph").clientHeight')).toBeGreaterThan(0);
    await chrome.click(".workflow-map summary");
    const pageOverflow = () => chrome.evaluate("document.documentElement.scrollHeight - document.documentElement.clientHeight");
    const before = await bounds();
    await chrome.click('g[data-step="check"]');
    await chrome.until('document.querySelector(".workflow-info section h2").textContent === "Check"', "選択が変わらない");
    expect(await pageOverflow()).toBe(0);
    expect(await bounds()).toEqual(before);
    expect(await chrome.evaluate('document.querySelector(".workflow-history").hidden')).toBe(true);
    await chrome.click(".workflow-close");
    await unselected();
    expect(await bounds()).toEqual(before);
    expect(await chrome.evaluate('document.querySelector("aside").getBoundingClientRect().left >= document.querySelector("article").getBoundingClientRect().right')).toBe(true);
    await resize(390);
    await chrome.until('document.querySelector("aside").getBoundingClientRect().width === 390', "狭い画面で履歴が読めない");
    await chrome.until('document.querySelector(".workflow-graph").getBoundingClientRect().width === 390', "グラフが見えない");
    await resize(1280);
    await chrome.click('g[data-step="draft"]');
    await chrome.evaluate('window.prompt = () => "Internal"; document.querySelector(".workflows section button").click()');
    await chrome.until('document.querySelector(".workflows li")?.textContent.includes("Internal")', "回答が見えない");
    const job = await attempt("draft");
    expect(job.text).toBe("Internal");
    await call("journal_write_note", { runId, step: "draft", body: "Page 3 saved" });
    const working = await status();
    expect(working.revision).toBe(job.revision);
    expect(working.states.draft).toMatchObject({ status: "started", startedAt: expect.any(String),
      updatedAt: expect.any(String), lastNote: { body: "Page 3 saved" } });
    await chrome.until('document.querySelector(".workflow-graph .started")', "作業中にならない");
    await chrome.click('g[data-step="draft"]');
    await chrome.until('document.querySelector(".workflow-info section").textContent.includes("Page 3 saved")', "メモが見えない");
    const scope = { runId, step: "draft", attempt: job.attempt };
    const task = await call("journal_write_dispatch", { ...scope, name: "表の点検", task: "Check totals" });
    await chrome.until('document.querySelector(".workflow-job.started")', "委任が見えない");
    expect(await chrome.evaluate('document.querySelector(".workflow-graph g.started text").textContent')).toMatch(/^作業中 · 委任 0 \/ 1 · \d+:\d+$/);
    expect(await chrome.evaluate('document.querySelector(".workflow-job .workflow-id").textContent')).toBe("表の点検");
    await chrome.click(".workflow-job rect");
    await chrome.until('document.querySelector(".workflow-info section h2").textContent === "表の点検"', "委任の詳細が開かない");
    expect(await pageOverflow()).toBe(0);
    expect(await chrome.evaluate('document.querySelector(".workflow-info section").textContent')).toContain("Check totals");
    expect(await chrome.evaluate('document.querySelector(".workflow-info section").textContent')).not.toContain("Page 3 saved");
    expect(await chrome.evaluate('document.querySelectorAll(".workflow-graph [aria-pressed=true]").length')).toBe(1);
    await call("journal_write_dispatch_result", { ...scope, dispatchId: task.id, status: "done", text: "Verified totals" });
    await chrome.until('document.querySelector(".workflow-info section").textContent.includes("Verified totals") && document.querySelector("aside").textContent.includes("Verified totals")', "委任結果が見えない");
    expect(await chrome.evaluate('document.querySelector(".workflow-graph g.started text").textContent')).toMatch(/^作業中 · 委任 1 \/ 1 · \d+:\d+$/);
    expect(await chrome.evaluate('document.querySelector(".workflow-job text").textContent')).toMatch(/^完了 · \d+:\d+$/);
    expect(await chrome.evaluate('document.querySelector(".workflow-job").getAttribute("aria-pressed")')).toBe("true");
    expect(await chrome.evaluate('document.querySelector(".workflow-info section button")')).toBeNull();
    await chrome.click(".workflow-close");
    await unselected();
    await chrome.click('g[data-step="draft"]');
    await chrome.until('document.querySelector(".workflow-info section h2").textContent === "下書き"', "親工程に戻れない");
    expect(await chrome.evaluate('document.querySelector(".workflow-info section").textContent')).not.toContain("Verified totals");
    expect(await chrome.evaluate('document.querySelector(".workflows section button").textContent')).toBe("着手可能に戻す");
    const revisionAfterDispatch = (await status()).revision;
    await chrome.evaluate('window.confirm = () => false; document.querySelector(".workflows section button").click()');
    expect((await status()).revision).toBe(revisionAfterDispatch);
    await chrome.evaluate('window.confirm = () => true; window.prompt = () => "Resume at page 4"; document.querySelector(".workflows section button").click()');
    await chrome.until('document.querySelector(".workflows li")?.textContent.includes("Resume at page 4")', "担当解除が反映されない");
    await expect(call("journal_write_status", { runId, step: "draft", attempt: job.attempt, status: "done", text: "Late" })).rejects.toThrow("Stale");
    const resumed = await attempt("draft");
    expect(resumed).toMatchObject({ text: "Resume at page 4", lastNote: { body: "Page 3 saved" } });
    await call("journal_write_status", { runId, step: "draft", attempt: resumed.attempt, status: "done", text: "Saved" });
    expect((await status()).states.draft).not.toHaveProperty("lastNote");
  } finally { await chrome.close(); await live.stop(); await close(); }
}, 45_000);

test("改善の記録から集計し、承認した差分だけを対象プロジェクトに反映する", async () => {
  const { call, cwd, runId, close } = await session();
  try {
    const root = ".", recipe = "project/method";
    const dir = join(cwd, "recipes", "method"), path = join(dir, "RECIPE.md");
    mkdirSync(dir, { recursive: true });
    const header = "---\r\ndescription: Trace one input\r\n---\r\n";
    writeFileSync(path, header + "Check limits.");
    const { revision } = await call("recipes_read", { root, id: recipe });
    const check = { recipe, revision, question: "At the limit?", use: "applied", reviewer: "independent", evidence: "Equality omitted." };
    const row = { root, runId, material: "slides", audience: "engineers", checks: [{ ...check,
      pages: [{ scope: "p1", result: "open" }, { scope: "p2", result: "corrected" }] }] };
    await expect(call("feedback_record", { ...row, root: "~/missing-" + runId })).rejects.toThrow("is not a directory");
    mkdirSync(join(cwd, "client "));
    expect(await call("recipes_lint", { root: "client " })).toEqual({ valid: 0 });
    await call("feedback_record", { ...row, metrics: { reviewRounds: 2 } });
    await expect(call("feedback_record", row)).rejects.toThrow("EEXIST");
    await expect(call("feedback_record", { ...row, checks: [...row.checks, ...row.checks] })).rejects.toThrow("Combine");
    const partial = crypto.randomUUID();
    await call("feedback_record", { ...row, runId: partial, checks: [{ ...check,
      pages: [{ scope: "p1", result: "open" }, { scope: "p2", result: "unchecked" }] }] });
    await call("feedback_record", { ...row, runId: crypto.randomUUID(), checks: [{ ...check, pages: null }] });
    await call("feedback_record", { ...row, runId: crypto.randomUUID(), checks: [{ ...check, pages: [{ scope: "p1", result: "clean" }] }] });
    const { id } = await call("feedback_note", { root, runId, source: "user", correction: "    Show equality.\n" });
    expect((await call("feedback_list", { root })).notes[0].correction).toBe("    Show equality.\n");
    expect(await call("feedback_stats", { root })).toMatchObject({ runs: 4, groups: [{
      fullyChecked: 2, partial: 1, unknown: 1, corrected: 1, correctionRate: 0.5,
      averages: { reviewRounds: { samples: 1, mean: 2 }, tokens: { samples: 0, mean: null } },
      openRuns: expect.arrayContaining([runId, partial]),
    }] });
    expect(await call("feedback_list", {})).toEqual({ observations: [], notes: [], proposals: [] });
    const proposal = { root, recipe, revision, intent: "Include boundary", sources: [runId, id],
      before: "Check limits.", after: "Check equality too.", rationale: "Two readings.", counterexample: "No limit.", test: "Age cutoff." };
    await expect(call("feedback_propose", { ...proposal, recipe: "user/method" })).rejects.toThrow("same feedback scope");
    const lock = join(cwd, ".kumu", "project-feedback", "proposals", ".deciding");
    writeFileSync(lock, "");
    await expect(call("feedback_propose", proposal)).rejects.toThrow("EEXIST");
    rmSync(lock);
    const pending = await call("feedback_propose", proposal);
    const decide = { root, id: pending.id, digest: pending.digest, decision: "apply", reason: "Reviewed example" };
    await expect(call("feedback_propose", proposal)).rejects.toThrow("existing proposal");
    const deferred = await call("feedback_decide", { ...decide, decision: "defer" });
    await expect(call("feedback_decide", decide)).rejects.toThrow("digest");
    expect(await Bun.file(path).text()).toBe(header + proposal.before);
    const invalid = Buffer.concat([Buffer.from(header + proposal.before), Buffer.from([0x93, 0xfa, 0x96, 0x7b])]);
    writeFileSync(path, invalid);
    await expect(call("feedback_decide", { ...decide, digest: deferred.digest })).rejects.toThrow("UTF-8");
    expect(await Bun.file(path).bytes()).toEqual(new Uint8Array(invalid));
    writeFileSync(path, header + proposal.before);
    await call("feedback_decide", { ...decide, digest: deferred.digest });
    expect(await Bun.file(path).text()).toBe(header + proposal.after);
    expect((await call("feedback_list", { root })).proposals[0].status).toBe("applied");
    const updated = { ...proposal, revision: (await call("recipes_read", { root, id: recipe })).revision,
      before: proposal.after, after: "Try another example.", intent: "Another example" };
    const stale = await call("feedback_propose", updated);
    for (const changed of [header + "Manual edit.", header + "Note: " + proposal.after, header.replace("Trace", "Follow") + proposal.after]) {
      writeFileSync(path, changed);
      await expect(call("feedback_decide", { ...decide, id: stale.id, digest: stale.digest })).rejects.toThrow("Recipe changed");
      expect(await Bun.file(path).text()).toBe(changed);
    }
  } finally { await close(); }
});

test("別の提案の反映後も、同じ根拠で残りの差分を再提案し新しい承認を求める", async () => {
  const { cwd, call, close } = await session();
  try {
    const root = ".", recipe = "project/method", runId = crypto.randomUUID();
    const dir = join(cwd, "recipes", "method"), path = join(dir, "RECIPE.md");
    mkdirSync(dir, { recursive: true });
    const header = "---\ndescription: Test\n---\n";
    writeFileSync(path, header + "first second third");
    const revision = async () => (await call("recipes_read", { root, id: recipe })).revision;
    const { id } = await call("feedback_note", { root, runId, source: "user", correction: "Capitalize" });
    const propose = async (word: string, sources = [id]) => call("feedback_propose", {
      root, recipe, revision: await revision(), sources, intent: word, before: word, after: word.toUpperCase(),
      rationale: "Make visible", counterexample: "Code", test: "Read it",
    });
    const decide = (p: { id: string; digest: string }, decision: string) =>
      call("feedback_decide", { root, id: p.id, digest: p.digest, decision, reason: "Reviewed" });
    const first = await propose("first"), second = await propose("second");
    const third = await decide(await propose("third"), "defer");
    await decide(first, "apply");
    await expect(decide(second, "apply")).rejects.toThrow("Recipe changed");
    const replacement = await propose("second");
    expect(replacement.digest).not.toBe(second.digest);
    await expect(decide({ ...replacement, digest: second.digest }, "apply")).rejects.toThrow("digest");
    await expect(propose("second")).rejects.toThrow("existing proposal");
    const broken = join(cwd, ".kumu", "project-feedback", "proposals", crypto.randomUUID() + ".md");
    for (const ref of [replacement.id, replacement.id.toUpperCase(), replacement.id.replace("-", "\\u002d")]) {
      writeFileSync(broken, "broken " + ref);
      await expect(decide(replacement, "apply")).rejects.toThrow("Invalid proposal frontmatter");
    }
    writeFileSync(broken, "broken unrelated proposal");
    await expect(call("feedback_list", { root })).rejects.toThrow("Invalid proposal frontmatter");
    await decide(replacement, "apply");
    rmSync(broken);
    expect(await Bun.file(path).text()).toBe(header + "FIRST SECOND third");
    const refreshed = await propose("third");
    await expect(decide(third, "reject")).rejects.toThrow("superseded");
    await decide(refreshed, "reject");
    writeFileSync(path, header + "FIRST SECOND third!");
    await expect(propose("third")).rejects.toThrow("new evidence");
    const note = await call("feedback_note", { root, runId, source: "user", correction: "Still unclear" });
    await propose("third", [id, note.id]);
    const history = (await call("feedback_list", { root })).proposals;
    expect(history.filter((p: { status: string }) => p.status === "superseded")).toHaveLength(2);
  } finally { await close(); }
});
