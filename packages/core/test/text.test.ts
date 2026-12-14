import { expect, test } from "bun:test";
import { createTextMetrics, emWidth, estLines, flow, lineBreaks, phraseParts, wrapLines } from "../src/text.ts";
import { FONT, MONO_DEFAULT, themeFont, themeMono } from "../src/brand.ts";
import { codePoints, fsum, roundHalfEven } from "../src/py.ts";
import fx from "../../../fixtures/text.json";

test("行より長い英単語は、前の語と別の行から字で折り返す", () => {
  const text = [..."Next quarter"];
  expect(flow(text, text.map(() => 1), 5)).toEqual([2, 2]);
  expect(flow([..."quarter"], Array(7).fill(1), 5)).toEqual([1, 2]);
});

test("roundHalfEven は偶数へ丸める（2 進の値で）", () => {
  expect([roundHalfEven(0.5), roundHalfEven(1.5), roundHalfEven(2.5), roundHalfEven(-0.5), roundHalfEven(2.675, 2), roundHalfEven(1.0005, 3), roundHalfEven(0.125, 2), roundHalfEven(1234.5678, -2)]).toEqual([0, 2, 2, -0, 2.67, 1, 0.12, 1200]);
  expect(fsum([0.1, 0.2, 0.3])).toBe(0.6);
});

test("字幅と改行は期待値（fixtures/text.json）と同じ", () => {
  const phrases = new Map(Object.entries(fx.phrases).map(([k, v]) => [k, v === null ? null : new Set(v as number[])]));
  const segmentJa = (t: string) => phrases.get(t) ?? null;
  let bad = 0;
  for (const c of fx.cases as any[]) {
    const m = createTextMetrics(c.font, MONO_DEFAULT, segmentJa);
    const t = codePoints(c.t);
    const ws = t.map((ch) => (emWidth(ch, c.mono, c.bold, undefined, m) * c.size) / 72);
    const got = {
      em: emWidth(c.t, c.mono, c.bold, undefined, m),
      wrap: wrapLines(c.t, c.avail, c.size, c.mono, c.bold, true, m),
      breaks: lineBreaks(t, ws, c.avail, m),
      est: estLines(c.t, c.avail, c.size, c.mono, c.bold, m),
      parts: phraseParts(c.t, c.avail, c.size, c.bold, c.mono, m),
    };
    const want = { em: c.em, wrap: c.wrap, breaks: c.breaks, est: c.est, parts: c.parts };
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      if (bad++ < 3) console.log(c.t, c.avail, c.size, JSON.stringify(got), JSON.stringify(want));
    }
  }
  expect(bad).toBe(0);
});

test("テーマの書体は字幅を測った書体だけを受け付け、字幅はその書体のものを使う", () => {
  expect(themeFont({ font: "Klee One" })).toBe("Klee One");
  expect(() => themeFont({ font: "Arial" })).toThrow("Unsupported theme font");
  expect(themeMono({ mono: " Roboto Mono " })).toBe("Roboto Mono");
  expect(() => themeMono({ mono: "Fira Code" })).toThrow("Unsupported theme mono font");
  expect(emWidth("abc", true, false, undefined, createTextMetrics(FONT, "Roboto Mono"))).toBeCloseTo(1.8);
  expect(emWidth("abc", true, false, undefined, createTextMetrics(FONT, MONO_DEFAULT))).toBeCloseTo(1.758);
  const klee = emWidth("Hello", false, false, undefined, createTextMetrics("Klee One"));
  expect(klee).not.toBe(emWidth("Hello", false, false, undefined, createTextMetrics(FONT)));
});

test("継承された名前は書体として受け付けず、直接の字幅設定でも数値に戻す", () => {
  for (const name of ["constructor", "toString", "__proto__"]) {
    expect(() => themeFont({ font: name })).toThrow("Unsupported theme font");
    expect(() => themeMono({ mono: name })).toThrow("Unsupported theme mono font");
    const m = createTextMetrics(name, name);
    expect(emWidth("echo", true, false, undefined, m)).toBeCloseTo(4 * 0.586);
    expect(emWidth("A", false, false, name, m)).toBe(0.61);
  }
});
