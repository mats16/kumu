// Canvas の live の API：チャット欄の指示を Claude に送るか、選んだ箱の画像を添えて外部 Agent へ渡す。表示と保存での更新は preview.ts の session が受け持つ。
import { readFileSync, realpathSync } from "node:fs";
import { Hono } from "hono";
import type { CanvasScene } from "@kumu/core/canvas";
import { deepEqual } from "@kumu/core/fs";
import { writeFileAtomic } from "@kumu/core/home";
import { CANVAS_ELEMENTS, EDGE_SCHEMA, GROUP_SCHEMA } from "@kumu/canvas-core/schema";
import { chatApi, checkChatSource } from "./chat.ts";
import { ConflictError, formatJsonLike, sha256, type SourceInputs } from "../../source-file.ts";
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
  createdAt: string;
  image: string;
};
export type CanvasState = { feedback: { id: string; status: CanvasFeedback["status"]; ids: string[] }[] };

export function canvasLive(options: {
  file: string;
  lintChat?: (source: string) => Promise<{ lint: string; inputs: SourceInputs }>;
  /** 最後に組めた Canvas。保存が組めなくても画面に残る図と同じものを指す。 */
  current: () => { canvas: CanvasScene; baseHash: string; revision: string; inputs?: SourceInputs } | undefined;
  /** 指示に添える PNG。crop は箱を 1 つ選んだときだけ渡す。 */
  image: (canvas: CanvasScene, crop?: string) => Promise<Uint8Array>;
}) {
  let ctx: PreviewContext | undefined;
  const queue = createFeedbackQueue<CanvasFeedback, CanvasState["feedback"][number]>((f) => ({ id: f.id, status: f.status, ids: f.ids }), () => ctx?.sendState());
  const selection = (body: Record<string, unknown>) => {
    const ids = body.ids ?? [];
    if (!Array.isArray(ids) || ids.length > 50 || ids.some((id) => typeof id !== "string")) throw liveError("Select up to 50 boxes and send their IDs as an array.", "ids は選んだ箱の id の配列（50 個まで）で送る");
    const snapshot = options.current();
    if (!snapshot) throw liveError("Fix canvas.json before sending.", "Canvas をまだ組めていない。canvas.json の誤りを直してから送る");
    if (body.revision !== snapshot.revision) throw liveError("The canvas changed. Wait for the preview to refresh and try again.", "表示中の Canvas が更新された。画面の更新を待ってから送り直す", ConflictError);
    const { canvas, baseHash } = snapshot;
    const known = new Set([...canvas.nodes, ...canvas.groups].map((n) => n.id));
    const missing = (ids as string[]).find((id) => !known.has(id));
    if (missing !== undefined) throw liveError(`Box ${missing} is no longer on the canvas. Choose another box.`, `id「${missing}」が今の Canvas にない。箱を選び直す`);
    return { canvas, baseHash, inputs: snapshot.inputs, selected: [...new Set(ids as string[])] };
  };
  const api = new Hono().post("/feedback", jsonBody, async (c) => {
    const body = c.req.valid("json");
    if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 8000) throw liveError("Enter 1–8,000 characters.", "指示は 1〜8000 文字の文字列で送る");
    const { canvas, baseHash, selected } = selection(body);
    queue.checkRoom();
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
      const lint = options.lintChat;
      if (!lint) {
        c.signal.addEventListener("abort", queue.close, { once: true });
        app.route("/api/canvas/feedback", queue.routes);
        app.route("/api/canvas", api);
        return;
      }
      app.route("/api/canvas", chatApi("kumu-canvas", c.signal, (body) => {
        const { selected, baseHash, inputs } = selection(body);
        const file = realpathSync.native(options.file);
        const current = (validated?: SourceInputs) => {
          if (inputs?.changed() || validated?.changed() || options.current()?.revision !== body.revision)
            throw liveError("The canvas changed. Wait for the preview to refresh and try again.", "Canvas が変更されました。画面の更新を待って送り直してください", ConflictError);
          const raw = readFileSync(file, "utf8");
          if (realpathSync.native(options.file) !== file || sha256(raw) !== baseHash)
            throw liveError("The canvas changed. Wait for the preview to refresh and try again.", "Canvas が変更されました。画面の更新を待って送り直してください", ConflictError);
          return raw;
        };
        const raw = current(), source = JSON.parse(raw);
        return {
          source, selection: selected,
          syntax: `変更後の source 全体を返します。選択があればそこを中心に編集します。canvas/v1。layout は flow または mindmap。nodes は id（英数字・_・-）と type（${CANVAS_ELEMENTS.join("・")}）が必要。例 {"id":"a","type":"card","title":"題","text":"本文"}。group で所属を表す。groups と edges の必須・任意キーは ${JSON.stringify({ groups: GROUP_SCHEMA, edges: EDGE_SCHEMA })}`,
          async prepare(value) {
            checkChatSource(source, value);
            if (deepEqual(source, value)) return;
            current();
            const next = formatJsonLike(value, raw);
            const plan = await lint(next);
            return {
              lint: plan.lint,
              async save() {
                current(plan.inputs);
                writeFileAtomic(file, next);
                await c.rebuild();
              },
            };
          },
        };
      }));
    },
  };
}

export type CanvasApi = ReturnType<typeof canvasLive>["api"];
