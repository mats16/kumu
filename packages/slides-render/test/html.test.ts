import { expect, test } from "bun:test";
import { memoryFs } from "@kumu/core/fs";
import type { SceneDeck } from "@kumu/core/scene";
import { imageResolver } from "../src/html.ts";

test("画像の埋め込みは期限付きで取得し、取得失敗をほかの画像と分ける", async () => {
  const refs = ["https://example.com/image.gif", "https://example.com/fail.gif", "/local.gif"];
  const deck: SceneDeck = { format: "kumu-scene/1", title: "", pageSize: { w: 100, h: 100 }, themeName: "standard", font: "", mono: "", cornerRadius: 0, copyright: "", composer: "default", textLayout: "resolved", diagnostics: [],
    pages: [{ id: "p1", pageLayout: "page", notes: "", nodes: refs.map((ref) => ({ kind: "image", id: ref, ref, rect: { x: 0, y: 0, w: 10, h: 10 } })) }] };
  const signals: AbortSignal[] = [];
  const resolve = await imageResolver(deck, memoryFs({ "/local.gif": "local" }), async (url, init) => {
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    signals.push(init!.signal!);
    if (url.includes("fail")) throw new Error("unavailable");
    return new Response("remote", { headers: { "content-type": "image/gif" } });
  });
  expect(signals).toHaveLength(2);
  expect(resolve(refs[0]!)).toBe("data:image/gif;base64,cmVtb3Rl");
  expect(resolve(refs[1]!)).toBeNull();
  expect(resolve(refs[2]!)).toBe("data:image/gif;base64,bG9jYWw=");
});
