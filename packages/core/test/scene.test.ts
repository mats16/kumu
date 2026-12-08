import { describe, expect, test } from "bun:test";
import { FONT, MONO_DEFAULT } from "@kumu/core/brand";
import { createTextMetrics } from "@kumu/core/text";
import { Faces, layoutParagraphs, runWeight, type TextParagraph, type TextRun } from "@kumu/core/scene";

const textOf = (runs: [string, Partial<TextRun>?][], ps: Partial<TextParagraph> = {}): TextParagraph[] => [{
  align: "START", lineSpacing: 100, ...ps,
  runs: runs.map(([text, style]) => ({ text, fontSize: 14, fontFamily: FONT, color: { hex: "000000" }, ...style })),
}];

describe("行を決める（書体なし）", () => {
  const faces = new Faces([]);
  const lines = (s: string, w: number) => layoutParagraphs(faces, textOf([[s, { fontSize: 10 }]]), w).lines.map((l) => l.pieces.map((q) => q.text).join(""));
  test("字幅の見積もりは他のデッキの設定によらず、字の書体を使う", () => {
    const altFaces = new Faces([], undefined, createTextMetrics("DM Sans", "Roboto Mono"));
    const missing = new Faces([{ family: "BIZ UDGothic", weight: 400, upem: 1000, widths: {}, ascent: 1000, descent: 200, lineGap: 0 }], undefined, createTextMetrics("DM Sans", "Roboto Mono"));
    for (const f of [faces, altFaces, missing]) {
      expect(f.glyph("A", "BIZ UDGothic", 400)[1]).toBe(0.5);
      expect(f.glyph("A", "Cascadia Mono", 400)[1]).toBe(0.586);
      expect(f.glyph("A", "Noto Sans JP", 400)[1]).toBe(0.61);
      expect(f.glyph("A", "Noto Sans JP", 700)[1]).toBe(0.64);
    }
    for (const font of [FONT, "BIZ UDGothic"]) {
      const m = createTextMetrics(font, MONO_DEFAULT);
      const base = new Faces([], undefined, m);
      for (const family of ["Cascadia Mono", "Roboto Mono", "Noto Sans Mono", "IBM Plex Mono"]) {
        const empty = new Faces([{ family, weight: 400, upem: 1000, widths: {}, ascent: 1000, descent: 200, lineGap: 0 }], undefined, m);
        for (const f of [base, empty]) {
          expect(f.glyph("W", family, 400)[1]).toBeGreaterThan(0.5);
          const text = textOf([["WWWW", { fontFamily: family, fontSize: 10 }]]);
          expect(layoutParagraphs(f, text, 25).lines).toHaveLength(1);
        }
      }
    }
  });
  test("セルは最終行の範囲と全体の高さから行間の増分を除き、行の位置は保つ", () => {
    for (const lineSpacing of [100, 120]) {
      const text = textOf([["表の行\v次の行", { fontSize: 72 }]], { lineSpacing });
      const box = layoutParagraphs(faces, text, 600), cell = layoutParagraphs(faces, text, 600, true);
      expect(cell.lines.map(({ top, base }) => [top, base])).toEqual(box.lines.map(({ top, base }) => [top, base]));
      expect(cell.lines[0]).toEqual(box.lines[0]!);
      expect(cell.lines[1]!.height).toBeCloseTo(86.4);
      expect(cell.lines[1]!.top + cell.lines[1]!.height).toBeCloseTo(cell.height);
      expect(box.height - cell.height).toBeCloseTo(86.4 * (lineSpacing / 100 - 1));
    }
    expect(layoutParagraphs(faces, [], 600, true)).toEqual({ lines: [], height: 0 });
  });
  test("行頭に句読点・閉じ括弧を置かず、前の字と一緒に送る", () => {
    // 10 pt の和文は 1 字 10 pt。50 pt の行に 5 字。6 字目の「。」を行頭に置かない
    expect(lines("あいうえお。かき", 50)).toEqual(["あいうえ", "お。かき"]);
    expect(lines("あいうえお」かき", 50)).toEqual(["あいうえ", "お」かき"]);
  });
  test("開き括弧を行末に置かない。小書きのかなと長音も行頭に置かない（Google と同じ）", () => {
    expect(lines("あいうえ「おか", 50)).toEqual(["あいうえ", "「おか"]);
    expect(lines("あいうえおーか", 50)).toEqual(["あいうえ", "おーか"]);
    expect(lines("あいうえおっか", 50)).toEqual(["あいうえ", "おっか"]);
  });
  test("Cascadia Mono の太字は普通の太さで測って描く（Google と同じ）", () => {
    expect(runWeight({ text: "", color: { hex: "000000" }, fontSize: 10, bold: true, fontFamily: "Cascadia Mono" })).toBe(400);
    expect(runWeight({ text: "", color: { hex: "000000" }, fontSize: 10, fontFamily: FONT, bold: true })).toBe(700);
  });
  test("通貨の記号を行末に置かず、続く数字と一緒に送る（Google と同じ）", () => {
    expect(lines("あいうえ¥12345", 55)).toEqual(["あいうえ", "¥12345"]);
  });
  test("英数字の語は切らず、行より長い語だけ字で切る", () => {
    expect(lines("ab Lakehouse", 60)).toEqual(["ab ", "Lakehouse"]);
    expect(lines("Lakehouse", 20).join("")).toBe("Lakehouse");
    expect(lines("Lakehouse", 20).length).toBeGreaterThan(1);
  });
  test("行より長い語は前の語の後ろで切らず、次の行の頭から字で切る（Google と同じ）", () => {
    const got = lines("ab Lakehouse", 30);
    expect(got[0]).toBe("ab ");
    expect(got.slice(1).join("")).toBe("Lakehouse");
  });
  test("長い語を次の行へ送るときも通貨の記号と開き括弧を行末に残さない", () => {
    for (const s of ["¥123456789012", "あ（LakehouseLongWord", "あ「（LakehouseLongWord"]) {
      const got = lines(s, 30);
      expect(got.join("")).toBe(s);
      expect(got.every((line) => !/[¥（「]$/u.test(line))).toBe(true);
      expect(got.every((line) => line.length > 0)).toBe(true);
    }
  });
  test("行頭の空白だけでは長い語の前に空行を作らない", () => {
    expect(lines("  Lakehouse", 30)).toEqual(["  Lake", "house"]);
    expect(lines("\v  Lakehouse", 30)).toEqual(["", "  Lake", "house"]);
    expect(lines("ab\v  Lakehouse", 30)).toEqual(["ab", "  Lake", "house"]);
    expect(lines("  ¥123456789012", 30).every((line) => line.trim().length > 0)).toBe(true);
  });
});

test("禁則で開き括弧を送ったあとも語を残り幅で切り、幅に収める", () => {
  const faces = new Faces([400, 700].map((weight) => ({ family: FONT, weight, upem: 1000, ascent: 1160, descent: 288, lineGap: 0, widths: { あ: 1000, "「": 1000, A: weight === 700 ? 621 : 608 } }))), st = { fontSize: 10 };
  for (const runs of [
    [["あ「AAAA", st]],
    [["あ「「AAAA", st]],
    [["あ「AAAA\vあ「AAAA", st]],
    [["あ「", st], ["AAAA", { ...st, bold: true }]],
  ] as [string, Partial<TextRun>][][]) {
    const result = layoutParagraphs(faces, textOf(runs), 30);
    expect(result.lines.every((l) => l.w <= 30.01)).toBe(true);
    expect(result.lines.map((l) => l.pieces.map((p) => p.text).join("")).join("")).toBe(runs.map(([s]) => s).join("").replace(/\v/g, ""));
  }
  expect(layoutParagraphs(faces, textOf([["あ「AAAA", st]]), 30).lines.map((l) => l.pieces.map((p) => p.text).join(""))).toEqual(["あ", "「AAA", "A"]);
});
