// 画面から live の API を呼ぶ。スライドは /api/slides、Canvas は /api/canvas。応答の型はサーバーのルートから Hono RPC で引く（手で写さない）。
import { hc } from "hono/client";
import { createContext } from "preact";
import { useContext } from "preact/hooks";
import type { Conversation } from "../claude-history.ts";
import type { ChatApi } from "../server/chat.ts";
import type { CanvasApi } from "../server/canvas.ts";
import type { SlidesApi } from "../server/slides.ts";

export function clients(previewId: string, channel = false) {
  const options = { headers: () => ({ "X-Kumu-Preview": previewId, "X-Kumu-Language": document.documentElement.lang }) };
  return {
    channel,
    async history(signal: AbortSignal): Promise<Conversation | null> {
      const response = await fetch("/api" + location.pathname + "/history", { headers: options.headers(), signal });
      return response.ok ? (await response.json()).conversation : null;
    },
    chatApi: hc<ChatApi>("/api" + location.pathname, options),
    slidesApi: hc<SlidesApi>("/api" + location.pathname, options),
    canvasApi: hc<CanvasApi>("/api" + location.pathname, options),
  };
}
export const LiveApi = createContext(clients(""));
export const useApi = () => useContext(LiveApi);

/** 失敗した応答は、サーバーが返した理由で投げる */
export async function call<T>(request: Promise<{ ok: boolean; status: number; json(): Promise<T> }>): Promise<Exclude<T, { error: string }>> {
  const res = await request;
  const data = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as Exclude<T, { error: string }>;
}
