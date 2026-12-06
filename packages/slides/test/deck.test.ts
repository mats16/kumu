// fixtures/slides/<theme>/resolved.json を、specPage と同じ呼び出しで Deck に流し、要求・マスター・presentations.get の形を期待値（fixtures/slides）と比べる。
import { expect, test } from "bun:test";
import { join } from "node:path";
import { compileDeck, type DeckInput } from "../src/compile-deck.ts";
import { toSvg } from "../src/svg.ts";
import { matchFx, readFx } from "./fixtures.ts";
import { replay, THEMES } from "./replay.ts";

for (const theme of THEMES)
  test(`deck ${theme}`, () => {
    const r = replay(theme);
    matchFx(`slides/${theme}/masters.json`, r.masters);
    matchFx(`slides/${theme}/meta.json`, r.meta);
    matchFx(`slides/${theme}/requests.json`, r.requests);
    matchFx(`slides/${theme}/local.json`, r.local);
  });

// #29: 見出し行の空のセルは Google でも SVG でも 14 pt の 1 行の高さに伸びる。今日の線とバーは、その伸びた行の境目に合わせる
test("ガントの今日の線は、SVG に描いた表の本文の上端から下端まで引く", async () => {
  const deck = { apiVersion: "slides/v1", kind: "deck", name: "ガント", pages: [join(import.meta.dir, "../../../fixtures/samples/gantt.json")] };
  const p = (await compileDeck(deck as DeckInput, { copyright: "© Example" })).presentation!;
  const ys = [...new Set([...toSvg(p, 0).matchAll(/<path d="M[\d.]+ ([\d.]+)H/g)].map((m) => Number(m[1])))];
  const line = p.slides![0]!.pageElements!.find((e: { line?: unknown }) => e.line)! as any, top = line.transform!.translateY! / 12700;
  expect(top).toBeCloseTo(ys[1]!, 1);
  expect(top + line.size!.height!.magnitude! * line.transform!.scaleY! / 12700).toBeCloseTo(ys.at(-1)!, 1);
});
