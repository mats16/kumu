// ブラウザーの指示を Agent が受け取るまで保つ。スライドと Canvas の live が共有し、live-poll は id と image だけを前提にする。
import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { KumuError } from "@kumu/core/errors";
import { jsonBody, liveError } from "./app.ts";

export type FeedbackStatus = "queued" | "received" | "completed";

export function createFeedbackQueue<T extends { id: string; status: FeedbackStatus }, S>(summary: (item: T) => S, changed: () => void) {
  const items = new Map<string, T>();
  const waiters = new Set<() => void>();
  const wakeAll = () => { for (const wake of waiters) wake(); };
  const next = () => [...items.values()].find((f) => f.status !== "completed");
  return {
    close: wakeAll,
    summaries: (): S[] => [...items.values()].map(summary),
    newId: () => randomBytes(6).toString("hex"),
    checkRoom(): void {
      if ([...items.values()].filter((f) => f.status !== "completed").length >= 20) throw liveError("20 requests are pending. Wait for the agent to process them and try again.", "未処理の指示が 20 件ある。Agent が処理してから送り直す");
    },
    add(entry: T): S {
      for (const [key, value] of items) if (value.status === "completed") items.delete(key);
      items.set(entry.id, entry);
      wakeAll();
      changed();
      return summary(entry);
    },
    /** GET /api/<形式>/feedback/next（wait=1 で最大 50 秒待つ）と、GET・PATCH /api/<形式>/feedback/:id */
    routes: new Hono()
      .get("/next", async (c) => {
        if (!next() && c.req.query("wait") === "1") {
          const signal = c.req.raw.signal;
          await new Promise<void>((done) => {
            const finish = () => { clearTimeout(timer); waiters.delete(finish); signal.removeEventListener("abort", finish); done(); };
            const timer = setTimeout(finish, 50_000);
            waiters.add(finish);
            signal.addEventListener("abort", finish);
          });
        }
        return c.json({ feedback: next() ?? null });
      })
      .get("/:id{[a-f0-9]{12}}", (c) => {
        const entry = items.get(c.req.param("id"));
        return entry ? c.json(summary(entry) as object) : c.json({ error: c.req.header("X-Kumu-Language") === "en" ? "Instruction not found. Check the received id." : "指示が見つからない。受信した id を確かめる" }, 404);
      })
      .patch("/:id{[a-f0-9]{12}}", jsonBody, (c) => {
        const entry = items.get(c.req.param("id")), body = c.req.valid("json");
        if (!entry) return c.json({ error: c.req.header("X-Kumu-Language") === "en" ? "Instruction not found. Check the received id." : "指示が見つからない。受信した id を確かめる" }, 404);
        if (body.status !== "received" && body.status !== "completed") throw new KumuError("status は received か completed にする");
        if (entry.status !== "completed") entry.status = body.status;
        changed();
        return c.json(summary(entry) as object);
      }),
  };
}
