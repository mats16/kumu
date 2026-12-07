// spec（JSON のページを解く層）の解いた形・止める文・警告を、期待値（fixtures/slides/<テーマ>/resolved.json と fixtures/spec）と比べる。
// KUMU_WRITE_FIXTURES=1 bun test で、比べずに今の出力を書く（変えたら PR に理由を書く）。
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FONT } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import type { Part, Parts } from "@kumu/core/text";
import { FIXED, NAMED, ROLE, VISUAL } from "../src/consts.ts";
import { barTicks, commaNum, decFixed, places } from "../src/spec/decimal.ts";
import { specDeck, specWhere, type SpecDeck } from "../src/spec/files.ts";
import { createSpecEnv } from "../src/spec/page.ts";
import { createThemeContext } from "../src/theme.ts";
import { JsonError, parseJson } from "../src/spec/json.ts";
import { dist, fixed, show, splitlines } from "../src/spec/py.ts";
import { layoutDefs } from "../src/layouts.ts";
import { themeColorsFromRoles } from "../src/spec/colors.ts";
import { matchFx } from "./fixtures.ts";
import { specBrief, specFromDeck, specOutHits, specSchema, specPromoteRaw, type Obj } from "../src/spec/schema.ts";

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
  resolved: Obj[] = [];
  specIndex: Record<string, [string, string][]> = {};
  specEsc: [string, string, string][] = [];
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

describe("samples", () => {
  for (const theme of ["navy", "white", "blue"]) {
    test(theme, () => {
      const hexOf = themeHex(themeColorsFromRoles(JSON.parse(readFileSync(join(root, "packages/slides/themes", `${theme}.json`), "utf8")).colors, theme));
      const specEnv = createSpecEnv({ theme: createThemeContext({}, { font: FONT }), asset, hexOf });
      const d = new FakeDeck();
      specDeck(d, join(root, "fixtures/samples/deck.json"), undefined, specEnv);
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
      const specEnv = createSpecEnv({ theme: createThemeContext({}, { font: FONT, segmentJa: () => null }), asset, hexOf: themeHex({}) });
      const d = new FakeDeck();
      const cwd = process.cwd();
      process.chdir(tmp);
      let error: string | null = null;
      try {
        specDeck(d, c.src, undefined, specEnv);
      } catch (x) {
        if (!(x instanceof KumuError)) throw x;
        error = norm(x.message);
      } finally {
        process.chdir(cwd);
      }
      const got = { ok: error === null, error, warnings: d.warnings.map(norm),
        ...(error === null ? { resolved: JSON.parse(norm(JSON.stringify(d.resolved))), index: d.slides.map((s) => d.specIndex[s] ?? []), hits: specOutHits(d), page_names: Object.keys(d.pageNames).sort() } : {}) };
      if (WRITE) {
        for (const k of ["ok", "error", "warnings", "resolved", "index", "hits", "page_names"]) delete c[k];
        Object.assign(c, got);
      }
      expect(got).toEqual(Object.fromEntries(Object.keys(got).map((k) => [k, c[k]])) as typeof got);
    });
  }
});

test("spec_where", () => {
  const specEnv = createSpecEnv({ theme: createThemeContext({}, { font: FONT, segmentJa: () => null }), asset, hexOf: themeHex({}) });
  const d = new FakeDeck();
  specDeck(d, { title: "見出しの文", body: [{ type: "text", text: "同じ文で始まる部品" }, { type: "text", text: "同じ文で始まる部品 2" }, { type: "text", text: "別の<br>改行のある文" }] }, undefined, specEnv);
  const where = specWhere(d);
  for (const row of misc.where) {
    if (WRITE) row[1] = where(row[0]);
    expect(where(row[0])).toBe(row[1]);
  }
});

test("bar_ticks", () => {
  for (const [t, over, want] of misc.ticks) expect(barTicks(t, over)).toEqual(want);
});

test("spec_from_deck", () => {
  for (const row of misc.from_deck) {
    if (WRITE) row[3] = specFromDeck(row[0], row[1], row[2]);
    expect(specFromDeck(row[0], row[1], row[2])).toEqual(row[3]);
  }
});

test("upgrade は raw の値を形のキーに移す", () => {
  const value = parseJson(misc.upgrade.in);
  const n = specPromoteRaw(value), out = JSON.stringify(value, null, 1) + "\n";
  if (WRITE) Object.assign(misc.upgrade, { n, out });
  expect([n, out]).toEqual([misc.upgrade.n, misc.upgrade.out]);
});

test("math.dist", () => {
  for (const [p, q, want] of misc.dist) expect(dist(p, q)).toBe(want);
});

test("値の書き方と丸め", () => {
  expect([fixed(0.125), fixed(0.375), fixed(-0.001), fixed(2.675), fixed(1e21, 1)]).toEqual(["0.12", "0.38", "-0.00", "2.67", "1000000000000000000000.0"]);
  expect(show(["it's", 'a"b', 1, 1.5, true, null, { k: [] }])).toBe(`["it's","a\\"b",1,1.5,true,null,{"k":[]}]`);
  expect([show(undefined), show("文")]).toEqual(["null", '"文"']);
  expect([splitlines(""), splitlines("a\n"), splitlines("a\r\nb\u2029"), splitlines("\n")]).toEqual([[], ["a"], ["a", "b"], [""]]);
  expect([decFixed(4, 1), decFixed(956217975835.8, 1), decFixed(0.30000000000000004, 1), decFixed(0.25, 1), decFixed(0.35, 1)]).toEqual(["4.0", "956,217,975,835.8", "0.3", "0.2", "0.4"]);
  expect([commaNum(1234567), commaNum(1234.5), commaNum(-1234.5), commaNum(1e-7)]).toEqual(["1,234,567", "1,234.5", "-1,234.5", "1e-7"]);
  expect([places(4), places(4.3), places(100), places(1e-7), places(0.1 + 0.2)]).toEqual([0, 1, 0, 7, 17]);
});

test("JSON は 2.0 も整数として読み、読めないときは行と字の位置を日本語で出す", () => {
  const o = parseJson('{"a": [1, 2.0, 1e2, -0], "b": {"c": 3.0}}') as any;
  expect([o.a, o.b.c, Object.is(o.a[3], 0)]).toEqual([[1, 2, 100, 0], 3, true]);
  const err = (t: string) => { try { parseJson(t); } catch (e) { if (e instanceof JsonError) return e.message; throw e; } return null; };
  expect(err('{\n "a": 1\n "b": 2\n}')).toBe("3 行 2 字目: 要素の間に , がない");
  expect(err('[1, 2,]')).toBe("1 行 7 字目: 最後の要素の後ろに , がある");
  expect(err('{"a": 1,}')).toBe("1 行 9 字目: 最後の要素の後ろに , がある");
  expect(err('{"a": NaN}')).toBe("1 行 7 字目: 値がない");
  expect(err("\ufeff{}")).toBe("1 行 1 字目: 先頭に BOM がある（BOM なしの UTF-8 で保存する）");
});
