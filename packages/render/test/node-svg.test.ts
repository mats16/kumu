import { expect, test } from "bun:test";
import { arrowHead } from "../src/node-svg.ts";

test("軸を詰められない塗り矢印は Google と同じく終点の先に矢じりを描く", () => {
  const head = (x: number, y: number) => arrowHead("FILL_ARROW", [x, y], [0, 0], 1.25, "#000");
  expect(head(2.88, 0)).toEqual(['<path d="M10.38 0L2.26 2.96L2.26 -2.96Z" fill="#000"/>', 0]);
  expect(head(0, -3)[0]).toContain("M0 -10.5");
  expect(head(17.28, 0)[0]).toContain("M17.28 0");
});
