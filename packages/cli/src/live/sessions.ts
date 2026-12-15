import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { delimiter, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { kumuHome } from "@kumu/core/home";
import { one, parseArgs } from "../args.ts";
import { ENV, uiSettings } from "../config.ts";
import { main } from "../dispatch.ts";
import { isDoc, main as docsMain } from "../docs.ts";
import type { Conversation } from "./claude-history.ts";
import type { LiveInstruction } from "./server/preview.ts";
import { liveRouter } from "./server/listen.ts";
import type { Hello } from "./relay.ts";

type Notice = { url: string; file?: string; next?: string };
type Client = { claudeSessionId?: string; claudeConfigDir?: string; cwd: string; env: NodeJS.ProcessEnv; announce?: (notice: Notice | { warnings: string[] }) => void };
type Session = {
  id: string; refreshLocal(): void; key: string; file?: string; router: ReturnType<typeof liveRouter>;
  history?: () => Promise<Conversation | null>;
  clients: Map<Client, AbortController>; ready: Promise<void | number>; notice: Notice; warnings?: string[];
};

function absolute(flag: string, value: string, cwd: string) {
  if (["--theme-file", "--theme-dir"].includes(flag)
    || flag === "--composer" && /[\\/]|\.(m?js|cjs|m?ts)$/.test(value)) return resolve(cwd, value);
  return value;
}

export function liveClient({ cwd, env }: Pick<Hello, "cwd" | "env">, announce?: Client["announce"]): Client {
  const settings: NodeJS.ProcessEnv = { KUMU_HOME: kumuHome(), KUMU_ROOT_DIR: env.KUMU_ROOT_DIR };
  for (const [flag, name] of Object.entries(ENV)) {
    const value = env[name];
    if (value) settings[name] = ["--theme-file", "--theme-dir"].includes(flag)
      ? value.split(delimiter).filter(Boolean).map(v => absolute(flag, v, cwd)).join(delimiter) : absolute(flag, value, cwd);
  }
  return { cwd, env: settings, announce, claudeSessionId: env.CLAUDE_CODE_SESSION_ID, claudeConfigDir: env.CLAUDE_CONFIG_DIR };
}

export function sessions(port: number) {
  // 古いタブや live-poll が残るため、終了後も同じ URL を別の原稿に渡さない。
  let rootId: string | undefined;
  const all = new Map<string, Session>();
  const list = () => [...all.values()];
  function release(client: Client, session: Session) {
    const attachment = session.clients.get(client);
    if (!attachment) return;
    session.clients.delete(client);
    attachment.abort(new KumuError("Preview detached. Open it again with live_open."));
    if (session.clients.size) return;
    all.delete(session.id);
    void session.ready.catch(() => {}).then(() => session.router.close());
  }

  async function open(client: Client, argv: string[], docsOnly = false, channel?: {
    send(sessionId: string, message: LiveInstruction): Promise<void>;
    history(sessionId: string): (() => Promise<Conversation | null>) | undefined;
  }) {
    const args = parseArgs(argv);
    if (args.pos[0] !== "live" || args.pos.length > 2) throw new KumuError("Pass at most one file to kumu live.");
    uiSettings();
    const requested = Number(one(args, "--port") ?? 0);
    if (requested && requested !== port) throw new KumuError(`Live is already on port ${port}. Omit --port or use --port ${port}.`);
    args.flags.delete("--port");
    args.bools.delete("--no-open");
    const file = args.pos[1] === undefined ? undefined : resolve(client.cwd, args.pos[1]);
    if (docsOnly && !file) throw new KumuError("Pass a docs/v1 document to kumu-docs live.");
    // kumu-docs は壊れた原稿も監視し、保存後の再ビルドで復帰する。
    const document = docsOnly || !!file && existsSync(file) && isDoc(file);
    const previewOnly = document && !client.announce && !channel;
    if (previewOnly) args.bools.delete("--feedback");
    if (!args.bools.has("--feedback")) args.bools.delete("--claude");
    const flags = [...args.flags].sort().flatMap(([k, values]) => values.flatMap(v => [k, absolute(k, v, client.cwd)]));
    const command = ["live", ...(file ? [file] : []), ...flags, ...args.bools, "--no-open"];
    const { KUMU_ROOT_DIR, ...settings } = client.env;
    const shared = previewOnly ? !settings.KUMU_ASSETS : args.bools.has("--feedback") && !!file;
    const key = JSON.stringify([command, document, previewOnly, !!channel, file ? settings : client.env, shared ? "" : client.cwd]);
    // 通知先は原稿を開いた接続だけ。同じファイルを別の接続で開いても URL を共有しない。
    let session = list().find(s => s.key === key && (!channel || s.clients.has(client)));
    const reused = !!session;
    if (!session) {
      const id = randomUUID();
      if (client.announce) rootId ??= id;
      const router = liveRouter(port, id === rootId ? "" : "/s/" + id);
      const record: Session = { id, refreshLocal: router.refreshBrand, key, file, router, notice: { url: router.url }, clients: new Map(), ready: Promise.resolve() };
      all.set(record.id, record);
      router.refreshBrand = () => { for (const s of all.values()) s.refreshLocal(); };
      record.ready = (document ? docsMain : main)(command, undefined, { server: router, cwd: client.cwd, env: client.env, previewOnly,
        history: () => record.history?.() ?? Promise.resolve(null),
        sendInstruction: channel && (message => {
          if (!record.clients.has(client)) throw new KumuError("Preview detached. Open it again with live_open.");
          return channel.send(id, message);
        }),
        warnings(warnings) {
          if (file) record.warnings = warnings;
          if (warnings.length && (!file || record.notice.file))
            for (const c of record.clients.keys()) c.announce?.({ warnings });
        },
        announce(notice) {
          if (file) record.notice = notice;
          else for (const c of record.clients.keys()) c.announce?.(notice);
        },
      });
      session = record;
    }
    // 同じ接続で再度開いたときも、直前の会話を新しいツール呼び出しの履歴として表示しない。
    if (channel) session.history = channel.history(session.id);
    if (!session.clients.has(client)) session.clients.set(client, new AbortController());
    try { await session.ready; }
    catch (e) { release(client, session); throw e; }
    if (!session.clients.has(client)) throw new KumuError("Live closed while opening the file. Open it again.");
    if (session.warnings?.length) client.announce?.({ warnings: session.warnings });
    client.announce?.(session.notice);
    return { sessionId: session.id, url: session.notice.url, reused };
  }
  return {
    list, open, release,
    disconnect(client: Client) { for (const s of all.values()) release(client, s); },
    route(req: Request, env: unknown) {
      const url = new URL(req.url), match = /^(\/api)?\/s\/([a-f0-9-]{36})\//.exec(url.pathname);
      const session = all.get(match?.[2] ?? rootId ?? "");
      if (!session) return Response.json({ error: "Preview closed. Run kumu live again and use the new URL." }, { status: 404 });
      if (match) {
        url.pathname = (match[1] ?? "") + "/" + url.pathname.slice(match[0].length);
        req = new Request(url, req);
      }
      return session.router.route(req, env);
    },
  };
}
export type Sessions = ReturnType<typeof sessions>;
export type LiveClient = Client;
