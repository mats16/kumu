import { expect, test } from "bun:test";
import { arrowHead, drawNode } from "../src/node-svg.ts";

test("軸を詰められない塗り矢印は Google と同じく終点の先に矢じりを描く", () => {
  const head = (x: number, y: number) => arrowHead("FILL_ARROW", [x, y], [0, 0], 1.25, "#000");
  expect(head(2.88, 0)).toEqual(['<path d="M10.38 0L2.26 2.96L2.26 -2.96Z" fill="#000"/>', 0]);
  expect(head(0, -3)[0]).toContain("M0 -10.5");
  expect(head(17.28, 0)[0]).toContain("M17.28 0");
});

test("短い線でも図形に接続した側の矢じりは接続点を越えない", () => {
  const line = { kind: "line", id: "a", category: "STRAIGHT", x1: 0, y1: 0, x2: 7.2, y2: 0,
    width: 1.25, color: { hex: "000000" }, startArrow: "FILL_ARROW", endArrow: "FILL_ARROW" } as const;
  const connection = { nodeId: "card", site: 1 };
  const svg = drawNode({ ...line, startConnection: connection, endConnection: connection }, {});
  expect(svg).toContain("M0 0L8.1 ");
  expect(svg).toContain("M7.2 0L-0.9 ");
});
