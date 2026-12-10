import { mkdirSync, writeFileSync } from "node:fs";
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
      throw new KumuError("注釈の座標 x・y は 0〜1 の数値にする");
    return { x: p.x, y: p.y };
  };
  const comments = body.comments ?? [], strokes = body.strokes ?? [];
  if (!Array.isArray(comments) || comments.length > 50 || !Array.isArray(strokes) || strokes.length > 100)
    throw new KumuError("コメントは 50 件、手書きは 100 本までにする");
  return {
    comments: comments.map((v) => {
      const p = point(v);
      if (typeof v.text !== "string" || !v.text.trim() || v.text.length > 4000) throw new KumuError("コメントは 1〜4000 文字で書く");
      return { ...p, text: v.text };
    }),
    strokes: strokes.map((v) => {
      if (!Array.isArray(v) || v.length < 2 || v.length > 2000) throw new KumuError("手書きの線は 2〜2000 点にする");
      return v.map(point);
    }),
  };
}

export function annotateSvg(svg: string, annotations: Annotations): string {
  const size = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!size) throw new KumuError("注釈対象のページ寸法が読めない");
  const w = Number(size[1]), h = Number(size[2]);
  const lines = annotations.strokes.map((line) => `<polyline points="${line.map((p) => `${p.x * w},${p.y * h}`).join(" ")}" fill="none" stroke="#e11d48" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`).join("");
  const pins = annotations.comments.map((p, i) => `<circle cx="${p.x * w}" cy="${p.y * h}" r="10" fill="#facc15" stroke="#111827"/><text x="${p.x * w}" y="${p.y * h + 4}" text-anchor="middle" font-size="12" fill="#111827">${i + 1}</text>`).join("");
  return svg.replace(/<\/svg>$/, `${lines}${pins}</svg>`);
}

/** 一度受け取っても ack までは再取得できる。画像の保存に失敗した場合は受信済みにしない。 */
export async function pollLiveFeedback(address: string, outDir?: string, ack?: string): Promise<unknown> {
  let base: URL;
  try { base = new URL(address); } catch { throw new KumuError("live-poll には kumu live が出した http://127.0.0.1:<port>/ を渡す"); }
  if (base.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(base.hostname) || base.username || base.password || base.search || base.hash || base.pathname !== "/")
    throw new KumuError("live-poll の URL は http://127.0.0.1:<port>/ か http://localhost:<port>/ にする");
  if (ack && !/^[a-f0-9]{12}$/.test(ack)) throw new KumuError("--ack は受信した指示の id を渡す");
  if (ack && outDir) throw new KumuError("--ack と --out は一緒に書けない");
  if (!ack && !outDir) throw new KumuError("live-poll は注釈画像の保存先を --out <フォルダ> で渡す");
  const request = async <T>(path: string, status?: string): Promise<T> => {
    let res: Response;
    try {
      res = await fetch(new URL(path, base), { redirect: "error", signal: AbortSignal.timeout(55_000), ...(status ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) } : {}) });
    } catch (e) { throw new KumuError(`Live Mode に接続できない。kumu live を起動し、URL を確かめる: ${(e as Error).message}`); }
    const data = await res.json() as { error?: string };
    if (!res.ok) throw new KumuError(data.error ?? `Live API: HTTP ${res.status}`);
    return data as T;
  };
  if (ack) return request(`/api/live/feedback/${ack}`, "completed");
  const { feedback } = await request<{ feedback: { id: string; image: string } | null }>("/api/live/feedback?wait=1");
  if (!feedback) return { type: "timeout" };
  if (!/^[a-f0-9]{12}$/.test(feedback.id) || typeof feedback.image !== "string") throw new KumuError("Live API の指示形式が不正。kumu live の版を揃える");
  const dir = resolve(outDir!);
  mkdirSync(dir, { recursive: true });
  const imagePath = join(dir, `${feedback.id}.png`);
  writeFileSync(imagePath, Buffer.from(feedback.image, "base64"));
  const { image: _, ...data } = feedback;
  const result = { ...data, status: "received", imagePath };
  const feedbackPath = join(dir, `${feedback.id}.json`);
  writeFileSync(feedbackPath, JSON.stringify(result, null, 2) + "\n");
  await request(`/api/live/feedback/${feedback.id}`, "received");
  return { type: "feedback", ...result, feedbackPath };
}
