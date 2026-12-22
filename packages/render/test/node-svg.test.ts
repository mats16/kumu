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
  const line = { kind: "line", id: "a", category: "STRAIGHT", x1: 7.2, y1: 0, x2: 0, y2: 0,
    width: 1.25, color: { hex: "000000" }, startArrow: "FILL_ARROW", endArrow: "FILL_ARROW" } as const;
  for (const transform of [[-1, 0, 0, -1, 0, 0], [0, 1, -1, 0, 0, 0]] as const) {
    const svg = drawNode({ ...line, transform }, {});
    expect(svg).toContain('M7.5 0L-0.62 2.96L-0.62 -2.96Z');
  }
});

test("軸を詰められる接続線の矢じりは接続点に収まる", () => {
  const line = { kind: "line", id: "a", category: "STRAIGHT", x1: 0, y1: 0, x2: 17.28, y2: 0,
    width: 1.25, color: { hex: "000000" }, startArrow: "FILL_ARROW", endArrow: "FILL_ARROW" } as const;
  const connection = { nodeId: "card", site: 1 };
  const svg = drawNode({ ...line, startConnection: connection, endConnection: connection }, {});
  expect(svg).toContain("M0 0L8.1 ");
  expect(svg).toContain("M17.28 0L9.18 ");
});

test("親の変形は線の両端には座標として、ほかの部品には行列として一度だけ適用する", () => {
  const transform = [0, 2, -0.5, 0, 100, 20] as const;
  const line = { kind: "line", id: "line", category: "STRAIGHT", x1: 0, y1: 0, x2: 0, y2: 10,
    width: 1.25, color: { hex: "000000" }, startArrow: "FILL_ARROW", endArrow: "FILL_ARROW" } as const;
  const shape = { kind: "shape", id: "shape", rect: { x: 0, y: 0, w: 10, h: 10 }, shapeType: "RECTANGLE", fill: { hex: "000000" } } as const;
  const grouped = drawNode({ kind: "group", id: "group", transform, children: [line, { kind: "group", id: "nested", children: [shape] }] }, {});
  expect(grouped).toBe(`<g data-kumu-id="group">${drawNode({ ...line, transform }, {})}<g data-kumu-id="nested">${drawNode({ ...shape, transform }, {})}</g></g>`);
  expect(grouped).toContain('M107.5 20L99.38 22.96L99.38 17.04Z');
  expect(grouped).toContain('M102.5 20L94.38 22.96L94.38 17.04Z');
  expect(grouped.match(/transform=/g)).toHaveLength(1);
});
