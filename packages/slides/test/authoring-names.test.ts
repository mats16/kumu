import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadDeck } from "../src/engine.ts";
import { themeFrom, themePages, readTheme } from "../src/theme.ts";
import { specPromoteRaw } from "../src/spec/schema.ts";

const opts = { copyright: "c", run: "r0" };
const page = (body: object[]) => loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t", body }, opts);
const dir = mkdtempSync(join(tmpdir(), "kumu-names-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("未知キーは入れ子でも拒否し、表の見出し行は整数だけ受け入れる", async () => {
  const cases: [object, string][] = [
    [{ type: "card", head: "a" }, "近いもの: title"],
    [{ type: "card", headFontSize: 14 }, "知らないキー headFontSize"],
    [{ type: "card", itemGap: 1 }, "知らないキー itemGap"],
    [{ type: "text", text: "a", paragraphGap: 4 }, "知らないキー paragraphGap"],
    [{ type: "row", items: [{ type: "text", text: "a" }], widths: [1] }, "近いもの: itemRatios"],
    [{ type: "table", rows: [["a"]], widths: [1] }, "近いもの: columnRatios"],
    [{ type: "table", rows: [["a"]], align: ["left"] }, "近いもの: columnAlign"],
    [{ type: "code", code: "a", highlight: [1] }, "知らないキー highlight"],
    [{ type: "card", borderLeftColor: "ACCENT" }, "知らないキー borderLeftColor"],
    [{ type: "card", borderTopColor: "INVERSE" }, "知らないキー borderTopColor"],
    [{ type: "card", items: [{ head: "a", text: "b" }] }, "近いもの: title"],
    [{ type: "list", items: [{ head: "a" }] }, "近いもの: title"],
    [{ type: "gantt", periods: ["1月"], rows: [{ head: "a" }] }, "近いもの: name"],
  ];
  for (const [el, error] of cases) for (const body of [[el], [{ type: "stack", items: [el] }]])
    await expect(page(body)).rejects.toThrow(error);
  for (const v of [true, false, -1, 0.5, "1"])
    await expect(page([{ type: "table", rows: [["a"]], headerRows: v }])).rejects.toThrow("headerRows:");
  const table = { type: "table", rows: [["a"], ["b"]] };
  expect((await page([table])).requests).toEqual((await page([{ ...table, headerRows: 1 }])).requests);
  expect((await page([{ ...table, headerRows: 0 }])).requests).not.toEqual((await page([table])).requests);
});

test("扉の公開名だけを変え、保存する目印・復元・組む要求を維持する", async () => {
  const file = join(dir, "t.json");
  const source = { apiVersion: "slides/v1", kind: "theme", divider: [{ tone: "dark", pageLayout: "divider" }],
    pageLayouts: { divider: { title: { y: 2 } }, low: { extends: "divider", title: { y: 2.5 } } } };
  writeFileSync(file, JSON.stringify(source));
  const t = readTheme(file), p = themePages("t", t);
  expect(t.section[0].pageLayout).toBe("section");
  expect(t.pageLayouts.low.extends).toBe("section");
  expect(themeFrom(p).section).toEqual(t.section); // 目印は内部の名前で持つ
  expect(themeFrom(p).pageLayouts).toEqual(t.pageLayouts);
  const input = { apiVersion: "slides/v1", kind: "page", type: "divider", num: "01", title: "扉" };
  const a = await loadDeck(input, { ...opts, theme: "t", themeFiles: [file] });
  const saved = await loadDeck(input, { ...opts, theme: "t", themeFromDeck: p });
  expect(saved.requests).toEqual(a.requests);
  for (const bad of [{ section: [] }, { pageLayouts: { section: {} } }, { pageLayouts: { x: { extends: "section" } } }, { divider: [{ pageLayout: "section" }] }]) {
    writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "theme", ...bad }));
    expect(() => readTheme(file)).toThrow();
  }
  for (const [bad, error] of [
    [{ pageLayouts: { divider: null } }, "（theme）.pageLayouts:"],
    [{ pageLayouts: { divider: [] } }, "（theme）.pageLayouts:"],
    [{ pageLayouts: { divider: { body: {} } } }, "pageLayouts.divider.body: divider の版面には書けない"],
    [{ divider: [{ pageLayout: "nothing" }] }, "divider[0].pageLayout: 版面「nothing」がない（divider 系の版面: divider）"],
  ] as const) {
    writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "theme", ...bad }));
    expect(() => readTheme(file)).toThrow(error);
  }
});

test("raw の昇格は title・paragraphSpacing・columnAlign・整数 headerRows を書き、要求を保つ", async () => {
  const body: Record<string, any>[] = [
    { type: "card", text: "本文", h: 1.5, raw: { head: "見出し", head_size: 14 } },
    { type: "text", text: "a\nb", h: 1, raw: { gap: 4 } },
    { type: "table", rows: [["a", "b"]], raw: { header: true, align: ["left", "right"] } },
  ];
  const before = await page(body), changed = structuredClone(body);
  expect(specPromoteRaw({ body: changed })).toBe(5);
  expect(changed).toEqual([
    { type: "card", text: "本文", h: 1.5, title: "見出し", titleFontSize: 14 },
    { type: "text", text: "a\nb", h: 1, paragraphSpacing: 4 },
    { type: "table", rows: [["a", "b"]], headerRows: 1, columnAlign: ["left", "right"] },
  ]);
  expect((await page(changed)).requests).toEqual(before.requests);
});
