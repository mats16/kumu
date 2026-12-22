import { expect, test } from "bun:test";
import { arrowHead, drawNode } from "../src/node-svg.ts";

test("軸を詰められない塗り矢印は Google と同じく終点の先に矢じりを描く", () => {
  const head = (x: number, y: number) => arrowHead("FILL_ARROW", [x, y], [0, 0], 1.25, "#000");
  expect(head(2.88, 0)).toEqual(['<path d="M10.38 0L2.26 2.96L2.26 -2.96Z" fill="#000"/>', 0]);
  expect(head(0, -3)[0]).toContain("M7.5 -3");
  expect(head(17.28, 0)[0]).toContain("M17.28 0");
});

test.each([[7.2, 0], [0, 7.2], [-7.2, 0], [0, -7.2], [4, 4], [-4, -4]])("極短い塗り矢じりは接続の有無によらず Google と同じ右向きになる: %#", (endX, endY) => {
  const line = { kind: "line", id: "a", category: "STRAIGHT", x1: 0, y1: 0, x2: endX, y2: endY,
    width: 1.25, color: { hex: "000000" }, endArrow: "FILL_ARROW" } as const;
  const connection = { nodeId: "card", site: 1 };
  for (const startConnection of [undefined, connection]) for (const endConnection of [undefined, connection]) {
    const svg = drawNode({ ...line, startConnection, endConnection }, {});
    expect(svg).toContain(`M${Number((endX + 7.5).toFixed(2))} ${endY}`);
  }
});

test("反転した極短線も、Google の座標系で右向きになる", () => {
  const head = arrowHead("FILL_ARROW", [0, 0], [7.2, 0], 1.25, "#000", [-1, 0, 0, -1, 0, 0]);
  expect(head).toEqual(['<path d="M-7.5 0L0.63 -2.96L0.63 2.96Z" fill="#000"/>', 0]);
  expect(arrowHead("FILL_ARROW", [0, 0], [7.2, 0], 1.25, "#000", [0, 1, -1, 0, 0, 0]))
    .toEqual(['<path d="M0 -7.5L2.96 0.63L-2.96 0.63Z" fill="#000"/>', 0]);
});

test("軸を詰められる接続線の矢じりは接続点に収まる", () => {
  const line = { kind: "line", id: "a", category: "STRAIGHT", x1: 0, y1: 0, x2: 17.28, y2: 0,
    width: 1.25, color: { hex: "000000" }, startArrow: "FILL_ARROW", endArrow: "FILL_ARROW" } as const;
  const connection = { nodeId: "card", site: 1 };
  const svg = drawNode({ ...line, startConnection: connection, endConnection: connection }, {});
  expect(svg).toContain("M0 0L8.1 ");
  expect(svg).toContain("M17.28 0L9.18 ");
});
