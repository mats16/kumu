import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRenderer } from "@kumu/slides-render/viewer";
import { toHtml } from "@kumu/slides-render/html";
import { fetchFonts, rasterize, RENDER_MARK, renderChanged, renderImages, SIZES, type FontFile } from "@kumu/slides-render/raster";
import { toSvg, type Presentation } from "../src/svg.ts";
import { fromGooglePresentation } from "../src/google/encode.ts";
import { renderScenePageToSvg } from "@kumu/slides-render/scene-svg";
import { VIEWER_JS } from "@kumu/slides-render/viewer.gen";
import { bundleViewer } from "../../slides-render/tools/gen_viewer.ts";

const ROOT = join(import.meta.dir, "../../..");
const FIX = join(ROOT, "fixtures/python/navy");
const deck = JSON.parse(readFileSync(join(FIX, "local.json"), "utf8")) as Presentation;
const scene = fromGooglePresentation(deck);
const meta = JSON.parse(readFileSync(join(FIX, "meta.json"), "utf8")) as { images: string[] };

// 試しの画像: @IMG0 … は meta.json の手元の PNG、アイコンの URL はネットを使わず 4:3 の灰色の SVG にする（縦横の比を保って収まるかを見るため）
const PLACEHOLDER = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" rx="4" fill="#9aa0a6"/></svg>').toString("base64")}`;
const resolveImage = (u: string): string | null => {
  const m = /^@IMG(\d+)$/.exec(u);
  const f = m ? meta.images[Number(m[1])] : undefined;
  if (f && existsSync(f)) return `data:image/png;base64,${readFileSync(f).toString("base64")}`;
  return /^https:\/\//.test(u) || m ? PLACEHOLDER : null;
};

/** SVG の文字だけ（タグを除き、実体参照を戻し、空白を除く） */
const svgText = (svg: string): string => [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]!).join("")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/\s/g, "");
/** ページの図形と表のセルの文字（空白と改行を除く） */
function shapeTexts(els: any[], out: string[] = []): string[] {
  for (const e of els ?? []) {
    if (e.elementGroup) shapeTexts(e.elementGroup.children, out);
    const texts = [e.shape?.text, ...(e.table?.tableRows ?? []).flatMap((r: any) => r.tableCells.map((c: any) => c.text))];
    for (const t of texts) for (const te of t?.textElements ?? []) if (te.textRun?.content?.trim()) out.push(te.textRun.content.replace(/\s/g, ""));
  }
  return out;
}
const FORBIDDEN = [/<script/i, /<foreignObject/i, /<style/i, /\son[a-z]+\s*="/i, /javascript:/i, /<iframe/i, /<use\b/i];

describe("svg", () => {
  const n = deck.slides!.length;
  test("navy の 22 ページを描く", () => expect(n).toBe(22));
  for (let i = 0; i < n; i++) {
    test(`p.${i + 1}: 描けて、禁じた形がなく、文字がそろう`, () => {
      const warnings: string[] = [];
      const svg = toSvg(deck, i, { resolveImage, warnings });
      expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"')).toBe(true);
      for (const re of FORBIDDEN) expect(svg).not.toMatch(re);
      for (const m of svg.matchAll(/href="([^"]*)"/g)) expect(m[1]).toMatch(/^(#p\d+$|https?:\/\/|data:image\/)/);
      const all = svgText(svg);
      for (const t of shapeTexts(deck.slides![i]!.pageElements)) expect(all).toContain(t);
      expect(warnings).toEqual([]);
    });
  }

  test("JSON の中身を信じない: 文字はエスケープし、危ないリンクと書体の名前を描かない", () => {
    const run = (content: string, style: object) => ({ textRun: { content, style } });
    const evil: Presentation = { slides: [{ objectId: 'x" onload="alert(1)', pageElements: [{
      objectId: "t", size: { width: { magnitude: 3e6, unit: "EMU" }, height: { magnitude: 3e6, unit: "EMU" } }, transform: { scaleX: 1, scaleY: 1, unit: "EMU" },
      shape: { shapeType: "TEXT_BOX", text: { textElements: [{ paragraphMarker: { style: {} } },
        run("</text><script>alert(1)</script>\n", { link: { url: "javascript:alert(1)" }, fontFamily: "x'\"/><script>" }),
        run("ok\n", { link: { url: "https://example.com/?a=1&b=<2>" } })] } },
    }, { objectId: "i", size: { width: { magnitude: 1e5, unit: "EMU" }, height: { magnitude: 1e5, unit: "EMU" } }, transform: { scaleX: 1, scaleY: 1, unit: "EMU" }, image: { contentUrl: "https://evil.example/x.png" } }] }] };
    const svg = toSvg(evil, 0, { resolveImage: () => null });
    for (const re of FORBIDDEN) expect(svg).not.toMatch(re);
    expect(svg).not.toContain("evil.example");
    expect(svg).toContain('href="https://example.com/?a=1&#38;b=&#60;2&#62;"');
    expect(svgText(svg)).toContain("</text><script>alert(1)</script>");
  });

  test("createRenderer はページごとに SVG、ノート、警告を返す", () => {
    const r = createRenderer({ resolveImage });
    const p = r.renderPage(scene, 0);
    expect(p.svg).toBe(renderScenePageToSvg(scene, 0, { resolveImage }));
    expect(p.notes).toBe("見本の表紙。title の改行は文節の切れ目に入れる。");
    expect(p.fonts).toContain("Noto Sans JP:700");
    expect(createRenderer().renderPage(scene, 3).warnings.length).toBeGreaterThan(0); // 画像を解けないときは、例外ではなく警告
  });
});

describe("html", () => {
  test("viewer.gen.ts が今のコードからまとめたものと同じ（違えば bun packages/slides-render/tools/gen_viewer.ts）", async () => {
    expect(await bundleViewer()).toBe(readFileSync(join(import.meta.dir, "../../slides-render/src/viewer.gen.ts"), "utf8"));
    expect(VIEWER_JS).not.toMatch(/\beval\(|new Function/);
  });
  test("1 つのファイルに JSON と JS を埋め込み、CSP をハッシュで書く", () => {
    const html = toHtml({ ...scene, title: "</title><script>x</script>" }, { fonts: [], resolveImage });
    expect(html).toContain("script-src 'sha256-");
    expect(html).not.toContain("unsafe-inline");
    expect(html.match(/<script/g)!.length).toBe(2); // JSON と JS だけ
    expect(html).not.toContain("<script>x</script>");
    const json = /<script type="application\/json" id="kumu-data">([^]*?)<\/script>/.exec(html)![1]!;
    expect(JSON.parse(json).deck.pages.length).toBe(22);
  });
});

// 書体を取れないとき（ネットがない）は、画像のテストを飛ばす
const FONTS = join(ROOT, "tmp/fonts");
let fonts: FontFile[] = [], why = "";
try {
  fonts = await fetchFonts(FONTS);
} catch (e) {
  why = (e as Error).message;
  console.warn(`画像のテストを飛ばす: ${why}`);
}

test("wasm の失敗は段の名前と実行環境を付け、元の例外を cause に残す（#3）", async () => {
  const e = await rasterize("<svg", { fonts: [] }).then(() => null, (x: Error) => x);
  expect(e?.message).toMatch(/^wasm の resvg の読み込み で失敗した（(Bun|Node) .+、\w+-\w+）: /);
  expect(e?.cause).toBeDefined();
});

describe.skipIf(!fonts.length)("raster", () => {
  /** WebP の幅と高さ（VP8・VP8L・VP8X の頭を読む） */
  function webpSize(b: Uint8Array): [number, number] {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const tag = new TextDecoder().decode(b.slice(12, 16));
    if (tag === "VP8X") return [1 + (dv.getUint32(24, true) & 0xffffff), 1 + (dv.getUint32(27, true) & 0xffffff)];
    if (tag === "VP8L") { const v = dv.getUint32(21, true); return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)]; }
    return [dv.getUint16(26, true) & 0x3fff, dv.getUint16(28, true) & 0x3fff];
  }
  test("大きさは large・medium・small のとおり、base64 の形", async () => {
    for (const size of ["large", "medium", "small"] as const) {
      const [e] = await renderImages(scene, { size, pages: [3], fonts, resolveImage });
      expect(Object.keys(e!).sort()).toEqual(["data", "mimeType", "page"]);
      expect(e!.page).toBe(3);
      expect(e!.mimeType).toBe("image/webp");
      const b = new Uint8Array(Buffer.from(e!.data, "base64"));
      expect(new TextDecoder().decode(b.slice(8, 12))).toBe("WEBP");
      expect(webpSize(b)).toEqual(SIZES[size]);
    }
  });
  test("書体が足りなければ止める", async () => {
    await expect(renderImages(scene, { pages: [1], fonts: fonts.filter((f) => f.weight !== 700) })).rejects.toThrow("書体のファイルがない: Noto Sans JP:700");
  });
  test("--changed: 変わったページだけを描き、番号がずれたら描き直し、余った画像は kumu が描いたものだけを消す", async () => {
    const out = mkdtempSync(join(tmpdir(), "kumu-changed-"));
    const at = (...ps: number[]) => ps.map((p) => join(out, `p-${String(p).padStart(2, "0")}.webp`));
    const of = (slides: unknown[]) => fromGooglePresentation({ ...deck, slides });
    const [s1, s2, s3, s4] = deck.slides!;
    const run = (d: ReturnType<typeof of>, o: { version?: string; size?: "small"; pages?: number[]; fonts?: FontFile[]; all?: boolean } = {}) =>
      renderChanged(d, { fonts, resolveImage, out, version: "1", size: "small", ...o });
    try {
      // 印がなければ全部描き、次は描かない
      expect(await run(of([s1, s2, s3]))).toEqual({ rendered: at(1, 2, 3), unchanged: [], removed: [] });
      expect(await run(of([s1, s2, s3]))).toEqual({ rendered: [], unchanged: at(1, 2, 3), removed: [] });
      // 組むたびに変わる objectId（SVG の data-kumu-id）では描き直さない
      const renamed = JSON.parse(JSON.stringify([s1, s2, s3]).replace(/"objectId":"([^"]*)"/g, '"objectId":"x$1"'));
      expect(await run(of(renamed))).toEqual({ rendered: [], unchanged: at(1, 2, 3), removed: [] });
      // 1 ページを差し替えると、そのページだけ。--pages なら選んだうちの変わったものだけ
      expect(await run(of([s1, s4, s3]))).toEqual({ rendered: at(2), unchanged: at(1, 3), removed: [] });
      expect(await run(of([s2, s4, s1]), { pages: [2, 3] })).toEqual({ rendered: at(3), unchanged: at(2), removed: [] });
      expect(await run(of([s1, s4, s3]))).toEqual({ rendered: at(3), unchanged: at(1, 2), removed: [] });
      // 前に 1 ページ足すと、中身が同じでも番号の変わったページは描き直す
      expect(await run(of([s2, s1, s4, s3]))).toEqual({ rendered: at(1, 2, 3, 4), unchanged: [], removed: [] });
      // 減ったら余った画像を消す。利用者が書き換えた画像と、印にない画像は残す
      writeFileSync(at(3)[0]!, "利用者の画像");
      writeFileSync(join(out, "p-09.webp"), "利用者の画像");
      expect(await run(of([s2, s1]))).toEqual({ rendered: [], unchanged: at(1, 2), removed: at(4) });
      expect(existsSync(at(3)[0]!) && existsSync(join(out, "p-09.webp"))).toBe(true);
      expect(Object.keys(JSON.parse(readFileSync(join(out, RENDER_MARK), "utf8")).pages)).toEqual(["p-01.webp", "p-02.webp"]);
      // 版・大きさ・書体のファイルが変わると全部描く。印が読めなくても全部描く
      expect((await run(of([s2, s1]), { version: "2" })).rendered).toEqual(at(1, 2));
      expect((await run(of([s2, s1]), { version: "2", size: undefined })).rendered).toEqual(at(1, 2));
      const other = fonts.map((f) => ({ ...f, data: new Uint8Array([...f.data, 0]) }));
      expect((await run(of([s2, s1]), { version: "2", size: undefined, fonts: other })).rendered).toEqual(at(1, 2));
      const outside = join(out, "..", `${out.split(/[\\/]/).pop()}-outside.webp`);
      writeFileSync(outside, readFileSync(at(1)[0]!));
      const forged = JSON.parse(readFileSync(join(out, RENDER_MARK), "utf8"));
      forged.pages[`../${outside.split(/[\\/]/).pop()}`] = forged.pages["p-01.webp"];
      writeFileSync(join(out, RENDER_MARK), JSON.stringify(forged));
      expect((await run(of([s2, s1]))).removed).toEqual([]); // 書き換えた印は読まず、out の外を消さない
      expect(existsSync(outside)).toBe(true);
      rmSync(outside);
      writeFileSync(join(out, RENDER_MARK), "{");
      expect((await run(of([s2, s1]))).rendered).toEqual(at(1, 2));
      // --changed なしの render（all）は全部描いて印だけを残し、余った画像は次の --changed まで消さない
      expect(await run(of([s2]), { all: true })).toEqual({ rendered: at(1), unchanged: [], removed: [] });
      expect(await run(of([s2]))).toEqual({ rendered: [], unchanged: at(1), removed: at(2) });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);
  test("--changed: 桁数が変わっても、選ばなかったページの旧画像は描き直すまで残す", async () => {
    const out = mkdtempSync(join(tmpdir(), "kumu-changed-padding-"));
    const at = (...names: string[]) => names.map((name) => join(out, `p-${name}.webp`));
    const run = (n: number, pages: number[]) => renderChanged(fromGooglePresentation({ ...deck, slides: Array.from({ length: n }, () => deck.slides![0]!) }), { fonts, resolveImage, out, version: "1", size: "small", pages });
    const marked = () => Object.keys(JSON.parse(readFileSync(join(out, RENDER_MARK), "utf8")).pages).sort();
    try {
      await run(100, [1, 2, 100]);
      expect(await run(99, [1])).toEqual({ rendered: at("01"), unchanged: [], removed: at("001", "100") });
      expect(existsSync(at("002")[0]!)).toBe(true);
      expect(marked()).toEqual(["p-002.webp", "p-01.webp"]);
      expect(await run(99, [1])).toEqual({ rendered: [], unchanged: at("01"), removed: [] });
      expect(await run(99, [2])).toEqual({ rendered: at("02"), unchanged: [], removed: at("002") });
      expect(marked()).toEqual(["p-01.webp", "p-02.webp"]);
      expect(await run(100, [1])).toEqual({ rendered: at("001"), unchanged: [], removed: at("01") });
      expect(existsSync(at("02")[0]!)).toBe(true);
      expect(marked()).toEqual(["p-001.webp", "p-02.webp"]);
      expect(await run(100, [2])).toEqual({ rendered: at("002"), unchanged: [], removed: at("02") });
      expect(marked()).toEqual(["p-001.webp", "p-002.webp"]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
  test("navy の 22 ページを tmp/render/navy に書く（medium）", async () => {
    const files = await renderImages(scene, { fonts, resolveImage, out: join(ROOT, "tmp/render/navy") });
    expect(files.length).toBe(22);
    expect(files[0]!.endsWith("p-01.webp")).toBe(true);
  }, 60_000);
});
