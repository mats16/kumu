// 行を engine（scene.ts）で決め、CLI・ブラウザー・Google で同じ行にする（#6）。書体のファイルの字幅、使う字だけの WOFF2、保存したテンプレート。
import { describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { readFont, type Metrics } from "@od/core/font";
import { FONT, MONO_DEFAULT } from "@od/core/brand";
import { useFont, useMono } from "@od/core/text";
import { subsetTables, toSfnt } from "@od/core/subset";
import { main } from "../src/cli.ts";
import { loadDeck, presentationOf } from "../src/engine.ts";
import { setToken } from "../src/google/auth.ts";
import { net } from "../src/google/net.ts";
import { saveTemplate } from "../src/google/pages.ts";
import { htmlSlides, imageResolver, toHtml } from "../src/html.ts";
import { checkFonts, fetchFonts, fontMetrics, rasterPixels, renderImages, type FontFile } from "../src/raster.ts";
import { Faces, layoutText, weight } from "../src/scene.ts";
import { breakLines } from "../src/breaks.ts";
import { toSvg, type Presentation } from "../src/svg.ts";
import { loadTheme, themePages } from "../src/theme.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const CHROME = process.env.KUMU_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const B = { copyright: "© Example", company: "Example", assetsDirs: [join(ROOT, "fixtures/assets")] };
const pt = (v: number) => ({ magnitude: v, unit: "PT" });
const textOf = (runs: [string, object?][], ps: object = {}) => ({ textElements: [{ paragraphMarker: { style: ps } }, ...runs.map(([content, style]) => ({ textRun: { content, style: style ?? {} } }))] });
const box = (id: string, w: number, text: object, more: object = {}) => ({ objectId: id, size: { width: pt(w), height: pt(100) }, transform: { scaleX: 1, scaleY: 1, unit: "PT" }, shape: { shapeType: "TEXT_BOX", text }, ...more });
/** SVG の行（engine が幅を書いた text）の文字 */
const svgLines = (svg: string): string[] => [...svg.matchAll(/<text [^>]*data-kumu-w[^>]*>([^]*?)<\/text>/g)]
  .map((m) => m[1]!.replace(/<[^>]+>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))));

describe("行を決める（書体なし）", () => {
  const faces = new Faces([]);
  const lines = (s: string, w: number) => layoutText(faces, textOf([[s, { fontSize: pt(10) }]]), w).lines.map((l) => l.pieces.map((q) => q.text).join(""));
  test("字幅の見積もりは他のデッキの設定によらず、字の書体を使う", () => {
    try {
      useFont("DM Sans");
      useMono("Roboto Mono");
      const missing = new Faces([{ family: "BIZ UDGothic", weight: 400, upem: 1000, widths: {}, ascent: 1000, descent: 200, lineGap: 0 }]);
      for (const f of [faces, missing]) {
        expect(f.glyph("A", "BIZ UDGothic", 400)[1]).toBe(0.5);
        expect(f.glyph("A", "Cascadia Mono", 400)[1]).toBe(0.586);
        expect(f.glyph("A", "Noto Sans JP", 400)[1]).toBe(0.61);
        expect(f.glyph("A", "Noto Sans JP", 700)[1]).toBe(0.64);
      }
      for (const font of [FONT, "BIZ UDGothic"]) {
        useFont(font);
        for (const family of ["Courier New", "Consolas", "Cascadia Code", "Fira Code", "JetBrains Mono"]) {
          const empty = new Faces([{ family, weight: 400, upem: 1000, widths: {}, ascent: 1000, descent: 200, lineGap: 0 }]);
          for (const f of [faces, empty]) {
            expect(f.glyph("W", family, 400)[1]).toBe(0.586);
            const text = textOf([["WWWW", { fontFamily: family, fontSize: pt(10) }]]);
            expect(layoutText(f, text, 25).lines).toHaveLength(1);
          }
        }
      }
    } finally {
      useFont(FONT);
      useMono(MONO_DEFAULT);
    }
  });
  test("セルは最終行の範囲と全体の高さから行間の増分を除き、行の位置は保つ", () => {
    for (const lineSpacing of [100, 120]) {
      const text = textOf([["表の行\v次の行", { fontSize: pt(72) }]], { lineSpacing });
      const box = layoutText(faces, text, 600), cell = layoutText(faces, text, 600, true);
      expect(cell.lines.map(({ top, base }) => [top, base])).toEqual(box.lines.map(({ top, base }) => [top, base]));
      expect(cell.lines[0]).toEqual(box.lines[0]!);
      expect(cell.lines[1]!.height).toBeCloseTo(86.4);
      expect(cell.lines[1]!.top + cell.lines[1]!.height).toBeCloseTo(cell.height);
      expect(box.height - cell.height).toBeCloseTo(86.4 * (lineSpacing / 100 - 1));
    }
    expect(layoutText(faces, undefined, 600, true)).toEqual({ lines: [], height: 0 });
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
    expect(weight({ bold: true, fontFamily: "Cascadia Mono" })).toBe(400);
    expect(weight({ bold: true })).toBe(700);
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

let fonts: FontFile[] = [];
try {
  fonts = await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP", "Cascadia Mono"]);
} catch (e) {
  console.warn(`書体を使うテストを飛ばす: ${(e as Error).message}`);
}
test.skipIf(!fonts.length)("字幅の表の生成は太字の取得失敗を隠さず、既存の表を保つ", () => {
  const generated = join(ROOT, "packages/core/src/fonts.gen.ts"), before = readFileSync(generated);
  const code = `
import { mock } from "bun:test";
import { readFileSync } from "node:fs";
const data = new Uint8Array(readFileSync(${JSON.stringify(join(ROOT, "tmp/fonts/NotoSansJP-400.ttf"))}));
const raster = await import(${JSON.stringify(join(ROOT, "packages/slides/src/raster.ts"))});
mock.module(${JSON.stringify(join(ROOT, "packages/slides/src/raster.ts"))}, () => ({
  ...raster,
  fetchFonts: async (_dir, families, weights) => {
    if (weights[0] === 700) throw new Error("bold-download-failed");
    return [{ family: families[0], weight: weights[0], data }];
  }
}));
await import(${JSON.stringify(join(ROOT, "packages/slides/tools/gen_fonts.ts"))});
`;
  const result = Bun.spawnSync([process.execPath, "--eval", code], { cwd: ROOT });
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain("bold-download-failed");
  expect(readFileSync(generated)).toEqual(before);
});
test.skipIf(!fonts.length)("書体のキャッシュだけで CLI とライブラリをオフラインで描ける", () => {
  const root = join(import.meta.dir, "../../..");
  const dir = mkdtempSync(join(tmpdir(), "kumu-font-cache-"));
  try {
    cpSync(join(root, "tmp/fonts"), join(dir, ".cache/kumu/fonts"), { recursive: true });
    // homedir の差し替えとネット禁止を、ほかのテストに持ち込まない。
    const code = `
import { mock } from "bun:test";
import * as os from "node:os";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
mock.module("node:os", () => ({ ...os, homedir: () => ${JSON.stringify(dir)} }));
globalThis.fetch = async () => { throw new Error("ネット接続は禁止"); };
const { htmlSlides } = await import(${JSON.stringify(join(root, "packages/slides/src/html.ts"))});
const { main } = await import(${JSON.stringify(join(root, "packages/slides/src/cli.ts"))});
const file = ${JSON.stringify(join(root, "fixtures/parity/arch_dark.json"))};
assert.ok((await htmlSlides(file)).includes("data:font/woff2;base64,"));
await main(["render", file, "--out", ${JSON.stringify(join(dir, "render"))}, "--size", "small"]);
assert.ok(existsSync(${JSON.stringify(join(dir, "render/p-01.webp"))}));
`;
    const result = Bun.spawnSync([process.execPath, "--eval", code], { cwd: root });
    expect({ exitCode: result.exitCode, stderr: result.stderr.toString() }).toEqual({ exitCode: 0, stderr: "" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

const decks: Record<string, [Presentation, string[]]> = {};
const load = async (name: string) => {
  if (!decks[name]) {
    const l = await loadDeck(join(ROOT, "fixtures", name, "deck.json"), B);
    decks[name] = [presentationOf(l) as Presentation, l.deck.images];
  }
  return decks[name]!;
};

describe.skipIf(!fonts.length)("書体のファイルの字幅", () => {
  test("禁則で開き括弧を送ったあとも語を残り幅で切り、幅に収める", () => {
    const faces = new Faces(fontMetrics(fonts)), st = { fontSize: pt(10) };
    for (const runs of [
      [["あ「AAAA", st]],
      [["あ「「AAAA", st]],
      [["あ「AAAA\vあ「AAAA", st]],
      [["あ「", st], ["AAAA", { ...st, bold: true }]],
    ] as [string, object][][]) {
      const result = layoutText(faces, textOf(runs), 30);
      expect(result.lines.every((l) => l.w <= 30.01)).toBe(true);
      expect(result.lines.map((l) => l.pieces.map((p) => p.text).join("")).join("")).toBe(runs.map(([s]) => s).join("").replace(/\v/g, ""));
    }
    expect(layoutText(faces, textOf([["あ「AAAA", st]]), 30).lines.map((l) => l.pieces.map((p) => p.text).join(""))).toEqual(["あ", "「AAA", "A"]);
  });

  test("同じ書体のバッファーでも名前・太さは登録ごとに保つ", () => {
    const shared = [400, 700].map((weight) => ({ ...fonts[0]!, weight }));
    const aliases = ["Noto Sans JP", "Alias"].map((family) => ({ ...fonts[0]!, family }));
    expect(fontMetrics(shared).map((m) => m.weight)).toEqual([400, 700]);
    expect(fontMetrics(aliases).map((m) => m.family)).toEqual(["Noto Sans JP", "Alias"]);
  });

  test("cmap（format 4・12）と hmtx と hhea を読む", () => {
    const jp = readFont(fonts[0]!.data, "Noto Sans JP", 400), mono = readFont(fonts.find((f) => f.family === "Cascadia Mono")!.data, "Cascadia Mono", 400);
    expect([jp.upem, jp.ascent, jp.descent]).toEqual([1000, 1160, 288]);
    expect([jp.widths["あ"], jp.widths["A"], jp.widths[" "]]).toEqual([1000, 608, 224]);
    expect(mono.widths["A"]! / mono.upem).toBeCloseTo(0.586, 3); // MONO_EM と同じ
    expect(mono.widths["あ"]).toBeUndefined();
  });

  test("等幅の書体にない和文は、字を持つ書体を名指しして描く。どの書体にもない字は警告する", () => {
    const warnings: string[] = [], used = new Set<string>();
    const p = { slides: [{ pageElements: [box("t", 300, textOf([["ls 一覧 😀", { fontFamily: "Cascadia Mono" }]]))] }] };
    const svg = toSvg(p, 0, { metrics: fontMetrics(fonts), warnings, fonts: used });
    expect(svg).toContain(`font-family="'Noto Sans JP'" font-size="14" font-weight="400"`);
    expect([...used].sort()).toEqual(["Cascadia Mono:400", "Noto Sans JP:400"]);
    expect(warnings).toEqual(["字「😀」（U+1F600）を描ける書体がない（Cascadia Mono）"]);
  });

  test("違う太さの書体に代えるときも、計測・本文は選んだ太さで描き、箇条書きの印は書体を使わない", async () => {
    // Cascadia Mono の太字は普通の太さで描く（Google と同じ）。和文の字は Noto Sans JP の、ある方の太さ（700）で描く
    const available = fonts.filter((f) => f.family === "Noto Sans JP" ? f.weight === 700 : f.weight === 400);
    const p = { slides: [{ pageElements: [box("t", 300, textOf([["ls 一覧", { fontFamily: "Cascadia Mono", bold: true }]]))] }] };
    const used = new Set<string>();
    const svg = toSvg(p, 0, { metrics: fontMetrics(available), fonts: used });
    expect([...used].sort()).toEqual(["Cascadia Mono:400", "Noto Sans JP:700"]);
    expect(svg).toContain(`font-family="'Noto Sans JP'" font-size="14" font-weight="700"`);
    expect(() => checkFonts(used, available)).not.toThrow();
    expect((await renderImages(p, { fonts: available, size: "small" })).length).toBe(1);
    const metrics: Metrics[] = [{ family: "Body", weight: 400, upem: 1000, ascent: 800, descent: 200, lineGap: 0, widths: { A: 500 } }];
    const bullet = { textElements: [{ paragraphMarker: { style: {}, bullet: {} } }, { textRun: { content: "A", style: { fontFamily: "Body" } } }] };
    const marks = new Set<string>();
    const bul = toSvg({ slides: [{ pageElements: [box("b", 200, bullet)] }] }, 0, { metrics, fonts: marks });
    expect([...marks]).toEqual(["Body:400"]);
    expect(bul).toContain(`r="3.08"`); // 字の 0.44 倍の直径（14 pt）
  });

  test("CLI は保存したテンプレートの装飾だけにある書体もキャッシュから HTML に埋め込む", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-tpl-font-")), print = console.log;
    try {
      const cache = join(dir, "fonts");
      mkdirSync(cache);
      for (const f of [...fonts, ...fonts.filter((f) => f.family === "Noto Sans JP").map((f) => ({ ...f, family: "Template Face" }))])
        writeFileSync(join(cache, `${f.family.replace(/[^A-Za-z0-9]/g, "")}-${f.weight}.ttf`), f.data);
      const pages = themePages("navy", loadTheme("navy")!);
      pages.masters[0]!.pageElements.push(box("brand", 200, textOf([["Brand", { fontFamily: "Template Face" }]])));
      writeFileSync(join(dir, "pages.json"), JSON.stringify(pages));
      console.log = () => {};
      await main(["html", join(ROOT, "fixtures/parity/deck.json"), "--template", dir, "--fonts", cache, "--out", join(dir, "view"), "--copyright", B.copyright, "--assets", B.assetsDirs[0]!]);
      const html = readFileSync(join(dir, "view/index.html"), "utf8");
      const data = JSON.parse(/<script type="application\/json" id="kumu-data">([^]*?)<\/script>/.exec(html)![1]!);
      expect(data.metrics).toBeUndefined(); // 字幅はブラウザーが埋め込んだ書体を測る
      expect([...html.matchAll(/@font-face\{font-family:'Template Face';font-weight:(\d+)/g)].map((m) => m[1])).toEqual(["400", "700"]);
    } finally {
      console.log = print;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("CLI の render と compare は選ばなかったページだけの書体を読まない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-tpl-selection-")), print = console.log, realFetch = globalThis.fetch;
    try {
      const tpl = themePages("navy", { ...loadTheme("navy")!, cover: [{ layout: "Title", tone: "dark" }] });
      tpl.layouts.find((l) => l.objectId === "theme_cover1")!.pageElements.push(box("brand", 200, textOf([["Brand", { fontFamily: "Unavailable Cover Face" }]])));
      writeFileSync(join(dir, "pages.json"), JSON.stringify(tpl));
      const flags = ["--template", dir, "--fonts", join(ROOT, "tmp/fonts"), "--copyright", B.copyright, "--assets", B.assetsDirs[0]!];
      const file = join(ROOT, "fixtures/parity/deck.json"), logs: string[] = [];
      console.log = (s: string) => { logs.push(s); };
      globalThis.fetch = Object.assign(async () => { throw new Error("このテストではネットを使わない"); }, { preconnect: realFetch.preconnect });
      await main(["render", file, "--pages", "3", "--size", "small", "--out", join(dir, "render"), ...flags]);
      expect(readFileSync(join(dir, "render/p-03.webp")).length).toBeGreaterThan(0);
      await main(["compare", file, "--pages", "3", "--google", join(ROOT, "fixtures/compare/parity/medium"), "--out", join(dir, "compare"), ...flags]);
      expect(JSON.parse(logs.at(-1)!).map((r: { page: number }) => r.page)).toEqual([3]);
      await expect(main(["render", file, "--pages", "999,1000", ...flags])).rejects.toThrow("ページ 999, 1000 はない（21 ページ）");
      const refs = join(dir, "refs");
      mkdirSync(refs);
      const png = readFileSync(join(ROOT, "fixtures/compare/parity/medium/p-03.png"));
      for (const page of [999, 1000]) writeFileSync(join(refs, `p-${page}.png`), png);
      await expect(main(["compare", file, "--google", refs, ...flags])).rejects.toThrow("ページ 999, 1000 は手元のデッキにない（21 ページ）");
      await expect(main(["render", file, "--pages", "1", ...flags])).rejects.toThrow("Unavailable Cover Face");
      await expect(main(["html", file, "--out", join(dir, "html"), ...flags])).rejects.toThrow("Unavailable Cover Face");
    } finally {
      console.log = print;
      globalThis.fetch = realFetch;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("固定した見本の行が Google の画像の行と同じ（fixtures/compare の medium を目で確かめた行）", async () => {
    const want: [string, number, string[]][] = [
      ["parity", 3, ["長い文は箱の幅で折り返す。", "英数字の語 Lakehouse は切らない"]],
      ["parity", 5, ["地の文に 太字 と 赤の太字 を交ぜ、一部を 16pt にし、外のリンク と 表のページ を置く。", "段落の中の改行のあとも同じ段落"]],
      ["parity", 5, ["長い項目は折り返し、2 行目は文字の左端にそろえる。英語の語 Unity Catalog は切らない"]],
      ["samples", 3, ["太字、赤の太字、大きな文字、外のリンク、構成図のページへのリンク。uv run は地の文の書体のまま", "段落の中の改行"]],
      ["samples", 7, ["いまのデータベースと、運用・スケール・リリースの課題は。長い項目は", "2 行に折り返し、2 行目は文字の左端にそろえる"]],
      // 禁則（#18）。小書きのかな・長音も行頭に置かない
      ["parity", 19, ["アプリケーション", "プラットフォー", "ム。次の文"]],
      ["parity", 19, ["マテリアライズド", "ビュー、ストリーミング"]],
      ["parity", 19, ["ワークスペー", "ス「本番環", "境」の設定"]],
      ["parity", 19, ["ワークスペース", "「本番環境」の設", "定"]],
      ["parity", 19, ["データウェア", "ハウスの", "チェックポイ", "ント"]],
      ["parity", 19, ["サーバーレ", "スコン", "ピューティ", "ング"]],
      ["parity", 19, ["アプリケーションプラット", "フォーム。次の文"]],
      // kern と行に収める余裕（#18）。列ごとに 1 行目の幅（kern あり）の −0.15%・−0.5%・−1.0%。行に収めるかは送り幅 + 正の kern に 0.1 pt の余白で決め、
      // 切れ目に \v を入れて Google に渡すので、どの列も同じ行になる（2026-12-05 に \v 入りで組み直した Google の画像で確かめた）
      ["parity", 20, ["Tableau, AWS, and Azure keep", "WAVE data", "Tableau, AWS, and Azure keep", "WAVE data", "Tableau, AWS, and Azure keep", "WAVE data"]],
      ["parity", 20, ["AWS の Tableau", "アプリケーション", "プラットフォーム", "AWS の Tableau", "アプリケーション", "プラットフォーム", "AWS の Tableau", "アプリケーション", "プラットフォーム"]],
    ];
    for (const [name, page, lines] of want) {
      const [p] = await load(name);
      const got = svgLines(toSvg(p, page - 1, { metrics: fontMetrics(fonts) })).map((s) => s.trimEnd());
      const at = got.indexOf(lines[0]!);
      expect({ name, page, lines: got.slice(at, at + lines.length) }).toEqual({ name, page, lines });
    }
  });

  test.skipIf(!existsSync(CHROME))("ブラウザーが index.html の書体を測って決めた行が、CLI の行と同じ（parity・samples・corpus 1 の全ページ）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-web-lines-"));
    try {
      const r = await Bun.build({ entrypoints: [join(import.meta.dir, "../src/renderer.ts")], target: "browser", format: "esm" });
      if (!r.success) throw new Error(r.logs.map(String).join("\n"));
      const module = `data:text/javascript;base64,${Buffer.from(await r.outputs[0]!.text()).toString("base64")}`;
      for (const name of ["parity", "samples", "corpus/1"]) {
        // index.html と同じく、CLI が行の切れ目に \v を入れた presentation を渡す（htmlSlides）
        const l = await loadDeck(join(ROOT, "fixtures", name, "deck.json"), B);
        breakLines(l, fontMetrics(fonts));
        const p = presentationOf(l) as Presentation;
        const style = /<style>([^]*?)<\/style>/.exec(toHtml(p, { fonts }))![1]!; // index.html と同じ @font-face（使う字だけの WOFF2）
        const html = join(dir, `${name.replace("/", "-")}.html`);
        writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>${style}</style><script type="application/json" id="deck">${JSON.stringify(p).replace(/</g, "\\u003c")}</script><script type="module">
import { createRenderer } from "${module}";
const deck = JSON.parse(document.getElementById("deck").textContent), r = createRenderer({ webFonts: false }), out = document.createElement("pre");
out.id = "lines";
const reasons = await r.ready(deck), t0 = performance.now(), pages = deck.slides.map((_, i) => r.renderPage(deck, i));
out.textContent = JSON.stringify({ reasons, ms: performance.now() - t0, warnings: pages.flatMap((pg) => pg.warnings), svgs: pages.map((pg) => pg.svg) });
document.body.append(out);
</script>`);
        const { stdout } = await promisify(execFile)(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`,
          "--virtual-time-budget=20000", "--dump-dom", pathToFileURL(html).href], { timeout: 120_000, maxBuffer: 64 << 20 });
        const got = JSON.parse(/<pre id="lines">([^]*?)<\/pre>/.exec(stdout)![1]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
        expect({ name, reasons: got.reasons, warnings: got.warnings.filter((w: string) => w.includes("書体")) }).toEqual({ name, reasons: {}, warnings: [] });
        const diff = p.slides!.flatMap((_, i) => {
          const cli = svgLines(toSvg(p, i, { metrics: fontMetrics(fonts) })), web = svgLines(got.svgs[i]);
          return JSON.stringify(cli) === JSON.stringify(web) ? [] : [{ page: i + 1, cli: cli.filter((l) => !web.includes(l)), web: web.filter((l) => !cli.includes(l)) }];
        });
        console.log(`${name}: ${p.slides!.length} ページを ${Math.round(got.ms)} ms で測って描いた`);
        if (name === "corpus/1") expect(p.slides!.some((s) => JSON.stringify(s).includes("\\u000b"))).toBe(true);
        expect({ name, diff }).toEqual({ name, diff: [] });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240_000);

  test("htmlSlides はファイルのパスでも JSON の値でも、同じ index.html を作る", async () => {
    const file = join(ROOT, "fixtures/parity/arch_dark.json");
    const o = { ...B, run: "r0", fontsDir: join(ROOT, "tmp/fonts") };
    // 指摘の場所とページのファイルだけは、パスならファイル名、値なら spec で示す（値ならファイルはない）
    const strip = (h: string): string => h.replace(/"where":"[^"]*"/g, "").replace(/,"(?:file|odFile)":"[^"]*"/g, "");
    const byPath = await htmlSlides(file, o), byValue = await htmlSlides(JSON.parse(readFileSync(file, "utf8")), o);
    expect(byPath).toContain(`"where":"${file}`);
    expect(byValue).toContain('"where":"spec.');
    expect(strip(byValue)).toBe(strip(byPath));
  }, 120_000);

  test("並行して別のデッキを組んでも、HTML は自身のページで使う書体だけを取る", async () => {
    const input = { apiVersion: "slides/v1", kind: "page", title: "コード", body: [{ type: "code", text: "echo hello" }] };
    const other = themePages("navy", { ...loadTheme("navy")!, mono: "Roboto Mono" });
    const [html] = await Promise.all([
      htmlSlides(input, { ...B, fontsDir: join(ROOT, "tmp/fonts") }),
      loadDeck({ ...input, body: [] }, { ...B, deck: other }),
    ]);
    expect(html).toContain("font-family:'Cascadia Mono'");
    expect(html).not.toContain("font-family:'Roboto Mono'");
  }, 120_000);

  test("HTML は渡した画像を優先して埋め込み、別の呼び出しやディスクの画像と混ざらない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-html-files-"));
    try {
      const png = readFileSync(join(ROOT, "fixtures/assets/gcp/bigquery.png"));
      const only = join(dir, "virtual.png"), override = join(dir, "override.png"), disk = join(dir, "disk.png");
      writeFileSync(override, "ディスクの別の中身");
      writeFileSync(disk, png);
      const input = { title: "画像", body: [only, override, disk].map((src) => ({ type: "image", src, w: 1 })) };
      const o = { ...B, fontsDir: join(ROOT, "tmp/fonts") };
      const [html] = await Promise.all([
        htmlSlides(input, { ...o, files: { [only]: png, [override]: png } }),
        loadDeck({ title: "別の呼び出し", body: [] }, { ...B, files: { [only]: "別の中身" } }),
      ]);
      const data = JSON.parse(/<script type="application\/json" id="kumu-data">([^]*?)<\/script>/.exec(html)![1]!);
      for (const path of [only, override, disk]) expect(data.images[path]).toBe(`data:image/png;base64,${png.toString("base64")}`);
      const resolve = await imageResolver(data.deck, [disk]);
      expect(resolve(only)).toBeNull();
      expect(resolve(disk)).toBe(data.images[disk]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("index.html には使う字だけの WOFF2 を埋め込み、絞る前と同じに描く", async () => {
    const [p, images] = await load("parity");
    const html = toHtml(p, { fonts, resolveImage: await imageResolver(p, images) });
    const faces = [...html.matchAll(/src:url\(data:font\/woff2;base64,([^)]+)\) format\('woff2'\)/g)].map((m) => Buffer.from(m[1]!, "base64"));
    expect(faces.length).toBe(fonts.length);
    for (const f of faces) expect(f.subarray(0, 4).toString("latin1")).toBe("wOF2");
    const before = fonts.reduce((a, f) => a + f.data.length, 0), after = faces.reduce((a, f) => a + f.length, 0);
    expect(after).toBeLessThan(before / 15); // parity は 11.6 MB → 0.56 MB（Noto Sans JP は字を絞り、Cascadia Mono は丸ごと）
    // 字形を絞った書体（WOFF2 の中身と同じ表）で描いても、画素は変わらない
    const used = new Set([...JSON.stringify(p), "●"]);
    const small = fonts.map((f) => ({ ...f, data: toSfnt(subsetTables(f.data, used)!) }));
    for (const i of [0, 2, 4, 7, 9]) {
      const svg = toSvg(p, i, { metrics: fontMetrics(fonts), resolveImage: await imageResolver(p, images) });
      const [a, b] = await Promise.all([rasterPixels(svg, { size: [800, 450], fonts }), rasterPixels(svg, { size: [800, 450], fonts: small })]);
      expect({ page: i + 1, same: Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba)) === 0 }).toEqual({ page: i + 1, same: true });
    }
  }, 120_000);
});

describe("保存したテンプレートで組む", () => {
  test("template save が masters・layouts と装飾の画像を保存し、--template で表紙の装飾まで描く", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-tpl-")), real = { ...net };
    const png = new Uint8Array(readFileSync(join(ROOT, "fixtures/assets/gcp/bigquery.png")));
    const pages = themePages("navy", { ...loadTheme("navy")!, cover: [{ layout: "Title", tone: "dark" }] }); // 表紙のパターンを 1 つ持つ会社のテンプレート
    const cover = pages.layouts.find((l) => l.objectId === "theme_cover1")!;
    cover.objectId = "g_cover"; // Google のレイアウトの ID
    cover.pageElements.push({ objectId: "deco", size: { width: pt(200), height: pt(100) }, transform: { scaleX: 1, scaleY: 1, translateX: 700, translateY: 20, unit: "PT" },
      image: { contentUrl: "https://image.invalid/deco?token=secret" } });
    try {
      setToken("test");
      net.fetch = async (url) => {
        if (url.startsWith("https://image.invalid/")) return new Response(png.slice().buffer, { headers: { "content-type": "image/png" } });
        expect(url).toContain("fields=presentationId,revisionId,pageSize,masters,layouts");
        return Response.json({ presentationId: "tpl", revisionId: "A", ...pages });
      };
      const file = await saveTemplate("tpl", dir);
      const saved = readFileSync(file, "utf8");
      expect(saved).not.toContain("image.invalid"); // 一時 URL は残さない
      expect(saved).toContain('"contentUrl": "img-1.png"');
      expect(new Uint8Array(readFileSync(join(dir, "img-1.png")))).toEqual(png);

      const l = await loadDeck(join(ROOT, "fixtures/parity/deck.json"), { ...B, template: dir });
      const p = presentationOf(l) as Presentation;
      expect(p.slides![0]!.slideProperties.layoutObjectId).toBe("g_cover");
      const svg = toSvg(p, 0, { resolveImage: await imageResolver(p, l.deck.images) });
      expect(svg).toContain(`<image x="700" y="20" width="200" height="100" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,${Buffer.from(png).toString("base64")}"/>`);
      expect(toSvg(p, 2, { resolveImage: await imageResolver(p, l.deck.images) })).not.toContain("<image x=\"700\""); // 表紙のレイアウトだけ

      await expect(loadDeck(join(ROOT, "fixtures/parity/deck.json"), { ...B, template: dir, theme: "white" })).rejects.toThrow("テンプレートのテーマは navy");
      const bad = JSON.parse(saved);
      bad.layouts[0].pageElements.push({ image: { contentUrl: "../../secret.png" } });
      await Bun.write(file, JSON.stringify(bad));
      await expect(loadDeck(join(ROOT, "fixtures/parity/deck.json"), { ...B, template: dir })).rejects.toThrow("フォルダの中の img-N.png");
    } finally {
      Object.assign(net, real);
      setToken(null);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
