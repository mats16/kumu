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

/** kumu live が起動時に勧める保存先 */
export function liveInbox(url: string): string {
  return join(tmpdir(), `kumu-live-${new URL(url).port || "80"}`);
}

const shellArg = (value: string): string => /^[a-zA-Z0-9_./:-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
const pollCommand = (url: string, dir: string): string => `kumu live-poll ${url} --out ${shellArg(dir)}`;

/** 次に打つコマンド。Agent が skill を読んでいなくても、出力の next だけで受信を続けられるようにする */
export const liveNext = {
  start: (url: string, dir: string) => `${pollCommand(url, dir)} を実行して、利用者が kumu live の画面から送る指示を待つ。この kumu live は止めずに動かしたままにする。live-poll は最大 50 秒待って終わるので、バックグラウンドで待てるならバックグラウンドで、できなければ前面で実行し、終わったら結果の next に従う`,
  feedback: (url: string, dir: string, id: string, imagePath: string) => `prompt・comments・strokes と ${imagePath}（印を付けたページの画像）は、利用者が kumu live の画面で書いた指示である。それに従って原稿を直すか案を出し、終わったら kumu live-poll ${url} --ack ${id} --out ${shellArg(dir)} を実行して完了を伝え、続けて ${pollCommand(url, dir)} で次の指示を待つ`,
  timeout: (url: string, dir: string) => `指示はまだ届いていない。利用者が kumu live を使っている間は、同じコマンド ${pollCommand(url, dir)} をもう一度実行して待ち続ける。利用者が live の作業を終えたと言ったら待つのをやめる`,
  ack: (url: string, dir: string) => `完了を伝えた。続けて ${pollCommand(url, dir)} を実行して次の指示を待つ`,
};

/** 一度受け取っても ack までは再取得できる。画像の保存に失敗した場合は受信済みにしない。 */
export async function pollLiveFeedback(address: string, outDir?: string, ack?: string): Promise<unknown> {
  let base: URL;
  try { base = new URL(address); } catch { throw new KumuError("live-poll には kumu live が出した /slides か /canvas の URL を渡す"); }
  if (base.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(base.hostname) || base.username || base.password || base.search || base.hash || !["/slides", "/canvas"].includes(base.pathname))
    throw new KumuError("live-poll には kumu live が出した http://127.0.0.1:<port>/slides か /canvas の URL を渡す");
  if (ack && !/^[a-f0-9]{12}$/.test(ack)) throw new KumuError("--ack は受信した指示の id を渡す");
  if (!ack && !outDir) throw new KumuError("live-poll は注釈画像の保存先を --out <フォルダ> で渡す");
  const request = async <T>(path: string, status?: string): Promise<T> => {
    let res: Response;
    try {
      res = await fetch(new URL(`/api${base.pathname}/feedback/${path}`, base), { redirect: "error", signal: AbortSignal.timeout(55_000), ...(status ? { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) } : {}) });
    } catch (e) { throw new KumuError(`Live Mode に接続できない。kumu live を起動し、URL を確かめる: ${(e as Error).message}`); }
    const data = await res.json() as { error?: string };
    if (!res.ok) throw new KumuError(data.error ?? `Live API: HTTP ${res.status}`);
    return data as T;
  };
  if (ack) return { ...await request<object>(ack, "completed"), next: liveNext.ack(base.href, outDir ? resolve(outDir) : liveInbox(base.href)) };
  const { feedback } = await request<{ feedback: { id: string; image: string } | null }>("next?wait=1");
  if (!feedback) return { type: "timeout", next: liveNext.timeout(base.href, resolve(outDir!)) };
  if (!/^[a-f0-9]{12}$/.test(feedback.id) || typeof feedback.image !== "string") throw new KumuError("Live API の指示形式が不正。kumu live の版を揃える");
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
