import { expect, test } from "bun:test";
import { Hono } from "hono";
import { createEvents } from "../src/live/server/events.ts";

test("SSE は接続時の session と state を、新しい通知より先に送る", async () => {
  const events = createEvents();
  let version = 0;
  const app = new Hono().get("/", (c) => events.stream(c, () => {
    const initial = version;
    queueMicrotask(() => events.send("state", { version: ++version }));
    return [["session", { title: "表示中" }], ["state", { version: initial }]];
  }));
  // 再接続でも同じ順番で、その時点の値から始まる
  for (let connect = 0; connect < 2; connect++) {
    const response = await app.request("/");
    const reader = response.body!.getReader(), decoder = new TextDecoder();
    let data = "";
    try {
      while (data.split("\n\n").length < 4) {
        const chunk = await reader.read();
        if (chunk.done) throw Error("SSE が途中で閉じた");
        data += decoder.decode(chunk.value, { stream: true });
      }
      expect(data.trim().split("\n\n")).toEqual([
        'event: session\ndata: {"title":"表示中"}',
        `event: state\ndata: {"version":${connect}}`,
        `event: state\ndata: {"version":${connect + 1}}`,
      ]);
    } finally { await reader.cancel(); }
  }
});
