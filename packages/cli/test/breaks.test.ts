// Google に渡す行の切れ目の \v（breaks.ts）と、行がそろうと確かめていない形の警告（lint の wrap-unverified）
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexPageRequests } from "@kumu/slides-google/presentation/page-identity";
import { encodePreparedDeck, prepareDeck, breakLines, loadDeck, presentationOf, type LoadedDeck } from "@kumu/slides-google/prepare-deck";
import { main } from "../src/slides.ts";
import { lint } from "@kumu/slides-google/lint";
import { fetchFonts, fontMetrics, type FontFile } from "@kumu/render/raster";
import { fromGooglePresentation, type Presentation } from "@kumu/slides-google/presentation/decode";
import { Faces, resolveTextLayout, type SceneNode } from "@kumu/core/scene";
import { renderScenePageToSvg } from "@kumu/render/page-svg";

type Obj = Record<string, any>;
const ROOT = join(import.meta.dir, "../../..");
const B = { copyright: "© Example", company: "Example", run: "r0", assetsDirs: [join(ROOT, "fixtures/assets")] };
let fonts: FontFile[] = [];
try {
  fonts = await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP", "Cascadia Mono"]);
} catch {
  // 書体を取れない環境（ネットなし）では飛ばす
}
const lines = (svg: string): string[] => [...svg.matchAll(/<text [^>]*data-kumu-w[^>]*>([^]*?)<\/text>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
const key = (v: Obj): string => v.objectId + JSON.stringify(v.cellLocation ?? "");

describe.skipIf(!fonts.length)("行の切れ目の \\v", () => {
  test("書体を先に確定しても、後から改行を入れた場合と要求・ページハッシュが一致する", async () => {
    const input = { apiVersion: "slides/v1", kind: "page", title: "改行", body: [{ type: "text", text: "Source files and output should be checked separately.", w: 2.2 }] };
    const metrics = fontMetrics(fonts);
    const { loaded } = encodePreparedDeck(prepareDeck(input, B), metrics);
    const reencoded = await loadDeck(input, B);
    expect(breakLines(reencoded, metrics)).toBeGreaterThan(0);
    expect(loaded.requests).toEqual(reencoded.requests);
    expect(indexPageRequests(loaded.deck, loaded.requests)).toEqual(indexPageRequests(reencoded.deck, reencoded.requests));
  });

  for (const file of ["parity/deck.json", "samples/deck.json", "corpus/1/deck.json", "corpus/4/deck.json"]) test(`${file}: \\v を除けば同じ文字・同じ範囲で、\\v 入りの行は折り返し直さない`, async () => {
    const before = await loadDeck(join(ROOT, "fixtures", file), B), after: LoadedDeck = await loadDeck(join(ROOT, "fixtures", file), B);
    const metrics = fontMetrics(fonts), n = breakLines(after, metrics);
    if (file !== "samples/deck.json") expect(n).toBeGreaterThan(0); // samples の和文は、組む側が文節の切れ目に入れた改行だけで収まる
    for (const [reqs, reqs2] of [[before.requests, after.requests], [before.deck.reqs, after.deck.reqs]] as const) {
      expect(reqs2.length).toBe(reqs.length);
      const text = new Map<string, [string, string]>();
      reqs.forEach((r: Obj, i: number) => {
        const r2 = reqs2[i] as Obj;
        expect(Object.keys(r2)).toEqual(Object.keys(r));
        if (r.insertText) {
          expect(r2.insertText.text.replace(/\v/g, "")).toBe(r.insertText.text.replace(/\v/g, ""));
          text.set(key(r.insertText), [r.insertText.text, r2.insertText.text]);
        }
        for (const [k, v] of Object.entries(r) as [string, Obj][]) {
          const tr = v?.textRange, tr2 = (r2[k] as Obj).textRange, t = text.get(key(v));
          if (tr?.type !== "FIXED_RANGE" || !t) continue;
          expect(t[1].slice(tr2.startIndex, tr2.endIndex).replace(/\v/g, "")).toBe(t[0].slice(tr.startIndex, tr.endIndex).replace(/\v/g, ""));
        }
      });
    }
    const p = presentationOf(before) as Presentation, q = presentationOf(after) as Presentation;
    const resolved = resolveTextLayout(fromGooglePresentation(q), new Faces(metrics));
    const softLines = (nodes: readonly SceneNode<"resolved">[]): boolean[] => nodes.flatMap((node): boolean[] =>
      node.kind === "group" ? softLines(node.children) : node.kind === "text" ? node.lines.map((l) => l.soft) : node.kind === "table" ? node.cells.flatMap((c) => c.lines.map((l) => l.soft)) : []);
    for (let i = 0; i < p.slides!.length; i++) {
      expect({ page: i + 1, lines: lines(renderScenePageToSvg(fromGooglePresentation(q), i, { metrics })) }).toEqual({ page: i + 1, lines: lines(renderScenePageToSvg(fromGooglePresentation(p), i, { metrics })) });
      const page = resolved.pages[i]!;
      expect({ page: i + 1, soft: softLines([...(page.backgroundNodes ?? []), ...page.nodes, ...(page.overlayNodes ?? [])]).filter(Boolean) }).toEqual({ page: i + 1, soft: [] });
    }
  }, 60_000);

  test("\\v は行の終わりの空白のあとに入れ、前の字の書式の範囲に入れる", async () => {
    const page = { apiVersion: "slides/v1", kind: "page", title: "改行", body: [{ type: "text", text: "Tableau, AWS, and Azure keep **WAVE data** in the lakehouse", w: 2.2 }] };
    const l = await loadDeck(page, B);
    expect(breakLines(l, fontMetrics(fonts))).toBeGreaterThan(0);
    const id = l.requests.find((r: Obj) => r.insertText?.text.includes("Tableau"))!.insertText.objectId;
    const text: string = l.requests.find((r: Obj) => r.insertText?.objectId === id)!.insertText.text;
    expect(text).toMatch(/ \v/); // 空白を残す
    expect(text).not.toMatch(/\v /);
    for (const r of l.requests.filter((r: Obj) => r.updateTextStyle?.objectId === id && r.updateTextStyle.style.bold)) {
      const { startIndex, endIndex } = r.updateTextStyle.textRange;
      expect(text.slice(startIndex, endIndex).replace(/\v/g, "")).toBe("WAVE data");
      expect(text[startIndex]).not.toBe("\v"); // 太字は \v から始めない（\v は前の字の書式）
    }
  });

  test("結合した絵文字・国旗・分解したアクセントの中には改行せず、採用した位置だけで書式の範囲をずらす", async () => {
    for (const cluster of ["👩‍💻", "👍🏽", "🇯🇵", "e\u0301"]) {
      const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "字", body: [{ type: "text", text: `前**${cluster.repeat(12)}**後`, w: 0.35 }] }, B);
      const before = structuredClone([l.deck.reqs, l.requests]);
      breakLines(l, fontMetrics(fonts));
      for (const [j, reqs] of [l.deck.reqs, l.requests].entries()) {
        const text = new Map<string, [string, string]>();
        reqs.forEach((r: Obj, i: number) => {
          const old = before[j]![i]!;
          if (r.insertText) {
            const a: string = old.insertText.text, b: string = r.insertText.text;
            const boundaries = new Set([...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(a)].map((g) => g.index));
            let pos = 0;
            for (const c of b) {
              if (c === "\v" && a[pos] !== "\v") expect(boundaries.has(pos)).toBe(true);
              else { expect(a.slice(pos, pos + c.length)).toBe(c); pos += c.length; }
            }
            expect(pos).toBe(a.length);
            text.set(key(r.insertText), [a, b]);
          }
          for (const [kind, v] of Object.entries(r) as [string, Obj][]) {
            const range = v?.textRange, source = old[kind]?.textRange, pair = text.get(key(v));
            if (range?.type !== "FIXED_RANGE" || !pair) continue;
            expect(pair[1].slice(range.startIndex, range.endIndex).replace(/\v/g, "")).toBe(pair[0].slice(source.startIndex, source.endIndex).replace(/\v/g, ""));
          }
        });
      }
    }
  });

  test("Google で確かめていない書体の折り返した行は、wrap-unverified を出す。書体のファイルで測らなければ出さない", async () => {
    const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "書体", body: [{ type: "text", text: "Tableau, AWS, and Azure keep data in the lakehouse while governance stays with the team", w: 3 }] }, B);
    // 同じ書体のファイルを別の名前で渡し、行は同じまま書体の名前だけを替える
    const as = (font: string) => [JSON.parse(JSON.stringify(presentationOf(l)).replaceAll('"Noto Sans JP"', JSON.stringify(font))), fontMetrics(fonts.map((f) => ({ ...f, family: f.family === "Noto Sans JP" ? font : f.family })))] as const;
    const rules = async (font: string, measured = true, fixed = false) => {
      const [p, metrics] = as(font);
      if (fixed) {
        breakLines(l, fontMetrics(fonts));
        Object.assign(p, JSON.parse(JSON.stringify(presentationOf(l)).replaceAll('"Noto Sans JP"', JSON.stringify(font))));
      }
      return (await lint(p, { copyright: B.copyright, metrics: measured ? metrics : undefined })).filter((d) => d.rule === "layout/wrap-unverified" && d.message.includes("Tableau")).map((d) => d.message);
    };
    expect(await rules("Noto Sans JP")).toEqual([]);
    const other = await rules("Other Face");
    expect(other.length).toBe(1);
    expect(other[0]).toContain("Line breaks for font Other Face have not been verified on Google");
    expect(await rules("Other Face", true, true)).toEqual(other);
    expect(await rules("Other Face", false)).toEqual([]);
  });

  test("折り返しも明示の改行もない 1 字が枠より広いときも、wrap-unverified を出す", async () => {
    const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "字", body: [] }, B);
    const p = presentationOf(l) as Presentation;
    p.slides![0]!.pageElements!.push({ objectId: "wide", size: { width: { magnitude: 20, unit: "PT" }, height: { magnitude: 100, unit: "PT" } }, transform: { scaleX: 1, scaleY: 1, unit: "PT" },
      shape: { shapeType: "TEXT_BOX", text: { textElements: [{ paragraphMarker: { style: {} } }, { textRun: { content: "字", style: { fontFamily: "Noto Sans JP", fontSize: { magnitude: 48, unit: "PT" } } } }] } } });
    const ds = await lint(p, { copyright: B.copyright, metrics: fontMetrics(fonts) });
    expect(ds.filter((d) => d.rule === "layout/wrap-unverified").map((d) => d.message)).toEqual([expect.stringContaining("wider than its frame")]);
  });

  test("表のセルも、確かめていない書体・どの書体にもない字・代わりの書体で描く字を、改行を入れる前も後も wrap-unverified で知らせる", async () => {
    for (const [font, text, reason] of [["Other Face", "Tableau, AWS, and Azure keep data in the lakehouse while governance stays with the team", "Line breaks for font Other Face"], ["Noto Sans JP", "😀".repeat(40), "Estimated width"], ["Cascadia Mono", "和文の見本".repeat(12), "is missing from"]]) {
      const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "表", body: [{ type: "table", rows: [["項目", "値"], ["a", text]] }] }, B);
      const metrics = fontMetrics(fonts.map((f) => ({ ...f, family: f.family === "Noto Sans JP" && font === "Other Face" ? font : f.family })));
      // Other Face は同じ書体のファイルの名前だけを替える。ほかは本文の書体を font にする
      const as = () => JSON.parse(JSON.stringify(presentationOf(l)).replaceAll('"Noto Sans JP"', JSON.stringify(font)));
      const warnings = async () => (await lint(as(), { copyright: B.copyright, metrics })).filter((d) => d.rule === "layout/wrap-unverified" && d.message.includes("Table row")).map((d) => d.message);
      const before = await warnings();
      expect(before.find((m) => m.includes("Table row 2, column 2:"))).toContain(reason!);
      breakLines(l, fontMetrics(fonts));
      expect(await warnings()).toEqual(before);
    }
  });

  test("表のセルの 1 字が字に使える幅より広ければ知らせる。結合したセルは列の幅の和で見て、覆われたセルは数えない", async () => {
    const run = (content: string, size = 48) => ({ textElements: [{ paragraphMarker: { style: {} } }, { textRun: { content, style: { fontFamily: "Noto Sans JP", fontSize: { magnitude: size, unit: "PT" } } } }] });
    const table = (colW: number, span: boolean): Obj => ({ objectId: "t", size: { width: { magnitude: colW * 2, unit: "PT" }, height: { magnitude: 100, unit: "PT" } }, transform: { scaleX: 1, scaleY: 1, unit: "PT" },
      table: { rows: 1, columns: 2, tableColumns: [0, 1].map(() => ({ columnWidth: { magnitude: colW, unit: "PT" } })),
        tableRows: [{ tableCells: span ? [{ location: { rowIndex: 0, columnIndex: 0 }, columnSpan: 2, text: run("字") }, { location: { rowIndex: 0, columnIndex: 1 } }] : [{ text: run("字") }, { text: run("a", 10) }] }] } });
    const warnings = async (e: Obj) => {
      const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "字", body: [] }, B);
      const p = presentationOf(l) as Presentation;
      p.slides![0]!.pageElements!.push(e as never);
      return (await lint(p, { copyright: B.copyright, metrics: fontMetrics(fonts) })).filter((d) => d.rule === "layout/wrap-unverified").map((d) => d.message);
    };
    // 1 列 20 pt では 48 pt の字が入らない。結合すれば 40 pt − 余白でもまだ入らない。1 列 40 pt を結合すれば入る
    expect(await warnings(table(20, false))).toEqual([expect.stringMatching(/Table row 1, column 1: Unbreakable text "字" is wider than its frame/)]);
    expect(await warnings(table(20, true))).toEqual([expect.stringContaining("Table row 1, column 1:")]);
    expect(await warnings(table(40, true))).toEqual([]);
    // 列幅がなければ要素の幅、要素の幅もなければ SVG と同じ 300 pt で見る
    for (const merged of [false, true]) {
      const e = table(100, merged);
      delete e.table.tableColumns;
      expect(await warnings(e)).toEqual([]);
      e.table.tableColumns = [{}, {}];
      expect(await warnings(e)).toEqual([]);
      delete e.size;
      expect(await warnings(e)).toEqual([]);
      e.size = { width: { magnitude: 0, unit: "PT" } };
      expect(await warnings(e)).toEqual([]);
      e.size.width.magnitude = 50;
      expect(await warnings(e)).toEqual([expect.stringContaining('Table row 1, column 1: Unbreakable text "字" is wider than its frame')]);
    }
  });

  test("すべての書体にない字と、代わりの書体で描く字は、改行を入れた後も未検証と知らせる", async () => {
    for (const [font, text, reason] of [["Noto Sans JP", "😀".repeat(40), "Estimated width"], ["Cascadia Mono", "和文の見本".repeat(12), "is missing from"]]) {
      const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "字", body: [{ type: "text", text, w: 2 }] }, B);
      // 要求の書体を書き換えて、書体にない字・代わりの書体で描く字にする（breakLines は組み直すので、そのあとにも書き換える）
      const swap = () => { for (const reqs of [l.requests, l.deck.reqs]) for (const r of reqs) if (r.updateTextStyle?.style.fontFamily) r.updateTextStyle.style.fontFamily = font; };
      swap();
      const metrics = fontMetrics(fonts);
      const warnings = async () => (await lint(presentationOf(l), { copyright: B.copyright, metrics })).filter((d) => d.rule === "layout/wrap-unverified").map((d) => d.message);
      expect(await warnings()).toContainEqual(expect.stringContaining(reason!));
      breakLines(l, metrics);
      swap();
      expect(await warnings()).toContainEqual(expect.stringContaining(reason!));
    }
  });

  test("書体を取れなければ、Google に送る要求を組まずに止める", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-nofonts-")), realFetch = globalThis.fetch, print = console.log, originalHome = process.env.KUMU_HOME;
    try {
      process.env.KUMU_HOME = dir;
      globalThis.fetch = Object.assign(async () => { throw new Error("ネットなし"); }, { preconnect: realFetch.preconnect });
      console.log = () => {};
      await expect(main(["requests", join(ROOT, "fixtures/html/example.html"), "--copyright", B.copyright, "--assets", B.assetsDirs[0]!])).rejects.toThrow("Could not fetch fonts");
    } finally {
      if (originalHome === undefined) delete process.env.KUMU_HOME;
      else process.env.KUMU_HOME = originalHome;
      globalThis.fetch = realFetch;
      console.log = print;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
