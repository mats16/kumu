import { cssFixture } from "../../../tools/css-fixture.ts";
// ページの右上の札（badges）。テーマの badgeSlot に右寄せで並べ、キッカーの枠を札の手前で縮める。
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadDeck, presentationOf } from "../src/prepare-deck.ts";
import { ROLE_COLOR_NAMES } from "@kumu/elements/palette";
import { lint } from "../src/lint.ts";
import { SPOTLIGHT } from "@kumu/slides-core/layout/helpers";
import { BADGE_SLOT } from "@kumu/elements/layouts";
import { BADGE_CLEAR, badgeW } from "@kumu/slides-core/layout/page-layout";

const dir = mkdtempSync(join(tmpdir(), "kumu-badges-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const opts = { copyright: "© Example", company: "Example" };
let n = 0;
/** pages（ページの JSON の並び。文字列はそのファイルの名前）を組んだ Deck */
const build = async (pages: (object | string)[], deck: object = {}, theme?: object) => {
  const files = pages.map((p) => {
    if (typeof p === "string") return p;
    const f = `p${++n}.json`;
    writeFileSync(join(dir, f), JSON.stringify({ apiVersion: "slides/v1", kind: "page", ...p }));
    return f;
  });
  const themePaths = theme ? [join(dir, "theme.css")] : [];
  if (theme) writeFileSync(themePaths[0]!, cssFixture({ apiVersion: "slides/v1", kind: "theme", ...theme }));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "札", pages: files, ...deck, ...(theme ? { theme_name: "theme" } : {}) }));
  return (await loadDeck(join(dir, "deck.json"), { ...opts, themeDirs: themePaths.map((f) => dirname(f)) })).deck as any;
};
const leaves = (d: any, id: string): string[] => {
  const g = d.reqs.find((r: any) => r.groupObjects?.groupObjectId === id);
  return g ? g.groupObjects.childrenObjectIds.flatMap((k: string) => leaves(d, k)) : [id];
};
const rectOf = (d: any, id: string): number[] => {
  const { size, transform: t } = d.reqs.find((r: any) => r.createShape?.objectId === id).createShape.elementProperties;
  return [t.translateX, t.translateY, size.width.magnitude * t.scaleX, size.height.magnitude * t.scaleY].map((v: number) => v / 914400);
};
/** 札のグループの四角 [x, y, w, h] in と、文字と、文字の色 */
const badge = (d: any, id: string) => {
  const ks = leaves(d, id), rs = ks.map((k) => rectOf(d, k));
  const [x0, y0] = [Math.min(...rs.map((r) => r[0]!)), Math.min(...rs.map((r) => r[1]!))];
  const [x1, y1] = [Math.max(...rs.map((r) => r[0]! + r[2]!)), Math.max(...rs.map((r) => r[1]! + r[3]!))];
  const t = d.reqs.find((r: any) => ks.includes(r.insertText?.objectId)).insertText;
  const ink = d.reqs.find((r: any) => r.updateTextStyle?.objectId === t.objectId && r.updateTextStyle.textRange.type === "ALL").updateTextStyle.style.foregroundColor;
  const line = d.reqs.find((r: any) => ks.includes(r.updateShapeProperties?.objectId) && r.updateShapeProperties.shapeProperties.outline?.outlineFill)?.updateShapeProperties.shapeProperties.outline.outlineFill.solidFill.color ?? null;
  return { box: [x0, y0, x1 - x0, y1 - y0].map((v) => Math.round(v * 1000) / 1000), text: t.text, ink, line };
};
/** 文字が text の図形の、文字の色と四角 */
const textOf = (d: any, text: string) => {
  const t = d.reqs.find((r: any) => r.insertText?.text === text && r.insertText.objectId).insertText;
  return { ink: d.reqs.find((r: any) => r.updateTextStyle?.objectId === t.objectId).updateTextStyle.style.foregroundColor, box: rectOf(d, t.objectId) };
};

test("札は badgeSlot の右端にそろえて左から並べ、グループに <ページの ID>_b1・_b2… を付け、キッカーの枠を札の手前で縮める", async () => {
  const d = await build([
    { title: "見出し", kicker: "キッカー", badges: [{ text: "Beta", backgroundColor: "STAGE_PREVIEW" }, { text: "Confidential" }] },
    { title: "見出し", kicker: "札のないキッカー" },
  ]);
  const [s1, s2] = d.slides;
  const a = badge(d, `${s1}_b1`), b = badge(d, `${s1}_b2`);
  expect([a.text, b.text]).toEqual(["Beta", "Confidential"]);
  const right = BADGE_SLOT.x + BADGE_SLOT.w;
  expect(b.box[0]! + b.box[2]!).toBeCloseTo(right, 2);
  expect(b.box[2]).toBeCloseTo(badgeW("Confidential"), 2);
  expect(a.box[0]! + a.box[2]!).toBeLessThan(b.box[0]!);
  expect(a.box[1]).toBeCloseTo(BADGE_SLOT.y, 3);
  expect(textOf(d, "キッカー").box[0]! + textOf(d, "キッカー").box[2]!).toBeCloseTo(a.box[0]! - BADGE_CLEAR, 2);
  expect(textOf(d, "札のないキッカー").box[2]).toBeGreaterThan(12); // 札のないページは今までどおり
  expect(d.reqs.some((r: any) => r.groupObjects?.groupObjectId?.startsWith(`${s2}_b`))).toBe(false);
  expect(d.resolved[0].badges).toEqual([{ text: "Beta", fill: expect.any(String), color: expect.any(String) }, { text: "Confidential" }]);
});

test("文字の色は地の色から決まり、地のない札は枠線だけで、濃い地のページでは文字と枠を明るくする", async () => {
  const d = await build([
    { type: "cover", title: "表紙", kicker: "k", badges: [{ text: "社内向け" }] },
    { title: "本文", badges: [{ text: "GA", backgroundColor: "STAGE_GA" }, { text: "社内向け" }], body: [
      { type: "text", text: "地の文字" }, { type: "text", text: "札の文字", color: "ON_STAGE" }, { type: "card", text: "枠", borderColor: "RULE" }] },
    { type: "blank", backgroundColor: "INVERSE", body: [{ type: "text", text: "濃い地の文字" }, { type: "text", text: "濃い地の補足", color: "ON_INVERSE_MUTED" }] },
  ]);
  const [cover, page] = d.slides;
  expect(badge(d, `${page}_b1`).ink).toEqual(textOf(d, "札の文字").ink);
  const light = badge(d, `${page}_b2`), dark = badge(d, `${cover}_b1`);
  expect(light.ink).toEqual(textOf(d, "地の文字").ink);
  expect(dark.ink).toEqual(textOf(d, "濃い地の文字").ink);
  expect(dark.line).toEqual(textOf(d, "濃い地の補足").ink.opaqueColor);
});

test("別の行やキッカーの左にある札は、キッカーの幅を縮めない", async () => {
  for (const theme of [
    { badgeSlot: { x: 0.6, y: 0, w: 1.5 } },
    { badgeSlot: { x: 0.6, y: 1, w: 1.5 } },
    { badgeSlot: { x: 0.6, y: 0.14, w: 1.5 } },
    { badgeSlot: { x: 0, y: 0.4, w: 0.5 } },
    { badgeSlot: { x: 0.6, y: 0.4, w: 1.5 }, pageLayouts: { page: { title: { x: 5, w: 7 } } } },
  ]) {
    const d = await build([
      { title: "本文", kicker: "札なしのキッカー" },
      { title: "本文", kicker: "通常の長さのキッカー", badges: [{ text: "B" }] },
    ], {}, theme);
    expect(textOf(d, "通常の長さのキッカー").box).toEqual(textOf(d, "札なしのキッカー").box);
    expect(d.warnings.some((w: string) => w.includes("may wrap before the top-right badges"))).toBe(false);
  }
});

test("すべての役割の地とテーマで替えた地でも、札の文字のコントラストを保つ", async () => {
  const themeFile = "/badge-theme.css";
  const custom = { apiVersion: "slides/v1", kind: "theme", colors: { TEXT: "666666", HEADING: "444444", STAGE_PREVIEW: "202020", ON_STAGE: "222222" } };
  const pages = ROLE_COLOR_NAMES.map((backgroundColor) => ({ type: "blank", footer: false, badges: [{ text: backgroundColor, backgroundColor }] }));
  for (const o of [{ themeName: "navy" }, { themeName: "blue" }, { themeName: "white" }, { themeName: "badge-theme", themeDirs: [dirname(themeFile)], files: { [themeFile]: cssFixture(custom) } }]) {
    const ds = await lint(presentationOf(await loadDeck(pages, { ...opts, ...o })));
    expect(ds.filter((d) => d.rule === "layout/contrast")).toEqual([]);
  }
});

test("ファイルと値の札の社外秘はデッキで 1 つにまとめ、本文の表示は分ける", async () => {
  const page = { type: "blank", footer: false, badges: [{ text: "Confidential" }] };
  const pages = [page, page, { type: "blank", footer: false, body: [{ type: "text", text: "Confidential" }] }];
  const files = Object.fromEntries(pages.map((p, i) => [`/p${i}.json`, JSON.stringify({ apiVersion: "slides/v1", kind: "page", ...p })]));
  for (const c of [
    await loadDeck(pages, opts),
    await loadDeck({ apiVersion: "slides/v1", kind: "deck", name: "札", pages: Object.keys(files) }, { ...opts, files }),
  ]) {
    const ds = (await lint(presentationOf(c))).filter((d) => d.rule === "text/confidential");
    expect(ds).toHaveLength(2);
    expect(ds.find((d) => d.page === 0)?.message).toBe("Confidentiality badge in the top right on 2 pages (p1–p2). Keep it for internal use only. Remove it from customer presentations");
    expect(ds.find((d) => d.page === 3)?.message).toContain("Confidential");
  }
});

test("札の幅が置き場所に入らない、記法や改行がある、知らないキーを書いた札は止める", async () => {
  const many = Array.from({ length: 6 }, (_, i) => ({ text: `Private Preview ${i}` }));
  await expect(build([{ title: "t", badges: many }])).rejects.toThrow("badges exceed the theme badgeSlot.w (3 in");
  for (const text of ["**Beta**", "a<br>b", "a\nb", " "]) await expect(build([{ title: "t", badges: [{ text }] }])).rejects.toThrow("use one line of plain text for the badge");
  await expect(build([{ title: "t", badges: [{ text: "Beta", color: "ACCENT" }] }])).rejects.toThrow(".badges[0]: Unknown key color");
  await expect(build([{ title: "t", badges: [] }])).rejects.toThrow(".badges");
  await expect(build([{ title: "t", badges: [{ text: "Beta", backgroundColor: "NAVY" }] }])).rejects.toThrow(".badges[0].backgroundColor: Invalid value \"NAVY\" (expected color role ("); // 札の中の色も役割の名前で読む
  await expect(build([{ type: "spotlight", base: "p0.json", focus: ["a"], badges: [{ text: "Beta" }] }])).rejects.toThrow("Unknown key badges");
});

test("テーマの badgeSlot で置き場所を替え、幅を広げれば多くの札が入る。知らないキーは止める", async () => {
  const many = Array.from({ length: 4 }, (_, i) => ({ text: `Preview ${i}` }));
  const d = await build([{ title: "t", badges: many }], {}, { badgeSlot: { x: 6.73, w: 6 } });
  const last = badge(d, `${d.slides[0]}_b4`);
  expect(last.box[0]! + last.box[2]!).toBeCloseTo(12.73, 2);
  await expect(build([{ title: "t" }], {}, { badgeSlot: { x: 1, z: 2 } })).rejects.toThrow("badgeSlot: unknown key z");
  const low = await build([{ title: "t" }], {}, { badgeSlot: { y: 0.7 } });
  expect(low.warnings.some((w: string) => w.includes("The theme badgeSlot overlaps the title in layout page"))).toBe(true);
});

test("キッカーが札の手前で折り返す見込み、同じ札の色の揺れ、札に重なる部品を警告する", async () => {
  const d = await build([
    { title: "t", kicker: "キッカーの言葉".repeat(11), badges: [{ text: "Beta", backgroundColor: "STAGE_PREVIEW" }] },
    { title: "t", badges: [{ text: "Beta" }] },
    { type: "blank", pageLayout: "image-right", badges: [{ text: "Beta", backgroundColor: "STAGE_PREVIEW" }], areas: { image: [{ type: "box", h: 6.9, backgroundColor: "PANEL" }] } },
    { title: "t", kicker: "キッカーの言葉".repeat(11) }, // 札がなければ 1 行に入る長さ
  ]);
  const ws: string[] = d.warnings;
  expect(ws.filter((w) => w.includes("may wrap before the top-right badges")).map((w) => w.slice(0, 4))).toEqual(["[p1]"]);
  expect(ws).toContainEqual(expect.stringContaining("Badge \"Beta\" uses different backgrounds across pages (p1: STAGE_PREVIEW, p2: outline only). Use the same backgroundColor for the same badge."));
  expect(ws.some((w) => /\[p3\] Top-right badge \(.*\.badges\[0\]\) overlaps .*areas\.image\[0\]/.test(w))).toBe(true);
});

test("spotlight は元のページの札を引き継ぎ、覆いの下に描く。デッキの名前の末尾はフッターに付けない", async () => {
  const base = { title: "元のページ", badges: [{ text: "Beta", backgroundColor: "STAGE_PREVIEW" }], body: [{ type: "card", id: "a", text: "本文" }] };
  writeFileSync(join(dir, "base.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", ...base }));
  const d = await build(["base.json", { type: "spotlight", base: "base.json", focus: ["a"] }], { name: "札の見本｜Internal Only" });
  const [, spot] = d.slides;
  const b = badge(d, `${spot}_b1`);
  expect(b.text).toBe("Beta");
  const at = (id: string) => d.reqs.findIndex((r: any) => r.createShape?.objectId === id);
  const veils = d.reqs.filter((r: any) => r.updateShapeProperties?.shapeProperties?.shapeBackgroundFill?.solidFill?.alpha === SPOTLIGHT[1]).map((r: any) => at(r.updateShapeProperties.objectId));
  expect(veils.length).toBeGreaterThan(0);
  expect(Math.min(...veils)).toBeGreaterThan(Math.max(...leaves(d, `${spot}_b1`).map(at))); // 覆いは札より後に作るので、札の上に重なる
  expect(d.reqs.filter((r: any) => r.insertText?.text?.startsWith("© Example")).map((r: any) => r.insertText.text)).toEqual(["© Example", "© Example"]);
});

test("札の見本（fixtures/parity/deck_badges.json）は lint の error なしに組め、扱いの札をデッキで 1 つの警告にする", async () => {
  const l = await loadDeck(join(import.meta.dir, "../../../fixtures/parity/deck_badges.json"), opts);
  const ds = await lint(presentationOf(l), { warnings: l.deck.warningSources });
  expect(ds.filter((x) => x.severity === "error")).toEqual([]);
  expect(ds.filter((x) => x.rule === "text/confidential").map((x) => x.message)).toEqual(["Confidentiality badge in the top right on 1 page (p2). Keep it for internal use only. Remove it from customer presentations"]);
});
