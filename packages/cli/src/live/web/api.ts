// 画面から live の API を呼ぶ。スライドは /api/slides、Canvas は /api/canvas（受けたあとの指示の取り出しは live-poll と共通の /api/feedback）。応答の型はサーバーのルートから Hono RPC で引く（手で写さない）。
import { hc } from "hono/client";
import type { CanvasApi } from "../server/canvas.ts";
import type { SlidesApi } from "../server/slides.ts";

export const slidesApi = hc<SlidesApi>("/api/slides");
export const canvasApi = hc<CanvasApi>("/api/canvas");

/** 失敗した応答は、サーバーが書いた日本語の理由で投げる */
export async function call<T>(request: Promise<{ ok: boolean; status: number; json(): Promise<T> }>): Promise<Exclude<T, { error: string }>> {
  const res = await request;
  const data = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as Exclude<T, { error: string }>;
}
