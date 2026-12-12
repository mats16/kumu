// Canvas の live の API：チャット欄の指示を受け、選んだ箱の画像を添えて Agent へ渡す。表示と保存での更新は preview.ts の session が受け持つ。
import { Hono } from "hono";
import type { CanvasScene } from "@kumu/core/canvas";
import { KumuError } from "@kumu/core/errors";
import { ConflictError } from "../../source-file.ts";
import { jsonBody } from "./app.ts";
import { createFeedbackQueue } from "./feedback.ts";
import type { PreviewContext } from "./preview.ts";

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
export type CanvasState = { feedback: { id: string; status: CanvasFeedback["status"]; ids: string[] }[] };

export function canvasLive(options: {
  file: string;
  /** 最後に組めた Canvas。保存が組めなくても画面に残る図と同じものを指す。 */
  current: () => { canvas: CanvasScene; baseHash: string; revision: string } | undefined;
  /** 指示に添える PNG。crop は箱を 1 つ選んだときだけ渡す。 */
  image: (canvas: CanvasScene, crop?: string) => Promise<Uint8Array>;
}) {
  let ctx: PreviewContext | undefined;
  const queue = createFeedbackQueue<CanvasFeedback, CanvasState["feedback"][number]>((f) => ({ id: f.id, status: f.status, ids: f.ids }), () => ctx?.sendState());
  const api = new Hono().post("/feedback", jsonBody, async (c) => {
    const body = c.req.valid("json");
    if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 8000) throw new KumuError("指示は 1〜8000 文字の文字列で送る");
    const ids = body.ids ?? [];
    if (!Array.isArray(ids) || ids.length > 50 || ids.some((id) => typeof id !== "string")) throw new KumuError("ids は選んだ箱の id の配列（50 個まで）で送る");
    const snapshot = options.current();
    if (!snapshot) throw new KumuError("Canvas をまだ組めていない。canvas.json の誤りを直してから送る");
    if (body.revision !== snapshot.revision) throw new ConflictError("表示中の Canvas が更新された。画面の更新を待ってから送り直す");
    const { canvas, baseHash } = snapshot;
    const known = new Set([...canvas.nodes, ...canvas.groups].map((n) => n.id));
    const missing = (ids as string[]).find((id) => !known.has(id));
    if (missing !== undefined) throw new KumuError(`id「${missing}」が今の Canvas にない。箱を選び直す`);
    queue.checkRoom();
    const selected = [...new Set(ids as string[])];
    const image = Buffer.from(await options.image(canvas, selected.length === 1 ? selected[0] : undefined)).toString("base64");
    return c.json(queue.add({
      id: queue.newId(), kind: "canvas", status: "queued", file: options.file, baseHash,
      prompt: body.prompt, ids: selected, createdAt: new Date().toISOString(), image,
    }));
  });
  return {
    api,
    state: (): CanvasState => ({ feedback: queue.summaries() }),
    routes(app: Hono, c: PreviewContext): void {
      ctx = c;
      app.route("/api/feedback", queue.routes);
      app.route("/api/canvas", api);
    },
  };
}

export type CanvasApi = ReturnType<typeof canvasLive>["api"];
