import { documentSource } from "@kumu/docs-core/frontmatter";
import { expect, test } from "bun:test";
import { existsSync, realpathSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { proof, readLine } from "../src/live/relay.ts";
import { CHROME, openChrome, firstSession, japaneseHome, liveEvents, ROOT, startLive } from "./live-server.ts";

test("MCP は Live を起動せず、旧バージョンの Live が残ってもローカルツールを使える", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-mcp-standalone-")), home = japaneseHome(cwd);
  const state = join(home, "state/live.json");
  const token = "old-live-token";
  let connections = 0;
  let accepted: (() => void) | undefined, respond: (() => void) | undefined;
  const old = createServer(socket => {
    connections++;
    socket.once("data", nonce => {
      respond = () => socket.end("salt " + proof(token, "server:" + nonce.toString().trim() + "salt") + "\n");
      accepted?.();
    });
  });
  await new Promise<void>(resolve => old.listen(0, "127.0.0.1", resolve));
  try {
    for (const channel of [false, true]) {
      for (const stale of [false, true]) {
        mkdirSync(join(home, "state"), { recursive: true });
        const saved = JSON.stringify({ port: (old.address() as { port: number }).port, token, version: "0.9.1", pid: process.pid });
        if (stale) writeFileSync(state, saved);
        else rmSync(state, { force: true });
        const client = new Client({ name: "standalone-test", version: "1" });
        try {
          await client.connect(new StdioClientTransport({ command: process.execPath,
            args: [join(ROOT, "packages/cli/src/cli.ts"), "mcp", ...(channel ? ["--claude-channel"] : [])],
            cwd, env: { KUMU_HOME: home },
          }));
          expect((await client.listTools()).tools.some(t => t.name === "workflow_schema")).toBe(true);
          expect((await client.callTool({ name: "workflow_schema", arguments: {} })).isError).not.toBe(true);
          expect((await client.callTool({ name: "recipes_list", arguments: {} })).isError).not.toBe(true);
          const { resources } = await client.listResources();
          for (const name of ["kumu-core", "kumu-slides"]) {
            const uri = `skill://kumu/${name}/SKILL.md`;
            expect(resources.some(r => r.uri === uri)).toBe(true);
            expect((await client.readResource({ uri })).contents[0]).toHaveProperty("text");
          }
          expect((await client.callTool({ name: "live_list", arguments: {} })).content).toEqual([{ type: "text", text: "[]" }]);
          const closing = await client.callTool({ name: "live_close", arguments: { sessionId: crypto.randomUUID() } });
          expect(closing).toMatchObject({ isError: true });
          if (stale) {
            expect(readFileSync(state, "utf8")).toBe(saved);
            for (let attempt = 0; attempt < 2; attempt++) {
              const handshake = new Promise<void>(resolve => { accepted = resolve; });
              const opening = client.callTool({ name: "live_open", arguments: { file: "slide.html" } });
              await handshake;
              try {
                const listing = await client.callTool({ name: "live_list", arguments: {} }, undefined, { timeout: 1000 });
                expect(listing.content).toEqual([{ type: "text", text: "[]" }]);
                const closing = await client.callTool({ name: "live_close", arguments: { sessionId: crypto.randomUUID() } }, undefined, { timeout: 1000 });
                expect(closing).toMatchObject({ isError: true, content: [{ type: "text", text: expect.stringContaining("Open the file with live_open") }] });
              } finally { respond!(); }
              expect(await opening).toMatchObject({ isError: true, content: [{ type: "text", text: expect.stringContaining("Live is running kumu 0.9.1") }] });
              expect((await client.callTool({ name: "workflow_schema", arguments: {} })).isError).not.toBe(true);
            }
          } else expect(existsSync(state)).toBe(false);
        } finally { await client.close(); }
      }
    }
    expect(connections).toBe(4);
  } finally {
    await new Promise<void>(resolve => old.close(() => resolve()));
    rmSync(cwd, { recursive: true, force: true });
  }
}, 15_000);

test("Claude の会話 ID とツール結果を照合し、別の会話や曖昧な履歴を表示しない", async () => {
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), "kumu-history-"))), home = japaneseHome(cwd);
  const config = join(cwd, "config"), project = join(config, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(project, { recursive: true });
  const file = "page.json", toolId = "toolu_1";
  writeFileSync(join(cwd, file), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題" }));
  const host = await startLive(["live", "--no-open"], { cwd, home });
  const clients: Client[] = [];
  async function open(claudeSessionId?: string, profile = config) {
    const client = new Client({ name: "claude-code", version: "1" });
    clients.push(client);
    await client.connect(new StdioClientTransport({ command: process.execPath, cwd,
      args: [join(ROOT, "packages/cli/src/cli.ts"), "mcp", "--claude-channel"],
      env: { KUMU_HOME: home, CLAUDE_CONFIG_DIR: profile, CLAUDE_CODE_SESSION_ID: claudeSessionId ?? "" },
    }));
    const result = await client.callTool({ name: "live_open", arguments: { file }, _meta: { "claudecode/toolUseId": toolId } });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    const { url, sessionId } = JSON.parse((result.content as { text: string }[])[0]!.text);
    const { previewId } = await firstSession(url);
    const endpoint = new URL("/api" + new URL(url).pathname + "/history", url);
    expect((await fetch(endpoint)).status).toBe(404);
    return { sessionId, read: async () => (await (await fetch(endpoint, { headers: { "X-Kumu-Preview": previewId } })).json()).conversation };
  }
  function save(id: string, live: string, tool = toolId, folder = project, prompt = "以前の依頼") {
    const rows = [
      { role: "user", content: prompt },
      { role: "assistant", content: [{ type: "tool_use", id: tool, name: "mcp__kumu__live_open", input: { file } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content: [{ type: "text", text: JSON.stringify({ sessionId: live }) }] }] },
      { role: "user", content: '<channel source="kumu">\n{"prompt":"変更","requestId":"req"}\n</channel>' },
      { role: "assistant", content: [{ type: "thinking", thinking: "非表示" }, { type: "text", text: "完了" }] },
    ];
    let parentUuid: string | null = null;
    writeFileSync(join(folder, id + ".jsonl"), rows.map(message => {
      const uuid = crypto.randomUUID(), row = { parentUuid, uuid, sessionId: id, cwd, timestamp: new Date().toISOString(), type: message.role, message };
      parentUuid = uuid;
      return JSON.stringify(row);
    }).join("\n") + "\n");
  }
  try {
    const a = crypto.randomUUID(), b = crypto.randomUUID();
    const direct = await open(a), fallback = await open();
    expect(await direct.read()).toBeNull();
    save(b, direct.sessionId);
    save(a, direct.sessionId, "other");
    expect(await direct.read()).toBeNull();
    save(a, direct.sessionId);
    expect(await direct.read()).toEqual({ claudeSessionId: a, entries: [
      { role: "user", text: "以前の依頼", tools: [] }, { role: "assistant", text: "", tools: ["mcp__kumu__live_open"] },
      { role: "user", text: "変更", requestId: "req", tools: [] }, { role: "assistant", text: "完了", tools: [] },
    ] });
    const otherConfig = join(cwd, "other-profile"), otherProject = project.replace(config, otherConfig);
    mkdirSync(otherProject, { recursive: true });
    const other = await open(a, otherConfig);
    save(a, other.sessionId, toolId, otherProject, "別の依頼");
    const [first, second] = await Promise.all([direct.read(), other.read()]);
    expect(first.entries[0].text).toBe("以前の依頼");
    expect(second.entries[0].text).toBe("別の依頼");
    const size = 17 * 1024 * 1024;
    save(a, other.sessionId, toolId, otherProject, "x".repeat(size));
    const large = await other.read();
    expect(large?.entries[0].text.length).toBe(size);
    expect(large.entries.at(-1).text).toBe("完了");
    save(b, fallback.sessionId);
    const fork = crypto.randomUUID();
    save(fork, fallback.sessionId);
    expect(await fallback.read()).toBeNull();
    save(fork, "unrelated");
    expect((await fallback.read()).claudeSessionId).toBe(b);
  } finally {
    await Promise.allSettled(clients.map(client => client.close()));
    await host.stop();
    const state = join(home, "state/live.json");
    if (existsSync(state)) process.kill(JSON.parse(readFileSync(state, "utf8")).pid);
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);

test("Channels は接続と原稿ごとに通知を分け、同じ指示を一度だけ送る", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-channel-")), home = japaneseHome(cwd);
  const clients = [new Client({ name: "a", version: "1" }), new Client({ name: "b", version: "1" })] as const;
  const event = z.object({ method: z.literal("notifications/claude/channel"), params: z.object({
    content: z.string(), meta: z.object({ session_id: z.string(), request_id: z.string() }),
  }) });
  const received: z.infer<typeof event>["params"][][] = [[], []];
  const open = async (client: Client, file: string) => {
    const data = await client.callTool({ name: "live_open", arguments: { file } });
    const text = (data.content as { text: string }[])[0]!.text;
    expect(data.isError, text).not.toBe(true);
    return JSON.parse(text) as { url: string; sessionId: string; reused: boolean };
  };
  let pid: number | undefined;
  try {
    writeFileSync(join(cwd, "board.json"), JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "図", nodes: [{ id: "a", type: "card", title: "案" }] }));
    writeFileSync(join(cwd, "page.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題" }));
    writeFileSync(join(cwd, "doc.md"), documentSource({ apiVersion: "docs/v1", kind: "document", name: "Doc" }, "# Body\n\nTest."));
    for (const [index, client] of clients.entries()) {
      client.setNotificationHandler(event, message => { received[index]!.push(message.params); });
      await client.connect(new StdioClientTransport({
        command: process.execPath, args: [join(ROOT, "packages/cli/src/cli.ts"), "mcp", "--claude-channel"], cwd, env: { KUMU_HOME: home },
      }));
      expect(client.getServerCapabilities()?.experimental?.["claude/channel"]).toEqual({});
      expect((await client.listTools()).tools.some(t => t.name === "live_wait" || t.name === "live_ack")).toBe(false);
    }
    const [a, b] = clients;
    const board = await open(a, "board.json"), other = await open(b, "board.json");
    pid = JSON.parse(readFileSync(join(home, "state/live.json"), "utf8")).pid;
    expect(other.url).not.toBe(board.url);
    expect(await open(a, "board.json")).toMatchObject({ reused: true, url: board.url });
    const slide = await open(a, "page.json"), doc = await open(b, "doc.md");
    for (const [index, preview] of [board, slide, doc, other].entries()) {
      const session = await firstSession(preview.url);
      expect(session.mode).toBe("channel");
      const url = new URL(preview.url), requestId = crypto.randomUUID();
      const send = (id: string, path = "chat") => fetch(url.origin + "/api" + url.pathname + "/" + path, {
        method: "POST", headers: { "content-type": "application/json", "X-Kumu-Preview": id, origin: url.origin },
        body: JSON.stringify({ requestId, prompt: "修正" + index, page: 1, ids: ["a"], revision: session.revision ?? session.input.revision }),
      });
      expect((await send("wrong")).status).toBe(409);
      expect((await send(session.previewId, "models")).status).toBe(404);
      const responses = await Promise.all([send(session.previewId), send(session.previewId)]);
      expect(responses.map(r => r.status).sort(), await responses[0]!.text()).toEqual([200, 409]);
      const target = received[index < 2 ? 0 : 1]!;
      for (let n = 0; n < 100 && target.length <= index % 2; n++) await Bun.sleep(10);
      const message = target[index % 2]!;
      expect(message.meta).toEqual({ session_id: preview.sessionId, request_id: requestId });
      expect(JSON.parse(message.content)).toMatchObject({ file: session.file, prompt: "修正" + index, selection: session.kind === "canvas" ? { ids: ["a"] } : { page: 1 } });
    }
    expect(received.map(messages => messages.length)).toEqual([2, 2]);
    await a.close();
    for (let i = 0; i < 100 && (await fetch(board.url)).ok; i++) await Bun.sleep(10);
    expect((await fetch(board.url)).status).toBe(404);
    expect((await fetch(other.url)).ok).toBe(true);
  } finally {
    await Promise.allSettled(clients.map(client => client.close()));
    if (pid) process.kill(pid);
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);

test.skipIf(!existsSync(CHROME))("Live のチャット欄から画像付きの指示を送信し、プレビュー終了で添付を消す", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-channel-web-")), home = japaneseHome(cwd);
  const client = new Client({ name: "test", version: "1" });
  const chrome = await openChrome(join(cwd, "profile"));
  const received: string[] = [];
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=";
  let pid: number | undefined;
  try {
    writeFileSync(join(cwd, "slide.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題" }));
    client.setNotificationHandler(z.object({ method: z.literal("notifications/claude/channel"), params: z.object({ content: z.string() }) }),
      ({ params }) => { received.push(params.content); });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [join(ROOT, "packages/cli/src/cli.ts"), "mcp", "--claude-channel"], cwd, env: { KUMU_HOME: home },
    }));
    const opened = await client.callTool({ name: "live_open", arguments: { file: "slide.json" } });
    const { url, sessionId } = JSON.parse((opened.content as { text: string }[])[0]!.text);
    pid = JSON.parse(readFileSync(join(home, "state/live.json"), "utf8")).pid;
    await chrome.open(url);
    await chrome.until('!!document.querySelector(".live-chat-toggle")', "チャットがない");
    await chrome.click(".live-chat-toggle");
    await chrome.until('document.querySelector(".live-chat textarea")?.checkVisibility()', "入力欄がない");
    expect(await chrome.evaluate('!!document.querySelector(".live-model-toggle")')).toBe(false);
    await chrome.click("textarea");
    await chrome.send("Input.insertText", { text: "見出しを短く" });
    await chrome.evaluate(`const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob("${png}"), c => c.charCodeAt(0))], "test.png", { type: "image/png" }));
      document.querySelector("textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));`);
    await chrome.until('!!document.querySelector(".live-images img")', "画像を添付できない");
    await chrome.key("Enter");
    await chrome.until('document.querySelector("[role=log]")?.innerText.includes("MCP に送信")', "送信結果が表示されない");
    expect(received).toHaveLength(1);
    const message = JSON.parse(received[0]!);
    expect(message).toMatchObject({ prompt: "見出しを短く", selection: { page: 1 } });
    expect(readFileSync(message.images[0], "base64")).toBe(png);
    await client.callTool({ name: "live_close", arguments: { sessionId } });
    expect(existsSync(message.images[0])).toBe(false);
  } finally {
    await chrome.close();
    await client.close();
    if (pid) process.kill(pid);
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);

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
    expect(existsSync(state)).toBe(false);
    const [first, second] = await Promise.all([a!, b!].map(c => call(c, "live_open", { file: "a.json" })));
    const info = JSON.parse(readFileSync(state, "utf8"));
    pid = info.pid;
    if (process.platform !== "win32") expect(statSync(state).mode & 0o777).toBe(0o600);
    expect((await fetch(info.url, { method: "POST" })).status).toBe(403);
    const transport = new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { authorization: "Bearer " + info.token } } });
    await http!.connect(transport);
    expect((await http!.listTools()).tools.map(t => t.name)).toContain("live_open");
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
    writeFileSync(join(deck, "doc.md"), documentSource({ apiVersion: "docs/v1", kind: "document", name: "Doc", cover: { lines: ["Title"] } }, "# Heading\n\nBody."));
    const doc = await call(nested!, "live_open", { file: "deck/doc.md" });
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
  writeFileSync(join(cwd, "doc.md"), "{");
  const save = (text: string) => writeFileSync(join(cwd, "doc.md"), documentSource({ apiVersion: "docs/v1", kind: "document", name: "Doc", title: "Title" }, text));
  const docs = await startLive([bin, "live", "doc.md", "--no-open"], { cwd, home, binary: process.execPath });
  try {
    const events = await liveEvents(docs.url);
    try {
      expect((await events.next("session")).error).not.toBe("");
      save("表: initial-caption\n\nParagraph.");
      expect((await events.next("session", s => !s.error)).kind).toBe("docs");
    } finally { await events.close(); }
    const cli = await startLive(["live", "doc.md", "--no-open"], { cwd, home });
    try {
      expect(cli.url).toBe(docs.url);
      for (const process of [docs, cli]) expect(process.stderr).toMatch(/Warning: .*initial-caption/);
      save("表: updated-caption\n\nParagraph.");
      for (const process of [docs, cli]) {
        for (let i = 0; i < 200 && !process.stderr.includes("updated-caption"); i++) await Bun.sleep(20);
        expect(process.stderr).toMatch(/Warning: .*updated-caption/);
      }
    } finally { await cli.stop(); }
    for (const args of [[], ["doc.md", "--feedback"]]) {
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
