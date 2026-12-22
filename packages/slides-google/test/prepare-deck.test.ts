// deck.json から組む要求まで（ページを解く → Deck → resolveRequests）を通して、期待値（fixtures/slides）と比べる。文節も JS の BudouX で分ける。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadDeck, presentationOf } from "../src/prepare-deck.ts";

import { sceneDiagnostics } from "../src/lint-deck.ts";
import { compileDeck } from "@kumu/slides-core/compile-deck";
import { specimen, theme } from "./theme-specimen.ts";

const root = join(import.meta.dir, "../../..");
const read = (theme: string, f: string) => JSON.parse(readFileSync(join(root, "fixtures/slides", theme, f), "utf8"));


test("警告を stderr に出さなくても記録と組む要求を保ち、別の組版の出力を止めない", async () => {
  const print = console.error, logs: string[] = [];
  console.error = (...args: unknown[]) => { logs.push(args.join(" ")); };
  try {
    const input = { apiVersion: "slides/v1", kind: "page", type: "page", title: "長い見出し".repeat(20), body: [] };
    const [silent, normal] = await Promise.all([false, undefined].map((logWarnings) => loadDeck(input, { copyright: "© Example", run: "warn", logWarnings })));
    expect(silent!.deck.warnings.length).toBeGreaterThan(0);
    expect(silent!.deck.warnings).toEqual(normal!.deck.warnings);
    expect(silent!.deck.warningSources).toEqual(normal!.deck.warningSources);
    expect(silent!.requests).toEqual(normal!.requests);
    expect(logs).toEqual(normal!.deck.warnings.map((w) => `Warning: ${w}`));
  } finally {
    console.error = print;
  }
});

for (const theme of ["navy", "white", "blue"])
  test(`deck.json → requests（${theme}）`, async () => {
    const l = await loadDeck(join(root, "fixtures/samples/deck.json"), { copyright: "© Example", company: "Example", themeName: theme, run: "r0", assetsDirs: [join(root, "fixtures/assets")] });
    expect(l.requests).toEqual(read(theme, "requests.json"));
    const meta = read(theme, "meta.json");
    expect({ slides: l.deck.slides, notes: l.deck.notes, warnings: l.deck.warnings }).toEqual({ slides: meta.slides, notes: meta.notes, warnings: meta.warnings });
  });


test("並行 loadDeck の著作権・テーマ・仮想ファイルは呼び出しごとに相互汚染しない", async () => {
  const file = join(root, "fixtures/samples/cover.json");
  const a = { copyright: "Copyright First", company: "First Company", themeName: "navy", run: "a" };
  const b = { copyright: "Copyright Second", company: "Second Company", themeName: "white", run: "b" };
  const c = { copyright: "Copyright Third", company: "Third Company", themeName: "blue", run: "c" };
  const v1 = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "仮想ページ Alpha", body: [{ type: "text", text: "仮想ファイル A の本文" }] });
  const v2 = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "仮想ページ Beta", body: [{ type: "text", text: "仮想ファイル B の本文" }] });
  const [first, second, third, comp1, comp2, specNavy, specWhite] = await Promise.all([
    loadDeck(file, a),
    loadDeck(file, b),
    loadDeck(file, c),
    compileDeck("/virtual/p.json", { copyright: "© V1", themeName: "navy", files: { "/virtual/p.json": v1 } }),
    compileDeck("/virtual/p.json", { copyright: "© V2", themeName: "white", files: { "/virtual/p.json": v2 } }),
    specimen("navy", theme("navy"), [], { run: "r0", today: "2026-01-01", copyright: "© SpecNavy", company: "SpecNavy" }),
    specimen("white", theme("white"), [], { run: "r0", today: "2026-01-01", copyright: "© SpecWhite", company: "SpecWhite" }),
  ]);
  const one = JSON.stringify(first.requests), two = JSON.stringify(second.requests), three = JSON.stringify(third.requests);
  expect(one).toContain(a.copyright); expect(one).not.toContain(b.copyright); expect(one).not.toContain(c.copyright);
  expect(two).toContain(b.copyright); expect(two).not.toContain(a.copyright); expect(two).not.toContain(c.copyright);
  expect(three).toContain(c.copyright); expect(three).not.toContain(a.copyright); expect(three).not.toContain(b.copyright);
  expect(first.theme).toBe("navy"); expect(second.theme).toBe("white"); expect(third.theme).toBe("blue");
  const c1 = JSON.stringify(comp1.scene), c2 = JSON.stringify(comp2.scene);
  expect(c1).toContain("仮想ファイル A の本文"); expect(c1).toContain("© V1"); expect(c1).not.toContain("仮想ファイル B の本文");
  expect(c2).toContain("仮想ファイル B の本文"); expect(c2).toContain("© V2"); expect(c2).not.toContain("仮想ファイル A の本文");
  expect(JSON.stringify(specNavy.reqs)).toContain("© SpecNavy"); expect(JSON.stringify(specNavy.reqs)).not.toContain("© SpecWhite");
  expect(JSON.stringify(specWhite.reqs)).toContain("© SpecWhite"); expect(JSON.stringify(specWhite.reqs)).not.toContain("© SpecNavy");
  await expect(loadDeck("missing-file.json", a)).rejects.toThrow();
  expect((await loadDeck(file, b)).theme).toBe("white");
});

// 矢印の番号・札・U 字の深さ（spec/elements/arrow.ts の lineMarks・uTurn）。Google の画像では両方の出力が同じに崩れても差に出ないので、置いた位置と警告を固定する（#18）
describe("矢印の自動の配置", () => {
  const B = { copyright: "© Example", company: "Example", run: "r" };
  const IN = 914400, r2 = (v: number) => Math.round(v * 100) / 100;
  // biome-ignore lint: presentations.get の形
  const flat = (es: any[]): any[] => es.flatMap((e) => (e.elementGroup ? flat(e.elementGroup.children) : [e]));
  // biome-ignore lint: presentations.get の形
  const text = (e: any): string => e.shape?.text?.textElements?.map((x: any) => x.textRun?.content ?? "").join("").trim() ?? "";
  // biome-ignore lint: presentations.get の形
  const box = (e: any): number[] => [e.transform.translateX / IN, e.transform.translateY / IN, (e.size.width.magnitude * (e.transform.scaleX ?? 1)) / IN, (e.size.height.magnitude * (e.transform.scaleY ?? 1)) / IN].map(r2);
  const marks = async (file: string, labels: string[]) => {
    const l = await loadDeck(join(root, file), B);
    // biome-ignore lint: presentations.get の形
    const es = flat((presentationOf(l) as any).slides[0].pageElements).filter((e: any) => e.transform && e.transform.translateY / IN < 5.4); // 凡例より上
    const nums = Object.fromEntries(es.flatMap((e, i) => { // 番号の丸と、その次の数字
      if (e.shape?.shapeType !== "ELLIPSE" || !/^\d+$/.test(text(es[i + 1]))) return [];
      const [x, y, w, h] = box(e);
      return [[text(es[i + 1]), [r2(x! + w! / 2), r2(y! + h! / 2)]]];
    }));
    return { nums, labels: Object.fromEntries(es.filter((e) => labels.includes(text(e))).map((e) => [text(e), box(e).slice(0, 2)])),
      lines: es.filter((e) => e.line).map(box), warnings: l.deck.warnings.map((w) => w.replaceAll(`${root}/`, "")) };
  };

  test("番号と札は、線の真ん中が交わる・札が部品にかかるときに空いた点へ動き、U 字は部品の下を回る（parity p18）", async () => {
    const got = await marks("fixtures/parity/arrows_auto.json", ["書く", "読む", "照会する", "差し戻し"]);
    expect(got.warnings).toEqual([]);
    // 矢じりを除いた線の真ん中は 1: (3.35, 3.48)・2: (3.40, 3.43)・3: (9.05, 4.88)。交わる線・注記の箱をよけて動く。4・5 は真ん中のまま
    expect(got.nums).toEqual({ "1": [2.72, 3.48], "2": [3.4, 2.94], "3": [9.66, 4.88], "4": [8.9, 3.08], "5": [11.65, 2.96] });
    expect(got.labels).toEqual({ 書く: [2.44, 3.03], 読む: [3.49, 2.74], 照会する: [9.22, 4.43], 差し戻し: [8.46, 3.13] });
    // U 字（受付 → 処理）の底は、中継（下端 2.83 in）の下の 3.08 in
    expect(got.lines.map((l) => l.slice(0, 3))).toContainEqual([7.4, 3.08, 3]);
  });

  test("囲みを出る短い矢印の番号は下辺から離し、太い枠で逃げ場がないと lint に残す", async () => {
    const build = (borderWidth: number) => loadDeck({ apiVersion: "slides/v1", kind: "page", title: "境界", body: [
      { type: "frame", h: 3, items: [
        { type: "group", x: 0, y: 0, w: 3, h: 1.35, borderWidth, items: [
          { type: "box", id: "api", x: 0.5, y: 0.2, w: 2, h: 0.8, borderColor: "RULE" }] },
        { type: "box", id: "db", x: 0.5, y: 1.7, w: 2, h: 0.8, borderColor: "RULE" },
        { type: "arrow", from: "api", to: "db", lineWidth: 1.6, num: 2 }] }] }, { ...B, logWarnings: false });
    const ok = await build(0.75);
    const els = ok.deck.meta.resolved[0]!.els;
    const outline = els.find(c => c.call === "box")!;
    const mark = els.find(c => c.call === "num")!;
    expect(ok.deck.warnings).toEqual([]);
    expect(Math.abs(mark.cy - (outline.y + outline.h)) - 0.11).toBeGreaterThan(0.03);
    const { diagnostics } = await sceneDiagnostics(await build(20), [], B.copyright);
    expect(diagnostics).toContainEqual(expect.objectContaining({ rule: "build/warning", severity: "warn",
      message: expect.stringContaining("number circle clear of the box border") }));
  });

  test("よけきれない配置は、置いたうえで組むときの警告にする（NG の見本）", async () => {
    const got = await marks("fixtures/parity/ng/arrows.json", []);
    const at = "fixtures/parity/ng/arrows.json.body[0].items";
    expect(got.warnings).toEqual([
      `[p1] ${at}[6]: arrow is too short to show a clear shaft. Move the elements farther apart or reduce lineWidth.`,
      `[p1] ${at}[9]: the U-turn base and label extend 0.09 in beyond frame. Enlarge the frame and move the diagram inward or place the label inside the U-turn with labelSide`,
      `[p1] ${at}[3] (arrow).num: no space for the number circle and label with 0.03 in clearance from other lines, numbers and labels while avoiding partial overlaps with elements and keeping the label clear of adjacent segments. Placed at the midpoint. Move the boxes apart to lengthen the segment or shorten the label`,
      `[p1] ${at}[6] (arrow).num: no segment fits the number circle. The longest usable span excluding the arrowhead (0.11 in) is 0.09 in. The circle may be too close to an endpoint or arrowhead. Move the boxes apart along a segment to leave at least 0.52 in excluding the arrowhead (0.11 in)`,
      `[p1] ${at}[2] (tag) and ${at}[3].label (text) partially overlap. Separate them or place one entirely inside the other.`,
      `[p1] ${at}[4] (tag) and ${at}[6].num (num) partially overlap. Separate them or place one entirely inside the other.`,
      `[p1] ${at}[15]: arrow crosses ${at}[13] (tag). Move the element or arrow endpoint.`,
    ]);
  });
});

test("themeFromDeck に渡したデッキの masters・layouts から、テーマのファイルで組んだときと同じ要求を組む", async () => {
  const file = join(root, "fixtures/samples/deck.json"), o = { copyright: "© Example", company: "Example", run: "r0", assetsDirs: [join(root, "fixtures/assets")] };
  const own = await loadDeck(file, { ...o, themeName: "navy" });
  const themeFromDeck = { masters: own.pages.masters, layouts: own.pages.layouts };
  expect((await loadDeck(file, { ...o, themeName: "no-such-theme", themeFromDeck })).requests).toEqual(own.requests);
  expect(await compileDeck(file, { ...o, themeName: "no-such-theme", themeFromDeck })).toEqual(await compileDeck(file, { ...o, themeName: "navy" }));
});
