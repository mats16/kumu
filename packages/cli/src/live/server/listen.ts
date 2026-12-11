// 127.0.0.1 で待ち受け、答えるアプリを差し替えられるサーバー。選択画面から本来の live へ、ポートを開き直さずに移る。
import { spawn } from "node:child_process";
import { serve } from "@hono/node-server";
import type { Hono } from "hono";
import { KumuError } from "@kumu/core/errors";

export type LocalServer = {
  readonly port: number;
  readonly url: string;
  /** これからのリクエストに答えるアプリにする */
  use(app: Hono): void;
  close(): Promise<void>;
};

/** port 0 なら空いたポートを使う。アプリを use するまでは 503 で答える。 */
export function listen(port: number): Promise<LocalServer> {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new KumuError("--port は 0〜65535 の整数にする");
  let app: Pick<Hono, "fetch"> = { fetch: () => new Response(null, { status: 503 }) };
  return new Promise((done, fail) => {
    // 既定では global の Request・Response を差し替える。同じプロセスで画像を取る処理（Docs のプレビュー）の Response が変わらないよう、差し替えさせない
    const server = serve({ fetch: (req, env) => app.fetch(req, env), port, hostname: "127.0.0.1", overrideGlobalObjects: false }, (info) => done({
      port: info.port,
      url: `http://127.0.0.1:${info.port}/`,
      use(next) { app = next; },
      close: () => new Promise((closed) => { server.close(() => closed()); (server as import("node:http").Server).closeAllConnections?.(); }),
    }));
    server.on("error", fail);
  });
}

/** URL はブラウザー、フォルダは Finder・エクスプローラーで開く。画面のない環境では開けないので、失敗は捨てる（URL は出してある）。 */
export function openInOs(url: string): void {
  const [cmd, args]: [string, string[]] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["explorer.exe", [url]] : ["xdg-open", [url]];
  spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}
