import { expect, test } from "bun:test";
import { NUM, NUM_ALL } from "../src/textlint.ts";

test("和文直後・全角・通貨の数字を拾い、識別子内の数字を拾わない", () => {
  expect(Array.from("約3倍 売上は70億 ３倍 $0.25 $10 M2M".matchAll(NUM_ALL), (m) => m[0])).toEqual(["3倍", "70億", "３倍", "$0.25", "$10"]);
  expect(NUM.test("M2M")).toBe(false);
});

test("通貨の数値は句読点を除き、符号と単位を保持する", () => {
  const text = "$10. $0.25, $1,000.00. -10% +10% 10億ドル $-10 -$10 $10M 10M USD";
  expect(Array.from(text.matchAll(NUM_ALL), (m) => m[0])).toEqual(["$10", "$0.25", "$1,000.00", "-10%", "+10%", "10億ドル", "$-10", "-$10", "$10M", "10M USD"]);
});
