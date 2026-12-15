import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";

export type Point = { x: number; y: number };
export type Annotations = { comments: (Point & { text: string })[]; strokes: Point[][] };
export type Feedback = Annotations & {
  id: string;
  kind: "slides";
  status: "queued" | "received" | "completed";
  file: string;
  pointer: string;
  page: number;
  target: string;
  baseHash: string;
  prompt: string;
  variantId: string;
  variantLabel: string;
  original: unknown;
  value: unknown;
  createdAt: string;
  image: string;
};

/** 座標はページ全体の左上を (0,0)、右下を (1,1) とする。 */
export function parseAnnotations(body: Record<string, unknown>): Annotations {
  const point = (v: unknown): Point => {
    const p = v as Point | null;
    if (!p || typeof p.x !== "number" || typeof p.y !== "number" || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)
      throw new KumuError("Annotation coordinates x and y must be numbers between 0 and 1");
    return { x: p.x, y: p.y };
  };
  const comments = body.comments ?? [], strokes = body.strokes ?? [];
  if (!Array.isArray(comments) || comments.length > 50 || !Array.isArray(strokes) || strokes.length > 100)
    throw new KumuError("Use at most 50 comments and 100 strokes");
  return {
    comments: comments.map((v) => {
      const p = point(v);
      if (typeof v.text !== "string" || !v.text.trim() || v.text.length > 4000) throw new KumuError("Use 1 to 4000 characters per comment");
      return { ...p, text: v.text };
    }),
    strokes: strokes.map((v) => {
      if (!Array.isArray(v) || v.length < 2 || v.length > 2000) throw new KumuError("Use 2 to 2000 points per stroke");
      return v.map(point);
    }),
  };
}

export function annotateSvg(svg: string, annotations: Annotations): string {
  const size = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!size) throw new KumuError("Cannot read the annotated page dimensions");
  const w = Number(size[1]), h = Number(size[2]);
  const lines = annotations.strokes.map((line) => `<polyline points="${line.map((p) => `${p.x * w},${p.y * h}`).join(" ")}" fill="none" stroke="#e11d48" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`).join("");
  const pins = annotations.comments.map((p, i) => `<circle cx="${p.x * w}" cy="${p.y * h}" r="10" fill="#facc15" stroke="#111827"/><text x="${p.x * w}" y="${p.y * h + 4}" text-anchor="middle" font-size="12" fill="#111827">${i + 1}</text>`).join("");
  return svg.replace(/<\/svg>$/, `${lines}${pins}</svg>`);
}

/** kumu live が起動時に勧める保存先 */
export function liveInbox(url: string): string {
  const { port, pathname } = new URL(url);
  return join(tmpdir(), `kumu-live-${port || "80"}${pathname.startsWith("/s/") ? "-" + pathname.split("/")[2] : ""}`);
}

const shellArg = (value: string): string => /^[a-zA-Z0-9_./:-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
const pollCommand = (url: string, dir: string): string => `kumu live-poll ${shellArg(url)} --out ${shellArg(dir)}`;

/** 次に打つコマンド。Agent が skill を読んでいなくても、出力の next だけで受信を続けられるようにする */
export const liveNext = {
  start: (url: string, dir: string) => `Keep kumu live running. Run this command in the background if possible, otherwise in the foreground. It waits up to 50 seconds for user feedback. Follow next in the result.\n${pollCommand(url, dir)}`,
  feedback: (url: string, dir: string, id: string, imagePath: string) => `Use the user's prompt, comments, strokes and image (${imagePath}) to edit the source or propose alternatives. When done, acknowledge completion, then wait for more feedback.\nkumu live-poll ${shellArg(url)} --ack ${id} --out ${shellArg(dir)}\n${pollCommand(url, dir)}`,
  timeout: (url: string, dir: string) => `No feedback yet. Repeat this command while the user is using kumu live. Stop when the user says the session is over.\n${pollCommand(url, dir)}`,
  ack: (url: string, dir: string) => `Completion acknowledged. Wait for more feedback.\n${pollCommand(url, dir)}`,
};

/** 一度受け取っても ack までは再取得できる。画像の保存に失敗した場合は受信済みにしない。 */
export async function pollLiveFeedback(address: string, outDir?: string, ack?: string, signal?: AbortSignal): Promise<unknown> {
  let base: URL;
  try { base = new URL(address); } catch { throw new KumuError("Pass live-poll the /slides or /canvas URL printed by kumu live"); }
  if (base.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(base.hostname) || base.username || base.password || base.search || base.hash || !/^\/(?:s\/[a-f0-9-]{36}\/)?(slides|canvas)(?:\/(?:[^/]+\/)*[^/]+\.json)?$/i.test(base.pathname))
    throw new KumuError("Pass live-poll the URL printed by kumu live (http://127.0.0.1:<port>/slides or /canvas)");
  if (ack && !/^[a-f0-9]{12}$/.test(ack)) throw new KumuError("Pass the received instruction id to --ack");
  if (!ack && !outDir) throw new KumuError("Specify where to save annotated images with live-poll --out <dir>");
  const request = async <T>(path: string, status?: string): Promise<T> => {
    const timeout = AbortSignal.timeout(55_000);
    let res: Response;
    try {
      res = await fetch(new URL(`/api${base.pathname}/feedback/${path}`, base), { redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout, headers: { "X-Kumu-Language": "en", ...(status && { "content-type": "application/json" }) }, ...(status ? { method: "PATCH", body: JSON.stringify({ status }) } : {}) });
    } catch (e) { signal?.throwIfAborted(); throw new KumuError(`Cannot connect to Live. Start kumu live and check the URL: ${(e as Error).message}`); }
    const data = await res.json() as { error?: string };
    signal?.throwIfAborted();
    if (!res.ok) throw new KumuError(data.error ?? `Live API: HTTP ${res.status}`);
    return data as T;
  };
  if (ack) return { ...await request<object>(ack, "completed"), next: liveNext.ack(base.href, outDir ? resolve(outDir) : liveInbox(base.href)) };
  const { feedback } = await request<{ feedback: { id: string; image: string } | null }>("next?wait=1");
  signal?.throwIfAborted();
  if (!feedback) return { type: "timeout", next: liveNext.timeout(base.href, resolve(outDir!)) };
  if (!/^[a-f0-9]{12}$/.test(feedback.id) || typeof feedback.image !== "string") throw new KumuError("Invalid Live feedback format. Use the same version for kumu live and live-poll.");
  const dir = resolve(outDir!);
  mkdirSync(dir, { recursive: true });
  const imagePath = join(dir, `${feedback.id}.png`);
  writeFileSync(imagePath, Buffer.from(feedback.image, "base64"));
  const { image: _, ...data } = feedback;
  const result = { ...data, status: "received", imagePath };
  const feedbackPath = join(dir, `${feedback.id}.json`);
  writeFileSync(feedbackPath, JSON.stringify(result, null, 2) + "\n");
  await request(feedback.id, "received");
  return { type: "feedback", ...result, feedbackPath, next: liveNext.feedback(base.href, dir, feedback.id, imagePath) };
}
