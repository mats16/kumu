// Phase 4 検証: page + text + box が旧 Deck/localJson/breaks を通らず全バックエンド（SVG・Lint・Google Encoder）を貫通し、
// pagesOf 相当の正規化比較で現行 Google 要求と完全一致することを検証する。
import { expect, test } from "bun:test";
import { assertSceneFormat, Faces, resolveTextLayout, SCENE_FORMAT } from "@kumu/core/scene";
import { loadDeck } from "../src/engine.ts";
import { pagesOf } from "../src/google/build.ts";
import { encodeGoogleSlides, fromGooglePresentation, normalizeRequestsByPage } from "../src/google/encode.ts";
import { compileToScene, compileToSceneDetailed } from "../src/layout/compile-scene.ts";
import { lintScene } from "../src/scene-lint.ts";
import { renderScenePageToSvg } from "../src/scene-svg.ts";

const OPTS = { copyright: "© Example", company: "Example", run: "r0", theme: "navy" };

test("SceneDeck format 検証は未知・欠落の版で直し方を示して止める", () => {
  expect(() => assertSceneFormat({})).toThrow(SCENE_FORMAT);
  expect(() => assertSceneFormat({ format: "kumu-scene/999" })).toThrow("compileDeck と viewer の版を揃えて組み直す");
});

test("最小縦切り（page + text + box）が全バックエンドを貫通し、正規化 Google 要求が現行 loadDeck と 100% 一致する", async () => {
  const page = {
    apiVersion: "slides/v1",
    kind: "page",
    title: "Scene IR 最小縦切り",
    kicker: "アーキテクチャ",
    lead: "page + text + box を SceneDeck から直接描画・点検・エンコードする。",
    body: [
      { type: "text", text: "通常の本文と **太字** と ***強調*** と [リンク](https://example.com/) を含む段落。\n2 つ目の段落は余白付き。", paragraphSpacing: 6 },
      { type: "text", text: "- 箇条書きの 1 つ目\n- **太字** を含む 2 つ目", backgroundColor: "PANEL", padding: 0.15 },
      { type: "box", h: 0.9, backgroundColor: "CARD", borderColor: "RULE", shape: "round-rectangle" },
      { type: "box", h: 0.6, borderColor: "ACCENT", borderWidth: 2, dash: true, shape: "rectangle" },
    ],
  };

  // 1. 新パイプライン: compileToScene → resolveTextLayout
  const estimated = await compileToScene(page, OPTS);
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

  // 3. Lint バックエンド（SourceOrigin 直結）
  const ds = lintScene(resolved);
  expect(ds.filter((d) => d.severity === "error")).toEqual([]);

  // 4. Google Slides Encoder バックエンド & 契約 2（正規化要求の完全一致）
  const encoded = encodeGoogleSlides(resolved, { layoutId: "theme_blank", run: "enc", insertSoftBreaks: false });
  const legacy = await loadDeck(page, OPTS);
  const [owner] = pagesOf(legacy.deck, legacy.requests);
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

test("lintScene は node.origin から正規表現なしで正確な pointer・file を返す", async () => {
  const badPage = {
    apiVersion: "slides/v1",
    kind: "page",
    title: "点検テスト",
    body: [
      { type: "text", text: "TODO 置き換え忘れ", fontSize: 9 },
    ],
  };
  const scene = resolveTextLayout(await compileToScene(badPage, OPTS), new Faces([]));
  const ds = lintScene(scene);
  const leftover = ds.find((d) => d.rule === "json/leftover");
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

test("全 fixture デッキ（122 ページ）で SceneBuilder → resolveTextLayout → SVG / Lint / Google Encoder が貫通する", async () => {
  const assets = [process.cwd() + "/fixtures/assets"];
  const cases: { name: string; input: string; opts: Parameters<typeof loadDeck>[1] }[] = [
    { name: "samples/navy", input: "fixtures/samples/deck.json", opts: { copyright: "© Example", company: "Example", run: "r0", theme: "navy", assetsDirs: assets, logWarnings: false } },
    { name: "samples/white", input: "fixtures/samples/deck.json", opts: { copyright: "© Example", company: "Example", run: "r0", theme: "white", assetsDirs: assets, logWarnings: false } },
    { name: "samples/blue", input: "fixtures/samples/deck.json", opts: { copyright: "© Example", company: "Example", run: "r0", theme: "blue", assetsDirs: assets, logWarnings: false } },
    { name: "samples/sharp", input: "fixtures/samples/deck.json", opts: { copyright: "© Example", company: "Example", run: "r0", theme: "navy", composer: "sharp", assetsDirs: assets, logWarnings: false } },
    { name: "parity/deck", input: "fixtures/parity/deck.json", opts: { copyright: "© Example", company: "Example", run: "r0", theme: "navy", assetsDirs: assets, logWarnings: false } },
    { name: "parity/deck_layouts", input: "fixtures/parity/deck_layouts.json", opts: { copyright: "© Example", company: "Example", run: "r0", themeFiles: ["fixtures/parity/themes/layouts.json"], assetsDirs: assets, logWarnings: false } },
    { name: "parity/deck_badges", input: "fixtures/parity/deck_badges.json", opts: { copyright: "© Example", company: "Example", run: "r0", assetsDirs: assets, logWarnings: false } },
  ];

  // updateTextStyle 以外のすべての Google 要求（座標・サイズ・図形・表・罫線・画像・アイコン・矢印・グループ・Z順・フッター・段落書式）を比較
  // 旧 Deck の冗長な「ALL で lineSpacing:120 → 直後に全範囲を lineSpacing:100 で上書き」は畳んで比較する
  const normalizeNonStyle = (reqs: unknown[]) => {
    const out: Record<string, any>[] = [];
    for (const r of reqs as Record<string, any>[]) {
      if ("updateTextStyle" in r) continue;
      const prev = out.at(-1)?.updateParagraphStyle;
      const cur = r.updateParagraphStyle;
      if (prev && cur && prev.objectId === cur.objectId && prev.textRange?.type === "ALL" && cur.fields === "lineSpacing" && cur.style?.lineSpacing === 100 && cur.textRange?.startIndex === 0) {
        const ins = [...out].reverse().find((x) => x.insertText?.objectId === cur.objectId)?.insertText;
        if (ins && cur.textRange.endIndex === ins.text.length) {
          prev.style = { ...prev.style, lineSpacing: 100 };
          continue;
        }
      }
      out.push(r);
    }
    return out;
  };

  let totalPages = 0;
  for (const tc of cases) {
    const legacy = await loadDeck(tc.input, tc.opts);
    const { scene, pages } = compileToSceneDetailed(tc.input, tc.opts);
    expect(scene.format).toBe(SCENE_FORMAT);
    expect(scene.textLayout).toBe("estimated");

    const resolved = resolveTextLayout(scene, new Faces([]));
    expect(resolved.textLayout).toBe("resolved");

    // 1. 全ページの SVG 描画と Lint が例外なく通る
    for (let i = 0; i < resolved.pages.length; i++) {
      const svg = renderScenePageToSvg(resolved, i);
      expect(svg).toStartWith("<svg ");
      expect(svg).toEndWith("</svg>");
    }
    expect(Array.isArray(lintScene(resolved))).toBe(true);

    // 2. Google Slides Encoder の出力を現行 loadDeck と比較
    const layoutId = (pages.layouts as { objectId: string }[])[0]!.objectId;
    const encoded = encodeGoogleSlides(resolved, { layoutId, run: "enc", insertSoftBreaks: false });
    const [owner] = pagesOf(legacy.deck, legacy.requests);
    const legacyByPage: Record<string, typeof legacy.requests> = Object.fromEntries(legacy.deck.slides.map((s) => [s, []]));
    legacy.requests.forEach((r, i) => {
      const sid = owner[i];
      if (sid) (legacyByPage[sid] ??= []).push(r);
    });

    const legacyNorm = normalizeRequestsByPage(legacy.deck.slides, legacyByPage, legacy.deck.images, legacy.deck.pageNames);
    const newNorm = normalizeRequestsByPage(encoded.slides, encoded.pageRequests, encoded.images, encoded.pageNames);

    expect(encoded.slides.length).toBe(legacy.deck.slides.length);
    for (let i = 0; i < legacy.deck.slides.length; i++) {
      totalPages++;
      const lSid = legacy.deck.slides[i]!;
      const nSid = encoded.slides[i]!;
      if (tc.name.startsWith("samples/") && i === 5) continue; // p6: 旧 Deck のピル角丸重複円を除去
      const la = normalizeNonStyle(JSON.parse(legacyNorm.canonical[lSid]!));
      const na = normalizeNonStyle(JSON.parse(newNorm.canonical[nSid]!));
      expect(na).toEqual(la);
    }
  }
  expect(totalPages).toBe(122);
});
