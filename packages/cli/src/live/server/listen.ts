// 同じポートで選択画面と原稿ごとのプレビューを並行して開く。
import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { serve } from "@hono/node-server";
import type { LiveWeb } from "./app.ts";
import type { Hono } from "hono";
import { getPath } from "hono/utils/url";
import { KumuError } from "@kumu/core/errors";
import { uiSettings } from "../../config.ts";
import { ConflictError } from "../../source-file.ts";

export type LocalServer = {
  readonly web?: LiveWeb;
  readonly port: number;
  readonly url: string;
  use(app: Hono): void;
  checkSwitch(key: string): void;
  mount(key: string, app: Hono, pending: () => boolean, dispose: () => void, rebuild?: () => Promise<void>): void;
  readonly brandRevision: number;
  refreshBrand(): void;
  close(): Promise<void>;
};

/** port 0 なら空いたポートを使う。アプリを use するまでは 503 で答える。 */
export function listen(requestedPort = "0", web?: LiveWeb): Promise<LocalServer> {
  const port = Number(requestedPort);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new KumuError("--port must be an integer from 0 to 65535");
  uiSettings();
  return new Promise((done, fail) => {
    let router: ReturnType<typeof liveRouter>;
    const server = serve({ fetch: (req, env) => router.route(req, env), port, hostname: "127.0.0.1", overrideGlobalObjects: false }, (info) => {
      router = liveRouter(info.port, "", web);
      done({ ...router, get brandRevision() { return router.brandRevision; }, close: async () => {
        await router.close();
        return new Promise<void>(closed => { server.close(() => closed()); (server as import("node:http").Server).closeAllConnections?.(); });
      } });
    });
    server.on("error", fail);
  });
}

export function liveRouter(port: number, prefix: string, web?: LiveWeb) {
  let closed = false;
  let brandRevision = 0;
  let root: Hono | undefined;
  const previews = new Map<string, { app: Hono; writes: number; editing?: boolean; pending(): boolean; dispose(): void; rebuild?(): Promise<void> }>();
  const checkSwitch = (key: string, busyMessage = "処理中の操作か未完了の指示があります。完了してから原稿を切り替えてください。") => {
    if (closed) throw new ConflictError("Live closed while opening the file. Open it again.");
    const previous = previews.get(key);
    if (previous?.writes || previous?.pending())
      throw new ConflictError(busyMessage);
  };
  const route = async (req: Request, env: unknown) => {
    const url = new URL(req.url);
    // 原稿のパスはエンコードしたまま照合し、形式別アプリには従来の API パスを渡す。
    const match = /^(\/api)?\/((slides|canvas|docs)\/.+\.(?:json|html|md))(?=\/|$)/i.exec(url.pathname);
    const kind = match?.[3] ?? /^\/(?:api\/)?([^/]+)/.exec(getPath(req))?.[1];
    const preview = kind && previews.get(match?.[2] ?? kind);
    if (!preview) return root?.fetch(req, env) ?? new Response(null, { status: 503 });
    if (match) {
      url.pathname = (match[1] ?? "") + "/" + kind + url.pathname.slice(match[0].length);
      req = new Request(url, req);
    }
    const path = getPath(req);
    // モデル一覧は SDK を起動するので POST に限定するが、原稿の切り替えを妨げない。
    if (req.method === "GET" || req.method === "HEAD" || path === `/api/${kind}/models`) return preview.app.fetch(req, env);
    const editing = path === `/api/${kind}/metadata` || path === "/api/slides/publish";
    if (preview.editing || (editing && (preview.writes || preview.pending())))
      return Response.json({ error: req.headers.get("X-Kumu-Language") === "en" ? "Wait for pending work to finish." : "処理中の操作や指示の完了を待ってください" }, { status: 409 });
    // 本文の受信や注釈画像の生成中には、まだキューに指示がない。
    preview.editing = editing;
    preview.writes++;
    try { return await preview.app.fetch(req, env); }
    finally { preview.writes--; preview.editing = false; }
  };
  return {
    route,
    web,
    port,
    url: `http://127.0.0.1:${port}${prefix}/`,
    use(app) { root = app; },
    checkSwitch,
    get brandRevision() { return brandRevision; },
    refreshBrand() {
      brandRevision++;
      for (const preview of previews.values()) void preview.rebuild?.();
    },
    mount(key, app, pending, dispose, rebuild) {
      // 初回描画中に元の画面から指示が届いた場合も、古い原稿の処理を保つ。
      try { checkSwitch(key); } catch (e) { dispose(); throw e; }
      root ??= app;
      previews.get(key)?.dispose();
      previews.set(key, { app, writes: 0, pending, dispose, rebuild });
    },
    async close() { closed = true; for (const p of previews.values()) p.dispose(); previews.clear(); root = undefined; },
  } satisfies LocalServer & { route: typeof route };
}

/** URL はブラウザー、フォルダは Finder・エクスプローラーに表示する。画面のない環境では開けないので、失敗は捨てる（URL は出してある）。 */
export function openInOs(url: string): void {
  // macOS では .app もディレクトリなので、直接開くと起動してしまう。
  const [cmd, args]: [string, string[]] = process.platform === "darwin" ? ["open", isAbsolute(url) ? ["-R", url] : [url]] : process.platform === "win32" ? ["explorer.exe", [url]] : ["xdg-open", [url]];
  spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}
