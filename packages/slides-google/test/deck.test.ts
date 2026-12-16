// fixtures/slides/<theme>/resolved.json を、specPage と同じ呼び出しで Deck に流し、要求・マスター・presentations.get の形を期待値（fixtures/slides）と比べる。
import { expect, test } from "bun:test";
import { compileDeck } from "@kumu/slides-core/compile-deck";
import { INSET } from "@kumu/slides-core/layout/constants";
import { rootOrigin } from "@kumu/core/origin";
import { Faces, resolveTextLayout } from "@kumu/core/scene";
import { matchFx, readFx } from "../../../tools/fixtures.ts";
import { replay, THEMES } from "./replay.ts";

for (const theme of THEMES)
  test(`deck ${theme}`, () => {
    const r = replay(theme);
    matchFx(`slides/${theme}/masters.json`, r.masters);
    matchFx(`slides/${theme}/meta.json`, r.meta);
    matchFx(`slides/${theme}/requests.json`, r.requests);
    matchFx(`slides/${theme}/local.json`, r.local);
  });

// biome-ignore lint: SceneDeck のノードを読むだけ
type N = any;
/** 本文 1 ページを組み、行を確定した SceneDeck のページ */
const scenePage = async (page: Record<string, unknown>) => resolveTextLayout((await compileDeck(page, { copyright: "© Example" })).scene!, new Faces([])).pages[0]!;
const pointer = (n: N): string => (n.origin ? rootOrigin(n.origin).pointer ?? "" : "");
const textBox = (n: N): N => (n.kind === "text" ? n : n.children?.map(textBox).find(Boolean));
const centerY = (n: N): number => n.rect.y + n.rect.h / 2;

// #29: 見出し行の空のセルは Google でも SVG でも 14 pt の 1 行の高さに伸びる。今日の線とバーは、その伸びた行の境目に合わせる
for (const wrapping of ["なし", "見出し", "本文"]) test(`ガントの線・バー・節目は表の行にそろう（折り返し: ${wrapping}）`, async () => {
  const page = readFx("samples/gantt.json");
  if (wrapping === "見出し") page.body[0].periods = ["Next quarter", ...Array(9).fill("1")];
  if (wrapping === "本文") page.body[0].rows[0].name = "Next " + "quarter".repeat(8);
  const p = await scenePage(page);
  const table = p.nodes.find((n: N) => n.kind === "table") as N, line = p.nodes.find((n: N) => n.kind === "line") as N;
  const ys = (table.rowHeights as number[]).reduce((a: number[], h) => [...a, a.at(-1)! + h], [table.rect.y]); // 行の境目（pt）
  expect(Math.min(line.y1, line.y2)).toBeCloseTo(ys[1]!, 1);
  expect(Math.max(line.y1, line.y2)).toBeCloseTo(ys.at(-1)!, 1);
  for (let row = 0; row < page.body[0].rows.length; row++) {
    const overlays = p.nodes.filter((n: N) => new RegExp(`^/body/0/rows/${row}/(?:bars|marks)/\\d+$`).test(pointer(n)));
    const centers = overlays.map((n: N) => centerY(n.shapeType === "DIAMOND" ? n : textBox(n)));
    expect(centers.length).toBeGreaterThan(0);
    expect(centers.reduce((a: number, b: number) => a + b, 0) / centers.length).toBeCloseTo((ys[row + 1]! + ys[row + 2]!) / 2, 1);
  }
});

test("近い節目とバーは、同じ行の別の段に回って重ならない", async () => {
  const marks = [{ at: 2, text: "開始" }, { at: 2.2, text: "要件の確定" }, { at: 2.4, text: "Kickoff MTG" }, { at: 6.8, text: "本番の切り替え" }, { at: 7, text: "公開" }];
  const page = { apiVersion: "slides/v1", kind: "page", title: "節目", body: [{ type: "gantt", periods: ["10 月", "11 月", "12 月", "1 月", "2 月", "3 月"],
    rows: [{ name: "使い始め", bars: [{ from: 2, to: 3, text: "移行" }], marks }] }] };
  const p = await scenePage(page);
  // 節目の文字の枠は edge で四方に INSET ずつ広げてあるので、文字の置ける幅に戻して比べる（pt）
  const rects = new Map<string, number[]>();
  for (const g of p.nodes) {
    const e = g.kind === "group" ? textBox(g) : g, m = /^\/body\/0\/rows\/0\/((?:bars|marks)\/\d+)(\/text)?$/.exec(pointer(g));
    if (!m) continue;
    const pad = m[2] ? INSET * 72 : 0, r = e.rect;
    rects.set(m[1]! + (m[2] ?? ""), [r.x + pad, r.y + pad, r.x + r.w - pad, r.y + r.h - pad]);
  }
  for (const i of marks.keys()) {
    const key = `marks/${i}`, diamond = rects.get(key), label = rects.get(`${key}/text`);
    expect(diamond).toBeDefined();
    expect(label).toBeDefined();
    if (i === 3 || i === 4) expect(label![2]!).toBeLessThan(diamond![0]!);
    rects.set(key, [Math.min(diamond![0]!, label![0]!), Math.min(diamond![1]!, label![1]!), Math.max(diamond![2]!, label![2]!), Math.max(diamond![3]!, label![3]!)]);
    rects.delete(`${key}/text`);
  }
  expect(rects.size).toBe(marks.length + 1);
  const all = [...rects];
  for (const [i, [ka, a]] of all.entries()) for (const [kb, b] of all.slice(i + 1))
    expect([ka, kb, a[0]! < b[2]! && b[0]! < a[2]! && a[1]! < b[3]! && b[1]! < a[3]!]).toEqual([ka, kb, false]);
});
