import { cssFixture } from "../../../tools/css-fixture.ts";
// create（kumu new・テーマの色の点検・見本）のテスト。期待値は fixtures/template/ と fixtures/slides/specimen（KUMU_WRITE_FIXTURES=1 で書き直す）。Google は呼ばない（fetch を差し替える）。
import type { Remote } from "@kumu/core/remote";
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { RULE, TEXT, WHITE } from "@kumu/core/brand";
import { contrast, lum } from "@kumu/core/color";
import { KumuError } from "@kumu/core/errors";
import { BACKGROUND, DECORATION, INVERSE_BLOCK, PANEL, ACCENT, ACCENT_SOFT, ACCENT_TEXT, ON_STAGE, FIXED as FIXED_DEFAULT, CARD, HEADING, NAMED, INVERSE, ON_ACCENT, INVERSE_ACCENT, SLOTS, MUTED, ON_INVERSE_MUTED } from "@kumu/elements/palette";
import { BLANK, COPYRIGHT_PT, EMU } from "@kumu/slides-core/layout/constants";
import { DRIVE, GoogleClient, GSLIDES, SLIDES, UPLOAD, type FetchInit } from "@kumu/google";
import { loadDeck } from "../src/prepare-deck.ts";
import { main } from "@kumu/cli";
import { matchFx, WRITE, writeFx } from "../../../tools/fixtures.ts";
import { BLANK_PPTX } from "../src/assets.ts";
import { DIVIDER, PAIRS, alias, check, fix, palette, shift, specimen, theme, themePairs, tone } from "./theme-specimen.ts";
import { createDeck, selectMasterAndLayout, initialThemeRequests } from "../src/google/create.ts";
import { THEME_MARK, themePages, resolveDeckTheme, themeFrom } from "@kumu/slides-core/theme";
import { readTheme, themeNames, type Dict } from "@kumu/elements/theme";
import { deckParts, themeDiff, themeReqs } from "@kumu/slides-google/presentation/theme";
const BUILTIN_THEMES = join(import.meta.dir, "../../elements/themes"); // 組み込みのテーマの JSON（まとめた JS にはない）

const fx = (f: string) => JSON.parse(readFileSync(new URL(`../../../fixtures/template/${f}`, import.meta.url), "utf8"));
const plain = (o: unknown) => JSON.parse(JSON.stringify(o));
const thrown = async (f: () => unknown): Promise<Error> => {
  try {
    await f();
  } catch (e) {
    return e as Error;
  }
  throw new Error("通した");
};
const builtin = ["blue", "navy", "white"].map((n) => readTheme(join(BUILTIN_THEMES, `${n}.json`), nodeFs()));

beforeEach(() => {});

// ---- 部品ごとの確かめ ----
describe("selftest", () => {
  test("見本: 7 枚、手元の画像なし、全ページにノート", async () => {
    for (const name of themeNames()) {
      const d = await specimen(name, theme(name), [], { copyright: "© Example", company: "Example" });
      expect(d.slides.length).toBe(7);
      expect(d.images).toEqual([]);
      expect(d.slides.every((s) => s in d.notes)).toBe(true);
    }
  });

  test("組み込みのテーマは役割の組がすべて届き、章番号は blue の白と赤の地だけ届かない", () => {
    for (const t of builtin) expect(fix(palette(t))[1]).toEqual([]);
    ["blue", "navy", "white"].forEach((n, i) => {
      const P = palette(builtin[i]!);
      const short = new Set(Object.values(DIVIDER).filter(([fg, gr, need]) => contrast(P[fg] ?? fg, P[gr] ?? gr) < need).map((p) => p[3]));
      expect(short).toEqual(new Set(n === "blue" ? ["白の地の扉の章番号", "赤の地の扉の章番号"] : []));
    });
  });

  const visual = readTheme(join(BUILTIN_THEMES, "navy.json"), nodeFs());
  const company = { description: "company", INVERSE: "1B3139", BACKGROUND: "FFFFFF", INVERSE_ACCENT: "FF5F46", PANEL: "EEEDE9", INVERSE_BLOCK: "1B5162", STAGE_GA: "00A972",
    ACCENT_TEXT: "D61400", STAGE_PREVIEW: "FFAB00", MUTED: "506F7A", STAGE_OSS: "4359FF", ACCENT: "FF3621" };

  test("theme_pairs・fix・shift", () => {
    const light = { ...visual, section: [{ layout: "a" }, { layout: "b", tone: "light" }] };
    expect(themePairs(light).map((p) => p[3]).slice(-2)).toEqual(["濃紺の地の扉の章番号", "白の地の扉の章番号"]);
    expect(themePairs(light)).not.toContainEqual(DIVIDER.accent);
    let [F, out] = fix({ ...palette(light), [DECORATION]: "3E5159" }, themePairs(light)); // 白の地の扉もあれば、直す案は両方の地に届く
    expect([INVERSE, BACKGROUND].every((g) => contrast(F[DECORATION]!, F[g]!) >= 3)).toBe(true);
    expect(F[INVERSE]).toBe(palette(light)[INVERSE]);
    [, out] = fix({ ...palette(light), [INVERSE]: "8A3A3A" }, [...PAIRS, DIVIDER.accent!]); // 赤の地の章番号のためには主色と強調の色を動かさない
    expect(out.map((o) => o[0])).not.toContain("赤の地の扉の章番号");
    [F, out] = fix({ ...palette(company), [MUTED]: "618794" });
    expect(new Set(out.map((o) => o[1]))).toEqual(new Set([MUTED]));
    expect(F[MUTED]).toBe("506F7A");
    expect(contrast(shift("FFFFFF", "FFFFFF", 4.5), "FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(shift("4A5A70", "5A6E8C", 4.5), "5A6E8C")).toBeGreaterThanOrEqual(4.5);
    [F, out] = fix({ ...palette(visual), [INVERSE]: "1F6FB2", [INVERSE_ACCENT]: "B22222" });
    expect(contrast(F[INVERSE_ACCENT]!, F[INVERSE]!)).toBeGreaterThanOrEqual(4.5);
    expect(lum(F[INVERSE_ACCENT]!)).toBeGreaterThan(lum("B22222"));
    expect(new Set(out.map((o) => o[1])).size).toBe(out.length);
    [F, out] = fix({ ...palette(visual), [DECORATION]: "3E5159" }); // 章番号が届かなければ、INVERSE でなく DECORATION を明るくする
    expect(out.map((o) => o[1])).toEqual([DECORATION]);
    expect(F[INVERSE]).toBe(palette(visual)[INVERSE]);
    expect(contrast(F[DECORATION]!, F[INVERSE]!)).toBeGreaterThanOrEqual(3);
    [F, out] = fix({ ...palette(visual), [TEXT]: "8A8A8A" }); // 固定の色でも測る。直すのは役割の枠（地）
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((o) => (SLOTS as readonly string[]).includes(o[1]) || o[1] === DECORATION)).toBe(true);
    expect(F[TEXT]).toBe("8A8A8A");
    expect(contrast("8A8A8A", F[BACKGROUND]!)).toBeGreaterThanOrEqual(4.5);
    expect(palette(visual)[TEXT]).toBe(TEXT);
    expect(new Set(Object.keys(palette(visual)))).toEqual(new Set([...SLOTS, ...Object.values(FIXED_DEFAULT)]));
    const T = palette(visual); // 書いていない NAMED は既定の色で測る
    expect([HEADING, CARD, ON_INVERSE_MUTED, ON_ACCENT].map((c) => tone(T, c))).toEqual([T[INVERSE], WHITE, RULE, WHITE]);
    expect(alias(T, HEADING)).toBe(INVERSE);
    [F, out] = fix({ ...T, [INVERSE]: "6A7F87" });
    const slots = new Set(out.map((o) => o[1]));
    expect(slots.has(INVERSE)).toBe(true);
    expect(Object.keys(NAMED).some((k) => slots.has(k))).toBe(false);
    const dark = { ...T, [BACKGROUND]: "000000", [INVERSE]: "1A1A1A", [PANEL]: "1A1A1A", [INVERSE_BLOCK]: "2E3033", [MUTED]: "A8A8AF", [ACCENT]: "FF6308", [ACCENT_TEXT]: "FF6308", [INVERSE_ACCENT]: "FF6308",
      [TEXT]: "D8D8E1", [RULE]: "2E3033", [ACCENT_SOFT]: "3A1D0A", [ON_STAGE]: "000000", HEADING: "F0F0FA", CARD: "0A0A0A", ON_INVERSE_MUTED: "C0C0C8", ON_ACCENT: "000000" };
    expect(fix(dark)[1]).toEqual([]);
    [F, out] = fix({ ...dark, ON_ACCENT: "FFFFFF" }); // 書いた ON_ACCENT が届かなければ、ACCENT でなく ON_ACCENT を直す
    expect(out.map((o) => o[1])).toEqual([ON_ACCENT]);
    expect(contrast(F[ON_ACCENT]!, "FF6308")).toBeGreaterThanOrEqual(3);
  });

  const sn = { shape: { placeholder: { type: "SLIDE_NUMBER" } } };
  const master = { objectId: "m", pageElements: [{ objectId: "n", size: { width: { magnitude: EMU }, height: { magnitude: EMU } }, ...sn }] };
  const lay = (i: string, m: string, ...els: Dict[]): Dict => ({ objectId: i, layoutProperties: { masterObjectId: m, displayName: i, name: "" }, pageElements: els });
  const layN = (i: string, m: string, name: string, ...els: Dict[]): Dict => ({ ...lay(i, m, ...els), layoutProperties: { masterObjectId: m, displayName: i, name } });
  const box = (x: number, y: number, w: number, h: number, k: Dict = {}): Dict => ({ objectId: `e${x}${y}`, transform: { translateX: x * EMU, translateY: y * EMU, scaleX: 1, scaleY: 1 },
    size: { width: { magnitude: w * EMU }, height: { magnitude: h * EMU } }, ...k });

  test("initialThemeRequests の目印（THEME_MARK）", () => {
    const alt = initialThemeRequests("visual", visual, master, { pageElements: [] }).filter((r) => "updatePageElementAltText" in r).map((r) => r.updatePageElementAltText);
    const m = alt[0].description.match(THEME_MARK);
    expect(alt.length).toBe(1);
    expect(alt[0].objectId).toBe("n");
    expect(m[1]).toBe("visual");
    expect(JSON.parse(m[2])).toEqual({ description: visual.description });
  });

  const p = { masters: [{ objectId: "a" }, { objectId: "b" }], slides: [{ slideProperties: { masterObjectId: "b" } }],
    layouts: [lay("a1", "a", sn), lay(BLANK, "b", sn, { shape: { placeholder: { type: "TITLE" } } }), lay("b1", "b", sn), layN("b2", "b", "BLANK", sn)] };

  test("selectMasterAndLayout", async () => {
    expect(selectMasterAndLayout(p).map((x) => (x as Dict).objectId)).toEqual(["b", "b2"]);
    const e = await thrown(() => selectMasterAndLayout({ ...p, masters: [{ objectId: "b", masterProperties: { displayName: "B" } }], layouts: [lay("b3", "b", { shape: { placeholder: { type: "TITLE" } } })] }));
    expect(e).toBeInstanceOf(KumuError);
    expect(e.message).toContain("lacks a layout with only a page number placeholder");
  });

  test("ページ番号の文字の大きさ", () => {
    const num = { ...sn, objectId: "n", size: { width: { magnitude: EMU }, height: { magnitude: EMU } } };
    const st = initialThemeRequests("visual", visual, { objectId: "b" }, { pageElements: [num] }).map((r) => r.updateTextStyle?.style).filter((s) => s && "fontSize" in s);
    expect(st.map((s) => s.fontSize.magnitude)).toEqual([COPYRIGHT_PT]);
  });

  test("白紙の pptx: 版面の大きさ、Blank だけ、スライド番号オン、ページ番号の枠のパディング 0", () => {
    const names = execFileSync("unzip", ["-Z1", BLANK_PPTX], { encoding: "utf8" }).split("\n").filter((n) => n.startsWith("ppt/") && n.endsWith(".xml")); // [Content_Types].xml は unzip の名前の型になるので読まない（見るのは ppt/ の下だけ）
    const x = Object.fromEntries(names.map((n) => [n, execFileSync("unzip", ["-p", BLANK_PPTX, n], { encoding: "utf8", maxBuffer: 1 << 26 })]));
    const nums = Object.entries(x).filter(([n]) => /^ppt\/(slideMasters|slideLayouts|slides)\//.test(n)).flatMap(([, v]) => [...v.matchAll(/<p:ph type="sldNum".*?<a:bodyPr[^>]*>/gs)].map((m) => m[0]));
    expect(x["ppt/presentation.xml"]).toContain('<p:sldSz cx="12188952" cy="6858000"');
    expect(x["ppt/slideMasters/slideMaster1.xml"]).toContain('<p:hf hdr="0" ftr="0" dt="0"/>');
    expect(names.filter((n) => n.startsWith("ppt/slideLayouts/"))).toEqual(["ppt/slideLayouts/slideLayout7.xml"]);
    expect(x["ppt/slideLayouts/slideLayout7.xml"]).toContain('type="blank"');
    expect(nums.length).toBe(3);
    expect(nums.every((m) => ["lIns", "tIns", "rIns", "bIns"].every((k) => m.includes(`${k}="0"`)))).toBe(true);
  });

  test("知らないテーマは止める", async () => {
    expect((await thrown(() => theme("nope"))).message).toContain("theme nope not found. Built-ins: blue, navy, white.");
  });
});

// ---- 期待値と比べる（fixtures/template と fixtures/slides/specimen） ----
describe("期待値と同じ", () => {
  const spec = fx("specimen.json");
  for (const name of ["blue", "navy", "white", "navy+variants"])
    test(`specimen ${name}`, async () => {
      const c = spec[name];
      let d;
      if (c.theme) d = await specimen("navy", c.theme, c.origin, { run: "r0", today: "2026-01-01", copyright: "© Example", company: "Example" }); // 表紙・扉のパターンはテーマから
      else d = await specimen(name, theme(name), [], { run: "r0", today: "2026-01-01", copyright: "© Example", company: "Example" });
      matchFx(`slides/specimen/${name}.json`, { reqs: d.reqs, notes: d.notes, slides: d.slides, images: d.images, warnings: d.warnings });
    });

  const masters = fx("masters.json");
  for (const [name, cs] of Object.entries(masters) as [string, Dict][])
    test(`theme_reqs・theme_diff・deck_parts ${name}`, () => {
      for (const [k, c] of Object.entries(cs) as [string, Dict][]) {
        const parts = deckParts(c.p);
        if (WRITE) [c.parts, c.reqs] = [[parts[0].objectId, parts[1]?.objectId ?? null], plain(themeReqs(name, c.t, ...parts))];
        expect([parts[0].objectId, parts[1]?.objectId ?? null]).toEqual(c.parts);
        expect(plain(themeReqs(name, c.t, ...parts))).toEqual(c.reqs);
        let got: Dict;
        try {
          got = { value: themeDiff(name, c.t, c.p) };
        } catch (e) {
          expect(e).toBeInstanceOf(KumuError);
          got = { error: (e as Error).message };
        }
        if (WRITE) c.diff = got;
        expect([k, got]).toEqual([k, c.diff]);
      }
      if (WRITE) writeFx("template/masters.json", masters);
    });

  test("initialThemeRequests", () => {
    const cs = fx("styles.json");
    for (const c of cs) {
      if (WRITE) c.out = plain(initialThemeRequests(c.name, c.t, c.master, c.blank));
      expect(plain(initialThemeRequests(c.name, c.t, c.master, c.blank))).toEqual(c.out);
    }
    if (WRITE) writeFx("template/styles.json", cs);
  });

  const colors = fx("colors.json");
  test("check の文", () => {
    for (const [name, c] of Object.entries(colors.checks) as [string, Dict][]) expect(check(name, c.t)).toEqual({ ok: c.ok, out: c.out });
  });
  test("shift・fix", () => {
    expect(colors.shifts.map(([a, b, need]: [string, string, number]) => [a, b, need, shift(a, b, need)])).toEqual(colors.shifts);
    for (const c of colors.fixes) {
      const ps = c.pairs === "default" ? [...PAIRS, DIVIDER.dark!] : [...PAIRS, ...Object.values(DIVIDER)];
      expect(plain(fix(c.T, ps))).toEqual([c.F, c.out]);
    }
  });
});

// ---- createDeck（kumu new）。Slides と Drive の代わり ----
const PSIZE = { width: { magnitude: 12192000, unit: "EMU" }, height: { magnitude: 6858000, unit: "EMU" } };
const SN = (o: string) => ({ objectId: o, size: { width: { magnitude: 914400 }, height: { magnitude: 914400 } }, transform: { scaleX: 1, scaleY: 1, translateX: 0, translateY: 0 },
  shape: { placeholder: { type: "SLIDE_NUMBER" }, text: { textElements: [{ textRun: { content: "\n", style: { fontFamily: "Arial" } } }] } } });
const rect = (o: string, x: number, w: number): Dict => ({ objectId: o, size: { width: { magnitude: w * EMU }, height: { magnitude: 0.4 * EMU } },
  transform: { scaleX: 1, scaleY: 1, translateX: x * EMU, translateY: 0.5 * EMU }, shape: { shapeType: "RECTANGLE" } });

class FakeGoogle {
  calls: [string, string, any][] = [];
  sent: Dict[][] = [];
  folders: string[] = [];
  pres: Dict;
  slideNumbers = true; // 足したページにページ番号の枠ができるか（元のファイルの「スライド番号」の設定）
  pageSize: Dict = PSIZE;
  newId = "newpid";
  constructor() {
    this.pres = {
      revisionId: "r0", pageSize: PSIZE,
      masters: [{ objectId: "m1", masterProperties: { displayName: "Main" }, pageElements: [SN("m1_n"), rect("m1_logo", 0.5, 1)] },
        { objectId: "m2", masterProperties: { displayName: "Other" }, pageElements: [] }],
      layouts: [
        { objectId: "lb", layoutProperties: { displayName: "Blank", name: "BLANK", masterObjectId: "m1" }, pageElements: [SN("lb_n"), rect("lb_bg", 0, 13.33)] },
        { objectId: "lc", layoutProperties: { displayName: "Title Slide", name: "TITLE", masterObjectId: "m1" }, pageElements: [SN("lc_n"), SN("lc_n2"),
          { ...rect("lc_t", 0.83, 6.75), shape: { placeholder: { type: "TITLE" } } }, rect("lc_logo", 0.83, 2), rect("lc_band", 0, 13.33)] },
        { objectId: "lx", layoutProperties: { displayName: "Other", name: "BLANK", masterObjectId: "m2" }, pageElements: [SN("lx_n")] },
      ],
      slides: [this.slide("s1", "m1", "lc"), this.slide("s2", "m2", "lx")],
    };
  }
  slide(o: string, m: string, l: string, num = false): Dict {
    return { objectId: o, slideProperties: { masterObjectId: m, layoutObjectId: l, notesPage: { notesProperties: { speakerNotesObjectId: `${o}_sp` }, pageElements: [] } },
      pageElements: num ? [{ objectId: `${o}_n`, shape: { placeholder: { type: "SLIDE_NUMBER" } } }] : [] };
  }
  els(): Dict[] {
    return [...this.pres.masters, ...this.pres.layouts].flatMap((pg: Dict) => pg.pageElements ?? []);
  }
  apply(r: Dict) {
    const [k] = Object.keys(r), v = r[k!];
    if (k === "createSlide") {
      const l = this.pres.layouts.find((x: Dict) => x.objectId === v.slideLayoutReference.layoutId);
      const s = this.slide(v.objectId, l?.layoutProperties.masterObjectId ?? "m1", v.slideLayoutReference.layoutId, this.slideNumbers);
      this.pres.slides.splice(v.insertionIndex ?? this.pres.slides.length, 0, s);
    } else if (k === "deleteObject") {
      for (const key of ["slides", "layouts", "masters"]) this.pres[key] = this.pres[key].filter((x: Dict) => x.objectId !== v.objectId);
      for (const pg of [...this.pres.masters, ...this.pres.layouts]) pg.pageElements = (pg.pageElements ?? []).filter((e: Dict) => e.objectId !== v.objectId);
    } else if (k === "updatePageProperties") {
      const pg = [...this.pres.masters, ...this.pres.layouts].find((x: Dict) => x.objectId === v.objectId);
      if (pg) pg.pageProperties = { ...pg.pageProperties, ...v.pageProperties };
    } else if (k === "updateTextStyle" && v.style.fontFamily) {
      const e = this.els().find((x) => x.objectId === v.objectId);
      if (e?.shape) e.shape.text = { textElements: [{ textRun: { content: "\n", style: v.style } }] };
    } else if (k === "updatePageElementTransform") {
      const e = this.els().find((x) => x.objectId === v.objectId);
      if (e) e.transform = v.transform;
    } else if (k === "updatePageElementAltText") {
      const e = this.els().find((x) => x.objectId === v.objectId);
      if (e) e.description = v.description;
    }
  }
  fetch = async (url: string, init: FetchInit): Promise<Response> => {
    const m = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body ? new TextDecoder().decode(init.body as Uint8Array) : null;
    this.calls.push([m, url, body]);
    const ok = (o: unknown) => new Response(JSON.stringify(o));
    if (m === "GET" && url.startsWith(`${DRIVE}/files?q=`)) return ok({ files: this.folders.map((id) => ({ id })) });
    if (m === "POST" && url === `${DRIVE}/files?supportsAllDrives=true&fields=id`) { this.folders.push("themes"); return ok({ id: "themes" }); }
    if (m === "POST" && url.startsWith(UPLOAD)) return ok({ id: this.newId });
    if (m === "POST" && url.includes("/copy?")) return ok({ id: this.newId });
    if (m === "GET" && url.includes("/comments?")) return ok({ comments: [] });
    if (m === "GET" && url.includes("/revisions?")) return ok({ revisions: [{ id: "rev" }] });
    if (m === "GET" && url.includes("fields=properties")) return ok({ properties: { "adf.old": "1", other: "x" } });
    if (m === "GET" && url.includes("fields=appProperties")) return ok({ appProperties: {} }); // apply が前に組んだ custom components を読む
    if (m === "PATCH" && url.startsWith(`${DRIVE}/files/`)) return ok({ id: "x" });
    if (m === "GET" && url.includes("fields=pageSize")) return ok({ pageSize: this.pageSize });
    if (m === "POST" && url.endsWith(":batchUpdate")) {
      this.sent.push(body.requests);
      for (const r of body.requests) this.apply(r);
      this.pres.revisionId = `r${this.sent.length}`;
      return ok({ writeControl: { requiredRevisionId: this.pres.revisionId } });
    }
    if (m === "GET" && url.startsWith(SLIDES)) return ok(this.pres);
    throw new Error(`知らない呼び出し: ${m} ${url}`);
  };
  reqs = (k: string) => this.sent.flat().filter((r) => k in r);
}

describe("createDeck", () => {
  const ws = mkdtempSync(join(tmpdir(), "create_"));
  const file = join(ws, "acme.css"), page = join(ws, "deck.json");
  const acme = { apiVersion: "slides/v1", kind: "theme", description: "acme の色", colors: { INVERSE: "1B3139" } };
  writeFileSync(file, cssFixture(acme));
  writeFileSync(join(ws, "cover.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "cover", kicker: "社内", title: "表紙" }));
  writeFileSync(join(ws, "body.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "本文", body: [] }));
  writeFileSync(page, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "見本", theme_name: "acme", pages: ["cover.json", "body.json"] }));
  afterAll(() => rmSync(ws, { recursive: true, force: true }));
  const run = async (g: FakeGoogle, err: (line: string) => void = () => {}) => {
    const l = await loadDeck(page, { copyright: "© Example", themeDirs: [dirname(file)], run: "r0" });
    const client = new GoogleClient({ token: "t", fetch: g.fetch, err });
    return createDeck("https://drive.google.com/drive/folders/ROOT", "20260101_見本", l, { client });
  };

  test("白紙の pptx を変換して上げ、要らないものを消して、テーマの配色・目印・ページ番号の枠にしてから組む", async () => {
    const g = new FakeGoogle();
    const r = await run(g);
    expect(r.presentationId).toBe("newpid");
    const up = g.calls.find(([m, u]) => m === "POST" && u.startsWith(UPLOAD))!;
    expect(up[2]).toContain(`"mimeType":"${GSLIDES}"`);
    expect(up[2]).toContain('"parents":["ROOT"]');
    expect(up[2]).toContain('"name":"20260101_見本"');
    expect(g.calls.some(([, u]) => u.includes("/copy?"))).toBe(false);
    // strip: 残すマスターのページの直後に 1 枚足し、元のページ・ほかのマスターとレイアウト・プレースホルダーでないものを消す
    expect(g.sent[0]![0]).toEqual({ createSlide: { objectId: "keep_slide", slideLayoutReference: { layoutId: "lb" }, insertionIndex: 1 } });
    expect(g.sent[1]!.map((x) => x.deleteObject.objectId)).toEqual(["lc", "lx", "m2", "m1_logo", "lb_bg"]);
    expect(g.els().find((e) => e.objectId === "m1_n")!.description.match(THEME_MARK)[1]).toBe("acme");
    expect(g.reqs("updatePageElementTransform").map((x) => x.updatePageElementTransform.objectId)).toEqual(["m1_n", "lb_n"]);
    const made = g.reqs("createSlide").slice(1);
    expect(made.length).toBe(2);
    expect(made.every((x) => x.createSlide.slideLayoutReference.layoutId === "lb")).toBe(true); // 表紙も Blank に組む
    expect(g.pres.slides.map((s: Dict) => s.objectId)).not.toContain("keep_slide");
    expect(g.calls.some(([m, , b]) => m === "PATCH" && b?.trashed)).toBe(false);
  });

  test("公開の入口の loadDeck の戻りを作成にも使い、同じカスタム配色をマスターに書く", async () => {
    const raw = { ...acme, colors: { INVERSE: "112233" } };
    const l = await loadDeck({ type: "cover", kicker: "社内", title: "表紙" }, {
      copyright: "© Example", themeName: "acme", themeDirs: ["/w"], files: { "/w/acme.css": cssFixture(raw) }, run: "r0",
    });
    const g = new FakeGoogle();
    const client = new GoogleClient({ token: "t", fetch: g.fetch, err: () => {}, sleep: async () => {} });
    await createDeck("ROOT", "20260101_見本", l, { client });
    const schemes = g.reqs("updatePageProperties").map((r) => r.updatePageProperties).filter((r) => r.objectId === "m1");
    const inverse = schemes.flatMap((r) => r.pageProperties.colorScheme?.colors ?? []).find((c) => c.type === "DARK1")!.color;
    expect([inverse.red, inverse.green, inverse.blue].map((v) => Math.round(v * 255))).toEqual([0x11, 0x22, 0x33]);
  });

  test("ゴミ箱への移動に失敗しても、元の組めない理由と残ったデッキの ID を伝える", async () => {
    const g = new FakeGoogle();
    g.slideNumbers = false;
    const fetch = g.fetch, errors: string[] = [];
    g.fetch = async (url, init) => init.method === "PATCH" ? new Response('{"error":{"message":"trash denied"}}', { status: 403 }) : fetch(url, init);
    const e = await thrown(() => run(g, (line) => { errors.push(line); }));
    expect(e.message).toContain("has no page number placeholder");
    expect(errors.join()).toContain("newpid");
    expect(errors.join()).toContain("trash denied");
    expect(errors.join()).toContain("Remove it manually in Drive");
  });

  test("ページ番号の枠は footer.pageNumber に置く", async () => {
    writeFileSync(file, cssFixture({ ...acme, footer: { pageNumber: { x: 11.5, y: 7.0, w: 1.2 } } }));
    try {
      const g = new FakeGoogle();
      await run(g);
      const num = g.reqs("updatePageElementTransform").find((x) => x.updatePageElementTransform.objectId === "m1_n")!.updatePageElementTransform.transform;
      expect([num.translateX, num.translateY, num.scaleX]).toEqual([Math.round(11.5 * EMU), Math.round(7.1 * EMU), 1.2]);
    } finally {
      writeFileSync(file, cssFixture(acme));
    }
  });

  test("止まったら作ったデッキをゴミ箱に移す（スライド番号がオフ）", async () => {
    const g = new FakeGoogle();
    g.slideNumbers = false;
    const e = await thrown(() => run(g));
    expect(e.message).toContain("has no page number placeholder");
    expect(g.calls.filter(([m]) => m === "PATCH").map((c) => [c[1], c[2]])).toEqual([[`${DRIVE}/files/newpid?supportsAllDrives=true`, { trashed: true }]]);
  });
});

for (const source of ["path", "inline", "directory"] as const) test(`CLI の ${source} テーマは new 後の plan・apply でも同じ定義を使う`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-theme-google-")), file = join(dir, "deck.json"), themeFile = join(dir, "acme.css");
  const body = { colors: { INVERSE: "112233" }, cornerRadius: 0.2 };
  let remote: Remote | undefined;
  const write = () => {
    writeFileSync(themeFile, cssFixture({ apiVersion: "slides/v1", kind: "theme", ...body }));
    writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "テーマ", ...(source === "inline" ? { theme: cssFixture(body) } : source === "path" ? { theme_file: "./acme.css" } : { theme_name: "acme" }), pages: ["p.json"], remote }));
  };
  writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "本文" }));
  const g = new FakeGoogle(), client = new GoogleClient({ token: "t", fetch: g.fetch, err: () => {}, sleep: async () => {} });
  const print = console.log;
  const cli = async (...argv: string[]) => {
    const logs: string[] = [];
    console.log = (s) => { logs.push(s); };
    try { await main([...argv, "--copyright", "© Example", ...(source === "directory" ? ["--theme-dir", dir] : [])], client); }
    finally { console.log = print; }
    return JSON.parse(logs.join("\n"));
  };
  try {
    write();
    expect((await cli("new", "ROOT", "20261208_theme", file)).presentationId).toBe("newpid");
    remote = { google: { fileId: "newpid" } };
    expect(JSON.parse(readFileSync(file, "utf8")).remote).toEqual(remote); // new が書き戻す
    expect((await cli("plan", file)).theme).toEqual([]);
    body.colors.INVERSE = "223344";
    body.cornerRadius = 0.3;
    write();
    expect((await cli("plan", file)).theme).toEqual(expect.arrayContaining(["INVERSE", "cornerRadius"]));
    await cli("apply", file);
    expect(themeFrom(g.pres)).toMatchObject({ INVERSE: "223344", cornerRadius: 0.3 });
    expect(g.els().filter((e) => e.description?.includes("kumu theme=")).every((e) => e.description.includes(`kumu theme=${source === "inline" ? "inline" : "acme"} `))).toBe(true);
    expect((await cli("plan", file)).theme).toEqual([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const next of ["white", "inline"] as const) test(`CLI の apply は同じ URL の navy を ${next} に切り替え、同じ配色でも目印を更新する`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-theme-switch-")), file = join(dir, "deck.json");
  let remote: Remote | undefined;
  const write = (theme: unknown) => writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "テーマ", ...(typeof theme === "string" ? { theme_name: theme } : { theme: cssFixture(theme as object) }), pages: ["p.json"], remote }));
  writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "本文" }));
  const g = new FakeGoogle(), client = new GoogleClient({ token: "t", fetch: g.fetch, err: () => {}, sleep: async () => {} });
  const print = console.log;
  const cli = async (...argv: string[]) => {
    const logs: string[] = [];
    console.log = (s) => { logs.push(s); };
    try { await main([...argv, "--copyright", "© Example"], client); } finally { console.log = print; }
    return JSON.parse(logs.join("\n"));
  };
  try {
    write("navy");
    await cli("new", "ROOT", "20261208_switch", file);
    remote = { google: { fileId: "newpid" } };
    const raw = JSON.parse(readFileSync(join(BUILTIN_THEMES, "navy.json"), "utf8"));
    const { apiVersion: _, kind: __, ...inline } = raw;
    write(next === "inline" ? inline : next);
    const plan = await cli("plan", file);
    expect(plan.theme).toContain("theme");
    if (next === "inline") expect(plan.theme).toEqual(["theme"]);
    await cli("apply", file);
    expect(g.els().filter((e) => e.description?.includes("kumu theme=")).every((e) => e.description.includes(`kumu theme=${next} `))).toBe(true);
    expect((await cli("plan", file)).theme).toEqual([]);
    expect(g.calls.filter(([m, u]) => m === "POST" && u.startsWith(UPLOAD))).toHaveLength(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("new・apply は一番外のデッキの説明と管理情報を Drive に書き、説明の変更だけではページを作り直さない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-drive-")), file = join(dir, "deck.json");
  const deck = { apiVersion: "slides/v1", kind: "deck", name: "資料", pages: ["sub.json"] };
  const g = new FakeGoogle(), client = new GoogleClient({ token: "t", fetch: g.fetch, err: () => {} });
  const patches = () => g.calls.filter(([m]) => m === "PATCH").map(([, , body]) => body);
  const print = console.log;
  const cli = async (...args: string[]) => {
    let output = "";
    console.log = (s) => { output += s; };
    try { await main([...args, file, "--copyright", "© Example"], client); } finally { console.log = print; }
    return JSON.parse(output);
  };
  try {
    writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "本文" }));
    writeFileSync(join(dir, "sub.json"), JSON.stringify({ ...deck, description: "内側", pages: ["p.json"] }));
    const create = () => cli("new", "ROOT", "20261213_説明");
    writeFileSync(file, JSON.stringify({ ...deck, description: 1 }));
    await expect(create()).rejects.toThrow(".description");
    writeFileSync(file, JSON.stringify({ ...deck, description: null, remote: { google: { fileId: "pid" } } }));
    for (const cmd of ["plan", "apply"]) await expect(cli(cmd)).rejects.toThrow(".description");
    expect(g.calls).toEqual([]);
    const description = "資料の概要\n第 2 版";
    writeFileSync(file, JSON.stringify({ ...deck, description }));
    await create();
    const metadata = { properties: { kumu_api_version: "slides/v1", kumu_revision: "rev" } };
    expect(patches()).toEqual([
      { appProperties: { kumu_slide_revision: "rev", kumu_slide_composer: "default" } },
      { ...metadata, description },
    ]);
    const published = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...published, description: "" }));
    expect(await cli("plan")).toMatchObject({ description: "", rebuild: [] });
    expect(patches()).toHaveLength(2);
    expect((await cli("apply")).rebuilt).toEqual([]);
    expect(patches().at(-1)).toEqual({ ...metadata, description: "" });
    writeFileSync(file, JSON.stringify({ ...published, description: undefined }));
    await cli("apply");
    expect(patches().at(-1)).toEqual(metadata);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("内側の不正なテーマは、デッキを選ぶ部分 plan・apply でも警告だけにする", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-inner-theme-")), file = join(dir, "deck.json"), inner = join(dir, "sub.json"), page = join(dir, "p.json");
  const write = (path: string, value: object) => writeFileSync(path, JSON.stringify(value));
  write(file, { apiVersion: "slides/v1", kind: "deck", name: "外側", theme_name: "navy", pages: ["sub.json"] });
  write(inner, { apiVersion: "slides/v1", kind: "deck", name: "内側", theme: { font: 3 }, pages: ["p.json"] });
  const g = new FakeGoogle(), client = new GoogleClient({ token: "t", fetch: g.fetch, err: () => {}, sleep: async () => {} });
  const print = console.log;
  const cli = async (...argv: string[]) => {
    const logs: string[] = [];
    console.log = (s) => { logs.push(s); };
    try { await main([...argv, ...(argv[0] === "pages" ? [] : ["--copyright", "© Example"])], client); } finally { console.log = print; }
    return JSON.parse(logs.join("\n"));
  };
  try {
    write(page, { apiVersion: "slides/v1", kind: "page", title: "元の本文" });
    await cli("new", "ROOT", "20261208_nested", file);
    expect(await cli("pages", file)).toMatchObject([{ page: 1, title: "元の本文" }]);
    for (const selected of [["--pages", "1"], []]) {
      write(page, { apiVersion: "slides/v1", kind: "page", title: selected.join(" ") || "全部" });
      expect((await cli("plan", file, ...selected)).rebuild).toHaveLength(1);
      expect((await cli("apply", file, ...selected)).rebuilt).toEqual([1]);
      expect((await cli("plan", file, ...selected)).rebuild).toEqual([]);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("同じ配色で navy から inline へ替えても目印を更新する差分になる", () => {
  const navy = resolveDeckTheme({ theme_name: "navy" }).table;
  expect(themeDiff("inline", navy, themePages("navy", navy))).toEqual(["theme"]);
});
