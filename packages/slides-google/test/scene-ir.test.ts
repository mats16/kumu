// page + text + box が SVG・点検・Google Encoder を通り、
// indexPageRequests 相当の正規化比較で現行 Google 要求と完全一致することを検証する。
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertSceneFormat, Faces, resolveTextLayout, SCENE_FORMAT } from "@kumu/core/scene";
import { encodePreparedDeck, loadDeck, prepareDeck } from "../src/prepare-deck.ts";
import { indexPageRequests } from "../src/presentation/page-identity.ts";
import { normalizeRequestsByPage } from "./normalize-requests.ts";
import { encodeGoogleSlides } from "../src/presentation/encode.ts";
import { fromGooglePresentation } from "../src/presentation/decode.ts";
import { compileToSceneDetailed } from "@kumu/slides-core/layout/compile-scene";
import { sceneDiagnostics } from "../src/lint-deck.ts";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { fontMetrics, svgToPng } from "@kumu/render/raster";
import { sceneFonts } from "@kumu/render/html";
import { nodeFs } from "@kumu/core/fs-node";

const OPTS = { copyright: "© Example", company: "Example", run: "r0", themeName: "navy" };

test("幅で縮めた CSS 見出しを実フォントでも枠に収め、Google に余計な改行を送らない", async () => {
  const title = "Business Review — Q3 Results and Q4 Outlook by Business Unit";
  const lead = `${title} by Business Unit and Region`;
  const input = prepareDeck([{ title, lead }, { type: "cover", title: `${title}\nNext`, subtitle: "Sub" },
    { type: "divider", num: "1", title, subtitle: "Sub" }], { theme: "title, lead { font-size: 48pt; font-weight: 700 }", logWarnings: false });
  const fonts = await sceneFonts(join(import.meta.dir, "../../../tmp/fonts"), input.scene);
  const { resolved, loaded } = encodePreparedDeck(input, fontMetrics(fonts));
  for (const page of resolved.pages) {
    const fields = page.nodes.filter(node => node.kind === "text");
    const index = fields.findIndex(node => node.paragraphs[0]!.runs[0]!.text === title);
    const heading = fields[index]!;
    expect(heading.lines).toHaveLength(heading.paragraphs.length);
    expect(heading.rect.y + heading.textHeight!).toBeLessThan(fields[index + 1]!.rect.y);
    expect(heading.baseStyle!.fontSize).toBe(heading.lines[0]!.big);
  }
  expect(loaded.requests.filter(req => req.insertText?.text.startsWith("Business")).map(req => req.insertText.text)).toEqual([title, lead, `${title}\nNext`, title]);
});

test("実測だけで縮んだ見出しと二段階で縮んだリードを確定サイズで一度ずつ警告する", async () => {
  const title = "Market Outlook ⸻ FY27 Investment Priorities ⸻ Product and Operations";
  const lead = "Business Review — Q3 Results and Q4 Outlook by Business Unit by Business Unit and Region";
  const input = prepareDeck({ title, lead }, { theme: "title { font-size: 24.5pt } lead { font-size: 48pt; font-weight: 700 }", logWarnings: false });
  const metrics = fontMetrics(await sceneFonts(join(import.meta.dir, "../../../tmp/fonts"), input.scene));
  const { loaded } = encodePreparedDeck(input, metrics);
  const { diagnostics } = await sceneDiagnostics(loaded, metrics, OPTS.copyright);
  const warnings = diagnostics.filter(item => item.rule === "build/warning" && item.message.startsWith("Reduced"));
  expect(warnings).toHaveLength(2);
  expect(warnings.find(item => item.path === "/title")?.message).toBe(`Reduced heading to 22.5 pt: "${title}"`);
  expect(warnings.find(item => item.path === "/lead")?.message).toBe(`Reduced lead to 19 pt: "${lead}"`);
  expect(encodePreparedDeck(loaded, metrics).loaded.deck.warnings).toEqual(loaded.deck.warnings);
  expect(input.meta.warnings).toHaveLength(1);
});

test("画像参照と同じ本文の文字列は、画像の有無によらず比較用の正規化で保つ", () => {
  const scene = resolveTextLayout(fromGooglePresentation({ slides: [{ objectId: "slide", pageElements: [{ objectId: "text",
    size: { width: { magnitude: 200, unit: "PT" }, height: { magnitude: 50, unit: "PT" } }, transform: { scaleX: 1, scaleY: 1, unit: "PT" },
    shape: { shapeType: "TEXT_BOX", text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: "@IMG0\n" } }] } },
  }] }] }), new Faces([]));
  const enc = encodeGoogleSlides(scene, { run: "literal" }), sid = enc.slides[0]!;
  expect(enc.requests.some((r) => r.insertText?.text === "@IMG0")).toBe(true);
  for (const images of [[], ["fixtures/assets/gcp/bigquery.png"]]) {
    const norm = normalizeRequestsByPage(enc.slides, enc.pageRequests, images, enc.pageNames);
    const text = JSON.parse(norm.canonical[sid]!).find((r: Record<string, any>) => r.insertText).insertText.text;
    expect(text).toBe("@IMG0");
  }
});

test("通常画像と背景画像の比較ハッシュは、パスや採番でなく画像の中身が変わると変わる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-background-hash-"));
  try {
    const file = join(dir, "image.png"), copy = join(dir, "copy.png");
    const png = (color: string) => svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1"><path fill="${color}" d="M0 0h2v1H0z"/></svg>`);
    const red = await png("red"), blue = await png("blue");
    for (const background of [false, true]) {
      const hashes = (ref: string, run: string) => {
        const page = background
          ? { pageProperties: { pageBackgroundFill: { stretchedPictureFill: { contentUrl: ref } } }, pageElements: [] }
          : { pageElements: [{ objectId: "image", size: { width: { magnitude: 100, unit: "PT" }, height: { magnitude: 50, unit: "PT" } }, transform: { scaleX: 1, scaleY: 1, unit: "PT" }, image: { contentUrl: ref } }] };
        const scene = resolveTextLayout(fromGooglePresentation({ slides: [{ objectId: "slide", ...page }] }), new Faces([]));
        const enc = encodeGoogleSlides(scene, { run }), sid = enc.slides[0]!;
        return {
          parity: normalizeRequestsByPage(enc.slides, enc.pageRequests, enc.images, enc.pageNames).hashes[sid],
          build: indexPageRequests({ run, slides: [...enc.slides], images: [...enc.images], notes: {}, pageNames: {}, warnings: [], copyright: "", reqs: enc.requests }, enc.requests).hashes[sid],
        };
      };
      writeFileSync(file, red);
      writeFileSync(copy, red);
      const before = hashes(file, "first"), relocated = hashes(copy, "second");
      expect(relocated).toEqual(before);
      writeFileSync(file, blue);
      const after = hashes(file, "third");
      expect(after.parity).not.toBe(before.parity);
      expect(after.build).not.toBe(before.build);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("SceneDeck format 検証は未知・欠落の版で直し方を示して止める", () => {
  expect(() => assertSceneFormat({})).toThrow(SCENE_FORMAT);
  expect(() => assertSceneFormat({ format: "kumu-scene/999" })).toThrow("Match the compileDeck and viewer versions and rebuild");
});

test("最小縦切り（page + text + box）が全バックエンドを貫通し、正規化 Google 要求が現行 loadDeck と 100% 一致する", async () => {
  const page = {
    apiVersion: "slides/v1",
    kind: "page",
    title: "Scene IR 最小縦切り",
    kicker: "アーキテクチャ",
    lead: "page + text + box を SceneDeck から直接描画・点検・エンコードする。",
    body: [
      { type: "text", text: "通常の本文と **太字** と <mark>強調</mark> と [リンク](https://example.com/) を含む段落。\n2 つ目の段落は余白付き。", paragraphSpacing: 6 },
      { type: "text", text: "- 箇条書きの 1 つ目\n- **太字** を含む 2 つ目", backgroundColor: "PANEL", padding: 0.15 },
      { type: "box", h: 0.9, backgroundColor: "CARD", borderColor: "RULE", shape: "round-rectangle" },
      { type: "box", h: 0.6, borderColor: "ACCENT", borderWidth: 2, dash: true, shape: "rectangle" },
    ],
  };

  // 1. compileToSceneDetailed → resolveTextLayout
  const estimated = compileToSceneDetailed(page, OPTS).scene;
  expect(estimated.format).toBe(SCENE_FORMAT);
  expect(estimated.textLayout).toBe("estimated");
  expect(estimated.pages).toHaveLength(1);
  expect(estimated.pages[0]!.nodes.length).toBeGreaterThan(4);

  const resolved = resolveTextLayout(estimated, new Faces([]));
  expect(resolved.textLayout).toBe("resolved");

  // 2. Render バックエンド（SVG）
  const svg = renderScenePageToSvg(resolved, 0);
  expect(svg).toStartWith("<svg ");
  expect(svg).toContain('data-kumu-id="p1"');
  expect(svg).toContain("Scene IR 最小縦切り");
  expect(svg).toContain('href="https://example.com/"');
  expect(svg).toContain('data-kumu-path="/body/0"');
  expect(svg).toContain('data-kumu-path="/body/2"');

  // 3. Lint（CLI の index.html と同じ経路）
  const { diagnostics: ds } = await sceneDiagnostics(await loadDeck(page, OPTS), [], OPTS.copyright);
  expect(ds.filter((d) => d.severity === "error")).toEqual([]);

  // 4. Google Slides Encoder バックエンド & 契約 2（正規化要求の完全一致）
  const encoded = encodeGoogleSlides(resolved, { layoutId: "theme_blank", run: "enc", insertSoftBreaks: false });
  const legacy = await loadDeck(page, OPTS);
  const { owners: owner } = indexPageRequests(legacy.deck, legacy.requests);
  const legacyByPage: Record<string, typeof legacy.requests> = { [legacy.deck.slides[0]!]: [] };
  legacy.requests.forEach((r, i) => {
    const sid = owner[i]!;
    (legacyByPage[sid] ??= []).push(r);
  });

  const legacyNorm = normalizeRequestsByPage(legacy.deck.slides, legacyByPage, legacy.deck.images, legacy.deck.pageNames);
  const newNorm = normalizeRequestsByPage(encoded.slides, encoded.pageRequests, encoded.images, encoded.pageNames);
  expect(newNorm.canonical[encoded.slides[0]!]).toBe(legacyNorm.canonical[legacy.deck.slides[0]!]);
  expect(newNorm.hashes[encoded.slides[0]!]).toBe(legacyNorm.hashes[legacy.deck.slides[0]!]);
});

test("点検の指摘は node.origin から正確な pointer を返す", async () => {
  const badPage = {
    apiVersion: "slides/v1",
    kind: "page",
    title: "点検テスト",
    body: [
      { type: "text", text: "TODO 置き換え忘れ", fontSize: 9 },
    ],
  };
  const { diagnostics: ds } = await sceneDiagnostics(await loadDeck(badPage, OPTS), [], OPTS.copyright);
  const leftover = ds.find((d) => d.rule === "text/leftover");
  const minSize = ds.find((d) => d.rule === "layout/min-size");
  expect(leftover?.origin?.pointer).toBe("/body/0");
  expect(leftover?.path).toBe("/body/0");
  expect(minSize?.origin?.pointer).toBe("/body/0");
});

test("fromGooglePresentation は presentations.get を SceneDeck へ変換し SVG 描画できる", async () => {
  const legacy = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "Google 変換", body: [{ type: "box", h: 1, backgroundColor: "PANEL" }] }, OPTS);
  const scene = fromGooglePresentation({ ...legacy.pages, slides: [{ objectId: "g1", pageElements: [{ objectId: "e1", size: { width: { magnitude: 100, unit: "PT" }, height: { magnitude: 50, unit: "PT" } }, transform: { scaleX: 1, scaleY: 1, translateX: 72, translateY: 72, unit: "PT" }, shape: { shapeType: "RECTANGLE", shapeProperties: { shapeBackgroundFill: { solidFill: { color: { themeColor: "DARK1" } } } }, text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: "変換テスト\n", style: { fontSize: { magnitude: 14, unit: "PT" } } } }] } } }] }] });
  const svg = renderScenePageToSvg(scene, 0);
  expect(svg).toContain("変換テスト");
});

test("全 fixture デッキ（122 ページ）で SceneBuilder → resolveTextLayout → SVG / Google Encoder が貫通する", async () => {
  const assets = [process.cwd() + "/fixtures/assets"];
  const base = { copyright: "© Example", company: "Example", run: "r0", assetsDirs: assets, logWarnings: false, fs: nodeFs() };
  const cases: [string, Record<string, unknown>][] = [
    ["fixtures/samples/deck.json", { themeName: "navy" }], ["fixtures/samples/deck.json", { themeName: "white" }], ["fixtures/samples/deck.json", { themeName: "blue" }],
    ["fixtures/samples/deck.json", { composer: "sharp" }], ["fixtures/parity/deck.json", {}],
    ["fixtures/parity/deck_layouts.json", { themeDirs: ["fixtures/parity/themes"] }], ["fixtures/parity/deck_badges.json", {}],
  ];
  let total = 0;
  for (const [input, more] of cases) {
    const { scene } = compileToSceneDetailed(input, { ...base, ...more });
    expect(scene.format).toBe(SCENE_FORMAT);
    const resolved = resolveTextLayout(scene, new Faces([]));
    for (let i = 0; i < resolved.pages.length; i++) expect(renderScenePageToSvg(resolved, i)).toEndWith("</svg>");
    const encoded = encodeGoogleSlides(resolved, { run: "enc", insertSoftBreaks: false });
    expect(encoded.slides.length).toBe(resolved.pages.length);
    // ページの要求は、そのページの ID で始まる（組み直したページだけを送れる）
    for (const sid of encoded.slides) expect(encoded.pageRequests[sid]![0]!.createSlide.objectId).toBe(sid);
    total += resolved.pages.length;
  }
  expect(total).toBe(122);
});

test("Google から読むページは、マスター・レイアウトの背景と図形を継承し、プレースホルダーは重ねない", () => {
  const fill = (color: object) => ({ solidFill: { color } });
  const logo = (id: string) => ({ objectId: id, size: { width: { magnitude: 100, unit: "PT" }, height: { magnitude: 50, unit: "PT" } },
    transform: { scaleX: 1, scaleY: 1, unit: "PT" }, shape: { shapeType: "RECTANGLE", shapeProperties: { shapeBackgroundFill: fill({ themeColor: "ACCENT1" }) } } });
  const master = { objectId: "master", pageProperties: { pageBackgroundFill: fill({ rgbColor: { red: 1 } }), colorScheme: { colors: [{ type: "ACCENT1", color: { green: 1 } }] } },
    pageElements: [logo("logo"), { ...logo("placeholder"), shape: { ...logo("placeholder").shape, placeholder: { type: "TITLE" } } }] };
  const scene = fromGooglePresentation({ masters: [master, { ...master, objectId: "other", pageProperties: { pageBackgroundFill: fill({ rgbColor: { red: 1, blue: 1 } }) } }],
    layouts: [{ objectId: "plain", layoutProperties: { masterObjectId: "master" } },
      { objectId: "override", layoutProperties: { masterObjectId: "master" }, pageProperties: { pageBackgroundFill: fill({ rgbColor: { blue: 1 } }), colorScheme: { colors: [{ type: "ACCENT1", color: { red: 1, green: 1 } }] } }, pageElements: [logo("layout_logo")] }],
    slides: [{ objectId: "s1", slideProperties: { layoutObjectId: "plain" }, pageElements: [logo("s1_logo")] },
      { objectId: "s2", slideProperties: { layoutObjectId: "override" }, pageProperties: { pageBackgroundFill: { propertyState: "INHERIT" } } },
      { objectId: "s3", slideProperties: { layoutObjectId: "plain" }, pageProperties: { pageBackgroundFill: { propertyState: "NOT_RENDERED" } } },
      { objectId: "s4", slideProperties: { masterObjectId: "other" } }] });
  expect(scene.pages.map((p) => p.background?.hex)).toEqual(["FF0000", "0000FF", undefined, "FF00FF"]);
  expect(scene.pages[0]!.backgroundNodes?.map((n) => n.id)).toEqual(["s1@logo"]);
  expect(scene.pages[1]!.backgroundNodes?.map((n) => n.id)).toEqual(["s2@logo", "s2@layout_logo"]);
  expect(scene.pages[1]!.backgroundNodes?.map((n) => n.kind === "shape" ? n.fill?.hex : undefined)).toEqual(["FFFF00", "FFFF00"]);
  const ids = scene.pages.flatMap((p) => [...(p.backgroundNodes ?? []), ...p.nodes].map((n) => n.id));
  expect(new Set(ids).size).toBe(ids.length);
  const svg = renderScenePageToSvg(scene, 0);
  expect(svg).toContain('fill="#ff0000"');
  expect(svg).toContain('fill="#00ff00"');
  expect(svg.indexOf('data-kumu-id="s1@logo"')).toBeLessThan(svg.indexOf('data-kumu-id="s1_logo"'));
});
