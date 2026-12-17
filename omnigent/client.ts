// Omnigent の簡易 API クライアント。workflow: YAML で持つ保存 workflow を POST /v1/workflows の JSON にし、--server を付けると同名を更新（無ければ作成）する。
//   bun omnigent/client.ts workflow omnigent/workflow/kumu-slides-workflow.yaml                    # JSON を標準出力へ
//   OMNIGENT_TOKEN=… bun omnigent/client.ts workflow omnigent/workflow/kumu-slides-workflow.yaml --server https://<omnigent>
import { readFileSync } from "node:fs";

import { parseGraph, type Graph } from "../packages/cli/src/workflow/definition.ts";

export type WorkflowBody = Graph;

export function toWorkflowBody(yaml: string): WorkflowBody {
  try {
    return parseGraph(Bun.YAML.parse(yaml));
  } catch (error) {
    throw new Error("workflow: " + (error as Error).message);
  }
}

/** 名前で探して PATCH、無ければ POST。Omnigent の名前は持ち主ごとに一意。 */
export async function upsert(server: string, token: string, body: WorkflowBody): Promise<unknown> {
  const base = new URL(server);
  base.pathname = `${base.pathname.replace(/\/+$/, "")}/`;
  base.search = "";
  base.hash = "";
  const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };
  const call = async (method: string, path: string, json?: unknown) => {
    const r = await fetch(new URL(path.replace(/^\//, ""), base), { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.json();
  };
  const found = (await call("GET", `/v1/workflows?name=${encodeURIComponent(body.name)}`)) as { data: { id: string }[] };
  const id = found.data[0]?.id;
  return id
    ? call("PATCH", `/v1/workflows/${id}`, { description: body.description, steps: body.steps })
    : call("POST", "/v1/workflows", body);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const [command, file, flag, server] = args;
  if (command !== "workflow" || !file || (args.length !== 2 && args.length !== 4) || (args.length === 4 && (flag !== "--server" || !server))) {
    console.error("Usage: bun omnigent/client.ts workflow <workflow.yaml> [--server <Omnigent URL>]");
    process.exit(2);
  }
  const body = toWorkflowBody(readFileSync(file, "utf8"));
  if (!server) console.log(JSON.stringify(body, null, 2));
  else {
    const token = process.env.OMNIGENT_TOKEN;
    if (!token) {
      console.error("OMNIGENT_TOKEN に Omnigent のアクセストークンを入れる（Databricks Apps なら `databricks auth token -p <profile>` の access_token）");
      process.exit(2);
    }
    const saved = (await upsert(server, token, body)) as { id: string; name: string };
    console.log(`${saved.name}（${saved.id}）を保存した`);
  }
}
