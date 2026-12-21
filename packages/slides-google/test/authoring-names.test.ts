import { cssFixture, readCss } from "../../../tools/css-fixture.ts";
import { afterAll, expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { loadDeck } from "../src/prepare-deck.ts";
import { themeFrom, themePages } from "@kumu/slides-core/theme";

const opts = { copyright: "c", run: "r0" };
const page = (body: object[]) => loadDeck({ apiVersion: "slides/v1", kind: "page", title: "t", body }, opts);
const dir = mkdtempSync(join(tmpdir(), "kumu-names-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("未知キーは入れ子でも拒否し、表の見出し行は整数だけ受け入れる", async () => {
  const cases: [object, string][] = [
    [{ type: "card", head: "a" }, "Did you mean title"],
    [{ type: "card", headFontSize: 14 }, "Unknown key headFontSize"],
    [{ type: "card", itemGap: 1 }, "Unknown key itemGap"],
    [{ type: "text", text: "a", paragraphGap: 4 }, "Unknown key paragraphGap"],
    [{ type: "row", items: [{ type: "text", text: "a" }], widths: [1] }, "Did you mean itemRatios"],
    [{ type: "table", rows: [["a"]], widths: [1] }, "Did you mean columnRatios"],
    [{ type: "table", rows: [["a"]], align: ["left"] }, "Did you mean columnAlign"],
    [{ type: "code", code: "a", highlight: [1] }, "Unknown key highlight"],
    [{ type: "card", borderLeftColor: "ACCENT" }, "Unknown key borderLeftColor"],
    [{ type: "card", borderTopColor: "INVERSE" }, "Unknown key borderTopColor"],
    [{ type: "card", items: [{ head: "a", text: "b" }] }, "Did you mean title"],
    [{ type: "list", items: [{ head: "a" }] }, "Did you mean title"],
    [{ type: "gantt", periods: ["1月"], rows: [{ head: "a" }] }, "Did you mean name"],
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
  const file = join(dir, "t.css");
  const source = { apiVersion: "slides/v1", kind: "theme", divider: [{ tone: "dark", pageLayout: "divider" }],
    pageLayouts: { divider: { title: { y: 2 } }, low: { extends: "divider", title: { y: 2.5 } } } };
  writeFileSync(file, cssFixture(source));
  const t = readCss(file, nodeFs()), p = themePages("t", t);
  expect(t.section[0].pageLayout).toBe("section");
  expect(t.pageLayouts.low.extends).toBe("section");
  expect(themeFrom(p).section).toEqual(t.section); // 目印は内部の名前で持つ
  expect(themeFrom(p).pageLayouts).toEqual(t.pageLayouts);
  const input = { apiVersion: "slides/v1", kind: "page", type: "divider", num: "01", title: "扉" };
  const a = await loadDeck(input, { ...opts, themeName: "t", themeDirs: [dirname(file)] });
  const saved = await loadDeck(input, { ...opts, themeName: "t", themeFromDeck: p });
  expect(saved.requests).toEqual(a.requests);
  for (const bad of [{ section: [] }, { pageLayouts: { section: {} } }, { pageLayouts: { x: { extends: "section" } } }, { divider: [{ pageLayout: "section" }] }]) {
    writeFileSync(file, cssFixture({ apiVersion: "slides/v1", kind: "theme", ...bad }));
    expect(() => readCss(file, nodeFs())).toThrow();
  }
  for (const [bad, error] of [
    [{ pageLayouts: { divider: null } }, " (theme).pageLayouts:"],
    [{ pageLayouts: { divider: [] } }, " (theme).pageLayouts:"],
    [{ pageLayouts: { divider: { body: {} } } }, "pageLayouts.divider.body: invalid block for a divider layout"],
    [{ divider: [{ pageLayout: "nothing" }] }, "divider[0].pageLayout: unknown layout \"nothing\". Available divider layouts: divider"],
  ] as const) {
    writeFileSync(file, cssFixture({ apiVersion: "slides/v1", kind: "theme", ...bad }));
    expect(() => readCss(file, nodeFs())).toThrow(error);
  }
});
