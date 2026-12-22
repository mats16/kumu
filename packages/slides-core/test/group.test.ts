import { specColor } from "@kumu/elements/spec/md";
import { expect, test } from "bun:test";
import { createSpecEnv, ElementLayout } from "../src/spec/element-layout.ts";
import { connectArrows } from "../src/spec/elements/arrow.ts";
import { placeItems } from "../src/spec/elements/container.ts";

function layout(...items: object[]) {
  const sp = new ElementLayout("", null, createSpecEnv());
  placeItems(sp, items, 0, 0, 12, 0, "body", { frame: 5 });
  connectArrows(sp);
  return sp;
}
const a = { type: "box", id: "a", x: 0, y: 0, w: 2, h: 1, borderColor: "RULE" };
const b = { ...a, id: "b", x: 6, h: 3 };
const arrow = { type: "arrow", from: "a", to: "b", fromOffset: 0.25, toOffset: -0.75 };

test("入れ子の囲みを移動すると子と矢印の始点が移り、外の終点は動かない", () => {
  for (const x of [0, 1]) {
    const sp = layout({ type: "group", x, y: 0, w: 4, h: 3, title: "VPC", items: [
      { type: "group", id: "cluster", title: "Kubernetes", icon: "logos:kubernetes", x: 0.5, y: 0.5, w: 3, h: 2, items: [
        { ...a, x: 0.5, y: 0.75 }] }] }, b, { ...arrow, toOffset: 0.5 });
    expect(sp.ids.get("a")).toEqual([x + 1, 1.25, 2, 1]);
    expect(sp.anchors.has("cluster")).toBe(true);
    expect(sp.lines[0]![1]).toEqual([[x + 3, 2], [6, 2]]);
    expect(sp.out.at(-1)).not.toHaveProperty("link");
  }
});

test("辺ごとのずれを折れ線・直角・U 字の経路と矢じりに反映する", () => {
  const bent = layout(a, b, { ...arrow, from: "a.right", to: "b.left", toOffset: 0.5 });
  expect(bent.lines[0]![1]).toEqual([[2, 0.75], [4, 0.75], [4, 2], [6, 2]]);
  expect(bent.out.filter(c => c.call === "arrow").map(c => c.head)).toEqual([false, false, true]);
  const elbow = layout(a, { ...b, y: 2 }, { ...arrow, from: "a.right", to: "b.top" });
  expect(elbow.lines[0]![1]).toEqual([[2, 0.75], [6.25, 0.75], [6.25, 2]]);
  const u = layout(a, b, { ...arrow, from: "a.bottom", to: "b.bottom" }).lines[0]![1];
  expect(u[0]).toEqual([1.25, 1]);
  expect(u.at(-1)).toEqual([6.25, 3]);
});

test("囲みの外、重複 ID、端点の混在と辺を超すずれを拒否する", () => {
  const group = { type: "group", x: 0, y: 0, w: 3, h: 2, items: [a] };
  expect(() => layout({ ...group, items: [b] })).toThrow("exceeds the frame");
  expect(() => layout(group, a)).toThrow("duplicate id");
  expect(() => layout(a, b, { ...arrow, offset: 0 })).toThrow("Omit offset");
  expect(() => layout(a, { ...arrow, to: [5, 1] })).toThrow("IDs at both ends");
  expect(() => layout(a, b, { ...arrow, fromOffset: -0.5 })).toThrow("fromOffset");
  expect(() => layout(a, b, { ...arrow, to: "b.top", from: "a.top", toOffset: 1 })).toThrow("toOffset");
});

test("囲みの中を結ぶ図には横一列への変更を勧めず、単純な横並びには勧める", () => {
  const middle = { ...a, id: "middle", x: 3 };
  const edge = { type: "arrow", from: "a", to: "middle" };
  const suggest = (item: object) => layout(a, item, b, edge).warns.some(w => w.message.includes("horizontal flow"));
  expect(suggest(middle)).toBe(true);
  expect(suggest({ type: "group", x: 2.75, y: 0, w: 2.5, h: 1.5, items: [{ ...middle, x: 0.25, y: 0.25 }] })).toBe(false);
});

test("塗りのある囲みには文字一つを置けるが、単独の箱と文字の重ね置きは止める", () => {
  const label = { type: "text", text: "DB", x: 0.25, y: 0.25, w: 1 };
  const panel = { ...a, backgroundColor: "PANEL" };
  layout({ ...panel, type: "group", items: [label] }).loneText();
  expect(() => layout(panel, label).loneText()).toThrow("text overlays");
});

test("角丸の円弧からも番号を離す", () => {
  const env = createSpecEnv();
  const sp = new ElementLayout("", null, createSpecEnv({ theme: { ...env.theme, radius: 0.5 } }));
  placeItems(sp, [
    { type: "group", x: 1.5, y: 1, w: 3, h: 2, items: [{ ...a, x: 0.5, y: 0.5 }] },
    { type: "arrow", from: [1, 1.16], to: [2.32, 1.16], num: 1, arrowhead: false },
  ], 0, 0, 12, 0, "body", { frame: 5 });
  connectArrows(sp);
  const [x, y, w, h] = sp.placed.find(([kind]) => kind === "num")![2];
  expect(Math.abs(Math.hypot(x + w / 2 - 2, y + h / 2 - 1.5) - 0.5)).toBeGreaterThan(w / 2);
});

test("通常の余白が取れない短い線でも枠から番号を離す", () => {
  const sp = layout({ ...a, h: 4 }, { type: "arrow", from: [1.8, 2], to: [2.3, 2], arrowhead: false, num: 1 });
  const [x, , w] = sp.placed.find(([kind]) => kind === "num")![2];
  expect(x).toBeGreaterThan(2.03);
  expect(x + w).toBeLessThanOrEqual(2.3);
});

test("U 字で始点と終点の指定位置を自動配置に使わない", () => {
  const u = { type: "arrow", from: "a.bottom", to: "b.bottom" };
  const fixed = { ...u, fromOffset: 1 / 3, toOffset: 0.8 };
  for (const arrows of [[u, fixed], [fixed, u]]) {
    const sp = layout(a, { ...b, x: 4, h: 1 }, ...arrows);
    const lines = sp.lines.map(([, pts]) => pts);
    expect(lines.map(p => p[0]![0]).sort()).toEqual([2 / 3, 1 + 1 / 3]);
    expect(lines.map(p => p.at(-1)![0]).sort()).toEqual([4 + 2 / 3, 5.8]);
  }
});

test("暗い囲みの見出しアイコンは背景に合わせ、明示色を優先する", () => {
  for (const iconColor of [undefined, "ACCENT"]) {
    const sp = layout({ type: "group", backgroundColor: "INVERSE", icon: "tabler:server", ...(iconColor ? { iconColor } : {}),
      title: "API", x: 0, y: 0, w: 4, h: 3, items: [{ ...a, x: 1, y: 1 }] });
    expect(sp.out.find(c => c.call === "icon")!.color).toBe(sp.env.hexOf(specColor(iconColor ?? "ON_INVERSE")));
  }
});

test("中央に線がある辺では逆向きの指定端点があっても自動の端点を行き先側に置く", () => {
  for (const sign of [1, -1]) {
    const sp = layout({ ...a, x: 4 }, { ...a, id: "fixed", x: 4 - sign * 4 }, { ...a, id: "auto", x: 4 + sign * 4 },
      { type: "arrow", from: [5, 1], to: [5, 2] },
      { type: "arrow", from: "a.bottom", to: "fixed.bottom", fromOffset: sign * 0.8 },
      { type: "arrow", from: "auto.bottom", to: "a.bottom" });
    const end = sp.lines.find(([, pts]) => pts[0]![0] === 5 + sign * 4)![1].at(-1)!;
    expect((end[0] - 5) * sign).toBeGreaterThan(0);
    expect(end[0]).not.toBeCloseTo(5 + sign * 0.8);
  }
});
