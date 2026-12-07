import { expect, test } from "bun:test";
import { segmentText } from "../src/budoux.ts";
import fx from "../../../fixtures/text.json";

test("BudouX の切れ目は期待値（fixtures/text.json）と同じ", () => {
  const want = Object.entries(fx.phrases).filter(([, v]) => v !== null) as [string, number[]][];
  const bad = want.filter(([t, v]) => JSON.stringify([...segmentText(t)].sort((a, b) => a - b)) !== JSON.stringify(v));
  expect(bad.slice(0, 3)).toEqual([]);
});
