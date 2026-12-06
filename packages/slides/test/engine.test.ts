// deck.json から組む要求まで（ページを解く → Deck → resolved）を通して、期待値（fixtures/slides）と比べる。文節も JS の BudouX で分ける。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { segment } from "kumu-core/budoux";
import { state } from "kumu-core/text";
import { loadDeck, presentationOf } from "../src/engine.ts";

import { compileDeck } from "../src/compile-deck.ts";
import { specimen, theme } from "../src/create.ts";
import { useBrand } from "../src/theme.ts";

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
    expect(logs).toEqual(normal!.deck.warnings.map((w) => `警告: ${w}`));
  } finally {
    console.error = print;
  }
});

for (const theme of ["navy", "white", "blue"])
  test(`deck.json → requests（${theme}）`, async () => {
    state.phrases.clear();
    const l = await loadDeck(join(root, "fixtures/samples/deck.json"), { copyright: "© Example", company: "Example", theme, run: "r0", assetsDirs: [join(root, "fixtures/assets")] });
    expect(l.requests).toEqual(read(theme, "requests.json"));
    const meta = read(theme, "meta.json");
    expect({ slides: l.deck.slides, notes: l.deck.notes, warnings: l.deck.warnings }).toEqual({ slides: meta.slides, notes: meta.notes, warnings: meta.warnings });
  });


test("並行 loadDeck の著作権とテーマは呼び出しごとに保つ", async () => {
  state.phrases.clear();
  const file = join(root, "fixtures/samples/cover.json");
  const a = { copyright: "Copyright First", company: "First Company", theme: "navy", run: "a" };
  const b = { copyright: "Copyright Second", company: "Second Company", theme: "white", run: "b" };
  const [first, second] = await Promise.all([loadDeck(file, a), loadDeck(file, b)]);
  const one = JSON.stringify(first.requests), two = JSON.stringify(second.requests);
  expect(one).toContain(a.copyright); expect(one).not.toContain(b.copyright);
  expect(two).toContain(b.copyright); expect(two).not.toContain(a.copyright);
  expect(first.theme).toBe("navy"); expect(second.theme).toBe("white");
  await expect(loadDeck("missing-file.json", a)).rejects.toThrow();
  expect((await loadDeck(file, b)).theme).toBe("white");
});

test("組んでいる途中のコールバックから組むと理由を返し、外側の設定を変えない", async () => {
  const cover = join(root, "fixtures/samples/cover.json");
  const inner = { copyright: "© Inner", company: "Inner", theme: "white", run: "i" };
  const outer = async (seg: typeof segment) => {
    state.phrases.clear(); useBrand("© Outer", "Outer");
    return JSON.stringify((await specimen("navy", theme("navy"), [], { run: "r0", today: "2026-01-01", segment: seg })).reqs);
  };
  const base = await outer(segment);
  let err: unknown;
  const got = await outer(async (t) => { await loadDeck(cover, inner).catch((e) => { err = e; }); return segment(t); });
  expect(String(err)).toContain("組んでいる途中のコールバック");
  expect(got).toBe(base);
  expect(got).toContain("© Outer"); expect(got).not.toContain("© Inner");
});

test("組み終わったあとに動くコールバックは、ほかの呼び出しと順に組む", async () => {
  const cover = join(root, "fixtures/samples/cover.json");
  const inner = { copyright: "© Late", company: "Late", theme: "white", run: "l" };
  const other = { copyright: "© Other", company: "Other", theme: "navy", run: "o" };
  let done!: () => void, late!: Promise<Awaited<ReturnType<typeof loadDeck>>>;
  const parent = new Promise<void>((r) => { done = r; });
  state.phrases.clear(); useBrand("© Outer", "Outer");
  await specimen("navy", theme("navy"), [], { segment: async (t) => { late = parent.then(() => loadDeck(cover, inner)); return segment(t); } });
  done();
  const [a, b] = await Promise.all([late, loadDeck(cover, other)]);
  const one = JSON.stringify(a.requests), two = JSON.stringify(b.requests);
  expect(one).toContain("© Late"); expect(one).not.toContain("© Other");
  expect(two).toContain("© Other"); expect(two).not.toContain("© Late");
});

// 矢印の番号・札・U 字の深さ（spec/page.ts の marks・uTurn）。Google の画像では両方の出力が同じに崩れても差に出ないので、置いた位置と警告を固定する（#18）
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

  test("よけきれない配置は、置いたうえで組むときの警告にする（NG の見本）", async () => {
    const got = await marks("fixtures/parity/ng/arrows.json", []);
    const at = "fixtures/parity/ng/arrows.json.body[0].items";
    expect(got.warnings).toEqual([
      `[p1] ${at}[9]: U 字の矢印の底と札が frame の外に 0.09 in 出る。frame を広げて図を内に寄せるか、札を U 字の内に置く（labelSide）`,
      `[p1] ${at}[3]（arrow）.num: 番号の丸と札を置ける空いた点がない（ほかの線・番号・札から 0.03 in 離し、部品と一部だけ重ならず、札がその矢印の折れた先の区間にもかからない点。線の真ん中に置いた）。箱を離して区間を長くするか、札を短くする`,
      `[p1] ${at}[6]（arrow）.num: 番号の丸を置ける長さの区間がない（矢じり（0.11 in）を除いた長さが、いちばん長いもので 0.09 in）。丸が線の端か矢じりに近づく見込み。区間のどれかの矢じり（0.11 in）を除いた長さが 0.52 in 以上になるよう、箱をその区間の向きに離す`,
      `[p1] ${at}[2]（tag）と ${at}[3].label（text）が一部だけ重なる。離すか、一方をもう一方の中に収める`,
      `[p1] ${at}[4]（tag）と ${at}[6].num（num）が一部だけ重なる。離すか、一方をもう一方の中に収める`,
      `[p1] ${at}[15]: 矢印の線が ${at}[13]（tag）の上を通る。部品か矢印の端を動かす`,
    ]);
  });
});

test("themeFromDeck に渡したデッキの masters・layouts から、テーマのファイルで組んだときと同じ要求を組む", async () => {
  state.phrases.clear();
  const file = join(root, "fixtures/samples/deck.json"), o = { copyright: "© Example", company: "Example", run: "r0", assetsDirs: [join(root, "fixtures/assets")] };
  const own = await loadDeck(file, { ...o, theme: "navy" });
  const themeFromDeck = { masters: own.pages.masters, layouts: own.pages.layouts };
  expect((await loadDeck(file, { ...o, theme: "no-such-theme", themeFromDeck })).requests).toEqual(own.requests);
  expect(await compileDeck(file, { ...o, theme: "no-such-theme", themeFromDeck })).toEqual(await compileDeck(file, { ...o, theme: "navy" }));
  await expect(loadDeck(file, { ...o, deck: themeFromDeck } as never)).rejects.toThrow("themeFromDeck");
});
