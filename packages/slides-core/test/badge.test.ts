import { expect, test } from "bun:test";
import { contrast } from "@kumu/core/color";
import { memoryFs } from "@kumu/core/fs";
import type { SceneNode } from "@kumu/core/scene";
import { compileDeck, defineComposer, type Composer } from "../src/compile-deck.ts";
import { compileToSceneDetailed } from "../src/layout/compile-scene.ts";
import { composerCardShape, resolveComposer } from "@kumu/elements/composer";
import { BADGE_H } from "@kumu/elements/layouts";
import { badgeW } from "../src/layout/page-layout.ts";
import { DEFAULT_THEME_CONTEXT, hexOf } from "@kumu/elements/theme";
import { specColor } from "@kumu/elements/spec/md";
import { createSpecEnv, ElementLayout } from "@kumu/slides-core/spec/element-layout";
import { resolveElementBadges } from "@kumu/slides-core/spec/elements/badge";
import { placeItems } from "@kumu/slides-core/spec/elements/container";
import { connectArrows } from "@kumu/slides-core/spec/elements/arrow";
import type { DrawCall } from "@kumu/slides-core/spec/draw";
import { rectCross, type Rect } from "@kumu/slides-core/spec/geometry";

const opts = { copyright: "© Example", logWarnings: false };
const image = { type: "image", src: "https://example.com/image.png", h: 1 };
const page = (body: object[], extra: object = {}, composer?: string | Composer) => compileToSceneDetailed({ apiVersion: "slides/v1", kind: "page", title: "題", body, ...extra }, { ...opts, composer });
const badges = (p: ReturnType<typeof page>) => p.meta.resolved[0]!.els.filter((c): c is Extract<DrawCall, {call: "text"}> => c.call === "text" && c.loc.endsWith(".badge"));
const solve = (items: object[], chrome: Rect[] = []) => {
  const sp = new ElementLayout("", null, createSpecEnv());
  placeItems(sp, items, 0, 1, 10, 0.2, "body", { frame: 5 });
  resolveElementBadges(sp, chrome.map(([x, y, w, h]) => [x, y + 1, w, h]));
  return sp;
};
const flatten = (ns: readonly SceneNode[]): SceneNode[] => ns.flatMap((n) => n.kind === "group" ? [n, ...flatten(n.children)] : [n]);

test("部品の札は文字列とオブジェクトで同じ出力になり、ページの札とは既定色が異なる", () => {
  expect(page([{ type: "card", title: "案", badge: "推奨" }]).scene).toEqual(page([{ type: "card", title: "案", badge: { text: "推奨" } }]).scene);
  const p = page([{ type: "card", title: "案", badge: "推奨" }], { badges: [{ text: "Beta" }] });
  expect(badges(p)[0]!.fill).toBe(specColor("RULE"));
  expect(badges(p)[0]!.size).toBe(10);
  expect(badges(p)[0]!.fit).toBe(false);
});

test("札は枠線色に連動し、縁と塗りが同じなら縁の色の枠線札にし、文字は番号の丸と同じ markInk で選ぶ", () => {
  for (const [extra, fill, line] of [
    [{}, "RULE", undefined], [{ borderColor: "ACCENT" }, "ACCENT", undefined],
    [{ backgroundColor: "INVERSE", borderColor: "INVERSE" }, "CARD", "INVERSE"],
    [{ backgroundColor: "ACCENT", borderColor: "ACCENT" }, "CARD", "ACCENT"],
    [{ backgroundColor: "PANEL" }, "CARD", "PANEL"], [{ backgroundColor: "INVERSE" }, "CARD", "INVERSE"],
    [{ borderColor: "ACCENT", badge: { text: "推奨", backgroundColor: "STAGE_PREVIEW" } }, "STAGE_PREVIEW", undefined],
  ] as const) {
    const p = page([{ type: "card", title: "案", badge: "推奨", ...extra }]);
    const b = badges(p)[0]!;
    expect(b.fill).toBe(specColor(fill));
    expect(b.line).toBe(line && specColor(line));
    expect(contrast(hexOf(b.fill!, p.themeCtx), hexOf(b.color!, p.themeCtx))).toBeGreaterThanOrEqual(fill === "ACCENT" ? 3 : 4.5);
  }
  // ACCENT の地は番号の丸と同じく白
  expect(hexOf(badges(page([{ type: "card", title: "案", borderColor: "ACCENT", badge: "推奨" }]))[0]!.color!)).toBe("FFFFFF");
  expect(badges(page([{ ...image, badge: "改善後" }]))[0]!.fill).toBe(specColor("INVERSE"));
  const sameHex = compileToSceneDetailed({ apiVersion: "slides/v1", kind: "page", title: "題", body: [{ type: "card", backgroundColor: "CARD", borderColor: "RULE", badge: "案" }] }, { ...opts, theme: { colors: { CARD: "FFFFFF", RULE: "FFFFFF" } } });
  expect(badges(sameHex)[0]!.fill).toBe(specColor("INVERSE"));
});

test("札の輪郭はカードに追従し、画像では有効な Composer の既定カードに追従する", () => {
  for (const shape of ["rectangle", "round-rectangle", "pill"]) {
    const b = badges(page([{ type: "card", title: "案", badge: "推奨", shape }]))[0]!;
    expect(b.kind).toBe(shape === "rectangle" ? "RECTANGLE" : undefined);
    expect(b.radius).toBe(shape === "pill" ? BADGE_H / 2 : undefined);
  }
  expect(badges(page([{ type: "card", title: "案", accentBar: { side: "top", color: "ACCENT" }, badge: "推奨" }]))[0]!.kind).toBe("RECTANGLE");
  expect(badges(page([{ ...image, badge: "改善後" }], {}, "sharp"))[0]!.kind).toBe("RECTANGLE");
  expect(badges(page([{ ...image, badge: "改善後" }]))[0]!.kind).toBeUndefined();
  const composer = defineComposer({ name: "pill", components: { card: { expand: (e) => ({ ...e, shape: "pill" }) } } });
  expect(badges(page([{ ...image, badge: "改善後" }], {}, composer))[0]!.radius).toBe(BADGE_H / 2);
});

test("枠線のないカードと画像の札だけを警告し、描画を続ける", async () => {
  for (const [element, warns] of [
    [{ type: "card", title: "案" }, false],
    [{ type: "card", title: "案", backgroundColor: "PANEL" }, true],
    [{ type: "card", title: "案", backgroundColor: "INVERSE" }, true],
    [{ type: "card", title: "案", backgroundColor: "PANEL", borderColor: "PANEL" }, false],
    [image, true], [{ ...image, borderColor: "ACCENT" }, false],
  ] as const) {
    for (const badge of [undefined, "札", { text: "札", backgroundColor: "ACCENT" }]) {
      const result = await compileDeck({ apiVersion: "slides/v1", kind: "page", title: "題", body: [{ ...element, ...(badge ? { badge } : {}) }] }, opts);
      expect(result.scene).not.toBeNull();
      const diagnostics = result.diagnostics.filter((d) => d.message.includes("this element has none"));
      expect(diagnostics).toHaveLength(warns && badge ? 1 : 0);
      if (diagnostics.length) expect(diagnostics[0]).toMatchObject({ severity: "warn", path: "/body/0/badge" });
    }
  }
  const b = badges(page([{ ...image, borderColor: "ACCENT", badge: "札" }]))[0]!;
  expect(b.fill).toBe(specColor("ACCENT"));
  expect(b.line).toBeUndefined();
});

test("画像の枠線と札は contain の見える辺と cover の配置枠にそろう", () => {
  for (const ratio of [2, 0.5]) for (const fit of ["contain", "cover"] as const) for (const unit of ["", "in", "%", "long", "ns"]) {
    const svg = unit === "long"
      ? `<svg viewBox="0 0 ${ratio * 100} 100" data-note="${"x".repeat(5000)}"/>`
      : unit === "ns"
      ? `<s:svg xmlns:s="http://www.w3.org/2000/svg" viewBox="0 0 ${ratio * 100} 100"/>`
      : unit === "%"
      ? `<svg width="100%" height="100%" viewBox="0 0 ${ratio * 100} 100"><svg width="1in" height="1in"/></svg>`
      : `<svg width="${ratio * 2}${unit}" height="2${unit}" viewBox="0 0 100 100"></svg>`;
    const sp = new ElementLayout("/", null, createSpecEnv({ fs: memoryFs({ "/image.svg": svg }) }));
    expect(sp.measure({ type: "image", src: "image.svg" }, 4, "image")).toBeCloseTo(4 / ratio);
    placeItems(sp, [{ type: "image", src: "image.svg", fit, w: 4, h: 4, borderColor: "ACCENT", badge: "札" }], 0, 1, 4, 0.2, "body");
    resolveElementBadges(sp);
    const border = sp.out.find((c) => c.call === "box")! as Extract<DrawCall, { call: "box" }>;
    expect([border.x, border.y, border.w, border.h]).toEqual(fit === "cover" ? [0, 1, 4, 4] : ratio === 2 ? [0, 2, 4, 2] : [1, 1, 2, 4]);
    expect(border.line).toBe(specColor("ACCENT"));
    expect(border.fill).toBeUndefined();
    const badge = sp.badgeRects[0]![2];
    expect(badge[1] + badge[3] / 2).toBeCloseTo(border.y);
    expect(badge[0] + badge[2]).toBeCloseTo(border.x + border.w - 0.2);
    expect(sp.out.map((c) => c.call)).toEqual(["image", "box", "text"]);
  }
  const unknown = solve([{ ...image, x: 0, y: 0, w: 4, h: 4, borderColor: "RULE" }]);
  expect(unknown.out.find((c) => c.call === "box")).toMatchObject({ x: 0, y: 1, w: 4, h: 4 });
  expect(solve([{ ...image, x: 0, y: 0, w: 4 }]).out.map((c) => c.call)).toEqual(["image"]);
});

test("既定輪郭の探りはコンパイルごとに一度、章なし・警告なしで行い、不正な戻り値は既定にする", () => {
  for (const output of [{ type: "row", items: [] }, { type: "card", shape: "ellipse" }, { type: "card" }, null]) {
    let n = 0;
    const composer = defineComposer({ name: "probe", components: { card: { expand: (_, ctx) => {
      n++; expect(ctx.chapter).toBeNull(); expect(ctx.theme.colors).toBeDefined(); ctx.warn("探りの警告");
      return output as any;
    } } } });
    const p = page([{ ...image, badge: "前" }, { ...image, badge: "後" }], {}, composer);
    expect(n).toBe(1);
    expect(p.scene.diagnostics.some((d) => d.message.includes("探りの警告"))).toBe(false);
    expect(badges(p).every((b) => b.kind === undefined && b.radius === undefined)).toBe(true);
  }
  const bad = defineComposer({ name: "broken", components: { card: { expand: () => { throw new Error("boom"); } } } });
  expect(() => composerCardShape(resolveComposer(bad), DEFAULT_THEME_CONTEXT)).toThrow('Composer "broken"');
});

test("Composer は札の地色を補完・上書きできる", () => {
  const composer = defineComposer({ name: "brand", components: { card: { expand: (e) => ({ ...e, badge: { text: typeof e.badge === "string" ? e.badge : e.badge?.text ?? "案", backgroundColor: "ACCENT" } }) } } });
  expect(badges(page([{ type: "card", title: "案", badge: { text: "推奨", backgroundColor: "INVERSE" } }], {}, composer))[0]!.fill).toBe(specColor("ACCENT"));
});

test("空白・改行・記法・未知キー・対象外を元の JSON の場所で止める", async () => {
  for (const badge of ["", "  ", "a\nb", "a\rb", "a<br>b", "**a**", "<mark>a</mark>", "[a](https://example.com)", "{20:a}", { text: "a", backgroundColor: "pink" }, { text: "a", position: "left" }, { text: 1 }]) {
    const p = await compileDeck({ apiVersion: "slides/v1", kind: "page", title: "題", body: [{ type: "card", badge }] }, opts);
    expect(p.scene).toBeNull();
    expect(p.diagnostics[0]!.path).toStartWith("/body/0/badge");
  }
  expect(() => page([{ type: "text", text: "a", badge: "a" }])).toThrow("Unknown key badge");
  expect(() => page([{ type: "card", badges: [{ text: "a" }] }])).toThrow("use badge for a single element badge");
  expect(() => page([], { badge: "a" })).toThrow("use badges on the page");
  expect(() => page([{ type: "card", w: 0.4, badge: "長い札の文字" }])).toThrow("Shorten the badge or widen the element");
});

test("札の中心は枠線上にあり、上辺が塞がると下辺へ回り、両辺が塞がると警告する", () => {
  const short = solve([{ type: "card", x: 0, y: 0, w: 4, h: 1, title: "案", badge: "推奨" }]);
  expect(short.badgeRects[0]![2][1]).toBeCloseTo(1 - BADGE_H / 2);
  const long = solve([{ type: "card", x: 0, y: 0, w: 2, h: 2, title: "案", badge: "推奨" }], [[-1, -0.2, 4, 0.4]]);
  expect(long.badgeRects[0]![2][1]).toBeCloseTo(3 - BADGE_H / 2);
  const full = solve([{ type: "card", x: 0, y: 0, w: 2, h: 0.3, title: "案", badge: "推奨" }], [[-1, -0.2, 4, 1]]);
  expect(full.warns.some((w) => w.message.includes(".badge:"))).toBe(true);
});

test("上端の障害物の手前までだけ水平スライドし、ページ札やフッターも避ける", () => {
  const obstacle: Rect = [3.2, 0, 0.8, 0.32];
  const sp = solve([{ ...image, x: 0, y: 0, w: 4, h: 1, badge: "推奨" }], [obstacle]);
  const r = sp.badgeRects[0]![2];
  expect(r[0] + r[2]).toBeCloseTo(3.2 - 0.03);
  expect(r[1]).toBeCloseTo(1 - BADGE_H / 2);
  const p = page([], { pageLayout: "image-right", badges: [{ text: "ページ札" }], areas: { image: [{ ...image, badge: "画像札" }] } });
  expect(badges(p)).toHaveLength(1);
});

test("縦の兄弟は同じ帯の右端をそろえ、横の兄弟は独立し、ID の矩形を変えない", () => {
  const sp = new ElementLayout("", null, createSpecEnv());
  placeItems(sp, [{ type: "stack", items: [
    { ...image, id: "a", badge: "A", h: 1 }, { ...image, id: "b", badge: "長い札", h: 1 },
  ] }], 0, 1, 4, 0.2, "body");
  resolveElementBadges(sp, [[3, 0.8, 1, 0.5]]);
  const [a, b] = sp.badgeRects.map(([, , r]) => r);
  expect(a![0] + a![2]).toBeCloseTo(b![0] + b![2]);
  expect(sp.ids.get("a")).toEqual([0, 1, 4, 1]);
  expect(sp.ids.get("b")).toEqual([0, 2.24, 4, 1]);
  const row = page([{ type: "row", items: [{ ...image, badge: "A" }, { ...image, badge: "B" }] }]);
  expect(badges(row)[1]!.x - badges(row)[0]!.x).toBeGreaterThan(5);
});

test("通常・印あり・濃い地カードは札とグループになり、文字の障害物へ登録する", () => {
  for (const extra of [{}, { num: "1" }, { backgroundColor: "INVERSE" }]) {
    const p = page([{ type: "card", title: "案", badge: "推奨", ...extra }]);
    const groups = flatten(p.scene.pages[0]!.nodes).filter((n) => n.kind === "group");
    expect(groups.some((n) => n.kind === "group" && flatten(n.children).filter((c) => c.kind === "text").length >= 2)).toBe(true);
    const b = badges(p)[0]!;
    expect(p.meta.textBounds.p1!.some((r) => rectCross(r, [b.x, b.y, b.w, b.h]))).toBe(true);
  }
});

test("札を矢印の番号・ラベルの障害物へ登録する", () => {
  const sp = solve([{ ...image, x: 0, y: 0, w: 4, h: 1, badge: "推奨" }]);
  expect(sp.solids().some(([l]) => l === "body[0].badge")).toBe(true);
  sp.arrows.push([{ type: "arrow", from: [0, 2], to: [4, 2], label: "処理", num: 1 }, "arrow", [0, 0], null]);
  connectArrows(sp);
  expect(sp.out.some((c) => c.loc === "arrow.label")).toBe(true);
  expect(sp.badgeRects[0]![2][2]).toBeCloseTo(badgeW("推奨"));
});


test("番号とラベルは要素の札を避けて線上を移動する", () => {
  const build = (obstacle: boolean) => {
    const sp = new ElementLayout("", null, createSpecEnv());
    if (obstacle) sp.badgeRects.push(["card.badge", "badge", [1.5, 1.8, 1, 0.4]]);
    sp.arrows.push([{ type: "arrow", from: [0, 2], to: [4, 2], label: "処理", num: 1 }, "arrow", [0, 0], null]);
    connectArrows(sp);
    return sp.out;
  };
  const before = build(false), after = build(true);
  const num = (out: DrawCall[]) => out.find((c): c is Extract<DrawCall, {call: "num"}> => c.call === "num")!;
  expect(num(before).cx).not.toBe(num(after).cx);
  const n = num(after);
  expect(rectCross([n.cx - 0.12, n.cy - 0.12, 0.24, 0.24], [1.5, 1.8, 1, 0.4])).toBe(false);
});

test("札は入れ子の frame を越えず、grid の列ごとに右端をそろえる", () => {
  const sp = new ElementLayout("", null, createSpecEnv());
  placeItems(sp, [{ type: "frame", h: 4, items: [
    { type: "grid", x: 1, y: 0.5, w: 6, columns: 2, items: [
      { ...image, badge: "A" }, { ...image, badge: "B" }, { ...image, badge: "長い札" }, { ...image, badge: "D" },
    ] },
  ] }], 0, 0, 8, 0.2, "body");
  resolveElementBadges(sp, [[3.2, 0.5, 0.68, 0.32]]);
  const rs = sp.badgeRects.map(([, , r]) => r);
  for (const r of rs) expect(r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= 8 && r[1] + r[3] <= 4).toBe(true);
  expect(rs[0]![0] + rs[0]![2]).toBeCloseTo(rs[2]![0] + rs[2]![2]);
  expect(rs[1]![0] + rs[1]![2]).toBeCloseTo(rs[3]![0] + rs[3]![2]);
  expect(rs[1]![0]).toBeGreaterThan(rs[0]![0] + rs[0]![2]);
});

test("contain 画像の札は縦横の余白を除いた画像の辺に付き、cover と寸法不明 URL は配置枠を使う", () => {
  for (const [ratio, expected] of [[2, [0, 2, 4, 2]], [0.5, [1, 1, 2, 4]]] as const) {
    for (const fit of ["contain", "cover"] as const) for (const viewBox of ["", ` viewBox="0 0 100 ${ratio * 100}" preserveAspectRatio="none"`]) {
      const sp = new ElementLayout("/", null, createSpecEnv({ fs: memoryFs({ "/image.svg": `<svg width="${ratio * 100}" height="100"${viewBox}></svg>` }) }));
      placeItems(sp, [{ type: "image", id: "image", src: "image.svg", fit, w: 4, h: 4, badge: "札" }], 0, 1, 4, 0.2, "body");
      resolveElementBadges(sp);
      const [x, y, w] = fit === "cover" ? [0, 1, 4] : expected;
      const b = sp.badgeRects[0]![2];
      expect(b[0] + b[2]).toBeCloseTo(x + w - 0.2);
      expect(b[1] + b[3] / 2).toBeCloseTo(y);
      expect(sp.ids.get("image")).toEqual([0, 1, 4, 4]);
    }
  }
  const unknown = solve([{ ...image, x: 0, y: 0, w: 4, h: 4, badge: "札" }]);
  expect(unknown.badgeRects[0]![2][1]).toBeCloseTo(1 - BADGE_H / 2);
});

test("spotlight の小さい余白でも親と子の札全体を明るく残す", () => {
  for (const separate of [false, true]) for (const container of [false, true]) {
    const card = { type: "card", id: "card", title: "案", badge: "推奨" };
    const p = compileToSceneDetailed("/deck.json", { ...opts, files: {
      "/deck.json": JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "札", pages: ["base.json", "spot.json"] }),
      "/base.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題", body: [container ? { type: "stack", id: "parent", items: [card] } : card] }),
      "/spot.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "spotlight", base: "base.json", focus: [container ? "parent" : "card"], margin: 0.02, separate }),
    } });
    const b = p.meta.resolved[1]!.els.find((c) => c.call === "text" && c.loc.endsWith(".badge"))! as Extract<DrawCall, {call: "text"}>;
    for (const n of p.scene.pages[1]!.overlayNodes ?? []) if (n.kind === "shape")
      expect(rectCross([b.x * 72, b.y * 72, b.w * 72, b.h * 72], [n.rect.x, n.rect.y, n.rect.w, n.rect.h])).toBe(false);
  }
});

test("spotlight は重なる別の兄弟の札を明るくしない", () => {
  for (const separate of [false, true]) for (const focus of ["box", "nested", "frame"]) {
    const p = compileToSceneDetailed("/deck.json", { ...opts, files: {
      "/deck.json": JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "札", pages: ["base.json", "spot.json"] }),
      "/base.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題", body: [{ type: "frame", id: "frame", h: 3, items: [
        { type: "stack", id: "nested", x: 0, y: 0, w: 4, items: [{ type: "box", id: "box", h: 1 }] },
        { type: "card", x: 0, y: 0, w: 4, h: 1, title: "案", badge: "推奨" },
      ] }] }),
      "/spot.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "spotlight", base: "base.json", focus: [focus], margin: 0.02, separate }),
    } });
    const b = p.meta.resolved[1]!.els.find((c) => c.call === "text" && c.loc.endsWith(".badge"))! as Extract<DrawCall, {call: "text"}>;
    const covered = (p.scene.pages[1]!.overlayNodes ?? []).some((n) => n.kind === "shape" &&
      rectCross([b.x * 72, b.y * 72, b.w * 72, b.h * 72], [n.rect.x, n.rect.y, n.rect.w, n.rect.h]));
    expect(covered).toBe(focus !== "frame");
  }
});

test("spotlight は親と札を組んでから覆いを重ねる", () => {
  const p = compileToSceneDetailed("/deck/deck.json", { ...opts, files: {
    "/deck/deck.json": JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "札", pages: ["base.json", "spot.json"] }),
    "/deck/base.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "題", body: [{ type: "row", items: [
      { type: "card", id: "a", title: "A", badge: "推奨" }, { type: "card", id: "b", title: "B", badge: "更新" },
    ] }] }),
    "/deck/spot.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "spotlight", base: "base.json", focus: ["a"] }),
  } });
  const spot = p.scene.pages[1]!;
  expect(flatten(spot.nodes).filter((n) => n.kind === "text" && n.paragraphs.some((p) => p.runs.some((r) => r.text === "更新")))).toHaveLength(1);
  expect(spot.overlayNodes!.length).toBeGreaterThan(0);
  expect(spot.overlayNodes!.every((n) => n.kind === "shape")).toBe(true);
});
