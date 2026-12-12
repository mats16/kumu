// Omnigent の簡易 API クライアント。workflow: YAML で持つ保存 workflow を POST /v1/workflows の JSON にし、--server を付けると同名を更新（無ければ作成）する。
//   bun omnigent/client.ts workflow omnigent/workflow/kumu-slides-workflow.yaml                    # JSON を標準出力へ
//   OMNIGENT_TOKEN=… bun omnigent/client.ts workflow omnigent/workflow/kumu-slides-workflow.yaml --server https://<omnigent>
import { readFileSync } from "node:fs";

type Step = { id: string; name: string; goal?: string | null; depends_on?: string[] };
export type WorkflowBody = { name: string; description: string; steps: Step[] };

const STEP_KEYS = new Set(["id", "name", "goal", "depends_on"]);
const WORKFLOW_KEYS = new Set(["name", "description", "steps"]);
const STEP_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const WHITESPACE = /[\u0009-\u000d\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/gu;
const strip = (text: string) => text.replace(new RegExp(`^${WHITESPACE.source}|${WHITESPACE.source}$`, "gu"), "");
const line = (text: string) => strip(text.replace(WHITESPACE, " "));

/** サーバーが 400 で拒む形を先に止める（制限値は omnigent/entities/session_journal.py と db_models.py）。後ろの段が前の段だけに依存し、最後の段が 1 つであることも確かめる。 */
export function toWorkflowBody(yaml: string): WorkflowBody {
  const w = Bun.YAML.parse(yaml) as WorkflowBody;
  const fail = (m: string): never => {
    throw new Error(`workflow: ${m}`);
  };
  if (!w || typeof w !== "object" || Array.isArray(w)) fail("YAML のルートはオブジェクトにする");
  const extra = Object.keys(w).filter((key) => !WORKFLOW_KEYS.has(key));
  if (extra.length) fail(`知らないキー ${extra.join(", ")}（書けるもの: ${[...WORKFLOW_KEYS].join(", ")}）`);
  if (typeof w.name !== "string") fail("name は空でない 80 字以内の 1 行");
  const text = (value: string): string => {
    if (Buffer.from(value, "utf8").toString("utf8") !== value) fail("文字列は有効な Unicode にする");
    return value;
  };
  w.name = line(text(w.name));
  if (!w.name || Array.from(w.name).length > 80) fail("name は空でない 80 字以内の 1 行");
  if (typeof w.description !== "string") fail("description は文字列にする");
  w.description = strip(text(w.description));
  const bytes = Buffer.byteLength(w.description, "utf8");
  if (!w.description || Array.from(w.description).length > 2000 || bytes > 2000)
    fail(`description は空でない 2000 字・2000 bytes 以内（いまは ${bytes} bytes）`);
  if (!Array.isArray(w.steps) || w.steps.length === 0 || w.steps.length > 100) fail("steps は 1〜100 段");
  const seen = new Set<string>();
  const needed = new Set<string>();
  for (const s of w.steps) {
    if (!s || typeof s !== "object" || Array.isArray(s)) fail("steps の各段はオブジェクトにする");
    const extra = Object.keys(s).filter((k) => !STEP_KEYS.has(k));
    if (extra.length) fail(`${s.id}: 知らないキー ${extra.join(", ")}（書けるもの: ${[...STEP_KEYS].join(", ")}）`);
    if (typeof s.id !== "string" || !STEP_ID.test(s.id)) fail(`${s.id}: id は英小文字・数字・-・_ の 64 字以内`);
    if (seen.has(s.id)) fail(`${s.id}: id が重なっている`);
    if (typeof s.name !== "string") fail(`${s.id}: name は空でない 80 字以内`);
    s.name = line(text(s.name));
    if (!s.name || Array.from(s.name).length > 80) fail(`${s.id}: name は空でない 80 字以内`);
    if (s.goal !== undefined && s.goal !== null && typeof s.goal !== "string") fail(`${s.id}: goal は文字列にする`);
    s.goal = typeof s.goal === "string" ? strip(text(s.goal)) || null : null;
    if (s.depends_on !== undefined && (!Array.isArray(s.depends_on) || s.depends_on.some((d) => typeof d !== "string")))
      fail(`${s.id}: depends_on は ID の文字列の配列にする`);
    if (new Set(s.depends_on).size !== (s.depends_on?.length ?? 0)) fail(`${s.id}: depends_on の ID が重なっている`);
    s.depends_on ??= [];
    for (const d of s.depends_on ?? []) {
      if (!seen.has(d)) fail(`${s.id}: depends_on の ${d} はこの段より前に無い`);
      needed.add(d);
    }
    seen.add(s.id);
  }
  const last = w.steps.filter((s) => !needed.has(s.id)).map((s) => s.id);
  if (last.length !== 1) fail(`最後の段は 1 つにする（いま: ${last.join(", ")}）`);
  const size = Buffer.byteLength(JSON.stringify({ name: w.name, source: "workflow", steps: w.steps }), "utf8");
  if (size > 32 * 1024) fail(`正規化した plan の JSON は 32 KiB 以内（いま ${size} bytes）`);
  return { name: w.name, description: w.description, steps: w.steps };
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
    console.error("使い方: bun omnigent/client.ts workflow <workflow.yaml> [--server <Omnigent の URL>]");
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
