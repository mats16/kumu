// compare（#5）。保存した Google の画像（fixtures/compare）と手元の描画を、Google を呼ばずに比べる。
// 期待値（fixtures/compare/expected.json）は見本・ページ・大きさごとの違う画素の割合の上限と、形の差。描画を直して差が減ったら
// KUMU_UPDATE_COMPARE=1 bun test packages/cli/test/compare.test.ts で数を書き直す（notes は残る）。
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/slides.ts";
import { imageResolver } from "@kumu/render/html";
import { bareSvg, textLines } from "@kumu/slides-google/compare/text-lines";
import { compare } from "@kumu/slides-google/compare/compare";
import { mismatch } from "@kumu/slides-google/compare/pixels";
import { googleReference } from "@kumu/slides-google/google/reference";
import { readReference } from "@kumu/slides-google/compare/reference";
import { structureDiff, TOLERANCE } from "@kumu/slides-google/compare/structure";
import { GoogleClient } from "@kumu/google";
import { loadDeck, presentationOf } from "@kumu/slides-google/prepare-deck";
import { makeDeck } from "@kumu/slides-google/presentation/deck";
import { fetchFonts, fontMetrics, imagePixels, pngToWebp, rasterize, rasterPixels, type FontFile } from "@kumu/render/raster";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { type ResolveImage } from "@kumu/render/svg";
import { type TextFrame } from "@kumu/render/node-svg";
import type { SceneDeck } from "@kumu/core/scene";
import { fromGooglePresentation, type Presentation } from "@kumu/slides-google/presentation/decode";
import { COMPARE_OPTIONS, COMPARE_SOURCES } from "../../../tools/compare_samples.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const EXPECTED = join(ROOT, "fixtures/compare/expected.json");
const SLACK = 0.002; // 書体の版の揺れ
const UPDATE = !!process.env.KUMU_UPDATE_COMPARE;

const box = (id: string, x: number, y: number, w = 100, h = 50, more: object = {}) => ({
  objectId: id, size: { width: { magnitude: w, unit: "PT" }, height: { magnitude: h, unit: "PT" } },
  transform: { scaleX: 1, scaleY: 1, translateX: x * 12700, translateY: y * 12700, unit: "EMU" }, shape: { shapeType: "RECTANGLE" }, ...more,
});

describe("形の差", () => {
  test("組んだ回の印と apply が足す印を除いて要素を対応づけ、許容値を超えた位置の差だけを出す", () => {
    const local = { objectId: "r1_0001", pageElements: [box("r1_0002", 10, 10), box("r1_0003", 10, 100), box("r1_0004", 10, 200, 100, 50, { image: {}, shape: undefined })] };
    const google = { objectId: "r2_0001kab12h0f3", pageElements: [
      box("r2_0002", 11, 10), // 1 pt は許容値（2.4 pt）の中
      box("r2_0003", 10, 105),
      box("r2_0004i3c8e74ebbca6", 10, 200, 100, 50, { image: {}, shape: undefined }),
      { objectId: "r2_0001kab12h0f3_n", shape: { placeholder: { type: "SLIDE_NUMBER" } } },
    ] };
    expect(structureDiff(google, local, [960, 540])).toEqual([
      { cause: "google", kind: "moved", id: "#2", what: "RECTANGLE: y +5.0pt" },
      { cause: "google", kind: "google-only", id: "#slide_n", what: "placeholder SLIDE_NUMBER only on Google" },
    ]);
  });

  test("表の高さは行の高さの和で比べて engine の差にし、はみ出しは出力ごとに見る", () => {
    const table = (h: number) => ({ objectId: "r_0002", transform: { scaleX: 1, scaleY: 1, unit: "EMU" }, table: {
      tableColumns: [{ columnWidth: { magnitude: 200, unit: "PT" } }], tableRows: [{ rowHeight: { magnitude: h, unit: "PT" } }] } });
    const local = { objectId: "r_0001", pageElements: [table(30), box("r_0003", 900, 10)] };
    const google = { objectId: "r_0001", pageElements: [table(45), box("r_0003", 900, 10)] };
    expect(structureDiff(google, local, [960, 540]).map((f) => `${f.cause} ${f.kind} ${f.what}`)).toEqual([
      "engine moved table: h +15.0pt",
      "engine off-page RECTANGLE extends off the page (Google, local)",
    ]);
  });

  test("Google か手元だけにある要素も、それぞれはみ出しを見る", () => {
    const google = { pageElements: [box("g", -100, 0)] }, local = { pageElements: [box("l", 1000, 0)] };
    expect(structureDiff(google, local, [960, 540]).filter((f) => f.kind === "off-page").map((f) => f.what)).toEqual([
      "RECTANGLE extends off the page (Google)", "RECTANGLE extends off the page (local)",
    ]);
  });

  test("前後のページで要素が増えても、残したページと後から採番するフッターは対応する", () => {
    const make = (counts: number[], run: string) => {
      const deck = makeDeck((d) => {
        for (const count of counts) {
          const sid = d.slide();
          for (let i = 0; i < count; i++) d.box(sid, { x: 1 + i, y: 1, w: 1, h: 1, kind: "RECTANGLE" });
        }
      }, "採番の確認", { run });
      return presentationOf({ deck, requests: deck.reqs, pages: { masters: [], layouts: [] }, theme: "navy" }) as Presentation;
    };
    const before = make([1, 1, 1], "old"), after = make([2, 1, 2], "new");
    expect(structureDiff(before.slides![1]!, after.slides![1]!, [960, 540])).toEqual([]);
  });

  test("グループ内の画像の採番も対応づけ、独自の ID は生成 ID と混ぜない", () => {
    const slide = (run: string, n: number) => ({ objectId: `${run}_${n}`, pageElements: [
      { objectId: `${run}_${n + 3}`, elementGroup: { children: [box(`${run}_${n + 1}iabcdef`, 10, 10, 100, 50, { shape: undefined, image: {} })] } },
      box("_0001", 1000, 100), box(`${run}_${n + 10}`, 10, 200),
    ] });
    expect(structureDiff(slide("old", 10), slide("new", 20), [960, 540])).toEqual([
      { cause: "engine", kind: "off-page", id: "_0001", what: "RECTANGLE extends off the page (Google, local)" },
    ]);
  });

  test("生成要素が欠けても採番の穴を残し、残った要素を別のものに対応づけない", () => {
    const slide = (run: string, base: number) => ({ objectId: `${run}_${base}`, pageElements: [
      box(`${run}_${base + 1}`, 10, 10), box(`${run}_${base + 2}`, 10, 100), box(`${run}_${base + 3}`, 10, 200),
    ] });
    for (const missing of [0, 1, 2]) {
      const local = slide("new", 20), google = slide("old", 10);
      google.pageElements.splice(missing, 1);
      expect(structureDiff(google, local, [960, 540])).toEqual([
        { cause: "google", kind: "local-only", id: `#${missing + 1}`, what: "RECTANGLE only in local deck" },
      ]);
      expect(structureDiff(local, google, [960, 540])).toEqual([
        { cause: "google", kind: "google-only", id: `#${missing + 1}`, what: "RECTANGLE only on Google" },
      ]);
    }
    const local = slide("new", 20), google = slide("old", 10);
    google.pageElements.splice(1, 1);
    google.pageElements[1]!.transform.translateY += 10 * 12700;
    expect(structureDiff(google, local, [960, 540])).toEqual([
      { cause: "google", kind: "moved", id: "#3", what: "RECTANGLE: y +10.0pt" },
      { cause: "google", kind: "local-only", id: "#2", what: "RECTANGLE only in local deck" },
    ]);
  });

  test("採番差が違う要素の形が重複していたら、対応を推測しない", () => {
    const google = { objectId: "old_0010", pageElements: [box("old_0100", 10, 10)] };
    const local = { objectId: "new_0020", pageElements: [box("new_0200", 10, 10), box("new_0201", 10, 10)] };
    expect(structureDiff(google, local, [960, 540]).map((f) => f.kind)).toEqual(["google-only", "local-only", "local-only"]);
  });
});

describe("保存した比較画像", () => {
  test("参照と同じフォルダに比較画像を書いても、参照を上書きせず次の入力にも混ぜない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-same-dir-"));
    try {
      const p = { slides: [{ pageElements: [] }] }, original = await rasterize(renderScenePageToSvg(fromGooglePresentation(p), 0), { fonts: [], size: "small" });
      const file = join(dir, "p-01.webp");
      writeFileSync(file, original);
      for (let i = 0; i < 2; i++) {
        const ref = readReference(dir);
        expect(ref.images).toHaveLength(1);
        const [r] = await compare({ scene: fromGooglePresentation(p), presentation: p }, ref, { fonts: [], out: dir });
        expect([r!.width, r!.height]).toEqual([200, 113]);
        expect(r!.image).toBe(join(dir, "compare-p-01.webp"));
        expect(readFileSync(file).equals(Buffer.from(original))).toBe(true);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("指定ページが欠けたら止め、PNG と WebP があれば PNG を一度だけ読む", () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-ref-"));
    try {
      writeFileSync(join(dir, "p-01.png"), "PNG");
      writeFileSync(join(dir, "p-01.webp"), "WebP");
      expect(() => readReference(dir, [1, 2])).toThrow("Missing Google image for page 2");
      expect(readReference(dir).images.map((r) => [r.page, Buffer.from(r.data).toString()])).toEqual([[1, "PNG"]]);
      rmSync(join(dir, "p-01.png"));
      expect(Buffer.from(readReference(dir, [1]).images[0]!.data).toString()).toBe("WebP");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("部分取得でもリビジョン・デッキ・大きさを混ぜず、変わらないページは再取得しない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-cache-"));
    let rev: string | undefined = "A", changed = false, viewerVersion: string | undefined = "1";
    const fetched: string[] = [];
    const text = (ref: Awaited<ReturnType<typeof googleReference>>) => ref.images.map((r) => Buffer.from(r.data).toString());
    try {
      const baseFetch = async (url: string) => {
        if (url.startsWith("https://image.invalid/")) {
          fetched.push(url);
          return new Response(url.slice("https://image.invalid/".length));
        }
        if (url.includes("/thumbnail?")) {
          const page = /\/pages\/(p\d+)/.exec(url)![1]!;
          return Response.json({ contentUrl: `https://image.invalid/${rev}-${page}` });
        }
        if (url.endsWith("?fields=revisionId")) return Response.json({ revisionId: changed ? "edited" : rev });
        if (url.includes("fields=version&")) return Response.json({ version: changed ? "edited" : viewerVersion });
        return Response.json({ revisionId: rev, slides: [{ objectId: "p1" }, { objectId: "p2" }] });
      };
      const client = new GoogleClient({ token: "test", thumbsLog: join(dir, "thumbs"), fetch: baseFetch });
      expect(text(await googleReference("one", { out: dir, client }))).toEqual(["A-p1", "A-p2"]);
      expect(text(await googleReference("one", { out: dir, client }))).toEqual(["A-p1", "A-p2"]);
      expect(fetched).toHaveLength(2);
      rev = "B";
      expect(text(await googleReference("one", { out: dir, pages: [1], client }))).toEqual(["B-p1"]);
      expect(existsSync(join(dir, "p-02.png"))).toBe(false);
      expect(text(await googleReference("one", { out: dir, client }))).toEqual(["B-p1", "B-p2"]);
      expect(fetched.slice(2)).toEqual(["https://image.invalid/B-p1", "https://image.invalid/B-p2"]);
      const before = fetched.length;
      await googleReference("two", { out: dir, pages: [1], client });
      expect(existsSync(join(dir, "p-02.png"))).toBe(false);
      await googleReference("two", { out: dir, pages: [1], size: "small", client });
      expect(fetched).toHaveLength(before + 2);
      changed = true;
      await expect(googleReference("two", { out: dir, pages: [2], size: "small", client })).rejects.toThrow("The Google presentation changed during image download");
      expect(existsSync(join(dir, "p-02.png"))).toBe(false);
      changed = false;
      expect(text(await googleReference("two", { out: dir, pages: [2], size: "small", client }))).toEqual(["B-p2"]);
      rev = undefined;
      await googleReference("viewer", { out: dir, pages: [1], client });
      const viewerFetches = fetched.length;
      await googleReference("viewer", { out: dir, pages: [1], client });
      expect(fetched).toHaveLength(viewerFetches);
      viewerVersion = "2";
      await googleReference("viewer", { out: dir, pages: [2], client });
      expect(existsSync(join(dir, "p-01.png"))).toBe(false);
      // 版を読む 2 回の間に編集されたら、キャッシュを書き換えない
      let versions = 0;
      const racingClient = new GoogleClient({
        token: "test",
        thumbsLog: join(dir, "thumbs"),
        fetch: async (url) => {
          if (url.includes("fields=version&") && ++versions === 2) changed = true;
          return baseFetch(url);
        },
      });
      await expect(googleReference("viewer", { out: dir, pages: [1], client: racingClient })).rejects.toThrow("The Google presentation changed during image download");
      expect(existsSync(join(dir, "p-01.png"))).toBe(false);
      changed = false;
      viewerVersion = undefined;
      await expect(googleReference("viewer", { out: dir, pages: [1], client })).rejects.toThrow("Could not verify the Google presentation revision");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("画素の差", () => {
  const img = (w: number, h: number, dark: (x: number, y: number) => boolean) => {
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set(dark(x, y) ? [0, 0, 0, 255] : [255, 255, 255, 255], (y * w + x) * 4);
    return { width: w, height: h, rgba };
  };
  test("許容値の距離のずれは数えず、それより大きいずれは数える", () => {
    const a = img(20, 10, (x) => x >= 5 && x < 10), near = img(20, 10, (x) => x >= 6 && x < 11), far = img(20, 10, (x) => x >= 9 && x < 14);
    expect(mismatch(a, near, 1, 1).reduce((s, v) => s + v, 0)).toBe(0);
    expect(mismatch(a, far, 1, 1).reduce((s, v) => s + v, 0)).toBe(80); // 列 5〜7 と 11〜13 の 8 列
  });
  test("保存した WebP も拡大縮小せずに読み、PNG とほぼ同じ画素になる", async () => {
    const png = new Uint8Array(readFileSync(join(ROOT, "fixtures/compare/parity/medium/p-03.png")));
    const [a, b] = await Promise.all([imagePixels(png), pngToWebp(png).then((w) => imagePixels(w.data))]);
    expect([b.width, b.height]).toEqual([800, 450]);
    expect(mismatch(a, b, 1, 1).reduce((s, v) => s + v, 0) / (800 * 450)).toBeLessThan(0.005); // 品質 80 の揺れ
  });
  test("保存した画像がないフォルダは止める", () => {
    expect(() => readReference(mkdtempSync(join(tmpdir(), "kumu-ref-")))).toThrow("No Google images (p-NN.png or p-NN.webp) found");
  });
});

// 書体を取れないとき（ネットがない）は、描くテストを飛ばす
let fonts: FontFile[] = [];
try {
  fonts = await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP", "Noto Sans Mono", "Cascadia Mono"]);
} catch (e) {
  console.warn(`compare の描くテストを飛ばす: ${(e as Error).message}`);
}
// notes の cause: svg は手元の SVG、google は Google の挙動への合わせ込み、engine は共通の engine
type Page = { small: number; medium: number; large: number; structure: string[]; notes?: { cause: string; note: string }[] };
const expected: { tolerance: number; [deck: string]: unknown } = JSON.parse(readFileSync(EXPECTED, "utf8"));
const SHOT_COPYRIGHT = COMPARE_OPTIONS.copyright;
// 見本の名前 → 組む deck.json と、テーマ（fixtures/compare/<名前> に Google の画像）
const SOURCES: typeof COMPARE_SOURCES = {
  ...COMPARE_SOURCES,
  badges: ["parity/deck_badges.json", { copyright: "© Example" }], // ページの右上の札（2026-12-07 に今の版で組んだ）
};
const decks: Record<string, Presentation & { images: readonly string[]; scene: SceneDeck }> = {};
/** presentation の画像の参照（@IMG<番号> か URL）を data: の URL にする（CLI の compare と同じ） */
const imagesOf = async (p: Presentation & { images: readonly string[]; scene: SceneDeck }): Promise<ResolveImage> => {
  const r = await imageResolver(p.scene);
  return (u) => { const m = /^@IMG(\d+)$/.exec(u); return r(m ? p.images[Number(m[1])] ?? u : u); };
};
const load = async (name: string) => {
  if (!decks[name]) {
    const [file, more] = SOURCES[name]!;
    const l = await loadDeck(join(ROOT, "fixtures", file), { ...COMPARE_OPTIONS, ...more });
    const p = presentationOf(l) as Presentation;
    decks[name] = Object.assign(p, { images: l.deck.images, scene: l.deck.scene! });
  }
  return decks[name]!;
};

describe.skipIf(!fonts.length)("compare のテーマ", () => {
  test("live は apply と同じく対象のテーマを継承し、保存画像は Google を呼ばずに使える", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-compare-theme-")), print = console.log;
    const file = join(dir, "deck.json"), lines: string[] = [];
    const flags = ["--copyright", "© Example", "--company", "Example"];
    try {
      console.log = (s: string) => { lines.push(s); };
      writeFileSync(join(dir, "cover.json"), readFileSync(join(ROOT, "fixtures/samples/cover.json")));
      for (const [theme, marker, source] of [["white", "white"], ["blue", "blue"], ["navy", "navy"], ["white", undefined, "white"], ["navy"]]) {
        writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "テーマの確認", theme_name: source, pages: ["cover.json"] }));
        const l = await loadDeck(file, { copyright: "© Example", company: "Example", themeName: theme });
        const p = presentationOf(l) as Presentation;
        const data = await rasterize(renderScenePageToSvg(fromGooglePresentation(p), 0), { fonts, size: "small" });
        const google = { ...p, revisionId: "A", masters: marker ? [{ pageElements: [{ description: `kumu theme=${marker}` }] }] : [] };
        const client = new GoogleClient({
          token: "test",
          thumbsLog: join(dir, "thumbs"),
          fetch: async (url, init) => {
            expect(init.method ?? "GET").toBe("GET");
            if (url === "https://image.invalid/cover") return new Response(data.slice().buffer);
            if (url.includes("/thumbnail?")) return Response.json({ contentUrl: "https://image.invalid/cover" });
            return Response.json(google);
          },
        });
        const out = join(dir, `${theme}-${marker ?? "unmarked"}`);
        await main(["compare", file, "--presentation", theme!, "--size", "small", "--out", out, ...flags], client);
        const [report] = JSON.parse(lines.at(-1)!);
        expect(report.pixels.gslides).toBeLessThan(0.01);
        if (marker === "white") {
          const explicit = join(dir, "explicit.json");
          writeFileSync(explicit, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), theme_name: "navy" }));
          await main(["compare", explicit, "--presentation", theme!, "--size", "small", "--out", out, ...flags], client);
          expect(JSON.parse(lines.at(-1)!)[0].pixels.gslides).toBeGreaterThan(0.01);
        }
        if (theme === "navy") {
          const offline = new GoogleClient({ token: "test", fetch: async () => { throw new Error("保存画像の比較は Google を呼ばない"); } });
          await main(["compare", file, "--google", join(out, "google/small"), "--out", join(dir, "offline"), ...flags], offline);
          expect(JSON.parse(lines.at(-1)!)[0].pixels.gslides).toBeLessThan(0.01);
        }
      }
    } finally {
      console.log = print;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!fonts.length)("全見本を保存した Google の画像と比べる", () => {
  test("期待値は既定の許容値で測った", () => expect(expected.tolerance).toBe(TOLERANCE));
  // large は Google の縮小のシャープ化が入らず、描画の差を見る基準（docs/compare.md）
  for (const name of Object.keys(SOURCES)) for (const size of ["small", "medium", "large"] as const) {
    test(`${name} の ${size}: ページごとの差が期待値を超えない`, async () => {
      const p = await load(name), dir = join(ROOT, "fixtures/compare", name);
      const ref = { ...readReference(join(dir, size)), presentation: readReference(join(dir, "medium")).presentation };
      const got = await compare({ scene: p.scene, presentation: p }, ref, { fonts, resolveImage: await imagesOf(p) });
      const want = ((expected[name] ??= {}) as Record<string, Page>);
      for (const r of got) {
        const w = (want[r.page] ??= { small: 1, medium: 1, large: 1, structure: [] });
        const structure = r.structure.map((f) => `${f.cause} ${f.kind} ${f.what}`);
        if (UPDATE) Object.assign(w, { [size]: r.pixels.gslides, structure });
        expect({ page: r.page, structure }).toEqual({ page: r.page, structure: w.structure });
        expect({ page: r.page, gslides: r.pixels.gslides, within: r.pixels.gslides <= w[size] + SLACK }).toEqual({ page: r.page, gslides: r.pixels.gslides, within: true });
      }
      expect(Object.keys(want).map(Number)).toEqual(got.map((r) => r.page));
      if (UPDATE) writeFileSync(EXPECTED, `${JSON.stringify(expected, null, 1)}\n`);
    }, 300_000);
  }
});

// 行の切れ目を Google の画像と比べる見本。corpus は合わせ込みに使わない控え（packages/slides-google/tools/gen_corpus.ts）、
// fit は行に収める余裕を決めた見本（gen_fit.ts）。行の差の一覧が変わらないことを見る。
// engine を直して差が消えたら KUMU_UPDATE_COMPARE=1 で一覧を書き直す（docs/compare.md の「差分テストの見本」）
for (const set of ["corpus", "fit"]) {
  const file = join(ROOT, "fixtures/compare", set, "expected.json");
  describe.skipIf(!fonts.length)(`${set} の見本を保存した Google の画像と行で比べる`, () => {
    const want: Record<string, string[]> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    const decks = readdirSync(join(ROOT, "fixtures/compare", set)).filter((d) => /^\d+$/.test(d)).sort((a, b) => Number(a) - Number(b));
    test("一覧と保存した画像のデッキが同じ", () => { if (!UPDATE) expect(Object.keys(want).sort()).toEqual([...decks].sort()); });
    for (const deck of decks) {
      test(`${deck}: 行の差と測れない枠が一覧と同じ`, async () => {
        const l = await loadDeck(join(ROOT, "fixtures", set, deck, "deck.json"), { copyright: SHOT_COPYRIGHT, company: "Example", assetsDirs: [] });
        const presentation = presentationOf(l) as Presentation;
        const pages = presentation.slides!.map((_, i) => i + 1);
        const got = await compare({ scene: l.deck.scene!, presentation }, readReference(join(ROOT, "fixtures/compare", set, deck, "large"), pages), { fonts, text: true });
        // moved は字の位置の 0.5 pt を超える差で数が多く、行の切れ目とは別に詰めるので一覧に入れない。同じ文字の枠が並ぶので枠の番号も書く
        const lines = got.flatMap((r) => [
          ...r.text!.findings.filter((f) => f.kind !== "moved").map((f) => `p${r.page} #${f.frame} ${f.kind}「${f.text}」`),
          ...r.text!.unmeasured.map((u) => `p${r.page} #${u.frame} 測れない「${u.text}」`),
        ]);
        if (UPDATE) { want[deck] = lines; writeFileSync(file, `${JSON.stringify(want, null, 1)}\n`); }
        expect(lines).toEqual(want[deck]!);
      }, 300_000);
    }
  });
}

const CHROME = process.env.KUMU_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
describe.skipIf(!existsSync(CHROME))("書体に依存しないブラウザーの画素", () => {
  test("Chrome ↔ resvg は同じ画素で、Google の参照画像を変えても変わらない", async () => {
    const p = { slides: [{ pageElements: [box("half", 0, 0, 480, 540, { shape: { shapeType: "RECTANGLE", shapeProperties: {
      shapeBackgroundFill: { solidFill: { color: { rgbColor: { red: 0, green: 0, blue: 0 } } } }, outline: { propertyState: "NOT_RENDERED" },
    } } })] }] };
    const data = await rasterize(renderScenePageToSvg(fromGooglePresentation(p), 0), { fonts: [], size: "medium" });
    const [r] = await compare({ scene: fromGooglePresentation(p), presentation: p }, { images: [{ page: 1, data }] }, { fonts: [], browser: CHROME });
    expect([r!.width, r!.height]).toEqual([800, 450]);
    expect(r!.pixels).toEqual({ gslides: 0, browser: 0 });
    const white = await rasterize(renderScenePageToSvg(fromGooglePresentation({ slides: [{ pageElements: [] }] }), 0), { fonts: [], size: "medium" });
    const [differentGoogle] = await compare({ scene: fromGooglePresentation(p), presentation: p }, { images: [{ page: 1, data: white }] }, { fonts: [], browser: CHROME });
    expect(differentGoogle!.pixels.gslides).toBeGreaterThan(0.4);
    expect(differentGoogle!.pixels.browser).toBe(0);
    expect(differentGoogle!.pixels).not.toHaveProperty("local");
  }, 120_000);
});

describe.skipIf(!fonts.length || !existsSync(CHROME))("headless ブラウザー", () => {
  test("同じ SVG を Google の画像の大きさで撮り、並べた画像に足す", async () => {
    const p = await load("parity"), out = mkdtempSync(join(tmpdir(), "kumu-cmp-"));
    const [r] = await compare({ scene: p.scene, presentation: p }, readReference(join(ROOT, "fixtures/compare/parity/medium"), [8]), { fonts, resolveImage: await imagesOf(p), browser: CHROME, out });
    expect(r!.pixels.browser!).toBeGreaterThanOrEqual(0);
    expect(r!.pixels.browser!).toBeLessThanOrEqual(1);
    expect(Math.abs(r!.drift!.pt)).toBeLessThan(0.5); // engine も kern を数える
    const shot = await imagePixels(new Uint8Array(readFileSync(r!.image!)));
    expect([shot.width, shot.height]).toEqual([800 * 4 + 8 * 3, 450]); // Google・手元・ブラウザー・差
  }, 120_000);
  test("ブラウザーは続く約物（「）、」）を詰めず、engine の行の幅と同じ", async () => {
    const text = { textElements: [{ paragraphMarker: { style: {} } }, { textRun: { content: "（見込み）、（実績）。「計画」・（目標）", style: { fontSize: { magnitude: 20, unit: "PT" } } } }] };
    const p = { slides: [{ pageElements: [box("t", 20, 20, 900, 60, { shape: { shapeType: "TEXT_BOX", text } })] }] };
    const data = await rasterize(renderScenePageToSvg(fromGooglePresentation(p), 0), { fonts, size: "small" });
    const [r] = await compare({ scene: fromGooglePresentation(p), presentation: p }, { images: [{ page: 1, data }] }, { fonts, browser: CHROME });
    expect(Math.abs(r!.drift!.pt)).toBeLessThan(0.5); // 詰めると 10 pt（約物 1 つで字の半分）ずれる
  }, 120_000);
});

describe.skipIf(!fonts.length)("行の比較（--text）", () => {
  type El = ReturnType<typeof box>;
  const BLACK = { solidFill: { color: { rgbColor: {} } } };
  /** 文字の枠。paras は段落ごとの [文字, 字の大きさ] */
  const frame = (id: string, x: number, y: number, w: number, h: number, paras: [string, number][], o: { valign?: string; color?: object; underline?: boolean; strikethrough?: boolean; spacing?: number; align?: string; family?: string } = {}) =>
    box(id, x, y, w, h, { shape: { shapeType: "TEXT_BOX", shapeProperties: { contentAlignment: o.valign ?? "TOP" }, text: { textElements: paras.flatMap(([t, size]) => [
      { paragraphMarker: { style: { alignment: o.align ?? "START", ...(o.spacing !== undefined && { lineSpacing: o.spacing }) } } },
      { textRun: { content: `${t}\n`, style: { fontSize: { magnitude: size, unit: "PT" }, ...(o.family && { fontFamily: o.family }), ...(o.underline && { underline: true }),
        ...(o.strikethrough && { strikethrough: true }), ...(o.color && { foregroundColor: { opaqueColor: { rgbColor: o.color } } }) } } },
    ]) } } });
  const fill = (id: string, x: number, y: number, w: number, h: number) =>
    box(id, x, y, w, h, { shape: { shapeType: "RECTANGLE", shapeProperties: { shapeBackgroundFill: BLACK, outline: { propertyState: "NOT_RENDERED" } } } });
  const border = (id: string, x: number, y: number, w: number, h: number) =>
    box(id, x, y, w, h, { shape: { shapeType: "RECTANGLE", shapeProperties: { outline: { outlineFill: BLACK, weight: { magnitude: 1, unit: "PT" } } } } });
  const page = (els: El[]): Presentation => ({ slides: [{ pageElements: els }] });
  const draw = (svg: string) => rasterPixels(svg, { size: [1600, 900], fonts });
  /** 手元の要素を描き、google の要素を描いた画像を「Google の画像」にして比べる */
  const measure = async (local: El[], google: El[] = local) => {
    const metrics = fontMetrics(fonts), frames: TextFrame[] = [];
    const svg = renderScenePageToSvg(fromGooglePresentation(page(local)), 0, { metrics, frames });
    const [g, l, b] = await Promise.all([draw(renderScenePageToSvg(fromGooglePresentation(page(google)), 0, { metrics })), draw(svg), draw(bareSvg(svg))]);
    const t = textLines(g, l, b, frames, [1600 / 960, 900 / 540], mismatch(g, l, 4, 4));
    return { ...t.report, outsideText: t.outsideText, kinds: t.report.findings.map((f) => f.kind) };
  };
  /** 箱の幅 w の枠の、手元の行（字のある行）の数 */
  const lines = (el: El) => {
    const frames: TextFrame[] = [];
    renderScenePageToSvg(fromGooglePresentation(page([el])), 0, { metrics: fontMetrics(fonts), frames });
    return frames[0]!.lines;
  };
  const TEXT = "表と図を並べて、それぞれの数字を見比べられるようにする";

  test("狭い行間の英字も完全な行の帯に分け、2 行から 3 行への折り返しを出す", async () => {
    for (const spacing of [100, 90, 80]) {
      const at = (w: number) => frame("t", 100, 100, w, 100, [["Typography adjust glyphs jumping through typographic shapes", 14]], { family: "Noto Sans JP", spacing });
      expect([lines(at(275)).length, lines(at(200)).length]).toEqual([2, 3]);
      const r = await measure([at(275)], [at(200)]);
      expect({ spacing, findings: r.kinds, unmeasured: r.unmeasured }).toEqual({ spacing, findings: ["wrap"], unmeasured: [] });
      const same = await measure([at(275)]);
      expect([same.unmeasured, same.findings]).toEqual([[], []]);
      expect(same.lines).toHaveLength(2);
    }
  });

  test("重なって分離できない行は、下地の差と決めず測れないとする", async () => {
    const at = (w: number) => frame("t", 100, 100, w, 100, [["Typography adjust glyphs jumping through typographic shapes", 14]], { family: "Noto Sans JP", spacing: 30 });
    const r = await measure([at(275)], [at(200)]);
    expect(r.unmeasured.map((u) => u.reason)).toEqual(["Cannot separate text from shapes"]);
    expect(r.lines).toEqual([]);
  });

  test("短い記号だけの別々の行は結合せず、行間の差を測る", async () => {
    const at = (spacing: number) => frame("t", 100, 100, 300, 100, [["...", 14], ["...", 14]], { family: "Noto Sans JP", spacing });
    const same = await measure([at(90)]);
    expect([same.unmeasured, same.findings]).toEqual([[], []]);
    expect(same.lines).toHaveLength(2);
    const moved = await measure([at(90)], [at(100)]);
    expect(moved.unmeasured).toEqual([]);
    expect(moved.kinds).toEqual(["moved"]);
    expect(moved.lines).toHaveLength(2);
    expect(Math.abs(moved.lines[1]!.dy - 1.68)).toBeLessThan(0.15);
  });

  test("行を縦に動かしても字の点と本体を分けず、2 行の位置を測る", async () => {
    for (const text of ["jumping", "...", "二"]) {
      const at = (y: number) => frame("t", 100, y, 300, 100, [[text, 14], [text, 14]], { family: "Noto Sans JP" });
      for (const dy of [-6, 6]) {
        const r = await measure([at(100)], [at(100 + dy)]);
        expect(r.unmeasured).toEqual([]);
        expect(r.kinds).toEqual(["moved"]);
        expect(r.lines).toHaveLength(2);
        for (const line of r.lines) expect(Math.abs(line.dy - dy)).toBeLessThan(0.1);
      }
    }
  });

  test("同じ行の上付き文字や上下の記号も、行全体で測る", async () => {
    for (const text of ["m²", "“...”", "一、"]) {
      const at = (y: number) => frame("t", 100, y, 300, 100, [[text, 14]], { family: "Noto Sans JP" });
      const same = await measure([at(100)]);
      expect({ text, unmeasured: same.unmeasured, findings: same.findings }).toEqual({ text, unmeasured: [], findings: [] });
      expect(same.lines).toHaveLength(1);
      const svg = renderScenePageToSvg(fromGooglePresentation(page([at(100)])), 0, { metrics: fontMetrics(fonts) });
      const [pixels, bare] = await Promise.all([draw(svg), draw(bareSvg(svg))]);
      const ink = mismatch(pixels, bare, 0, 0);
      const xs: number[] = [], ys: number[] = [];
      for (let i = 0; i < ink.length; i++) if (ink[i]) { xs.push(i % 1600); ys.push(Math.floor(i / 1600)); }
      const b = same.lines[0]!.local;
      for (const [got, want] of [[b.x0, Math.min(...xs) * 0.6], [b.x1, (Math.max(...xs) + 1) * 0.6],
        [b.y0, Math.min(...ys) * 0.6], [b.y1, (Math.max(...ys) + 1) * 0.6]]) expect(Math.abs(got! - want!)).toBeLessThanOrEqual(0.6);
      const moved = await measure([at(100)], [at(106)]);
      expect(moved.unmeasured).toEqual([]);
      expect(moved.kinds).toEqual(["moved"]);
      expect(moved.lines).toHaveLength(1);
      expect(Math.abs(moved.lines[0]!.dy - 6)).toBeLessThan(0.1);
    }
  });

  test("墨から推定した行数が手元の実際の行数と違えば、自己比較でも測れないとする", async () => {
    const el = frame("t", 100, 100, 300, 100, [["m         ²", 14]], { family: "Noto Sans JP" });
    expect(lines(el)).toHaveLength(1);
    const r = await measure([el]);
    expect(r.unmeasured.map((u) => u.reason)).toEqual(["Detected ink bands do not match local lines"]);
    expect([r.findings, r.lines]).toEqual([[], []]);
  });

  test.each([16, 24])("%i 行の密な英文でも、同じ字の組を結合のたびに全探索しない", async (count) => {
    const prose = "Initial findings indicate a limited increase in the incidence of shipping delays during this period.";
    const frames: TextFrame[] = [];
    const el = frame("t", 60, 60, 840, 390, Array.from({ length: count }, () => [prose, 11]), { family: "Noto Sans JP" });
    const svg = renderScenePageToSvg(fromGooglePresentation(page([el])), 0, { metrics: fontMetrics(fonts), frames });
    const [pixels, bare] = await Promise.all([draw(svg), draw(bareSvg(svg))]);
    const start = performance.now();
    const { report } = textLines(pixels, pixels, bare, frames, [1600 / 960, 900 / 540], new Uint8Array(1600 * 900));
    const ms = performance.now() - start;
    expect([report.unmeasured, report.findings]).toEqual([[], []]);
    expect(report.lines).toHaveLength(count);
    expect(report.lines.every((l) => Math.max(Math.abs(l.dx), Math.abs(l.dy), Math.abs(l.dw)) < 1e-9)).toBe(true);
    expect(ms).toBeLessThan(5_000);
  }, 60_000);

  test("幅の差がある 1 行も対応が確かなら端・重心・差を残す", async () => {
    const metrics = fontMetrics(fonts), frames: TextFrame[] = [];
    const svg = renderScenePageToSvg(fromGooglePresentation(page([frame("t", 100, 100, 300, 30, [["minimum minimum minimum", 14]], { family: "Noto Sans JP" })])), 0, { metrics, frames });
    const stretched = svg.replace(/<text\b/g, '<text transform="translate(-8 0) scale(1.08 1)"');
    const [g, l, b] = await Promise.all([draw(stretched), draw(svg), draw(bareSvg(svg))]);
    const { report } = textLines(g, l, b, frames, [1600 / 960, 900 / 540], mismatch(g, l, 4, 4));
    expect(report.findings.map((f) => f.kind)).toEqual(["width"]);
    expect(report.lines).toHaveLength(1);
    expect(report.lines[0]!.dw).toBeGreaterThan(14);
    expect(report.lines[0]!.google.x1).toBeGreaterThan(report.lines[0]!.local.x1);
  });

  test("片側だけの下線と取り消し線は文字の印に含め、独立した罫線は残す", async () => {
    const at = (o = {}) => frame("t", 100, 100, 300, 30, [["minimum minimum minimum", 14]], { family: "Noto Sans JP", ...o });
    for (const o of [{ underline: true }, { strikethrough: true }]) {
      for (const [a, b] of [[at(), at(o)], [at(o), at()]]) {
        const r = await measure([a!], [b!]);
        expect({ o, outside: r.outsideText, unmeasured: r.unmeasured }).toEqual({ o, outside: 0, unmeasured: [] });
      }
    }
    for (const rule of [fill("long", 90, 119, 330, 1), fill("near", 100, 128, 300, 1)]) {
      const r = await measure([at()], [at(), rule]);
      expect(r.outsideText).toBeGreaterThan(0);
    }
  });

  test("ページ外の文字枠は、ページ内の図形の差を文字の印で隠さない", () => {
    const local = { width: 100, height: 100, rgba: new Uint8Array(100 * 100 * 4).fill(255) };
    const google = { ...local, rgba: local.rgba.slice() };
    for (let y = 40; y < 60; y++) for (let x = 40; x < 60; x++) google.rgba.set([0, 0, 0, 255], (y * 100 + x) * 4);
    const diff = mismatch(google, local, 0, 0);
    for (const [x, y] of [[-50, -8], [110, 0], [0, -50], [0, 110], [-50, 110], [110, -50]]) {
      const frames: TextFrame[] = [];
      renderScenePageToSvg(fromGooglePresentation(page([frame("t", x!, y!, 100, 30, [["abc", 14]])])), 0, { frames, metrics: fontMetrics(fonts) });
      const r = textLines(google, local, local, frames, [1, 1], diff);
      expect({ x, y, area: r.outsideArea, difference: r.outsideText }).toEqual({ x, y, area: 1, difference: 0.04 });
      expect(r.report.unmeasured).toHaveLength(1);
    }
  });

  test("文字枠の表示用の先頭は、絵文字を分断せず 20 文字にする", () => {
    const frames: TextFrame[] = [];
    renderScenePageToSvg(fromGooglePresentation(page([frame("t", 100, 100, 500, 30, [["abcdefghijklmnopqrs😀続き", 14]])])), 0, { frames });
    expect(frames[0]!.text).toBe("abcdefghijklmnopqrs😀");
  });

  test("箱を 0.4 pt 右に置いた写しは dx に出し、ほかの差を出さない", async () => {
    const r = await measure([frame("t", 100, 100, 300, 60, [[TEXT, 14]])], [frame("t", 100.4, 100, 300, 60, [[TEXT, 14]])]);
    expect(r.unmeasured).toEqual([]);
    expect(r.findings).toEqual([]);
    expect(Math.abs(r.dx.START! - 0.4)).toBeLessThan(0.1);
    expect(Math.abs(r.dy.START!)).toBeLessThan(0.1);
  });

  test("1 pt ずらした写しは moved に出す", async () => {
    const r = await measure([frame("t", 100, 100, 300, 60, [[TEXT, 14]])], [frame("t", 100, 101, 300, 60, [[TEXT, 14]])]);
    expect(r.kinds).toEqual(["moved"]);
  });

  test("対応する全行の端・重心・差を pt で残し、改行が違う枠には対応を作らない", async () => {
    const at = (x: number) => frame("t", x, 100, 300, 100, [["数字を見比べる", 14], ["表と図を並べる", 14], ["色で分ける", 14]]);
    const google = at(100.6), elements = (google.shape as { text?: { textElements: { paragraphMarker?: { style: object } }[] } }).text!.textElements;
    Object.assign(elements[2]!.paragraphMarker!.style, { spaceAbove: { magnitude: 1.2, unit: "PT" } });
    Object.assign(elements[4]!.paragraphMarker!.style, { spaceAbove: { magnitude: 2.4, unit: "PT" } });
    const r = await measure([at(100)], [google]);
    expect(r.lines).toHaveLength(3);
    r.lines.forEach((l, j) => {
      expect([l.frame, l.line, l.align]).toEqual([1, j + 1, "START"]);
      expect(Math.abs(l.dx - 0.6)).toBeLessThan(0.1);
      expect(Math.abs(l.dy - [0, 1.2, 3.6][j]!)).toBeLessThan(0.1);
      expect(l.dw).toBeCloseTo(l.google.x1 - l.google.x0 - l.local.x1 + l.local.x0);
      expect(l.dx).toBeCloseTo(l.google.cx - l.local.cx);
      expect(l.dy).toBeCloseTo(l.google.cy - l.local.cy);
      expect(l.google.y1).toBeGreaterThan(l.google.y0);
    });
    const wrap = await measure([frame("w", 100, 100, 400, 100, [[TEXT, 14]])], [frame("w", 100, 100, 200, 100, [[TEXT, 14]])]);
    expect(wrap.kinds).toEqual(["wrap"]);
    expect(wrap.lines).toEqual([]);
  });

  test("探索領域の左右・上下で切れた行は、幅や位置を確定せず range にする", async () => {
    const at = (x: number, y: number) => frame("t", x, y, 300, 60, [[TEXT, 14]], { family: "Noto Sans JP" });
    for (const [dx, dy] of [[-20, 0], [20, 0], [0, -20], [0, 60]]) {
      const r = await measure([at(100, 100)], [at(100 + dx!, 100 + dy!)]);
      expect({ dx, dy, kinds: r.kinds, unmeasured: r.unmeasured }).toEqual({ dx, dy, kinds: ["range"], unmeasured: [] });
    }
  });

  test("同じ行に混ざる文字サイズは、折り返しても縮小と取り違えない", async () => {
    for (const heading of [24, 32]) {
      const at = (w: number) => box("t", 100, 100, w, 120, { shape: { shapeType: "TEXT_BOX", text: { textElements: [
        { paragraphMarker: { style: {} } },
        ...[["数字", heading], ["を見比べて、表と図を並べる補足の説明", 12]].map(([content, size]) => ({ textRun: { content, style: { fontFamily: "Noto Sans JP", fontSize: { magnitude: size, unit: "PT" } } } })),
      ] } } });
      const r = await measure([at(400)], [at(250)]);
      expect(r.unmeasured).toEqual([]);
      expect(r.kinds).toEqual(["wrap"]);
      expect(r.findings[0]!.what).toContain("Unknown glyph scale");
    }
  });

  test("箱を狭めて行が増えた写しは wrap。増えた行が手元の行の 1 行下でも見つける", async () => {
    const at = (w: number) => frame("t", 100, 100, w, 40, [[TEXT, 14]]);
    expect(lines(at(300))).toHaveLength(2);
    let w = 300;
    while (lines(at(w)).length < 3) w -= 5;
    const r = await measure([at(300)], [at(w)]);
    expect(r.findings).toEqual([{ cause: "engine", kind: "wrap", frame: 1, text: r.findings[0]!.text, what: expect.stringMatching(/^Line count: Google 3, local 2 \(ink ratio (0\.9\d|1\.0\d)×\)$/) }]);
  });

  test("行の数は同じで 1 語が次の行に移った写しは wrap?", async () => {
    const words = "alpha beta gamma delta epsilon zeta eta theta iota kappa";
    const at = (w: number) => frame("t", 100, 100, w, 40, [[words, 14]], { family: "Noto Sans JP" });
    let w = 400;
    while (lines(at(w)).length !== 2) w -= 5;
    const first = lines(at(w))[0]!.x1 - lines(at(w))[0]!.x0;
    let n = w;
    while (lines(at(n))[0]!.x1 - lines(at(n))[0]!.x0 === first || lines(at(n)).length !== 2) n -= 1;
    expect(lines(at(n))).toHaveLength(2);
    const r = await measure([at(w)], [at(n)]);
    expect(r.kinds).toEqual(["wrap?"]);
  });

  test("字を 0.9 倍にした写しは、1 行の枠も 3 行の枠も shrink?（幅が縮んでも width にしない）", async () => {
    for (const paras of [[["数字を見比べる"]], [["数字を見比べる"], ["表と図を並べる"], ["色で分ける"]]] as [string][][]) {
      const at = (size: number) => frame("t", 100, 100, 100, 80, paras.map(([t]) => [t, size]));
      const r = await measure([at(12)], [at(10.8)]);
      expect(r.kinds).toEqual(["shrink?"]);
      expect(r.lines).toHaveLength(paras.length);
      expect(Math.abs(Number(/glyph scale ([\d.]+)×/.exec(r.findings[0]!.what)![1]) - 0.9)).toBeLessThanOrEqual(0.03);
    }
  });

  test("字を 0.9 倍にして行が減った写しは、wrap に字の比を書き添える", async () => {
    const at = (w: number, size: number) => frame("t", 100, 100, w, 80, [[TEXT, size]]);
    let w = 300;
    while (!(lines(at(w, 12)).length === 3 && lines(at(w, 10.8)).length === 2)) w -= 2;
    const r = await measure([at(w, 12)], [at(w, 10.8)]);
    expect(r.kinds).toEqual(["wrap"]);
    expect(r.findings[0]!.what).toMatch(/^Line count: Google 2, local 3\. Estimated glyph scale 0\.\d\d×/);
  });

  test("大きさの違う見出しだけが折り返した写しは wrap（字の比は不明）で、shrink? を出さない", async () => {
    const at = (w: number) => frame("t", 100, 100, w, 80, [["数字を見比べる表", 24], ["その下の補足の行", 12]]);
    let w = 300;
    while (lines(at(w)).length < 3) w -= 5;
    const r = await measure([at(300)], [at(w)]);
    expect(r.findings.map((f) => `${f.kind} ${f.what}`)).toEqual([expect.stringMatching(/^wrap Line count: Google 3, local 2\. Unknown glyph scale/)]);
  });

  test("12 pt の iii を 0.9 倍にした写しは shrink? で、測れないにしない。0.97 倍は分解能より小さく出さない", async () => {
    const at = (size: number) => frame("t", 100, 100, 100, 30, [["iii", size]], { family: "Noto Sans JP" });
    const r = await measure([at(12)], [at(10.8)]);
    expect(r.unmeasured).toEqual([]);
    expect(r.kinds).toEqual(["shrink?"]);
    const s = await measure([frame("t", 100, 100, 200, 30, [["数字を見比べる", 12]])], [frame("t", 100, 100, 200, 30, [["数字を見比べる", 11.64]])]);
    expect(s.kinds).not.toContain("shrink?");
  });

  test("行間を広げた表の隣り合うセルも、最終行の余白を重なりにせず測る", async () => {
    for (const valign of ["TOP", "MIDDLE", "BOTTOM"]) {
      const text = { textElements: [
        { paragraphMarker: { style: { lineSpacing: 120 } } },
        { textRun: { content: "表の行\v次の行\n", style: { fontSize: { magnitude: 72, unit: "PT" } } } },
      ] };
      const table = box("table", 40, 10, 600, 400, { shape: undefined, table: {
        rows: 2, columns: 1,
        tableColumns: [{ columnWidth: { magnitude: 600, unit: "PT" } }],
        tableRows: Array.from({ length: 2 }, () => ({ tableCells: [{ text, tableCellProperties: { contentAlignment: valign } }] })),
      } });
      const r = await measure([table]);
      expect({ valign, unmeasured: r.unmeasured, findings: r.findings }).toEqual({ valign, unmeasured: [], findings: [] });
      expect(r.lines).toHaveLength(4);
    }
  });

  test("上下に近い 2 つの枠は両方を測り、上の枠が下の枠まで伸びたら range か wrap にする", async () => {
    const top = (w: number) => frame("a", 100, 100, w, 20, [[TEXT, 14]]), bottom = frame("b", 100, 122, 300, 20, [["その下の補足の行", 14]]);
    const same = await measure([top(400), bottom]);
    expect(same.unmeasured).toEqual([]);
    expect(same.findings).toEqual([]);
    const r = await measure([top(400), bottom], [top(200), bottom]);
    expect(r.unmeasured).toEqual([]);
    expect(r.findings.filter((f) => f.text.startsWith("表と図")).map((f) => f.kind)).toEqual([expect.stringMatching(/^(range|wrap)$/)]);
  });

  test("文字の下の罫線と、字と同じ色の縦線は行に数えず、ずれは文字の外の画素に出す", async () => {
    const one = frame("o", 100, 100, 300, 20, [["数字を見比べる", 14]]);
    const rule = await measure([one], [one, fill("r", 100, 128, 300, 1)]); // 行の下端（124 pt）の 4 pt 下
    expect(rule.findings).toEqual([]);
    const t = frame("t", 100, 100, 300, 40, [[TEXT, 14]]);
    const at = (x: number) => [t, fill("v", x, 90, 1, 60)];
    const same = await measure(at(150)), moved = await measure(at(150), at(155));
    expect([same.findings, moved.findings]).toEqual([[], []]);
    expect(moved.outsideText).toBeGreaterThan(same.outsideText);
  });

  test("9 pt の細い字（i 一 二 |）を 0.15 pt ずつ動かしても、行の差にしない", async () => {
    const at = (x: number) => frame("t", x, 100, 200, 20, [["i 一 二 | i 一 二 |", 9]]);
    for (const d of [0, 0.15, 0.3, 0.45, 0.6]) {
      const r = await measure([at(100)], [at(100 + d)]);
      expect({ d, unmeasured: r.unmeasured, kinds: r.kinds }).toEqual({ d, unmeasured: [], kinds: d > 0.5 ? ["moved"] : [] }); // moved は 0.5 pt を超えた所だけ
    }
  });

  test("Google の写しだけ字の色が違えば測れないにし、wrap を出さない", async () => {
    const r = await measure([frame("t", 100, 100, 300, 40, [[TEXT, 14]])], [frame("t", 100, 100, 300, 40, [[TEXT, 14]], { color: { red: 0.9, green: 0.2, blue: 0.1 } })]);
    expect(r.findings).toEqual([]);
    expect(r.unmeasured.map((u) => u.reason)).toEqual([expect.stringMatching(/^Ink ratio 0\.\d\d×/)]);
  });

  test("下線のある英字と日本語は、同じ画像どうしで測れて差を出さない", async () => {
    const r = await measure([frame("a", 100, 100, 300, 30, [["minimum", 12]], { underline: true, family: "Noto Sans JP" }), frame("b", 100, 200, 300, 30, [["数字を見比べる", 12]], { underline: true })]);
    expect(r.unmeasured).toEqual([]);
    expect(r.findings).toEqual([]);
  });

  test("1 画素の縞の下地の上の字は、下地と字を分けられないので測れないにする", async () => {
    const stripes = Array.from({ length: 300 }, (_, i) => fill(`s${i}`, 100 + i * 1.2, 90, 0.6, 50));
    const r = await measure([...stripes, frame("t", 100, 100, 300, 40, [[TEXT, 14]])]);
    expect(r.findings).toEqual([]);
    expect(r.unmeasured.map((u) => u.reason)).toEqual(["Cannot separate text from its background"]);
  });

  test("文字のない枠線と文字のあるカードの枠線のずれは、許容値を超えれば文字の外の画素に出す", async () => {
    // 許容値の中のずれは、縁のぼかしの色が変わらない 2 画素（1.2 pt）で見る
    const t = frame("t", 110, 110, 280, 40, [[TEXT, 14]]);
    const base = await measure([border("b", 500, 100, 200, 100), border("c", 100, 100, 300, 60), t]);
    const far = await measure([border("b", 500, 100, 200, 100), border("c", 100, 100, 300, 60), t], [border("b", 505, 100, 200, 100), border("c", 100, 100, 300, 60), t]);
    const near = await measure([border("b", 500, 100, 200, 100), border("c", 100, 100, 300, 60), t], [border("b", 501.2, 100, 200, 100), border("c", 100, 100, 300, 60), t]);
    const card = await measure([border("b", 500, 100, 200, 100), border("c", 100, 100, 300, 60), t], [border("b", 500, 100, 200, 100), border("c", 105, 100, 300, 60), t]);
    expect(base.outsideText).toBe(0);
    expect(near.outsideText).toBe(0);
    expect(far.outsideText).toBeGreaterThan(0);
    expect(card.outsideText).toBeGreaterThan(0);
    expect([far.findings, near.findings, card.findings]).toEqual([[], [], []]);
  });

  test("compare は large の保存画像で行を比べ、small・medium では止める", async () => {
    const p = await load("parity"), dir = join(ROOT, "fixtures/compare/parity");
    const resolveImage = await imagesOf(p);
    const [r] = await compare({ scene: p.scene, presentation: p }, { ...readReference(join(dir, "large"), [19]), presentation: readReference(join(dir, "medium")).presentation }, { fonts, resolveImage, text: true });
    expect(r!.text!.frames).toBeGreaterThan(10);
    expect(r!.text!.unmeasured).toEqual([]);
    expect(r!.text!.findings.filter((f) => f.kind !== "moved")).toEqual([]);
    expect(r!.pixels.outsideText!).toBeLessThan(r!.pixels.gslides);
    await expect(compare({ scene: p.scene, presentation: p }, readReference(join(dir, "medium"), [19]), { fonts, resolveImage, text: true })).rejects.toThrow("requires large images (1600 px wide)");
  }, 60_000);
});
