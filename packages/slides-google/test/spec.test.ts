// spec（JSON のページを解く層）の解いた形・止める文・警告を、期待値（fixtures/slides/<テーマ>/resolved.json と fixtures/spec）と比べる。
// KUMU_WRITE_FIXTURES=1 bun test で、比べずに今の出力を書く（変えたら PR に理由を書く）。
import { afterAll, describe, expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FONT } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import type { Part, Parts } from "@kumu/core/text";
import { FIXED, NAMED, ROLE, VISUAL } from "@kumu/elements/palette";
import { barTicks, commaNum, decFixed, places } from "@kumu/slides-core/spec/chart-scale";
import { composePages, layoutDeck } from "@kumu/slides-core/spec/compose-deck";
import type { ResolvedPage, SpecDeck } from "@kumu/slides-core/spec/layout-page";
import { createSpecEnv } from "@kumu/slides-core/spec/element-layout";
import { createThemeContext } from "@kumu/slides-core/theme";
import { JsonError, parseJson } from "@kumu/core/json";
import { showValue } from "@kumu/core/schema";
import { layoutDefs } from "@kumu/elements/layouts";
import { specBrief, specSchema } from "@kumu/slides-core/spec/schema";
import { type Obj } from "@kumu/elements/spec/schema";
import { specMd, specPlain } from "@kumu/elements/spec/md";

const root = join(import.meta.dir, "../../..");
// 見本は API に渡す dict の NaN・Infinity も書く（JSON にない値なので、そのままの字で書いて読む）
const NON_FINITE: Record<string, number> = { "@NaN": NaN, "@Infinity": Infinity };
const fx = (...p: string[]): any =>
  JSON.parse(readFileSync(join(root, "fixtures", ...p), "utf8").replace(/: (NaN|Infinity)(?=[,\n\r}\]])/g, ': "@$1"'), (_, v) => NON_FINITE[v] ?? v);
const WRITE = !!process.env.KUMU_WRITE_FIXTURES;
const writeFx = (o: unknown, ...p: string[]): void => writeFileSync(join(root, "fixtures", ...p),
  JSON.stringify(o, (_, v) => (Number.isNaN(v) ? "@NaN" : v === Infinity ? "@Infinity" : v), 1).replace(/"@(NaN|Infinity)"/g, "$1") + "\n");
const ASSETS = join(root, "fixtures", "assets");

/** 記録する Deck。ID は本物と同じ形（r0_0001 …）で、card・code は箱の ID を anchor に残す。 */
class FakeDeck implements SpecDeck {
  textBounds = {};
  slides: string[] = [];
  pageBackgrounds: Record<string, string | null> = {};
  pageNames: Record<string, string> = {};
  anchor: string | null = null;
  resolved: ResolvedPage[] = [];
  readFiles: string[] = [];
  pageFiles: Record<string, string> = {};
  pageBases: Record<string, string> = {};
  warnings: string[] = [];
  calls: [string, string, Obj][] = [];
  layoutDefs = layoutDefs({});
  pageLayouts: Record<string, string> = {};
  n = 0;
  oid(): string {
    return `r0_${String(++this.n).padStart(4, "0")}`;
  }
  warn(msg: string): void {
    this.warnings.push(`[p${this.slides.length}] ${msg}`);
  }
  private newPage(kind: string, kw: Obj): string {
    const s = this.oid();
    this.slides.push(s);
    this.pageBackgrounds[s] = kw.bg ?? null;
    this.pageLayouts[s] = kw.pageLayout ?? "page";
    this.calls.push([kind, s, kw]);
    return s;
  }
  page = (kw: Obj) => this.newPage("page", kw);
  cover = (kw: Obj) => this.newPage("cover", kw);
  divider = (kw: Obj) => this.newPage("divider", kw);
  slide = (kw: Obj) => this.newPage("slide", kw);
  private el(call: string) {
    return (sid: string, kw: Obj): string => {
      this.calls.push([call, sid, kw]);
      const id = this.oid();
      this.anchor = call === "card" || call === "code" ? this.oid() : id;
      return id;
    };
  }
  mark = (): number => this.calls.length;
  groupSince = (): null => null;
  toBack = (): void => undefined;
  text = this.el("text");
  label = this.el("label");
  card = this.el("card");
  code = this.el("code");
  table = this.el("table");
  arrow = this.el("arrow");
  image = this.el("image");
  icon = this.el("icon");
  num = this.el("num");
  box = this.el("box");
  spotlight(sid: string, holes: number[][]): void {
    this.calls.push(["spotlight", sid, { holes }]);
  }
  band(sid: string, head: string, sub: string | null = null): number {
    this.calls.push(["band", sid, { head, sub }]);
    return 0;
  }
  source(sid: string, parts: Parts): Part[] {
    const ps: Part[] = typeof parts === "string" ? [parts] : [...parts];
    const first = typeof ps[0] === "string" ? ps[0] : ps[0]![0];
    if (!/^(出典|Sources?)[：:]/.test(first)) ps.unshift("出典: "); // gapi.source_head（日本語の資料）
    this.calls.push(["source", sid, { parts: ps }]);
    return ps;
  }
  note(sid: string, text: string): void {
    this.calls.push(["note", sid, { text }]);
  }
}

/** hex_of（use_theme・use_palette のあと）。テーマの colors から。 */
function themeHex(colors: Record<string, string>): (c: string) => string {
  const palette: Record<string, string> = { ...VISUAL, ...Object.fromEntries(Object.entries(ROLE).filter(([k]) => k in colors).map(([k, s]) => [s, colors[k]!])) };
  const fixedC = Object.fromEntries(Object.entries(FIXED).map(([k, v]) => [k, (colors[k] ?? v).toUpperCase()]));
  const swap: Record<string, string> = Object.fromEntries(Object.entries(FIXED).filter(([k, v]) => fixedC[k] !== v).map(([k, v]) => [v, fixedC[k]!]));
  const named: Record<string, string> = Object.fromEntries(Object.keys(NAMED).filter((k) => k in colors).map((k) => [k, colors[k]!.toUpperCase()]));
  return (c) => {
    c = c in named ? named[c]! : ((x) => swap[x.toUpperCase()] ?? x)(NAMED[c] ?? c);
    return palette[c] ?? c;
  };
}

const plain = (o: unknown): any => JSON.parse(JSON.stringify(o));
const asset = (p: string) => join(ASSETS, p);

describe("インライン強調", () => {
  test("強調と太字・サイズ・リンク・コード・改行を入れ子にする", () => {
    const emph = { bold: true, color: "INVERSE_ACCENT" };
    const md = (s: string) => specMd(s, "INVERSE_ACCENT");
    expect(md("a<mark>強調</mark>b")).toEqual(["a", ["強調", emph], "b"]);
    expect(md("**<mark>強調</mark>**")).toEqual([["強調", emph]]);
    expect(md("**太字と<mark>強調</mark>の混在**")).toEqual([["太字と", { bold: true }], ["強調", emph], ["の混在", { bold: true }]]);
    expect(md("<mark>**強調**</mark>")).toEqual([["強調", emph]]);
    expect(md("<mark>{32:48}</mark>")).toEqual([["48", { ...emph, size: 32 }]]);
    expect(md("{32:<mark>48</mark>}")).toEqual([["48", { ...emph, size: 32 }]]);
    expect(md("<mark>[a](https://a) [b](#p12)</mark>")).toEqual([
      ["a", { ...emph, link: "https://a" }], [" ", emph], ["b", { ...emph, link: { page: "p12" } }],
    ]);
    expect(md("<mark>a<br>b</mark>")).toEqual([["a\vb", emph]]);
    expect(md("<mark>`code`</mark>")).toEqual([["code", emph]]);
  });

  test("エスケープ・コードスパン・プレースホルダは文字のまま通す", () => {
    expect(specMd(String.raw`\<mark>literal\</mark> \> \*literal\*`)).toBe("<mark>literal</mark> > *literal*");
    for (const text of ["<mark>", "<b>x</b>", "<br/>"])
      expect(specMd("`" + text + "`")).toBe(text);
    const text = "<title> <label> <source> <data> <time> <output> <URL> <Drive のフォルダ> a < b <marking> <spanish>";
    expect(specMd(text)).toBe(text);
  });

  test("強調内のコードとエスケープの閉じタグを文字として読む", () => {
    const emph = { bold: true, color: "ACCENT3" };
    for (const text of ["</mark>", "<mark>", "<mark>x</mark>"])
      expect(specMd("<mark>タグは `" + text + "` です</mark>後")).toEqual([["タグは " + text + " です", emph], "後"]);
    expect(specMd(String.raw`<mark>literal \</mark> tail</mark>after`)).toEqual([["literal </mark> tail", emph], "after"]);
    expect(specMd(String.raw`<mark>literal \<mark> tail</mark>`)).toEqual([["literal <mark> tail", emph]]);
    expect(specMd(String.raw`<mark>slash \\</mark>after`)).toEqual([["slash \\", emph], "after"]);
    expect(specMd("<mark>tick ` and slash \\q</mark>")).toEqual([["tick ` and slash \\q", emph]]);
  });

  test("強調の外側の書式もコード・エスケープ・入れ子を途中で閉じない", () => {
    const emph = { bold: true, color: "ACCENT3" };
    expect(specMd("**<mark>Use `**` here</mark>**")).toEqual([["Use ** here", emph]]);
    expect(specMd(String.raw`**<mark>Use \*\* here</mark>**`)).toEqual([["Use ** here", emph]]);
    for (const text of ["{32:<mark>Use `}` here</mark>}", String.raw`{32:<mark>Use \} here</mark>}`])
      expect(specMd(text)).toEqual([["Use } here", { size: 32, ...emph }]]);
    expect(specMd("[<mark>Use `]` here</mark>](https://a)")).toEqual([["Use ] here", { ...emph, link: "https://a" }]]);
    expect(specMd("**<mark>**nested**</mark>**")).toEqual([["nested", emph]]);
    for (const text of ["**<mark>Use `**` here**", "{32:<mark>Use `}` here}", "<mark>**<mark>x</mark>**</mark>"])
      expect(() => specMd(text)).toThrow(KumuError);
  });

  test("壊れた強調・未対応タグを場所付きで止める", () => {
    const invalid = ["<mark>x", "x</mark>", "<mark></mark>", "<mark>a<mark>b</mark>c</mark>",
      '<mark class="a">x</mark>', "<mark>a\nb</mark>", "<MARK>x</MARK>", "<br/>", "<br />"];
    for (const tag of ["span", "b", "strong", "i", "em", "u", "s", "del", "ins", "font", "sup", "sub", "small", "big", "code", "kbd", "a", "p", "div"])
      invalid.push(`<${tag}>x`, `x</${tag}>`, `<${tag.toUpperCase()} class="a">x`);
    for (const tag of ["mark", "span"]) for (const attr of ["**text**", "`text`", "[text](https://a)", "{32:text}"])
      invalid.push(`<${tag} title="${attr}">example`, `**<${tag} title="${attr}">example**`);
    for (const text of invalid) {
      expect(() => specMd(text, undefined, "page.body[0].text")).toThrow(KumuError);
      expect(() => specMd(text, undefined, "page.body[0].text")).toThrow("page.body[0].text");
    }
    expect(() => specMd("<mark><b>x</b></mark>")).toThrow("Unsupported markup <b>");
  });

  test("記法を読まない欄は強調を拒み、コードとノートはそのまま保つ", () => {
    const compile = (page: Obj) => {
      const d = new FakeDeck();
      const env = createSpecEnv({ fs: nodeFs(), theme: createThemeContext({}), asset, hexOf: themeHex({}) });
      layoutDeck(d, composePages(page, env), env);
      return d;
    };
    for (const text of ["<mark>x</mark>", "</mark>"]) {
      const pages = [
        ...["title", "lead", "kicker", "takeaway"].map((k) => ({ title: "題", [k]: text })),
        { type: "cover", title: "題", kicker: "章", subtitle: text },
        ...["name", "role", "company"].map(k => ({ type: "cover", title: "題", speaker: { [k]: text } })),
        { type: "divider", num: "1", title: "題", subtitle: text },
        { type: "divider", num: text, title: "題" },
        { title: "題", kicker: { text, placement: "corner" } },
        { title: "題", kicker: { text: "章", num: text } },
        { title: "題", takeaway: { text } },
        { title: "題", takeaway: { text: "結論", subtitle: text } },
        { title: "題", body: [{ type: "card", title: text, text: "本文" }] },
        { title: "題", body: [{ type: "card", items: [{ title: text, text: "本文" }] }] },
        { title: "題", body: [{ type: "card", itemPitch: 0.5, items: [{ title: "項目", text }] }] },
        ...["num", "card"].map((type) => ({ title: "題", body: [{ type, num: text }] })),
        { title: "題", body: [{ type: "list", items: [{ num: text, text: "本文" }] }] },
        ...[
          { caption: text }, { unit: text }, { items: [{ name: text, value: 1 }] },
          { series: [text], items: [{ name: "項目", values: [1] }] },
          { threshold: { value: 1, label: text } },
          { lineChart: { values: [1], caption: text } }, { lineChart: { values: [1], unit: text } },
        ].map((bars) => ({ title: "題", body: [{ type: "bars", items: [{ name: "項目", value: 1 }], ...bars }] })),
        ...[
          { periods: [text], rows: [{ name: "項目" }] },
          { periods: ["期間"], rows: [{ name: text }] },
          { periods: ["期間"], rows: [{ name: "項目", note: text }] },
          { periods: ["期間"], rows: [{ name: "項目", marks: [{ at: 1, text }] }] },
        ].map((gantt) => ({ title: "題", body: [{ type: "gantt", ...gantt }] })),
        { title: "題", body: [{ type: "list", items: [{ title: text, text: "本文" }] }] },
        ...["value", "unit", "caption", "subtitle"].map((k) => ({ title: "題", body: [{ type: "stat", value: "48", [k]: text }] })),
        { title: "題", badges: [{ text }] },
      ];
      for (const page of pages) expect(() => compile(page)).toThrow(KumuError);
    }
    const text = "<mark>x</mark> <span>";
    const d = compile({ title: "題", speakerNotes: text, authorNotes: [text], body: [{ type: "code", code: text }] });
    expect(d.calls.find(([kind]) => kind === "note")?.[2].text).toBe(text);
    expect(specPlain(specMd("<mark>本文</mark>"))).toBe("本文");
  });
});

describe("samples", () => {
  for (const theme of ["navy", "white", "blue"]) {
    test(theme, () => {
      const hexOf = themeHex(JSON.parse(readFileSync(join(root, "packages/elements/themes", `${theme}.json`), "utf8")).colors);
      const specEnv = createSpecEnv({ fs: nodeFs(), theme: createThemeContext({}, { font: FONT }), asset, hexOf });
      const d = new FakeDeck();
      layoutDeck(d, composePages(join(root, "fixtures/samples/deck.json"), specEnv), specEnv);
      const got = JSON.parse(JSON.stringify(d.resolved).replaceAll(ASSETS, "<assets>"));
      if (WRITE) return writeFx(got, "slides", theme, "resolved.json");
      const want = fx("slides", theme, "resolved.json");
      expect(got.length).toBe(want.length);
      for (let i = 0; i < want.length; i++) expect(got[i]).toEqual(want[i]);
      expect(d.warnings).toEqual(fx("slides", theme, "meta.json").warnings);
      expect(d.slides.length).toBe(fx("slides", theme, "meta.json").slides.length);
    });
  }
});

test("schema", () => {
  if (WRITE) return writeFx(plain(specSchema()), "slides", "schema.json");
  expect(plain(specSchema())).toEqual(fx("slides", "schema.json"));
});

const misc = fx("spec", "misc.json"), cases = fx("spec", "cases.json");
afterAll(() => {
  if (!WRITE) return;
  writeFx(misc, "spec", "misc.json");
  writeFx(cases, "spec", "cases.json");
});

test("brief", () => {
  if (WRITE) misc.brief = specBrief();
  expect(specBrief()).toBe(misc.brief);
});

describe("cases", () => {
  const files: { json: Record<string, unknown>; raw: Record<string, string> } = fx("spec", "files.json");
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "odo_spec_")));
  for (const [name, o] of Object.entries(files.json)) {
    mkdirSync(dirname(join(tmp, name)), { recursive: true });
    writeFileSync(join(tmp, name), JSON.stringify(o));
  }
  for (const [name, t] of Object.entries(files.raw)) writeFileSync(join(tmp, name), t);
  const norm = (s: string): string => s.replaceAll(tmp, "<cwd>").replaceAll(ASSETS, "<assets>");
  for (const c of cases) {
    test(c.name, () => {
      const specEnv = createSpecEnv({ fs: nodeFs(), theme: createThemeContext({}, { font: FONT, segmentJa: () => null }), asset, hexOf: themeHex({}) });
      const d = new FakeDeck();
      const cwd = process.cwd();
      process.chdir(tmp);
      let error: string | null = null;
      try {
        layoutDeck(d, composePages(c.src, specEnv), specEnv);
      } catch (x) {
        if (!(x instanceof KumuError)) throw x;
        error = norm(x.message);
      } finally {
        process.chdir(cwd);
      }
      const got = { ok: error === null, error, warnings: d.warnings.map(norm),
        ...(error === null ? { resolved: JSON.parse(norm(JSON.stringify(d.resolved))), page_names: Object.keys(d.pageNames).sort() } : {}) };
      if (WRITE) {
        for (const k of ["ok", "error", "warnings", "resolved", "hits", "page_names"]) delete c[k];
        Object.assign(c, got);
      }
      expect(got).toEqual(Object.fromEntries(Object.keys(got).map((k) => [k, c[k]])) as typeof got);
    });
  }
});

test("bar_ticks", () => {
  for (const [t, over, want] of misc.ticks) expect(barTicks(t, over)).toEqual(want);
});

test("値の書き方と丸め", () => {
  expect(showValue(["it's", 'a"b', 1, 1.5, true, null, { k: [] }])).toBe(`["it's","a\\"b",1,1.5,true,null,{"k":[]}]`);
  expect([showValue(undefined), showValue("文")]).toEqual(["null", '"文"']);
  expect([decFixed(4, 1), decFixed(956217975835.8, 1), decFixed(0.30000000000000004, 1), decFixed(0.25, 1), decFixed(0.35, 1)]).toEqual(["4.0", "956,217,975,835.8", "0.3", "0.2", "0.4"]);
  expect([commaNum(1234567), commaNum(1234.5), commaNum(-1234.5), commaNum(1e-7)]).toEqual(["1,234,567", "1,234.5", "-1,234.5", "1e-7"]);
  expect([places(4), places(4.3), places(100), places(1e-7), places(0.1 + 0.2)]).toEqual([0, 1, 0, 7, 17]);
});

test("JSON は 2.0 も整数として読み、読めないときは行と字の位置を日本語で出す", () => {
  const o = parseJson('{"a": [1, 2.0, 1e2, -0], "b": {"c": 3.0}}') as any;
  expect([o.a, o.b.c, Object.is(o.a[3], 0)]).toEqual([[1, 2, 100, 0], 3, true]);
  const err = (t: string) => { try { parseJson(t); } catch (e) { if (e instanceof JsonError) return e.message; throw e; } return null; };
  expect(err('{\n "a": 1\n "b": 2\n}')).toBe("Line 3, column 2: Missing comma between items");
  expect(err('[1, 2,]')).toBe("Line 1, column 7: Trailing comma after the last item");
  expect(err('{"a": 1,}')).toBe("Line 1, column 9: Trailing comma after the last item");
  expect(err('{"a": NaN}')).toBe("Line 1, column 7: Missing value");
  expect(err("\ufeff{}")).toBe("Line 1, column 1: Unexpected BOM. Save as UTF-8 without a BOM.");
});
