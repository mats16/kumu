// 画面へ SSE で今の値を送る。送るのはどちらも値を丸ごと入れた session と state だけで、履歴も再送も持たない。
// 切れたら EventSource が自分でつなぎ直し、そのときに今の値がまた届く。
import type { Context } from "hono";
import { streamSSE, type SSEStreamingApi } from "hono/streaming";

export type Events = {
  send(event: "session" | "state", data: unknown): void;
  /** GET /api/events。接続のたびに current() の値を先に送る */
  stream(c: Context, current: () => [event: "session" | "state", data: unknown][]): Response;
};

export function createEvents(): Events {
  const clients = new Set<SSEStreamingApi>();
  return {
    send(event, data) {
      const text = JSON.stringify(data);
      for (const s of clients) void s.writeSSE({ event, data: text }).catch(() => clients.delete(s));
    },
    stream: (c, current) => streamSSE(c, async (s) => {
      clients.add(s);
      await Promise.all(current().map(([event, data]) => s.writeSSE({ event, data: JSON.stringify(data) })));
      await new Promise<void>((done) => s.onAbort(done));
      clients.delete(s);
    }),
  };
}
