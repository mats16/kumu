// fixtures/slides/<theme>/resolved.json を、specPage と同じ呼び出しで Deck に流し、要求・マスター・presentations.get の形を期待値（fixtures/slides）と比べる。
import { expect, test } from "bun:test";
import { compileDeck } from "../src/compile-deck.ts";
import { toSvg } from "../src/svg.ts";
import { matchFx, readFx } from "./fixtures.ts";
import { replay, THEMES } from "./replay.ts";

for (const theme of THEMES)
  test(`deck ${theme}`, () => {
    const r = replay(theme);
    matchFx(`slides/${theme}/masters.json`, r.masters);
    matchFx(`slides/${theme}/meta.json`, r.meta);
    matchFx(`slides/${theme}/requests.json`, r.requests);
    matchFx(`slides/${theme}/local.json`, r.local);
  });

// #29: 見出し行の空のセルは Google でも SVG でも 14 pt の 1 行の高さに伸びる。今日の線とバーは、その伸びた行の境目に合わせる
for (const wrapping of ["なし", "見出し", "本文"]) test(`ガントの線・バー・節目は表の行にそろう（折り返し: ${wrapping}）`, async () => {
  const page = readFx("samples/gantt.json");
  if (wrapping === "見出し") page.body[0].periods = ["Next quarter", ...Array(9).fill("1")];
  if (wrapping === "本文") page.body[0].rows[0].name = "Next " + "quarter".repeat(8);
  const p = (await compileDeck(page, { copyright: "© Example" })).presentation!;
  const ys = [...new Set([...toSvg(p, 0).matchAll(/<path d="M[\d.]+ ([\d.]+)H/g)].map((m) => Number(m[1])))];
  const line = p.slides![0]!.pageElements!.find((e: { line?: unknown }) => e.line)! as any, top = line.transform!.translateY! / 12700;
  expect(top).toBeCloseTo(ys[1]!, 1);
  expect(top + line.size!.height!.magnitude! * line.transform!.scaleY! / 12700).toBeCloseTo(ys.at(-1)!, 1);
  const center = (e: any): number => (e.transform.translateY + e.size.height.magnitude * e.transform.scaleY / 2) / 12700;
  const textBox = (e: any): any => e.shape?.text ? e : e.elementGroup?.children.map(textBox).find(Boolean);
  for (let row = 0; row < page.body[0].rows.length; row++) {
    const overlays = p.slides![0]!.pageElements!.filter((e: any) => new RegExp(`^/body/0/rows/${row}/(?:bars|marks)/\\d+$`).test(e.odPath));
    const centers = overlays.map((e: any) => center(e.shape?.shapeType === "DIAMOND" ? e : textBox(e)));
    expect(centers.length).toBeGreaterThan(0);
    expect(centers.reduce((a: number, b: number) => a + b, 0) / centers.length).toBeCloseTo((ys[row + 1]! + ys[row + 2]!) / 2, 1);
  }
});
