import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { KumuError } from "@kumu/core/errors";
import { parseArgs } from "../args.ts";
import { version } from "../../package.json";
import { liveMcp, liveTools } from "./mcp.ts";
import { LiveStdioTransport } from "./mcp-stdio.ts";
import { claudeConfigDir, connectHost } from "./relay.ts";
import { liveClient } from "./sessions.ts";

export async function stdioMcp(channel: boolean) {
  const argv = ["mcp", ...(channel ? ["--claude-channel"] : [])];
  const owner = liveClient({ cwd: process.cwd(), env: { ...process.env, CLAUDE_CONFIG_DIR: claudeConfigDir() } });
  const server = liveMcp(undefined, owner, channel);
  let connection: Promise<Client> | undefined;
  let connected = false;
  let closed = false;
  async function connect() {
    const socket = await connectHost(argv, parseArgs(argv), false);
    const client = new Client({ name: "kumu", version });
    client.fallbackNotificationHandler = message => server.server.notification(message);
    socket.once("close", () => { connection = undefined; connected = false; void client.close(); });
    client.onclose = () => socket.destroy();
    try {
      await client.connect(new StdioServerTransport(socket, socket));
      if (closed) throw new Error("MCP connection closed.");
      connected = true;
      return client;
    } catch (e) { socket.destroy(); throw e; }
  }
  for (const [name, tool] of Object.entries(liveTools(channel))) {
    if (channel && (name === "live_wait" || name === "live_ack")) continue;
    server.registerTool(name, tool, async (args, { _meta, signal }) => {
      if (!connected && name !== "live_open") {
        if (name === "live_list") return { content: [{ type: "text", text: "[]" }] };
        throw new KumuError("Open the file with live_open on this connection first.");
      }
      connection ??= connect().catch(e => { connection = undefined; throw e; });
      const client = await connection;
      return client.request({ method: "tools/call", params: { name, arguments: args, _meta } }, CallToolResultSchema, { signal });
    });
  }
  server.server.onclose = () => {
    closed = true;
    void connection?.then(client => client.close(), () => {});
  };
  process.stdin.once("end", () => void server.close());
  await server.connect(new LiveStdioTransport());
}
