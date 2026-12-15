import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { proof, readLine } from "../src/live/relay.ts";
import { firstSession, japaneseHome, liveEvents, ROOT, startLive } from "./live-server.ts";

test("同時起動した MCP と CLI が一つの Live を共有し、別原稿の指示と接続の寿命を分ける", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-mcp-")), home = japaneseHome(cwd);
  const clients = Array.from({ length: 4 }, () => new Client({ name: "test", version: "1" }));
  const [a, b, http, nested] = clients;
  const state = join(home, "state/live.json");
  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]!.text;
    if (res.isError) throw new Error(text);
    return JSON.parse(text);
  };
  for (const file of ["a.json", "b.json"]) writeFileSync(join(cwd, file), JSON.stringify({
    apiVersion: "canvas/v1", kind: "canvas", name: file, layout: "mindmap", nodes: [{ id: "a", type: "card", title: file }], edges: [],
  }));
  let pid: number | undefined;
  try {
    await Promise.all([a!, b!].map(client => client.connect(new StdioClientTransport({
      command: process.execPath, args: [join(ROOT, "packages/cli/src/cli.ts"), "mcp"], cwd, env: { KUMU_HOME: home },
    }))));
    const info = JSON.parse(readFileSync(state, "utf8"));
    pid = info.pid;
    if (process.platform !== "win32") expect(statSync(state).mode & 0o777).toBe(0o600);
    expect((await fetch(info.url, { method: "POST" })).status).toBe(403);
    const transport = new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { authorization: "Bearer " + info.token } } });
    await http!.connect(transport);
    expect((await http!.listTools()).tools.map(t => t.name)).toContain("live_open");
    const [first, second] = await Promise.all([a!, b!].map(c => call(c, "live_open", { file: "a.json" })));
    expect(first.sessionId).toBe(second.sessionId);
    expect(first.reused).not.toBe(second.reused);
    const other = await call(http!, "live_open", { file: join(cwd, "b.json") });
    expect(new URL(first.url).origin).toBe(new URL(other.url).origin);
    expect(other.url).not.toBe(first.url);
    expect((await firstSession(other.url)).file).toEndWith("b.json");
    const cli = await startLive(["--no-open", "live", "a.json", "--feedback"], { cwd, home });
    try { expect((await cli.waitLines(1))[0].url).toBe(first.url); } finally { await cli.stop(); }
    const waiting = call(a!, "live_wait", { sessionId: first.sessionId }).catch(e => e.message);
    await call(a!, "live_close", { sessionId: first.sessionId });
    expect(await waiting).toContain("detached");
    await a!.close();
    const session = await firstSession(first.url);
    expect(session.file).toEndWith("a.json");
    const api = new URL("/api" + new URL(first.url).pathname + "/feedback", first.url);
    const sent = await fetch(api, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "修正", ids: ["a"], revision: session.input.revision }) });
    if (!sent.ok) throw new Error(await sent.text());
    const target = { sessionId: second.sessionId };
    const feedback = await call(b!, "live_wait", target);
    expect(feedback.prompt).toBe("修正");
    await expect(call(b!, "live_close", target)).rejects.toThrow("live_ack");
    await call(b!, "live_ack", { ...target, id: feedback.id });
    await call(b!, "live_close", target);
    expect(await call(b!, "live_list")).toEqual([]);
    expect((await fetch(first.url)).status).toBe(404);
    expect((await (await fetch(api)).json()).error).toContain("Run kumu live again");
    expect((await fetch(other.url)).ok).toBe(true);
    const project = join(cwd, "#42"), deck = join(project, "deck");
    mkdirSync(join(deck, "assets"), { recursive: true });
    writeFileSync(join(deck, "assets/logo.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=", "base64"));
    await nested!.connect(new StdioClientTransport({
      command: process.execPath, args: [join(ROOT, "packages/cli/src/cli.ts"), "mcp"], cwd: project,
      env: { KUMU_HOME: home, KUMU_ASSETS: "assets", KUMU_DOCS_LOGO: "assets/logo.png" },
    }));
    writeFileSync(join(deck, "doc.json"), JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "Doc", cover: { lines: ["Title"] }, body: ["body.md"] }));
    writeFileSync(join(deck, "body.md"), "# Heading\n\nBody.");
    const doc = await call(nested!, "live_open", { file: "deck/doc.json" });
    expect(await firstSession(doc.url)).toMatchObject({ kind: "docs", error: "" });
    writeFileSync(join(deck, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "Deck", pages: ["p.json", "image.json"] }));
    writeFileSync(join(deck, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "Slide",
      body: [{ type: "row", items: [{ type: "card", title: "A", text: "One" }, { type: "card", title: "B", text: "Two" }] }] }));
    writeFileSync(join(deck, "image.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "Image",
      body: [{ type: "image", src: "asset:logo.png", h: 1 }] }));
    const slides = await call(nested!, "live_open", { file: "deck/deck.json" });
    expect((await firstSession(slides.url)).error).toBe("");
    const proposal = await call(nested!, "live_propose", { sessionId: slides.sessionId, target: "deck/p.json#/body/0" });
    expect(proposal.url).toBe(slides.url + "#p1");
    writeFileSync(join(home, "config.json"), JSON.stringify({ display_language: "fr" }));
    await expect(call(nested!, "live_open", { file: "deck/deck.json" })).rejects.toThrow("display_language");
    writeFileSync(join(home, "config.json"), "{}");
    expect((await call(nested!, "live_open", { file: "deck/deck.json" })).reused).toBe(true);
    await transport.terminateSession();
    expect((await fetch(other.url)).status).toBe(404);
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    if (pid) process.kill(pid);
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);

test("初回の描画中に切断したら仮の URL を公開せず、遅れて届いた監視を破棄する", async () => {
  const { liveClient, sessions } = await import("../src/live/sessions.ts");
  const { liveMcp } = await import("../src/live/mcp.ts");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const { Hono } = await import("hono");
  const cwd = mkdtempSync(join(tmpdir(), "kumu-mcp-ready-")), live = sessions(1);
  const owner = liveClient({ cwd, env: {} }), server = liveMcp(live, owner);
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(a), server.connect(b)]);
    writeFileSync(join(cwd, "canvas.json"), JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "図", nodes: [] }));
    const opening = live.open(owner, ["live", "canvas.json", "--feedback"]);
    const { router } = live.list()[0]!;
    const listing = client.callTool({ name: "live_list" });
    live.disconnect(owner);
    await expect(opening).rejects.toThrow("Live closed");
    expect((await listing).content).toEqual([{ type: "text", text: "[]" }]);
    let disposed = false;
    expect(() => router.mount("canvas", new Hono(), () => false, () => { disposed = true; }, undefined)).toThrow("Live closed");
    expect(disposed).toBe(true);
  } finally {
    await client.close();
    await server.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("kumu-docs live が先に起動しても kumu live と原稿を共有し、文書専用の引数を検査する", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-docs-mcp-")), home = japaneseHome(cwd);
  const bin = join(ROOT, "packages/cli/src/docs-bin.ts");
  writeFileSync(join(cwd, "doc.json"), "{");
  writeFileSync(join(cwd, "body.md"), "表: initial-caption\n\nParagraph.");
  const docs = await startLive([bin, "live", "doc.json", "--no-open"], { cwd, home, binary: process.execPath });
  try {
    const events = await liveEvents(docs.url);
    try {
      expect((await events.next("session")).error).not.toBe("");
      writeFileSync(join(cwd, "doc.json"), JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "Doc", title: "Title", body: ["body.md"] }));
      expect((await events.next("session", s => !s.error)).kind).toBe("docs");
    } finally { await events.close(); }
    const cli = await startLive(["live", "doc.json", "--no-open"], { cwd, home });
    try {
      expect(cli.url).toBe(docs.url);
      for (const process of [docs, cli]) expect(process.stderr).toMatch(/Warning: .*initial-caption/);
      writeFileSync(join(cwd, "body.md"), "表: updated-caption\n\nParagraph.");
      for (const process of [docs, cli]) {
        for (let i = 0; i < 200 && !process.stderr.includes("updated-caption"); i++) await Bun.sleep(20);
        expect(process.stderr).toMatch(/Warning: .*updated-caption/);
      }
    } finally { await cli.stop(); }
    for (const args of [[], ["doc.json", "--feedback"]]) {
      const result = Bun.spawnSync([process.execPath, bin, "live", ...args, "--no-open"], { cwd, env: { ...process.env, KUMU_HOME: home }, timeout: 5000 });
      expect(result.exitCode).toBe(2);
    }
  } finally {
    await docs.stop();
    process.kill(JSON.parse(readFileSync(join(home, "state/live.json"), "utf8")).pid);
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);

test("初回の引数エラー直後は別ポートで再試行でき、接続中のエラーは共有ホストを止めない", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-retry-")), home = japaneseHome(cwd);
  const invalid = () => Bun.spawnSync([process.execPath, join(ROOT, "packages/cli/src/cli.ts"), "live", "--out", "tmp", "--no-open"],
    { cwd, env: { ...process.env, KUMU_HOME: home }, timeout: 5000 });
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve));
  const port = String((probe.address() as { port: number }).port);
  try {
    expect(invalid().stderr.toString()).toContain("live does not accept --out");
    await new Promise<void>(resolve => probe.close(() => resolve()));
    const cli = await startLive(["live", "--port", port, "--no-open"], { cwd, home });
    try {
      expect(new URL(cli.url).port).toBe(port);
      expect(invalid().exitCode).toBe(2);
      expect((await fetch(cli.url)).ok).toBe(true);
    } finally { await cli.stop(); }
  } finally {
    if (probe.listening) probe.close();
    const state = join(home, "state/live.json");
    if (Bun.file(state).size) process.kill(JSON.parse(readFileSync(state, "utf8")).pid);
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);

test("初回の起動失敗と重なっても認証途中の中継が同じホストに接続できる", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-handshake-")), home = japaneseHome(cwd);
  const env = { ...process.env, KUMU_HOME: home }, cli = join(ROOT, "packages/cli/src/cli.ts");
  mkdirSync(join(home, "state"), { recursive: true });
  const host = Bun.spawn([process.execPath, cli, "--live-host", "0"], { cwd, env });
  try {
    const state = join(home, "state/live.json");
    for (let i = 0; i < 500 && !Bun.file(state).size; i++) await Bun.sleep(10);
    const { port, token } = JSON.parse(readFileSync(state, "utf8"));
    const socket = connect(port, "127.0.0.1");
    try {
      socket.write("test\n");
      const [salt] = (await readLine(socket)).split(" ");
      const invalid = Bun.spawnSync([process.execPath, cli, "live", "--out", "tmp", "--no-open"], { cwd, env, timeout: 5000 });
      expect(invalid.stderr.toString()).toContain("live does not accept --out");
      const ready = readLine(socket);
      socket.write(JSON.stringify({ argv: ["mcp"], cwd, env: {}, proof: proof(token, "client:" + salt) }) + "\n");
      expect(await ready).toBe("ok");
    } finally { socket.destroy(); }
  } finally {
    host.kill();
    await host.exited;
    rmSync(cwd, { recursive: true, force: true });
  }
}, 15_000);
