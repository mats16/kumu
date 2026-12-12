import { expect, test } from "bun:test";
import { prepareDeck, breakLines, loadDeck } from "../src/prepare-deck.ts";
import { encodeDeck } from "../src/presentation/deck.ts";
import { indexPageRequests } from "../src/presentation/page-identity.ts";

const page = { apiVersion: "slides/v1", kind: "page", title: "コード", body: [{ type: "code", code: "const x = 1;" }] };
const options = { copyright: "© Example", logWarnings: false };

test("再エンコードしても論理 ID の Scene とメタ情報を変更せず、物理 ID の場所を別々に引ける", async () => {
  const p = prepareDeck(page, options), original = JSON.stringify(p.scene);
  const codeIds = [...p.meta.codeIds];
  Object.freeze(p.meta.codeIds); Object.freeze(p.meta.pageLayouts);
  const a = encodeDeck(p.scene, p.meta, "r0").deck, b = encodeDeck(p.scene, p.meta, "r1").deck;
  expect(JSON.stringify(p.scene)).toBe(original);
  expect(p.meta.codeIds).toEqual(codeIds);
  expect(a.codeIds.every((id) => id.startsWith("r0_"))).toBe(true);
  expect(b.codeIds.every((id) => id.startsWith("r1_"))).toBe(true);
  expect(a.codeIds.map((id) => a.specLocs[id])).toEqual(b.codeIds.map((id) => b.specLocs[id]));
  expect(Object.values(indexPageRequests(a, a.reqs).hashes)).toEqual(Object.values(indexPageRequests(b, b.reqs).hashes));
  const loaded = await loadDeck(page, options), before = loaded.deck;
  breakLines(loaded, []); breakLines(loaded, []);
  expect(loaded.deck.scene).toBe(before.scene);
  expect(loaded.deck.codeIds).toEqual(before.codeIds);
  expect(loaded.deck.run).toBe(before.run);
  const ids = await Promise.all(Array.from({ length: 20 }, () => loadDeck(page, options)));
  expect(new Set(ids.map((l) => l.deck.run)).size).toBe(ids.length);
  for (const l of ids) expect(`${l.deck.slides[0]}k12345678h0123456789abcdef`.length).toBeLessThanOrEqual(50);
});

test("表紙の kicker は省ける。省いた表紙は kicker が空の文字の表紙と同じ要求になる", async () => {
  const cover = (extra: Record<string, unknown>) => ({ apiVersion: "slides/v1", kind: "page", type: "cover", title: "データ基盤の見直し", ...extra });
  const hashes = async (extra: Record<string, unknown>) => {
    const l = await loadDeck(cover(extra), options);
    return Object.values(indexPageRequests(l.deck, l.requests).hashes);
  };
  const omitted = await hashes({});
  expect(omitted).toEqual(await hashes({ kicker: "" }));
  expect(omitted).not.toEqual(await hashes({ kicker: "社内勉強会" }));
});
