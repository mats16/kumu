// kumu live canvas.json の指示の受け付け。表示と保存での更新は servePreview の Canvas 更新が受け持つ。
import type { CanvasScene } from "@kumu/core/canvas";
import { KumuError } from "@kumu/core/errors";
import { CANVAS_LIVE_JS } from "./live-client.gen.ts";
import { checkLocalGuard, createFeedbackQueue, liveErrorStatus, readJsonBody, sendJson } from "./live.ts";
import type { ServeLiveHook } from "./serve.ts";
import { ConflictError } from "./variants.ts";

export type CanvasFeedback = {
  id: string;
  kind: "canvas";
  status: "queued" | "received" | "completed";
  file: string;
  baseHash: string;
  prompt: string;
  ids: string[];
  createdAt: string;
  image: string;
};

export function createCanvasLive(options: {
  file: string;
  /** 最後に組めた Canvas。保存が組めなくても画面に残る図と同じものを指す。 */
  current: () => { canvas: CanvasScene; baseHash: string; canvasRevision: string } | undefined;
  /** 指示に添える PNG。crop は箱を 1 つ選んだときだけ渡す。 */
  image: (canvas: CanvasScene, crop?: string) => Promise<Uint8Array>;
}): ServeLiveHook {
  const queue = createFeedbackQueue<CanvasFeedback>((f) => ({ id: f.id, status: f.status, ids: f.ids }));
  return {
    scriptUrl: "/live.js",
    async handle(req, res, ctx) {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${ctx.port}`), path = url.pathname, method = (req.method ?? "GET").toUpperCase();
      if (path === "/live.js" && method === "GET") {
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
        res.end(CANVAS_LIVE_JS);
        return true;
      }
      if (!path.startsWith("/api/live/")) return false;
      try {
        checkLocalGuard(req, ctx.port);
        if (path === "/api/live/state" && method === "GET") { sendJson(res, 200, { file: options.file, feedback: queue.summaries() }); return true; }
        if (await queue.handle(path, method, url, req, res, ctx)) return true;
        if (path === "/api/live/feedback" && method === "POST") {
          const body = await readJsonBody(req);
          if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 8000) throw new KumuError("指示は 1〜8000 文字の文字列で送る");
          const ids = body.ids ?? [];
          if (!Array.isArray(ids) || ids.length > 50 || ids.some((id) => typeof id !== "string")) throw new KumuError("ids は選んだ箱の id の配列（50 個まで）で送る");
          const snapshot = options.current();
          if (!snapshot) throw new KumuError("Canvas をまだ組めていない。canvas.json の誤りを直してから送る");
          if (body.canvasRevision !== snapshot.canvasRevision) throw new ConflictError("表示中の Canvas が更新された。画面の更新を待ってから送り直す");
          const { canvas, baseHash } = snapshot;
          const known = new Set([...canvas.nodes, ...canvas.groups].map((n) => n.id));
          const missing = (ids as string[]).find((id) => !known.has(id));
          if (missing !== undefined) throw new KumuError(`id「${missing}」が今の Canvas にない。箱を選び直す`);
          queue.checkRoom();
          const selected = [...new Set(ids as string[])];
          const image = Buffer.from(await options.image(canvas, selected.length === 1 ? selected[0] : undefined)).toString("base64");
          const entry: CanvasFeedback = {
            id: queue.newId(), kind: "canvas", status: "queued", file: options.file, baseHash,
            prompt: body.prompt, ids: selected, createdAt: new Date().toISOString(), image,
          };
          sendJson(res, 200, queue.add(entry, ctx));
          return true;
        }
        sendJson(res, 404, { error: `未知の Live API: ${method} ${path}` });
        return true;
      } catch (e) {
        sendJson(res, liveErrorStatus(e), { error: (e as Error).message });
        return true;
      }
    },
  };
}
