import { expect, test } from "bun:test";
import { prepareDeck, breakLines, loadDeck } from "../src/engine.ts";
import { encodeDeck } from "../src/google/deck.ts";
import { pagesOf } from "../src/google/build.ts";

const page = { apiVersion: "slides/v1", kind: "page", title: "コード", body: [{ type: "code", code: "const x = 1;" }] };
const options = { copyright: "© Example", logWarnings: false };

test("再エンコードしても論理 ID の Scene とメタ情報を変更せず、物理 ID の場所を別々に引ける", async () => {
  const p = prepareDeck(page, options), original = JSON.stringify(p.scene);
  const codeIds = [...p.meta.codeIds];
  Object.freeze(p.meta.codeIds); Object.freeze(p.meta.pageLayouts);
  const a = encodeDeck(p.scene, p.meta, "r0"), b = encodeDeck(p.scene, p.meta, "r1");
  expect(JSON.stringify(p.scene)).toBe(original);
  expect(p.meta.codeIds).toEqual(codeIds);
  expect(a.codeIds.every((id) => id.startsWith("r0_"))).toBe(true);
  expect(b.codeIds.every((id) => id.startsWith("r1_"))).toBe(true);
  expect(a.codeIds.map((id) => a.specLocs[id])).toEqual(b.codeIds.map((id) => b.specLocs[id]));
  expect(Object.values(pagesOf(a, a.reqs)[1])).toEqual(Object.values(pagesOf(b, b.reqs)[1]));
  const loaded = await loadDeck(page, options), before = loaded.deck;
  breakLines(loaded, []); breakLines(loaded, []);
  expect(loaded.deck.scene).toBe(before.scene);
  expect(loaded.deck.codeIds).toEqual(before.codeIds);
  expect(loaded.deck.run).toBe(before.run);
  const ids = await Promise.all(Array.from({ length: 20 }, () => loadDeck(page, options)));
  expect(new Set(ids.map((l) => l.deck.run)).size).toBe(ids.length);
  for (const l of ids) expect(`${l.deck.slides[0]}k12345678h0123456789abcdef`.length).toBeLessThanOrEqual(50);
});
