// template のテスト。期待値は fixtures/template/ と fixtures/slides/specimen（KUMU_WRITE_FIXTURES=1 で書き直す）。Google は呼ばない（fetch を差し替える）。
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COPYRIGHT_PT, RULE, TEXT, WHITE } from "@od/core/brand";
import { contrast, lum } from "@od/core/color";
import { OdError } from "@od/core/errors";
import { state as text } from "@od/core/text";
import { BG, BLANK, DECOR, NAVY_BLOCK, PANEL, RED, RED_SOFT, RED_TEXT, STAGE_TEXT, EMU, FIXED as FIXED_DEFAULT, CARD, HEAD, NAMED, NAVY, ON_RED, RED_ON_NAVY, SLOTS, SUB, SUB_ON_NAVY, X } from "../src/consts.ts";
import { type FetchInit, net } from "../src/google/net.ts";
import { DRIVE, GSLIDES, SLIDES, UPLOAD } from "../src/google/request.ts";
import { setToken } from "../src/google/auth.ts";
import { matchFx, WRITE, writeFx } from "./fixtures.ts";
import {
  BLANK_PPTX, DIVIDER, PAIRS, alias, alignDecor, audit, bgTone, check, decor, fix, measured, pageOk, palette, pick, shift, specimen, styles, template, textW, theme,
  themePairs, tone,
} from "../src/template.ts";
import { THEME_MARK, deckParts, readTheme, state, themeDiff, themeFrom, themeNames, themePages, themeReqs, useBrand, useLayouts, type Dict } from "../src/theme.ts";
import { BUILTIN_THEMES } from "../src/assets.ts";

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
const builtin = ["blue", "navy", "white"].map((n) => readTheme(join(BUILTIN_THEMES, `${n}.json`)));
const realNet = { ...net };

beforeEach(() => {
  useBrand("© Example", "Example");
  state.variants = {};
  Object.assign(net, realNet, { err: () => {} });
});

// ---- 部品ごとの確かめ ----
describe("selftest", () => {
  test("見本: 7 枚、手元の画像なし、全ページにノート", async () => {
    for (const name of themeNames()) {
      const d = await specimen(name, theme(name));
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

  const visual = readTheme(join(BUILTIN_THEMES, "navy.json"));
  const company = { description: "company", NAVY: "1B3139", BG: "FFFFFF", RED_ON_NAVY: "FF5F46", PANEL: "EEEDE9", NAVY_BLOCK: "1B5162", GA: "00A972",
    RED_TEXT: "D61400", PREVIEW: "FFAB00", SUB: "506F7A", OSS: "4359FF", RED: "FF3621" };

  test("theme_pairs・fix・shift", () => {
    const light = { ...visual, section: [{ layout: "a" }, { layout: "b", tone: "light" }] };
    expect(themePairs(light).map((p) => p[3]).slice(-2)).toEqual(["濃紺の地の扉の章番号", "白の地の扉の章番号"]);
    expect(themePairs(light)).not.toContainEqual(DIVIDER.accent);
    let [F, out] = fix({ ...palette(light), [DECOR]: "3E5159" }, themePairs(light)); // 白の地の扉もあれば、直す案は両方の地に届く
    expect([NAVY, BG].every((g) => contrast(F[DECOR]!, F[g]!) >= 3)).toBe(true);
    expect(F[NAVY]).toBe(palette(light)[NAVY]);
    [, out] = fix({ ...palette(light), [NAVY]: "8A3A3A" }, [...PAIRS, DIVIDER.accent!]); // 赤の地の章番号のためには主色と強調の色を動かさない
    expect(out.map((o) => o[0])).not.toContain("赤の地の扉の章番号");
    [F, out] = fix({ ...palette(company), [SUB]: "618794" });
    expect(new Set(out.map((o) => o[1]))).toEqual(new Set([SUB]));
    expect(F[SUB]).toBe("506F7A");
    expect(contrast(shift("FFFFFF", "FFFFFF", 4.5), "FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(shift("4A5A70", "5A6E8C", 4.5), "5A6E8C")).toBeGreaterThanOrEqual(4.5);
    [F, out] = fix({ ...palette(visual), [NAVY]: "1F6FB2", [RED_ON_NAVY]: "B22222" });
    expect(contrast(F[RED_ON_NAVY]!, F[NAVY]!)).toBeGreaterThanOrEqual(4.5);
    expect(lum(F[RED_ON_NAVY]!)).toBeGreaterThan(lum("B22222"));
    expect(new Set(out.map((o) => o[1])).size).toBe(out.length);
    [F, out] = fix({ ...palette(visual), [DECOR]: "3E5159" }); // 章番号が届かなければ、NAVY でなく DECOR を明るくする
    expect(out.map((o) => o[1])).toEqual([DECOR]);
    expect(F[NAVY]).toBe(palette(visual)[NAVY]);
    expect(contrast(F[DECOR]!, F[NAVY]!)).toBeGreaterThanOrEqual(3);
    [F, out] = fix({ ...palette(visual), [TEXT]: "8A8A8A" }); // 固定の色でも測る。直すのは役割の枠（地）
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((o) => (SLOTS as readonly string[]).includes(o[1]) || o[1] === DECOR)).toBe(true);
    expect(F[TEXT]).toBe("8A8A8A");
    expect(contrast("8A8A8A", F[BG]!)).toBeGreaterThanOrEqual(4.5);
    expect(palette(visual)[TEXT]).toBe(TEXT);
    expect(new Set(Object.keys(palette(visual)))).toEqual(new Set([...SLOTS, ...Object.values(FIXED_DEFAULT)]));
    const T = palette(visual); // 書いていない NAMED は既定の色で測る
    expect([HEAD, CARD, SUB_ON_NAVY, ON_RED].map((c) => tone(T, c))).toEqual([T[NAVY], WHITE, RULE, WHITE]);
    expect(alias(T, HEAD)).toBe(NAVY);
    [F, out] = fix({ ...T, [NAVY]: "6A7F87" });
    const slots = new Set(out.map((o) => o[1]));
    expect(slots.has(NAVY)).toBe(true);
    expect(Object.keys(NAMED).some((k) => slots.has(k))).toBe(false);
    const dark = { ...T, [BG]: "000000", [NAVY]: "1A1A1A", [PANEL]: "1A1A1A", [NAVY_BLOCK]: "2E3033", [SUB]: "A8A8AF", [RED]: "FF6308", [RED_TEXT]: "FF6308", [RED_ON_NAVY]: "FF6308",
      [TEXT]: "D8D8E1", [RULE]: "2E3033", [RED_SOFT]: "3A1D0A", [STAGE_TEXT]: "000000", HEAD: "F0F0FA", CARD: "0A0A0A", SUB_ON_NAVY: "C0C0C8", ON_RED: "000000" };
    expect(fix(dark)[1]).toEqual([]);
    [F, out] = fix({ ...dark, ON_RED: "FFFFFF" }); // 書いた ON_RED が届かなければ、RED でなく ON_RED を直す
    expect(out.map((o) => o[1])).toEqual([ON_RED]);
    expect(contrast(F[ON_RED]!, "FF6308")).toBeGreaterThanOrEqual(3);
  });

  const sn = { shape: { placeholder: { type: "SLIDE_NUMBER" } } };
  const master = { objectId: "m", pageElements: [{ objectId: "n", size: { width: { magnitude: EMU }, height: { magnitude: EMU } }, ...sn }] };
  const lay = (i: string, m: string, ...els: Dict[]): Dict => ({ objectId: i, layoutProperties: { masterObjectId: m, displayName: i, name: "" }, pageElements: els });
  const layN = (i: string, m: string, name: string, ...els: Dict[]): Dict => ({ ...lay(i, m, ...els), layoutProperties: { masterObjectId: m, displayName: i, name } });
  const box = (x: number, y: number, w: number, h: number, k: Dict = {}): Dict => ({ objectId: `e${x}${y}`, transform: { translateX: x * EMU, translateY: y * EMU, scaleX: 1, scaleY: 1 },
    size: { width: { magnitude: w * EMU }, height: { magnitude: h * EMU } }, ...k });

  test("styles の目印（THEME_MARK）", () => {
    const alt = styles("visual", visual, master, { pageElements: [] }).filter((r) => "updatePageElementAltText" in r).map((r) => r.updatePageElementAltText);
    const m = alt[0].description.match(THEME_MARK);
    expect(alt.length).toBe(1);
    expect(alt[0].objectId).toBe("n");
    expect(m[1]).toBe("visual");
    expect(JSON.parse(m[2])).toEqual({ description: visual.description });
  });

  const p = { masters: [{ objectId: "a" }, { objectId: "b" }], slides: [{ slideProperties: { masterObjectId: "b" } }],
    layouts: [lay("a1", "a", sn), lay(BLANK, "b", sn, { shape: { placeholder: { type: "TITLE" } } }), lay("b1", "b", sn), layN("b2", "b", "BLANK", sn)] };

  test("pick", async () => {
    expect(pick(p).slice(0, 2).map((x) => (x as Dict).objectId)).toEqual(["b", "b2"]);
    expect(pick(p, { cover: "b2" }).slice(1)).toEqual([p.layouts[2], { cover: [p.layouts[3]] }]); // 表紙に残すレイアウトは Blank に選ばない
    let e = await thrown(() => pick({ ...p, layouts: [...p.layouts, lay("c0", "b", { shape: { placeholder: { type: "TITLE" } } })] }, { cover: "c0" }));
    expect(e).toBeInstanceOf(OdError);
    expect(e.message).toContain("c0");
    expect(e.message).toContain("ページ番号の枠がない");
    const marked = lay("c1", "b", { ...sn, description: "ai-deck-factory layout=cover:1 tone=dark" });
    for (const [names, want] of [[{ cover: 1 }, "文字列"], [{ cover: "b2", section: ["b2"] }, "両方"], [{}, "c1"]] as const) {
      e = await thrown(() => pick({ ...p, layouts: [...p.layouts, marked] }, names as Dict));
      expect(e).toBeInstanceOf(OdError);
      expect(e.message).toContain(want);
    }
    expect(pick({ ...p, layouts: [...p.layouts, marked] }, { cover: ["c1"] })[2]).toEqual({ cover: [marked] }); // 合わせ直しは通る
  });

  const copy = box(0.8, 7.0, 4, 0.2, { shape: { text: { textElements: [{ textRun: { content: "© 2026" } }] } } });
  const head = { ...box(0.83, 1.3, 6.75, 2.6), objectId: "t", shape: { placeholder: { type: "CENTERED_TITLE" } } };
  const bg = (c: Dict) => ({ pageProperties: { pageBackgroundFill: { solidFill: { color: c } } } });
  const cov = { ...lay("c", "b", { ...sn, ...box(12, 7, 1, 0.3) }, head, box(0, 0, 13.33, 7.5), box(10.6, 3.15, 1.9, 1.7), copy), ...bg({ themeColor: "DARK2" }) };
  const white = { objectId: "m", ...bg({ rgbColor: { red: 1, green: 1, blue: 1 } }) };

  test("decor・text_w・bg_tone・measured・styles の表紙の目印", () => {
    expect(decor(cov)).not.toContainEqual(copy);
    expect(decor(cov)).not.toContainEqual(head);
    expect(decor(cov).length).toBe(2);
    expect(textW(cov)).toBe(7.08); // 元のタイトルの枠の右端まで
    expect(textW(lay("c3", "b", { description: "ai-deck-factory layout=cover:1 w=7.08 tone=dark" }))).toBe(7.08); // 合わせ直しは前の目印の幅
    expect([cov, lay("w", "b"), { ...lay("n", "b"), ...bg({ themeColor: "DARK1" }) }].map((x) => bgTone(company, white, x))).toEqual(["accent", "light", "dark"]);
    const navyRect = box(0, 0, 13.33, 7.5, { shape: { shapeProperties: { shapeBackgroundFill: { solidFill: { color: { themeColor: "DARK1" } } } } } });
    expect(bgTone(company, white, lay("r", "b", navyRect))).toBe("dark"); // 地を全面の四角で描いたレイアウトは、四角の色で見る
    expect(bgTone(company, white, { ...lay("r2", "b", navyRect, box(0, 0, 13.33, 7.5, { shape: { shapeProperties: { shapeBackgroundFill: {
      solidFill: { color: { rgbColor: { red: 1, green: 1, blue: 1 } } } } } } })), ...bg({ themeColor: "DARK1" }) })).toBe("light"); // 上の四角が先
    const ext = { cover: [lay("w", "b", { ...sn, ...box(12.1, 7, 1, 0.3) }), cov] };
    const mc = measured({ ...company, cover: [{ layout: "w" }, { layout: "c" }] }, { ...master, ...white }, ext);
    expect(mc.cover).toEqual([{ layout: "w", tone: "light" }, { layout: "c", w: 7.08, tone: "accent" }]);
    const alt = styles("company", mc, { ...master, ...white }, { pageElements: [] }, ext).filter((r) => "updatePageElementAltText" in r).map((r) => r.updatePageElementAltText.description);
    expect(alt[0].match(THEME_MARK)[1]).toBe("company");
    expect(alt.slice(1)).toEqual(["ai-deck-factory layout=cover:1 tone=light", "ai-deck-factory layout=cover:2 w=7.08 tone=accent"]);
  });

  test("align_decor と、ページ番号の文字の大きさ", () => {
    const logo = box(0.83, 0.67, 2.8, 0.44), shapes = box(10.6, 3.15, 1.9, 1.7), band = box(0.83, 5.2, 12.5, 2.3);
    const moved = alignDecor(lay("c2", "b", head, logo, shapes, band)); // 元のタイトルと左端がそろうロゴだけを寄せる（右端まで届く帯は寄せない）
    const t0: Dict = { ...head, ...box(0, 1.3, 6, 2.6), objectId: "t0" };
    delete t0.transform.translateX; // API は 0 の translateX を省く
    expect(alignDecor(lay("c4", "b", t0, box(0, 0, 13.33, 7.5)))).toEqual([]);
    expect(moved.map((r) => r.updatePageElementTransform.objectId)).toEqual([logo.objectId]);
    expect(moved[0]!.updatePageElementTransform.transform.translateX).toBe(Math.round((X - 0.83) * EMU));
    const num = { ...sn, objectId: "n", size: { width: { magnitude: EMU }, height: { magnitude: EMU } } };
    const st = styles("visual", visual, { objectId: "b" }, { pageElements: [num] }).map((r) => r.updateTextStyle?.style).filter((s) => s && "fontSize" in s);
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

  test("page_ok", () => {
    expect(pageOk({ width: { magnitude: 12192000 }, height: { magnitude: 6858000 } })).toBe(true);
    expect(pageOk({ width: { magnitude: 9144000 }, height: { magnitude: 5143500 } })).toBe(false);
  });

  test("知らないテーマは止める", async () => {
    expect((await thrown(() => theme("nope"))).message).toBe("テーマ nope のファイルがない（ある: blue, navy, white）。ワークスペースの themes/slides/nope.json に書く（../template.md）");
  });
});

// ---- 期待値と比べる（fixtures/template と fixtures/slides/specimen） ----
describe("期待値と同じ", () => {
  const spec = fx("specimen.json");
  for (const name of ["blue", "navy", "white", "navy+variants"])
    test(`specimen ${name}`, async () => {
      const c = spec[name];
      text.phrases.clear(); // 文節は @od/core/budoux で分ける
      let d;
      if (c.theme) {
        useLayouts(themePages("navy", c.theme));
        d = await specimen("navy", c.theme, c.origin, { run: "r0", today: "2026-01-01" });
      } else d = await specimen(name, theme(name), [], { run: "r0", today: "2026-01-01" });
      matchFx(`slides/specimen/${name}.json`, { reqs: d.reqs, notes: d.notes, slides: d.slides, images: d.images, warnings: d.warnings });
    });

  const masters = fx("masters.json");
  for (const [name, cs] of Object.entries(masters) as [string, Dict][])
    test(`theme_reqs・theme_diff・deck_parts ${name}`, () => {
      for (const [k, c] of Object.entries(cs) as [string, Dict][]) {
        const parts = deckParts(c.p);
        expect([parts[0].objectId, parts[1]?.objectId ?? null, Object.fromEntries(Object.entries(parts[2]).map(([kk, v]) => [kk, v.map((l) => l.objectId)]))]).toEqual(c.parts);
        expect(plain(themeReqs(name, c.t, ...parts))).toEqual(c.reqs);
        let got: Dict;
        try {
          got = { value: themeDiff(name, c.t, c.p) };
        } catch (e) {
          expect(e).toBeInstanceOf(OdError);
          got = { error: (e as Error).message };
        }
        if (WRITE) c.diff = got;
        expect([k, got]).toEqual([k, c.diff]);
      }
      if (WRITE) writeFx("template/masters.json", masters);
    });

  test("styles・measured", () => {
    for (const c of fx("styles.json")) {
      expect(measured(c.t, c.master, c.extras)).toEqual(c.measured);
      expect(plain(styles(c.name, c.t, c.master, c.blank, c.extras))).toEqual(c.out);
    }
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

  test("audit", async () => {
    const a = fx("audit.json");
    setToken("t");
    const urls: string[] = [];
    net.fetch = async (url: string) => { urls.push(url); return new Response(JSON.stringify(a.p)); };
    const out = await audit("https://docs.google.com/presentation/d/AUDIT/edit");
    if (WRITE) writeFx("template/audit.json", { ...a, out: out + "\n" });
    else expect(out).toBe(a.out.replace(/\n$/, ""));
    expect(urls).toEqual([`${SLIDES}/AUDIT`]);
  });
});

// ---- template（作る・合わせ直す）。Slides と Drive の代わり ----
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
      pageSize: PSIZE,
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
    if (m === "GET" && url.includes("/revisions?")) return ok({ revisions: [{ id: "rev" }] });
    if (m === "GET" && url.includes("fields=properties")) return ok({ properties: { "adf.old": "1", other: "x" } });
    if (m === "GET" && url.includes("fields=appProperties")) return ok({ appProperties: {} }); // build が前に組んだ custom components を読む
    if (m === "PATCH" && url.startsWith(`${DRIVE}/files/`)) return ok({ id: "x" });
    if (m === "GET" && url.includes("fields=pageSize")) return ok({ pageSize: this.pageSize });
    if (m === "POST" && url.endsWith(":batchUpdate")) {
      this.sent.push(body.requests);
      for (const r of body.requests) this.apply(r);
      return ok({});
    }
    if (m === "GET" && url.startsWith(SLIDES)) return ok(this.pres);
    throw new Error(`知らない呼び出し: ${m} ${url}`);
  };
  reqs = (k: string) => this.sent.flat().filter((r) => k in r);
}

describe("template", () => {
  const ws = mkdtempSync(join(tmpdir(), "tmpl_"));
  const themes = join(ws, "themes");
  const file = join(ws, "acme.json");
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "theme", description: "acme の色", colors: { INVERSE: "1B3139" }, cover: ["Title Slide"] }));
  afterAll(() => {
    rmSync(ws, { recursive: true, force: true });
    rmSync("/tmp/slides_newpid", { recursive: true, force: true });
    rmSync("/tmp/slides_tmplpid", { recursive: true, force: true });
  });
  const run = (g: FakeGoogle, o: Parameters<typeof template>[1]) => {
    setToken("t");
    net.fetch = g.fetch;
    return template("acme", { themeFiles: [file], wsThemes: themes, desk: "https://drive.google.com/drive/folders/ROOT", run: "r0", today: "2026-01-01", ...o });
  };

  test("白紙の pptx から作る: Themes を作り、変換して上げ、要らないものを消して組み、測った値を書く", async () => {
    const g = new FakeGoogle(), rec: (string | null)[] = [];
    const r = await run(g, { fromBase: true, record: (pid) => { rec.push(pid); } });
    expect(r.id).toBe("newpid");
    expect(rec).toEqual([null, "newpid"]);
    const up = g.calls.find(([m, u]) => m === "POST" && u.startsWith(UPLOAD))!;
    expect(up[2]).toContain(`"mimeType":"${GSLIDES}"`);
    expect(up[2]).toContain('"parents":["themes"]');
    expect(up[2]).toContain(`"name":"テンプレート（acme）"`);
    expect(g.calls.some(([m, u]) => m === "POST" && u.includes("/copy?"))).toBe(false);
    // strip: 残すマスターのページの直後に 1 枚足し、元のページ・ほかのマスターとレイアウト・置き物でないもの・2 つ目のページ番号の枠を消す
    expect(g.sent[0]![0]).toEqual({ createSlide: { objectId: "keep_slide", slideLayoutReference: { layoutId: "lb" }, insertionIndex: 1 } });
    const dels = g.sent[1]!.map((x) => x.deleteObject.objectId);
    expect(dels).toEqual(["lx", "m2", "m1_logo", "lb_bg", "lc_n2", "lc_t"]);
    expect(r.changed).toBe(true);
    expect(r.theme.cover).toEqual([{ layout: "Title Slide", w: 7.08, tone: "light" }]);
    expect(JSON.parse(readFileSync(join(themes, "acme.json"), "utf8")).cover).toEqual([{ layout: "Title Slide", w: 7.08, tone: "light" }]);
    expect(g.els().find((e) => e.objectId === "lc_n")!.description).toBe("ai-deck-factory layout=cover:1 w=7.08 tone=light");
    expect(g.reqs("updatePageElementTransform").map((x) => x.updatePageElementTransform.objectId)).toEqual(["lc_logo", "m1_n", "lb_n", "lc_n"]);
    // 見本のページを組んだ（表紙は表紙のレイアウト）。keep_slide は消えた
    const made = g.reqs("createSlide").slice(1);
    expect(made.length).toBe(7);
    expect(made[0]!.createSlide.slideLayoutReference.layoutId).toBe("lc");
    expect(made.slice(1).every((x) => x.createSlide.slideLayoutReference.layoutId === "lb")).toBe(true);
    expect(g.pres.slides.map((s: Dict) => s.objectId)).not.toContain("keep_slide");
    const pub = g.calls.filter(([m, u]) => m === "PATCH" && u.includes("fields=id") && !u.includes("revisions")).map((c) => c[2]).find((b) => "properties" in b);
    expect(pub).toEqual({ description: "acme の色", properties: { "adf.old": null, "adf.theme": "acme" } });
  });

  test("版面: パターンの pageLayout は測り直しても残り（measured・書き戻すテーマのファイル・目印）、ページ番号の枠は footer.pageNumber に置く", async () => {
    const t0 = JSON.parse(readFileSync(file, "utf8"));
    const lay = { ...t0, cover: [{ layout: "Title Slide", pageLayout: "cover-right" }], footer: { pageNumber: { x: 11.5, y: 7.0, w: 1.2 } },
      pageLayouts: { page: { title: { y: 0.3 } }, "cover-right": { extends: "cover", title: { x: 7.0, y: 2.3, w: 5.5 } } } };
    writeFileSync(file, JSON.stringify(lay));
    try {
      const g = new FakeGoogle();
      const r = await run(g, { fromBase: true });
      expect(r.theme.cover).toEqual([{ layout: "Title Slide", pageLayout: "cover-right", w: 7.08, tone: "light" }]);
      const back = JSON.parse(readFileSync(join(themes, "acme.json"), "utf8"));
      expect([back.cover, back.pageLayouts, back.footer]).toEqual([r.theme.cover, lay.pageLayouts, lay.footer]);
      expect(g.els().find((e) => e.objectId === "lc_n")!.description).toBe("ai-deck-factory layout=cover:1 w=7.08 tone=light pageLayout=cover-right");
      const tf = themeFrom({ masters: g.pres.masters, layouts: g.pres.layouts });
      expect([tf.cover[0].pageLayout, tf.pageLayouts, tf.footer]).toEqual(["cover-right", lay.pageLayouts, lay.footer]);
      const num = g.reqs("updatePageElementTransform").find((x) => x.updatePageElementTransform.objectId === "m1_n")!.updatePageElementTransform.transform;
      expect([num.translateX, num.translateY, num.scaleX]).toEqual([Math.round(11.5 * EMU), Math.round(7.1 * EMU), 1.2]);
    } finally {
      writeFileSync(file, JSON.stringify(t0));
    }
  });

  test("元のテンプレートから作る: ページの大きさを確かめて複製する。大きさが違えば何も作らない", async () => {
    let g = new FakeGoogle();
    g.folders.push("themes");
    await run(g, { fromBase: true, base: "https://docs.google.com/presentation/d/BASE1/edit" });
    expect(g.calls.find(([m, u]) => m === "POST" && u.includes("/copy?"))).toEqual(["POST", `${DRIVE}/files/BASE1/copy?supportsAllDrives=true&fields=id`,
      { name: "テンプレート（acme）", parents: ["themes"] }]);
    expect(g.calls.some(([m, u]) => m === "POST" && u === `${DRIVE}/files?supportsAllDrives=true&fields=id`)).toBe(false); // Themes はもうある
    g = new FakeGoogle();
    g.pageSize = { width: { magnitude: 9144000 }, height: { magnitude: 5143500 } };
    const e = await thrown(() => run(g, { fromBase: true, base: "https://docs.google.com/presentation/d/BASE1/edit" }));
    expect(e.message).toBe("元のテンプレートのページが 13.33 × 7.5 in でない。kumu template audit https://docs.google.com/presentation/d/BASE1/edit の指示どおりに直す");
    expect(g.calls.some(([m, u]) => u.includes("/copy?") || (m === "PATCH" && u.startsWith(DRIVE)))).toBe(false);
  });

  test("止まったら複製をゴミ箱に移す（スライド番号がオフ、record が残せない）", async () => {
    let g = new FakeGoogle();
    g.slideNumbers = false;
    let e = await thrown(() => run(g, { fromBase: true }));
    expect(e.message).toContain("ページ番号の枠ができない");
    expect(g.calls.filter(([m]) => m === "PATCH").map((c) => [c[1], c[2]])).toEqual([[`${DRIVE}/files/newpid?supportsAllDrives=true`, { trashed: true }]]);
    g = new FakeGoogle();
    e = await thrown(() => run(g, { fromBase: true, record: (pid) => { if (pid) throw new OdError("書けない"); } }));
    expect(e.message).toBe("書けない");
    expect(g.calls.at(-1)).toEqual(["PATCH", `${DRIVE}/files/newpid?supportsAllDrives=true`, { trashed: true }]);
    g = new FakeGoogle(); // 先に書けないと分かれば、何も作らない
    e = await thrown(() => run(g, { fromBase: true, record: () => { throw new OdError("書けない"); } }));
    expect(g.calls).toEqual([]);
  });

  test("合わせ直す: 消さずに配色と見本を組み直す。失敗してもゴミ箱に移さない", async () => {
    const g = new FakeGoogle();
    g.newId = "x";
    g.pres.layouts = g.pres.layouts.slice(0, 2);
    g.pres.layouts[1]!.pageElements = g.pres.layouts[1]!.pageElements.filter((e: Dict) => e.objectId !== "lc_n2");
    const r = await run(g, { pid: "tmplpid", wsThemes: null });
    expect(r.id).toBe("tmplpid");
    expect(g.reqs("deleteObject").map((x) => x.deleteObject.objectId).filter((o) => !o.startsWith("r0_"))).toEqual(["s1", "s2"]); // build が前のページを消すだけ
    expect(g.reqs("createSlide").some((x) => x.createSlide.objectId === "keep_slide")).toBe(false);
    expect(g.calls.some(([m, u]) => u.startsWith(UPLOAD) || u.includes("/copy?"))).toBe(false);
    expect((await thrown(() => run(g, {}))).message).toBe("合わせ直すテンプレートがない（--presentation <テンプレート> で渡す。なければ kumu template acme --from-base --folder <フォルダ> で作る）");
    const h = new FakeGoogle();
    h.pres.layouts = h.pres.layouts.filter((l: Dict) => l.objectId !== "lc"); // テーマの cover のレイアウトがない
    expect((await thrown(() => run(h, { pid: "tmplpid" }))).message).toContain("テーマの cover・section のレイアウト「Title Slide」がない");
    expect(h.calls.some(([m]) => m === "PATCH")).toBe(false);
  });
});
