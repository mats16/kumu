// Canvas の live の API：チャット欄の指示を Claude に送るか、選んだ箱の画像を添えて外部 Agent へ渡す。表示と保存での更新は preview.ts の session が受け持つ。
import { readFileSync, realpathSync } from "node:fs";
import { Hono } from "hono";
import type { CanvasScene } from "@kumu/core/canvas";
import { chatApi } from "./chat.ts";
import { ConflictError, sha256, type SourceInputs } from "../../source-file.ts";
import { jsonBody, liveError } from "./app.ts";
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
  view: CanvasView;
  createdAt: string;
  image: string;
};
export type CanvasLayout = { layout: "flow" | "mindmap"; direction: "right" | "down" };
export type CanvasView = CanvasLayout & { preview: boolean };
export type CanvasState = { feedback: { id: string; status: CanvasFeedback["status"]; ids: string[] }[] };

export function canvasLive(options: {
  file: string;
  claude?: boolean;
  /** 最後に組めた Canvas。保存が組めなくても画面に残る図と同じものを指す。 */
  current: (revision: unknown) => { canvas: CanvasScene; view: CanvasView; baseHash: string; revision: string; inputs?: SourceInputs } | undefined;
  preview: (view: CanvasLayout) => Promise<{ canvas: CanvasScene; revision: string }>;
  /** 指示に添える PNG。crop は箱を 1 つ選んだときだけ渡す。 */
  image: (canvas: CanvasScene, crop?: string) => Promise<Uint8Array>;
}) {
  let ctx: PreviewContext | undefined;
  const queue = createFeedbackQueue<CanvasFeedback, CanvasState["feedback"][number]>((f) => ({ id: f.id, status: f.status, ids: f.ids }), () => ctx?.sendState());
  const selection = (body: Record<string, unknown>) => {
    const ids = body.ids ?? [];
    if (!Array.isArray(ids) || ids.length > 50 || ids.some((id) => typeof id !== "string")) throw liveError("Select up to 50 boxes and send their IDs as an array.", "ids は選んだ箱の id の配列（50 個まで）で送る");
    const snapshot = options.current(body.revision);
    if (!snapshot) throw liveError("Fix canvas.json before sending.", "Canvas をまだ組めていない。canvas.json の誤りを直してから送る");
    if (body.revision !== snapshot.revision) throw liveError("The canvas changed. Wait for the preview to refresh and try again.", "表示中の Canvas が更新された。画面の更新を待ってから送り直す", ConflictError);
    const { canvas, baseHash } = snapshot;
    const known = new Set([...canvas.nodes, ...canvas.groups].map((n) => n.id));
    const missing = (ids as string[]).find((id) => !known.has(id));
    if (missing !== undefined) throw liveError(`Box ${missing} is no longer on the canvas. Choose another box.`, `id「${missing}」が今の Canvas にない。箱を選び直す`);
    return { canvas, baseHash, inputs: snapshot.inputs, selected: { ids: [...new Set(ids as string[])], view: snapshot.view } };
  };
  const layoutApi = new Hono().post("/layout", jsonBody, async (c) => {
    const body = c.req.valid("json");
    selection(body);
    const { layout, direction } = body;
    if ((layout !== "flow" && layout !== "mindmap") || (direction !== "right" && direction !== "down"))
      throw liveError("Choose flow or mindmap and right or down.", "layout は flow か mindmap、direction は right か down を選ぶ");
    if (ctx?.buildError)
      throw liveError("Fix the canvas source and save it before switching layouts.", "Canvas の原稿を修正して保存してから、レイアウトを切り替えてください", ConflictError);
    return c.json(await options.preview({ layout, direction }));
  });
  const feedbackApi = new Hono().post("/feedback", jsonBody, async (c) => {
    const body = c.req.valid("json");
    if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 8000) throw liveError("Enter 1–8,000 characters.", "指示は 1〜8000 文字の文字列で送る");
    const { canvas, baseHash, selected } = selection(body);
    queue.checkRoom();
    const image = Buffer.from(await options.image(canvas, selected.ids.length === 1 ? selected.ids[0] : undefined)).toString("base64");
    return c.json(queue.add({
      id: queue.newId(), kind: "canvas", status: "queued", file: options.file, baseHash,
      prompt: body.prompt, ...selected, createdAt: new Date().toISOString(), image,
    }));
  });
  return {
    api: new Hono().route("/", layoutApi).route("/", feedbackApi),
    state: (): CanvasState => ({ feedback: queue.summaries() }),
    routes(app: Hono, c: PreviewContext): void {
      ctx = c;
      app.route("/api/canvas", layoutApi);
      if (!options.claude) {
        c.signal.addEventListener("abort", queue.close, { once: true });
        app.route("/api/canvas/feedback", queue.routes);
        app.route("/api/canvas", feedbackApi);
        return;
      }
      app.route("/api/canvas", chatApi("kumu-canvas", c, options.file, (body) => {
        const { selected, baseHash, inputs } = selection(body);
        const file = realpathSync.native(options.file);
        if (inputs?.changed() || sha256(readFileSync(file)) !== baseHash)
          throw liveError("The canvas changed. Wait for the preview to refresh and try again.", "Canvas が変更されました。画面の更新を待って送り直してください", ConflictError);
        return selected;
      }));
    },
  };
}

export type CanvasApi = ReturnType<typeof canvasLive>["api"];
