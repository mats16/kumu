// 原稿と依存ファイルの変更を監視し、単一 HTML の Viewer を再描画する。
import { spawn } from "node:child_process";
import { existsSync, realpathSync, statSync, watch, type FSWatcher } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { KumuError } from "@kumu/core/errors";
import { serializedRebuild } from "./rebuild.ts";

export type ServeLiveContext = {
  readonly port: number;
  broadcast(event: string, data: unknown): void;
  rebuild(): Promise<void>;
};

export type ServeLiveHook = {
  readonly scriptUrl?: string;
  handle(req: IncomingMessage, res: ServerResponse, ctx: ServeLiveContext): Promise<boolean>;
  onBuild?(error: string): void;
};

export type PreviewStartOptions = { rejectInitialBuildError?: boolean };

export async function servePreview(options: PreviewStartOptions & { file: string; port?: number; open?: boolean; build: (read: Set<string>) => Promise<string>; update?: (error: string) => unknown; live?: ServeLiveHook }): Promise<void> {
  const port = options.port ?? 8080;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new KumuError("--port は 0〜65535 の整数にする");
  const file = resolve(options.file), root = dirname(file);
  let page = "", read = new Set<string>();
  let error: string | null = null;
  let updatePayload: unknown;
  const clients = new Set<import("node:http").ServerResponse>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const watching = new Map<string, { watcher: FSWatcher; id: string; recursive: boolean }>();
  const look = (dir: string, recursive: boolean): void => {
    // まだないフォルダの作成も拾い、src を直すだけでエラーから復帰する
    while (!existsSync(dir)) { dir = dirname(dir); recursive = true; }
    const st = statSync(dir, { bigint: true }), id = `${st.dev}:${st.ino}`, previous = watching.get(dir);
    if (previous?.id === id && (previous.recursive || !recursive)) return;
    previous?.watcher.close();
    // 保存で入れ替わるファイルは見張りが外れるので、フォルダを見張ってパスで選ぶ
    const watcher = watch(dir, { recursive }, (_, f) => {
      const p = f ? join(dir, String(f)) : "";
      if (f && ![...read].some((src) => src === p || src.startsWith(p + sep))) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(make, 150);
    });
    watching.set(dir, { watcher, id, recursive });
  };
  const dependencies = (paths: Iterable<string>): void => {
    // リンクの付け替えと実体の編集の両方を拾う。まだない参照先は、書いたパスのまま見張る。
    for (const path of [...paths]) {
      const refs = new Set([path]);
      try { refs.add(realpathSync.native(path)); } catch { /* 欠落・不正な参照先も修復を待つ */ }
      for (const p of refs) {
        read.add(p);
        const r = relative(root, p);
        if (r.startsWith(".." + sep) || isAbsolute(r)) {
          const dir = dirname(p);
          look(dir, false);
          // フォルダ入れ替え用の補助監視に権限がなくても、読める src の表示・監視は続ける
          try { look(dirname(dir), false); } catch { /* 補助監視は任意 */ }
        }
      }
    }
  };
  const make = serializedRebuild(async () => {
    // 非同期の描画を待つ間にも保存されるので、読み始める時点で監視する。
    const attempted = new class extends Set<string> {
      override add(p: string): this {
        if (!this.has(p)) { super.add(p); dependencies([p]); }
        return this;
      }
    }();
    try {
      const extra = options.live?.scriptUrl ? `<script src="${options.live.scriptUrl}"></script>` : "";
      // SSE と Live API のために同じオリジンを許可する。ページが connect-src を持つ（Canvas の Web フォント）なら、そこに足す。
      const csp = (c: string) => (c.includes("connect-src ") ? c.replace("connect-src ", "connect-src 'self' ") : c.replace("default-src 'none'", "default-src 'none'; connect-src 'self'")).replace("script-src ", "script-src 'self' ");
      page = (await options.build(attempted)).replace("</body>", `<script src="/reload.js"></script>${extra}</body>`).replace(/(http-equiv="Content-Security-Policy" content=")([^"]*)/, (_, head: string, c: string) => head + csp(c));
      read = new Set(attempted);
      dependencies(read);
      error = null;
    } catch (e) {
      dependencies(read);
      const message = e instanceof Error ? e.message : String(e ?? "");
      error = message || "描画に失敗した。原稿と設定を確認して保存し直す";
    }
    options.live?.onBuild?.(error ?? "");
    updatePayload = options.update?.(error ?? "");
    for (const c of clients) c.write(options.update ? `event: canvas\ndata: ${JSON.stringify(updatePayload)}\n\n` : "data: reload\n\n");
  });
  try {
    look(root, true);
    await make();
    if (options.rejectInitialBuildError && error !== null) throw new KumuError(error);
  } catch (e) {
    if (timer) clearTimeout(timer);
    for (const { watcher } of watching.values()) watcher.close();
    throw e;
  }
  let actualPort = port;
  const liveCtx: ServeLiveContext = {
    get port() { return actualPort; },
    broadcast(event: string, data: unknown) {
      const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      for (const c of clients) c.write(payload);
    },
    rebuild: make,
  };
  const server = createServer(async (req, res) => {
    if (options.live) {
      try {
        if (await options.live.handle(req, res, liveCtx)) return;
      } catch (e) {
        if (!res.headersSent) {
          res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: (e as Error).message }));
        }
        return;
      }
    }
    if (req.url === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      clients.add(res);
      if (options.update) res.write(`event: canvas\ndata: ${JSON.stringify(updatePayload)}\n\n`);
      req.on("close", () => clients.delete(res));
    } else if (req.url === "/reload.js") {
      res.writeHead(200, { "content-type": "text/javascript" });
      res.end(options.update
        ? 'new EventSource("/events").addEventListener("canvas",e=>{const d=JSON.parse(e.data);if(!document.getElementById("kumu-root")){if(d.canvas)location.reload();return}window.dispatchEvent(new CustomEvent("kumu-canvas",{detail:d}))});'
        : 'new EventSource("/events").onmessage = () => location.reload();');
    } else {
      const showError = error !== null && (!options.update || !page);
      res.writeHead(showError ? 500 : 200, { "content-type": "text/html; charset=utf-8" });
      res.end(showError ? `<pre>${error!.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"))}</pre><script src="/reload.js"></script>` : page);
    }
  });
  server.listen(port, "127.0.0.1", () => {
    actualPort = (server.address() as AddressInfo).port;
    const url = `http://127.0.0.1:${actualPort}/`;
    console.error(`${url} （${file} ${options.live ? "を Live Mode で見張る" : "を見張る"}）`);
    if (options.open !== false) openInOs(url);
  });
}

/** URL はブラウザー、フォルダは Finder・エクスプローラーで開く。画面のない環境では開けないので、失敗は捨てる（URL は出してある）。 */
export function openInOs(url: string): void {
  const [cmd, args]: [string, string[]] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["explorer.exe", [url]] : ["xdg-open", [url]];
  spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}
