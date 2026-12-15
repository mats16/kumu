import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { serve } from "@hono/node-server";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createLocalApp } from "./server/app.ts";
import { liveClient, sessions } from "./sessions.ts";
import { proof, readLine, type Hello } from "./relay.ts";
import { liveMcp } from "./mcp.ts";

export async function host(token: string, requestedPort = "0") {
  const cwd = process.cwd();
  const idleMs = 60_000;
  let idle = setTimeout(() => process.exit(0), idleMs);
  let connections = 0, started = false;
  function retain() {
    clearTimeout(idle);
    connections++;
    return () => {
      if (--connections) return;
      // 初回起動が失敗しただけなら、別ポートでのやり直しを妨げない。
      if (!started) process.exit(0);
      idle = setTimeout(() => process.exit(0), idleMs);
    };
  }
  let port: number;
  const app = createLocalApp(() => port, () => { for (const s of live.list()) s.refreshLocal(); });
  const http = new Map<string, { transport: WebStandardStreamableHTTPServerTransport; touch(): void }>();
  app.all("/mcp", async c => {
    if (c.req.header("origin") || c.req.header("authorization") !== "Bearer " + token) return c.body(null, 403);
    const id = c.req.header("mcp-session-id");
    if (id) {
      const session = http.get(id);
      if (!session) return c.body(null, 404);
      session.touch();
      return session.transport.handleRequest(c.req.raw);
    }
    if (c.req.method !== "POST") return c.body(null, 400);
    const client = liveClient({ cwd, env: process.env });
    const server = liveMcp(live, client), release = retain();
    let timer: ReturnType<typeof setTimeout>;
    const touch = () => { clearTimeout(timer); timer = setTimeout(() => void server.close(), 300_000); };
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID, enableJsonResponse: true,
      onsessioninitialized(id) { started = true; http.set(id, { transport, touch }); },
    });
    server.server.onclose = () => {
      clearTimeout(timer);
      if (transport.sessionId) http.delete(transport.sessionId);
      live.disconnect(client);
      release();
    };
    touch();
    await server.connect(transport);
    try { return await transport.handleRequest(c.req.raw); }
    finally { if (!transport.sessionId) await server.close(); }
  });
  port = await new Promise<number>((done, fail) => {
    const server = serve({ hostname: "127.0.0.1", port: +requestedPort, overrideGlobalObjects: false,
      fetch(req, env) {
        const path = new URL(req.url).pathname;
        return path === "/mcp" || path === "/api/settings" || path.startsWith("/assets/") ? app.fetch(req, env) : live.route(req, env);
      },
    }, info => done(info.port));
    server.on("error", fail);
  });
  const live = sessions(port);
  async function accept(socket: Socket) {
    // 別の起動が失敗しても、認証途中の中継がいる間は終了しない。
    const release = retain();
    const deadline = setTimeout(() => socket.destroy(), 5000);
    socket.once("close", () => { clearTimeout(deadline); release(); });
    const nonce = await readLine(socket);
    const salt = randomBytes(32).toString("hex");
    socket.write(salt + " " + proof(token, "server:" + nonce + salt) + "\n");
    const hello: Hello = JSON.parse(await readLine(socket));
    if (hello.proof !== proof(token, "client:" + salt)) return socket.destroy();
    clearTimeout(deadline);
    const mcp = hello.argv[0] === "mcp";
    const client = liveClient(hello, mcp ? undefined : notice => socket.write(JSON.stringify(notice) + "\n"));
    socket.once("close", () => live.disconnect(client));
    if (mcp) {
      const server = liveMcp(live, client, hello.argv[1] === "--claude-channel");
      socket.once("close", () => void server.close());
      await server.connect(new StdioServerTransport(socket, socket));
      started = true;
      socket.write("ok\n");
    } else {
      try { await live.open(client, hello.argv, hello.docs); started = true; }
      catch (e) { socket.end(JSON.stringify({ error: (e as Error).message }) + "\n"); }
    }
  }
  const relay = createServer(socket => {
    socket.on("error", () => socket.destroy());
    accept(socket).catch(() => socket.destroy());
  });
  await new Promise<void>((done, fail) => { relay.on("error", fail); relay.listen(0, "127.0.0.1", done); });
  return { port: (relay.address() as { port: number }).port, url: `http://127.0.0.1:${port}/mcp` };
}
