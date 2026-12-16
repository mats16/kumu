// 行を engine（scene.ts）で決め、CLI・ブラウザー・Google で同じ行にする（#6）。書体のファイルの字幅、使う字だけの WOFF2、保存したテンプレート。
import { describe, expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { memoryFs } from "@kumu/core/fs";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { readFont, type Metrics } from "@kumu/core/font";
import { subsetTables, toSfnt } from "@kumu/core/subset";
import { main } from "../src/slides.ts";
import { loadDeck, breakLines } from "@kumu/slides-google/prepare-deck";
import { GoogleClient } from "@kumu/google";
import { inspect } from "@kumu/slides-google/google/inspect";
import { sceneFonts, iconCacheFile, imageResolver, sceneImageRefs, toHtml } from "@kumu/render/html";
import { htmlLoaded, htmlSlides } from "@kumu/slides-google/html-deck";
import { checkFonts, fetchFonts, fontMetrics, rasterPixels, renderImages, type FontFile } from "@kumu/render/raster";

import { Faces as SceneFaces, resolveTextLayout, type SceneDeck } from "@kumu/core/scene";
import { fromGooglePresentation } from "@kumu/slides-google/presentation/decode";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { loadTheme } from "@kumu/elements/theme";
import { themePages } from "@kumu/slides-core/theme";

const ROOT = join(import.meta.dir, "..", "..", "..");
const CHROME = process.env.KUMU_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const B = { copyright: "© Example", company: "Example", assetsDirs: [join(ROOT, "fixtures/assets")] };
const pt = (v: number) => ({ magnitude: v, unit: "PT" });
const textOf = (runs: [string, object?][], ps: object = {}) => ({ textElements: [{ paragraphMarker: { style: ps } }, ...runs.map(([content, style]) => ({ textRun: { content, style: style ?? {} } }))] });
const box = (id: string, w: number, text: object, more: object = {}) => ({ objectId: id, size: { width: pt(w), height: pt(100) }, transform: { scaleX: 1, scaleY: 1, unit: "PT" }, shape: { shapeType: "TEXT_BOX", text }, ...more });
/** SVG の行（engine が幅を書いた text）の文字 */
const svgLines = (svg: string): string[] => [...svg.matchAll(/<text [^>]*data-kumu-w[^>]*>([^]*?)<\/text>/g)]
  .map((m) => m[1]!.replace(/<[^>]+>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))));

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
const raster = await import(${JSON.stringify(join(ROOT, "packages/render/src/raster.ts"))});
mock.module(${JSON.stringify(join(ROOT, "packages/render/src/raster.ts"))}, () => ({
  ...raster,
  fetchFonts: async (_dir, families, weights) => {
    if (weights[0] === 700) throw new Error("bold-download-failed");
    return [{ family: families[0], weight: weights[0], data }];
  }
}));
await import(${JSON.stringify(join(ROOT, "packages/render/tools/gen_fonts.ts"))});
`;
  const result = Bun.spawnSync([process.execPath, "--eval", code], { cwd: ROOT, env: process.env });
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain("bold-download-failed");
  expect(readFileSync(generated)).toEqual(before);
});
test.skipIf(!fonts.length)("書体とアイコンのキャッシュだけで CLI とライブラリをオフラインで描ける", async () => {
  const root = join(import.meta.dir, "../../..");
  const dir = mkdtempSync(join(tmpdir(), "kumu-font-cache-"));
  try {
    cpSync(join(root, "tmp/fonts"), join(dir, "cache/fonts"), { recursive: true });
    const scene = (await loadDeck(join(root, "fixtures/parity/arch_dark.json"), { copyright: "" })).deck.scene;
    const refs = [...sceneImageRefs(scene)];
    expect(refs.length).toBeGreaterThan(0);
    mkdirSync(join(dir, "cache/icons"), { recursive: true });
    const png = readFileSync(join(root, "fixtures/compare/parity/medium/p-03.png"));
    for (const ref of refs) writeFileSync(iconCacheFile(ref, join(dir, "cache/icons")), png);
    // ネット禁止を、ほかのテストに持ち込まない。
    const code = `
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
let fetched = 0;
globalThis.fetch = async () => { fetched++; throw new Error("ネット接続は禁止"); };
const { htmlSlides } = await import(${JSON.stringify(join(root, "packages/slides-google/src/html-deck.ts"))});
const { main } = await import(${JSON.stringify(join(root, "packages/cli/src/slides.ts"))});
const file = ${JSON.stringify(join(root, "fixtures/parity/arch_dark.json"))};
const html = await htmlSlides(file);
assert.ok(html.includes("data:font/woff2;base64,"));
assert.ok(html.includes("data:image/png;base64,"));
await main(["html", "skills/kumu-slides/examples/html/slides.html", "--out", ${JSON.stringify(join(dir, "html"))}]);
assert.ok(existsSync(${JSON.stringify(join(dir, "html/index.html"))}));
await main(["render", "skills/kumu-slides/examples/html/slides.html", "--out", ${JSON.stringify(join(dir, "render"))}, "--size", "small"]);
assert.ok(existsSync(${JSON.stringify(join(dir, "render/p-01.webp"))}));
assert.equal(fetched, 0);
`;
    const result = Bun.spawnSync([process.execPath, "--eval", code], { cwd: root, env: { ...process.env, KUMU_HOME: dir } });
    expect({ exitCode: result.exitCode, stderr: result.stderr.toString() }).toEqual({ exitCode: 0, stderr: "" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

const decks: Record<string, SceneDeck> = {};
const load = async (name: string) => {
  if (!decks[name]) {
    const l = await loadDeck(join(ROOT, "fixtures", name, "deck.json"), B);
    decks[name] = l.deck.scene!;
  }
  return decks[name]!;
};

describe.skipIf(!fonts.length)("書体のファイルの字幅", () => {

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
    const svg = renderScenePageToSvg(fromGooglePresentation(p), 0, { metrics: fontMetrics(fonts), warnings, fonts: used });
    expect(svg).toContain(`font-family="'Noto Sans JP'" font-size="14" font-weight="400"`);
    expect([...used].sort()).toEqual(["Cascadia Mono:400", "Noto Sans JP:400"]);
    expect(warnings).toEqual(['No font can render "😀" (U+1F600) in Cascadia Mono']);
  });

  test("違う太さの書体に代えるときも、計測・本文は選んだ太さで描き、箇条書きの印は書体を使わない", async () => {
    // Cascadia Mono の太字は普通の太さで描く（Google と同じ）。和文の字は Noto Sans JP の、ある方の太さ（700）で描く
    const available = fonts.filter((f) => f.family === "Noto Sans JP" ? f.weight === 700 : f.weight === 400);
    const p = { slides: [{ pageElements: [box("t", 300, textOf([["ls 一覧", { fontFamily: "Cascadia Mono", bold: true }]]))] }] };
    const used = new Set<string>();
    const svg = renderScenePageToSvg(fromGooglePresentation(p), 0, { metrics: fontMetrics(available), fonts: used });
    expect([...used].sort()).toEqual(["Cascadia Mono:400", "Noto Sans JP:700"]);
    expect(svg).toContain(`font-family="'Noto Sans JP'" font-size="14" font-weight="700"`);
    expect(() => checkFonts(used, available)).not.toThrow();
    expect((await renderImages(fromGooglePresentation(p), { fonts: available, size: "small" })).length).toBe(1);
    const metrics: Metrics[] = [{ family: "Body", weight: 400, upem: 1000, ascent: 800, descent: 200, lineGap: 0, widths: { A: 500 } }];
    const bullet = { textElements: [{ paragraphMarker: { style: {}, bullet: {} } }, { textRun: { content: "A", style: { fontFamily: "Body" } } }] };
    const marks = new Set<string>();
    const bul = renderScenePageToSvg(fromGooglePresentation({ slides: [{ pageElements: [box("b", 200, bullet)] }] }), 0, { metrics, fonts: marks });
    expect([...marks]).toEqual(["Body:400"]);
    expect(bul).toContain(`r="3.08"`); // 字の 0.44 倍の直径（14 pt）
  });

  test("CLI の render と compare は選ばなかったページだけの書体やアイコンを読まない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-selection-")), print = console.log, realFetch = globalThis.fetch, originalHome = process.env.KUMU_HOME;
    try {
      process.env.KUMU_HOME = dir;
      cpSync(join(ROOT, "tmp/fonts"), join(dir, "cache/fonts"), { recursive: true });
      const flags = ["--copyright", B.copyright, "--assets", B.assetsDirs[0]!];
      const file = join(ROOT, "fixtures/parity/deck.json"), logs: string[] = [];
      console.log = (s: string) => { logs.push(s); };
      const requests: string[] = [];
      globalThis.fetch = Object.assign(async (url: RequestInfo | URL) => {
        requests.push(String(url));
        throw new Error("このテストではネットを使わない");
      }, { preconnect: realFetch.preconnect });
      const html = join(dir, "slides.html");
      writeFileSync(html, '<section data-slide id="one"><img data-icon="tabler:cloud" style="position:absolute;top:0px;left:0px;width:48px;height:48px"></section><section data-slide id="two"><p>Two</p></section>');
      await main(["render", html, "--pages", "2", "--base64", ...flags]);
      expect(JSON.parse(logs.at(-1)!)[0].page).toBe(2);
      expect(requests).toEqual([]);
      await main(["render", html, "--pages", "2", "--size", "small", "--out", join(dir, "render"), ...flags]);
      expect(readFileSync(join(dir, "render/p-02.webp")).length).toBeGreaterThan(0);
      await main(["compare", html, "--pages", "2", "--google", join(dir, "render"), "--out", join(dir, "compare"), ...flags]);
      expect(JSON.parse(logs.at(-1)!).map((r: { page: number }) => r.page)).toEqual([2]);
      await expect(main(["render", html, "--pages", "999,1000", "--out", join(dir, "render"), ...flags])).rejects.toThrow("Page number out of range: 999, 1000 (page count: 2)");
      expect(requests).toEqual([]);
      const refs = join(dir, "refs");
      mkdirSync(refs);
      const png = readFileSync(join(ROOT, "fixtures/compare/parity/medium/p-03.png"));
      for (const page of [999, 1000]) writeFileSync(join(refs, `p-${page}.png`), png);
      await expect(main(["compare", html, "--google", refs, "--out", join(dir, "compare"), ...flags])).rejects.toThrow("Page missing from the local deck: 999, 1000 (page count: 2)");
      const scene = (await loadDeck(file, B)).deck.scene!; // 表紙だけが読めない書体を使う
      const brand = { kind: "text", id: "brand", rect: { x: 0, y: 0, w: 200, h: 100 }, valign: "TOP", lines: undefined,
        paragraphs: [{ align: "START", lineSpacing: 100, runs: [{ text: "Brand", fontFamily: "Unavailable Cover Face", fontSize: 14, color: { hex: "000000" } }] }] } as const;
      const covered = { ...scene, pages: scene.pages.map((pg, i) => (i ? pg : { ...pg, nodes: [...pg.nodes, brand] })) } as SceneDeck;
      expect((await sceneFonts(join(ROOT, "tmp/fonts"), covered, [3])).length).toBeGreaterThan(0);
      await expect(sceneFonts(join(ROOT, "tmp/fonts"), covered, [1])).rejects.toThrow("Unavailable Cover Face");
    } finally {
      if (originalHome === undefined) delete process.env.KUMU_HOME;
      else process.env.KUMU_HOME = originalHome;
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
      const p = await load(name);
      const got = svgLines(renderScenePageToSvg(p, page - 1, { metrics: fontMetrics(fonts) })).map((s) => s.trimEnd());
      const at = got.indexOf(lines[0]!);
      expect({ name, page, lines: got.slice(at, at + lines.length) }).toEqual({ name, page, lines });
    }
  });

  test.skipIf(!existsSync(CHROME))("ブラウザーが index.html の書体を測って決めた行が、CLI の行と同じ（parity・samples・corpus 1 の全ページ）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-web-lines-"));
    try {
      const r = await Bun.build({ entrypoints: [join(import.meta.dir, "../../render/src/renderer.ts")], target: "browser", format: "esm" });
      if (!r.success) throw new Error(r.logs.map(String).join("\n"));
      const module = `data:text/javascript;base64,${Buffer.from(await r.outputs[0]!.text()).toString("base64")}`;
      for (const name of ["parity", "samples", "corpus/1"]) {
        // index.html と同じく、CLI が書体のファイルで行を決めた SceneDeck を渡す（htmlScene）。Google に送る要求には行の切れ目に \v を入れる
        const l = await loadDeck(join(ROOT, "fixtures", name, "deck.json"), B);
        breakLines(l, fontMetrics(fonts));
        const p = resolveTextLayout(l.deck.scene!, new SceneFaces(fontMetrics(fonts)));
        const style = /<style>([^]*?)<\/style>/.exec(toHtml(p, { fonts }))![1]!; // index.html と同じ @font-face（使う字だけの WOFF2）
        const html = join(dir, `${name.replace("/", "-")}.html`);
        writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>${style}</style><script type="application/json" id="deck">${JSON.stringify(p).replace(/</g, "\\u003c")}</script><script type="module">
import { createRenderer } from "${module}";
const deck = JSON.parse(document.getElementById("deck").textContent), r = createRenderer({ webFonts: false }), out = document.createElement("pre");
out.id = "lines";
const reasons = await r.ready(deck), t0 = performance.now(), pages = deck.pages.map((_, i) => r.renderPage(deck, i));
out.textContent = JSON.stringify({ reasons, ms: performance.now() - t0, warnings: pages.flatMap((pg) => pg.warnings), svgs: pages.map((pg) => pg.svg) });
document.body.append(out);
</script>`);
        const { stdout } = await promisify(execFile)(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`,
          "--virtual-time-budget=20000", "--dump-dom", pathToFileURL(html).href], { timeout: 120_000, maxBuffer: 64 << 20 });
        const got = JSON.parse(/<pre id="lines">([^]*?)<\/pre>/.exec(stdout)![1]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
        expect({ name, reasons: got.reasons, warnings: got.warnings.filter((w: string) => /font|書体/i.test(w)) }).toEqual({ name, reasons: {}, warnings: [] });
        const diff = p.pages.flatMap((_, i) => {
          const cli = svgLines(renderScenePageToSvg(p, i, { metrics: fontMetrics(fonts) })), web = svgLines(got.svgs[i]);
          return JSON.stringify(cli) === JSON.stringify(web) ? [] : [{ page: i + 1, cli: cli.filter((l) => !web.includes(l)), web: web.filter((l) => !cli.includes(l)) }];
        });
        console.log(`${name}: ${p.pages.length} ページを ${Math.round(got.ms)} ms で測って描いた`);
        if (name === "corpus/1") expect(l.requests.some((r) => JSON.stringify(r).includes("\\u000b"))).toBe(true);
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
    // 場所（where・file）と、ファイル名から付けるページの名前（pageName）は、パスと値で違う
    const strip = (h: string): string => h.replace(/,"(?:where|file|pageName)":"[^"]*"/g, "").replace(/"(?:where|file|pageName)":"[^"]*",?/g, "");
    const byPath = await htmlSlides(file, o), byValue = await htmlSlides(JSON.parse(readFileSync(file, "utf8")), o);
    expect(byPath).toContain(`"where":"${file}`);
    expect(byValue).toContain('"where":"spec.');
    expect(strip(byValue)).toBe(strip(byPath));
  }, 120_000);

  test("並行して別のデッキを組んでも、HTML は自身のページで使う書体だけを取る", async () => {
    const input = { apiVersion: "slides/v1", kind: "page", title: "コード", body: [{ type: "code", code: "echo hello" }] };
    const other = themePages("navy", { ...loadTheme("navy", [], nodeFs())!, mono: "Roboto Mono" });
    const [html] = await Promise.all([
      htmlSlides(input, { ...B, fontsDir: join(ROOT, "tmp/fonts") }),
      loadDeck({ ...input, body: [] }, { ...B, themeFromDeck: other }),
    ]);
    expect(html).toContain("font-family:'Cascadia Mono'");
    expect(html).not.toContain("font-family:'Roboto Mono'");
  }, 120_000);

  test("HTML は組むときの VirtualFS の画像を埋め込み、files の上書きも引き継ぐ", async () => {
    const png = readFileSync(join(ROOT, "fixtures/assets/gcp/bigquery.png"));
    const fs = memoryFs({ "/virtual/logo.png": png, "/virtual/override.png": "上書き前" });
    const input = { apiVersion: "slides/v1", kind: "page", title: "画像", body: ["/virtual/logo.png", "/virtual/override.png"].map((src) => ({ type: "image", src, w: 1 })) };
    const o = { ...B, fs, files: { "/virtual/override.png": png }, fontsDir: join(ROOT, "tmp/fonts") };
    const loaded = await loadDeck(input, o);
    const before = loaded.deck, requests = loaded.requests;
    for (const html of [await htmlSlides(input, o), await htmlLoaded(loaded, { fontsDir: o.fontsDir })]) {
      const data = JSON.parse(/<script type="application\/json" id="kumu-data">([^]*?)<\/script>/.exec(html)![1]!);
      for (const path of ["/virtual/logo.png", "/virtual/override.png"]) expect(data.images[path]).toBe(`data:image/png;base64,${png.toString("base64")}`);
    }
    expect(loaded.deck).toBe(before);
    expect(loaded.requests).toBe(requests);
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
      const resolve = await imageResolver(data.deck);
      expect(resolve(only)).toBeNull();
      expect(resolve(disk)).toBe(data.images[disk]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("index.html には使う字だけの WOFF2 を埋め込み、絞る前と同じに描く", async () => {
    const p = await load("parity"), resolveImage = await imageResolver(p);
    const html = toHtml(p, { fonts, resolveImage });
    const faces = [...html.matchAll(/src:url\(data:font\/woff2;base64,([^)]+)\) format\('woff2'\)/g)].map((m) => Buffer.from(m[1]!, "base64"));
    expect(faces.length).toBe(fonts.length);
    for (const f of faces) expect(f.subarray(0, 4).toString("latin1")).toBe("wOF2");
    const before = fonts.reduce((a, f) => a + f.data.length, 0), after = faces.reduce((a, f) => a + f.length, 0);
    expect(after).toBeLessThan(before / 15); // parity は 11.6 MB → 0.56 MB（Noto Sans JP は字を絞り、Cascadia Mono は丸ごと）
    // 字形を絞った書体（WOFF2 の中身と同じ表）で描いても、画素は変わらない
    const used = new Set([...JSON.stringify(p), "●"]);
    const small = fonts.map((f) => ({ ...f, data: toSfnt(subsetTables(f.data, used)!) }));
    for (const i of [0, 2, 4, 7, 9]) {
      const svg = renderScenePageToSvg(p, i, { metrics: fontMetrics(fonts), resolveImage });
      const [a, b] = await Promise.all([rasterPixels(svg, { size: [800, 450], fonts }), rasterPixels(svg, { size: [800, 450], fonts: small })]);
      expect({ page: i + 1, same: Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba)) === 0 }).toEqual({ page: i + 1, same: true });
    }
  }, 120_000);
});

describe("inspect", () => {
  test("pageSize・masters・layouts・slides と画像・ページの画像を書き、一時 URL を残さない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-inspect-"));
    const png = new Uint8Array(readFileSync(join(ROOT, "fixtures/assets/gcp/bigquery.png")));
    const pages = themePages("navy", loadTheme("navy", [], nodeFs())!);
    pages.layouts[0]!.pageElements.push({ objectId: "deco", image: { contentUrl: "https://image.invalid/deco?token=secret" } });
    const slides = [{ objectId: "s1", pageElements: [{ objectId: "logo", image: { contentUrl: "https://image.invalid/logo?token=secret" } }] }]; // ページに直接置いたロゴ
    try {
      const client = new GoogleClient({
        token: "test",
        fetch: async (url) => {
          if (url.startsWith("https://image.invalid/")) return new Response(png.slice().buffer, { headers: { "content-type": "image/png" } });
          if (url.includes("/thumbnail?")) return Response.json({ contentUrl: "https://image.invalid/thumb" });
          return Response.json({ presentationId: "src", revisionId: "A", title: "会社の資料", pageSize: { width: { magnitude: 12192000, unit: "EMU" } }, ...pages, slides });
        },
      });
      const file = await inspect("src", dir, client);
      const saved = readFileSync(file, "utf8");
      expect(saved).not.toContain("image.invalid"); // 一時 URL は残さない
      const p = JSON.parse(saved);
      expect([p.layouts[0].pageElements.at(-1).image.contentUrl, p.slides[0].pageElements[0].image.contentUrl]).toEqual(["img-1.png", "img-2.png"]);
      expect([p.title, p.pageSize.width.magnitude]).toEqual(["会社の資料", 12192000]);
      for (const f of ["img-1.png", "img-2.png", "p-01.png"]) expect(new Uint8Array(readFileSync(join(dir, f)))).toEqual(png);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
