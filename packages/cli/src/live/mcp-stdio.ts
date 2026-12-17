import { AsyncLocalStorage } from "node:async_hooks";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { isJSONRPCRequest, isJSONRPCResultResponse, type JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { version } from "../../package.json";

const protocol = "2026-07-28";

// SDK 1.x は initialize まで。stdio の新しい要求だけに応答メタデータを付ける。
export class LiveStdioTransport extends StdioServerTransport {
  private readonly method = new AsyncLocalStorage<string>();

  override start() {
    const receive = this.onmessage!;
    this.onmessage = message => {
      if (!isJSONRPCRequest(message)) return receive(message);
      const meta = message.params?._meta;
      const requested = meta?.["io.modelcontextprotocol/protocolVersion"];
      const capabilities = meta?.["io.modelcontextprotocol/clientCapabilities"];
      if (requested === undefined && capabilities === undefined && message.method !== "server/discover")
        return receive(message);
      if (typeof requested !== "string" || !capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)
        || requested !== protocol) {
        const error = typeof requested === "string" && requested !== protocol
          ? { code: -32022, message: "Unsupported protocol version", data: { supported: [protocol, "2025-11-25"], requested } }
          : { code: -32602, message: "Required protocol metadata is missing or invalid" };
        void super.send({ jsonrpc: "2.0", id: message.id, error });
        return;
      }
      this.method.run(message.method, receive, message);
    };
    return super.start();
  }

  override send(message: JSONRPCMessage) {
    const method = this.method.getStore();
    if (method && isJSONRPCResultResponse(message)) {
      const result = message.result;
      result.resultType = "complete";
      result._meta = { ...result._meta, "io.modelcontextprotocol/serverInfo": { name: "kumu", version } };
      if (method === "server/discover" || method.endsWith("/list") || method === "skills/get" || method === "resources/read")
        Object.assign(result, { ttlMs: 0, cacheScope: "private" });
    }
    return super.send(message);
  }
}
