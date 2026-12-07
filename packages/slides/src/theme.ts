// テーマと配色のコンテキスト、テーマのファイル。
import { deepEqual as isDeepStrictEqual, pathBasename as basename } from "./read.ts";
import blue from "../themes/blue.json" with { type: "json" };
import navy from "../themes/navy.json" with { type: "json" };
import white from "../themes/white.json" with { type: "json" };
import { defaultFs, inputFile, isFile, readJson, type VirtualFS } from "./read.ts";
import { FONT, FONT_EM, JP_FONTS, MONO_DEFAULT, themeFont, themeMono, WHITE, TEXT } from "@kumu/core/brand";
import { contrast } from "@kumu/core/color";
import { KumuError } from "@kumu/core/errors";
import { attachOrigins } from "@kumu/core/origin";
import { roundHalfEven } from "@kumu/core/py";
import { createTextMetrics, type TextMetrics } from "@kumu/core/text";
import { SPEC_THEME, specCheck } from "./spec/schema.ts";
import { specColor } from "./spec/md.ts";
import { fromRoleColors, themeColorsFromRoles } from "./spec/colors.ts";
import { API_VERSION, BLANK, COPYRIGHT_PT, CORNER_RADIUS, EMU, FIXED, INSET, NAMED, NAVY, ROLE, SLOTS, SUB, VISUAL } from "./consts.ts";
import { checkPattern, footerFrames, layoutDefs, layoutWarnings, type Footer, type LayoutDefs } from "./layouts.ts";

export type Dict = Record<string, any>;
/** 表紙・扉のパターン（テーマの cover・divider の 1 つ）。backgroundColor は内部の色の名前（読むときに直す） */
export type Pattern = { pageLayout?: string; tone?: string; backgroundColor?: string };
/** 組むときのパターン（書かない値を既定にしたもの） */
export type Variant = { tone: string; pageLayout: string | null; bg: string };
/** テーマの表（colors を開いた平らな dict。read_theme の形）。 */
export type Theme = Dict;
/** presentations.get の形の masters・layouts（と title）。 */
export type Pages = { title?: string; masters: Dict[]; layouts: Dict[] };

/** テーマの目印。マスターのページ番号の枠の代替テキストに、名前と theme_extras の JSON を書く。 */
export const THEME_MARK = /ai-deck-factory theme=([A-Za-z0-9_-]+)(?: (\{.*\}))?/s;
/** 組み込みのテーマのファイルの中身（ファイルを読まずに、ブラウザーでも使えるように） */
const BUILTIN: Record<string, Dict> = { blue, navy, white };
const COLOR_KEYS = [...Object.keys(ROLE), ...Object.keys(FIXED), ...Object.keys(NAMED)];

/** 1 回のコンパイルで共有する不変のテーマ・配色・字幅コンテキスト。 */
export type ThemeContext = {
  readonly brandCopyright: string;
  readonly brandCompany: string;
  readonly copyright: string;
  readonly company: string;
  readonly font: string;
  readonly mono: string;
  /** 出典の行頭（ja でなければ "Source: "） */
  readonly sourceHead: string;
  /** FIXED の既定の値 → テーマの値 */
  readonly swap: Readonly<Record<string, string>>;
  /** テーマが書いた NAMED の値 */
  readonly named: Readonly<Record<string, string>>;
  /** 組むデッキの配色（枠 → 6 桁） */
  readonly palette: Readonly<Record<string, string>>;
  /** {"cover"・"section": パターンの並び（1 番から）}。テーマが書かなければ空（1 番だけの既定のパターン） */
  readonly variants: Readonly<Record<string, Variant[]>>;
  /** 組み込みとテーマの pageLayouts・footer を合わせた値 */
  readonly layouts: LayoutDefs;
  /** 版面とフッターの重なり（組むときに警告する） */
  readonly layoutWarns: readonly string[];
  /** 角丸の半径（in。テーマの cornerRadius） */
  readonly radius: number;
  /** テーマの書体と等幅書体に基づく字幅・文節分割 */
  readonly metrics: TextMetrics;
};

export type ThemeContextOpts = {
  copyright?: string;
  company?: string;
  pages?: Dict;
  font?: string;
  segmentJa?: (text: string) => ReadonlySet<number> | null;
};

/** テーマの表 t と masters/layouts・ブランド設定から不変の ThemeContext を作る。 */
export function createThemeContext(t: Theme = {}, o: ThemeContextOpts = {}): ThemeContext {
  const brandCopyright = o.copyright ?? "";
  const brandCompany = o.company ?? "";
  const [colors, copyright, mono] = themeValues(t, brandCopyright);
  const company = "company" in t ? t.company : brandCompany;
  const swap: Record<string, string> = {};
  for (const k of Object.keys(FIXED)) if (colors[k] !== FIXED[k]) swap[FIXED[k]!] = colors[k]!;
  const named: Record<string, string> = {};
  for (const k of Object.keys(NAMED)) if (k in colors) named[k] = colors[k]!;
  const palette: Record<string, string> = { ...VISUAL, ...(o.pages ? scheme(o.pages) : {}) };
  const font = o.font ?? (o.pages ? deckFont(o.pages) : themeFont(t));
  const layouts = layoutDefs(t);
  const layoutWarns = layoutWarnings(layouts);
  const variants: Record<string, Variant[]> = {};
  for (const k of ["cover", "section"])
    if (Array.isArray(t[k]) && t[k].length) variants[k] = (t[k] as Pattern[]).map((l) => ({ tone: l.tone ?? "dark", pageLayout: l.pageLayout ?? null, bg: l.backgroundColor ?? NAVY }));
  const radius = t.cornerRadius ?? CORNER_RADIUS;
  const metrics = createTextMetrics(font, mono, o.segmentJa);
  return { brandCopyright, brandCompany, copyright, company, font, mono, sourceHead: "出典: ", swap, named, palette, variants, layouts, layoutWarns, radius, metrics };
}

export const DEFAULT_THEME_CONTEXT: ThemeContext = createThemeContext({});

const HEX6 = /^[0-9A-Fa-f]{6}$/;

export const rgb = (h: string) => ({ red: parseInt(h.slice(0, 2), 16) / 255, green: parseInt(h.slice(2, 4), 16) / 255, blue: parseInt(h.slice(4, 6), 16) / 255 });
export const emu = (v: number) => ({ magnitude: roundHalfEven(v * EMU), unit: "EMU" });
export const pt = (v: number) => ({ magnitude: v, unit: "PT" });

/** FIXED の既定の値なら、デッキのテーマの値。ほかはそのまま。 */
export function fixed<T>(c: T, ctx: ThemeContext = DEFAULT_THEME_CONTEXT): T {
  return typeof c === "string" ? ((ctx.swap[c.toUpperCase()] ?? c) as T) : c;
}

const lookup = (c: string, ctx: ThemeContext): string => (c in ctx.named ? ctx.named[c]! : fixed(NAMED[c] ?? c, ctx));

/** 役割の名前か 6 桁の色を、組むデッキの 6 桁にする。 */
export function hexOf(c: string, ctx: ThemeContext = DEFAULT_THEME_CONTEXT): string {
  const k = lookup(c, ctx);
  return ctx.palette[k] ?? k;
}

/** 役割の名前ならテーマの色、6 桁ならその色。 */
export function paint(c: string, ctx: ThemeContext = DEFAULT_THEME_CONTEXT): Dict {
  const k = lookup(c, ctx);
  return (SLOTS as readonly string[]).includes(k) ? { themeColor: k } : { rgbColor: rgb(k) };
}

/** 番号の数字の色。WHITE・TEXT・NAVY の順に、塗りとのコントラストが need に届く最初のもの。届かなければ WHITE か 000000 の高いほう。 */
export function numInk(fill: string, need = 3, ctx: ThemeContext = DEFAULT_THEME_CONTEXT): string {
  const hx = hexOf(fill, ctx);
  if (!HEX6.test(hx)) return WHITE;
  const score: Record<string, number> = {};
  for (const ink of [WHITE, TEXT, NAVY, "000000"]) {
    const h = hexOf(ink, ctx);
    score[ink] = HEX6.test(h) ? contrast(h, hx) : 0;
  }
  return [WHITE, TEXT, NAVY].find((ink) => score[ink]! >= need) ?? (score["000000"]! > score[WHITE]! ? "000000" : WHITE);
}

/** デッキ p のマスターの配色（枠 → 6 桁）。 */
export function scheme(p: Dict): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of (p.masters?.length ? p.masters : [{}])[0]?.pageProperties?.colorScheme?.colors ?? [])
    if ("color" in c) out[c.type] = ["red", "green", "blue"].map((k) => roundHalfEven((c.color[k] ?? 0) * 255).toString(16).toUpperCase().padStart(2, "0")).join("");
  return out;
}

export function numberStyle(oid: string, color = SUB, ctx: ThemeContext = DEFAULT_THEME_CONTEXT): Dict[] {
  return [
    { updateTextStyle: { objectId: oid, textRange: { type: "ALL" }, style: { fontSize: pt(COPYRIGHT_PT), foregroundColor: { opaqueColor: paint(color, ctx) } }, fields: "fontSize,foregroundColor" } },
    { updateParagraphStyle: { objectId: oid, textRange: { type: "ALL" }, style: { lineSpacing: 100, spaceAbove: pt(0), spaceBelow: pt(0) }, fields: "lineSpacing,spaceAbove,spaceBelow" } },
  ];
}

export function place(sid: string, x: number, y: number, w: number, h: number, sx = 1, sy = 1): Dict {
  return { pageObjectId: sid, size: { width: emu(w), height: emu(h) }, transform: { scaleX: sx, scaleY: sy, translateX: roundHalfEven(x * EMU), translateY: roundHalfEven(y * EMU), unit: "EMU" } };
}

/** parts の書式を updateTextStyle の style と fields にする。ページへのリンク（数か {page}）は finish で付ける。 */
export function runStyle(st: Dict, color: string, ctx: ThemeContext = DEFAULT_THEME_CONTEXT): [Dict, string] {
  const style: Dict = {}, fields: string[] = [];
  if ("bold" in st) (style.bold = st.bold), fields.push("bold");
  if ("size" in st) (style.fontSize = pt(st.size)), fields.push("fontSize");
  if (typeof st.link === "string") style.link = { url: st.link };
  if ("link" in st) (style.underline = true), fields.push("link", "underline");
  if ("color" in st || "link" in st) (style.foregroundColor = { opaqueColor: paint(st.color ?? color, ctx) }), fields.push("foregroundColor");
  return [style, fields.join(",")];
}

/** s の中の ASCII の続きを等幅の書体にする updateTextStyle（位置は UTF-16。JS の添字のまま）。 */
export function monoReqs(oid: string, s: string, cell: Dict | null = null, ctx: ThemeContext = DEFAULT_THEME_CONTEXT): Dict[] {
  const loc = cell ? { cellLocation: cell } : {};
  return [...s.matchAll(/[ -~]+/g)].map((m) => ({
    updateTextStyle: { objectId: oid, ...loc, textRange: { type: "FIXED_RANGE", startIndex: m.index, endIndex: m.index + m[0].length }, style: { fontFamily: ctx.mono }, fields: "fontFamily" },
  }));
}

// ---- 目印 ----
export function deckMark(p: Dict): RegExpMatchArray | null {
  for (const pg of [...(p.masters ?? []), ...(p.layouts ?? [])])
    for (const e of pg.pageElements ?? []) {
      const m = (e.description ?? "").match(THEME_MARK);
      if (m) return m;
    }
  return null;
}

export const deckTheme = (p: Dict): string | null => deckMark(p)?.[1] ?? null;

/** デッキの書体。マスターのプレースホルダーの書体（本文の枠を先に見る）のうち、JP_FONTS（目印があれば FONT_EM も）にあるもの。なければ FONT。 */
export function deckFont(p: Dict): string {
  const ok = (f: unknown) => typeof f === "string" && (JP_FONTS.has(f) || (deckTheme(p) !== null && f in FONT_EM));
  const els = (p.masters ?? []).flatMap((m: Dict) => (m.pageElements ?? []).filter((e: Dict) => "placeholder" in (e.shape ?? {})));
  const sorted = [...els.filter((e: Dict) => e.shape.placeholder.type === "BODY"), ...els.filter((e: Dict) => e.shape.placeholder.type !== "BODY")];
  for (const e of sorted)
    for (const t of e.shape.text?.textElements ?? []) {
      const f = t.textRun?.style?.fontFamily;
      if (ok(f)) return f;
    }
  return FONT;
}

/** デッキ p のテーマの目印の JSON（theme_extras）を、テーマの表の形にしたもの。読めなければ {}。 */
export function markValues(p: Dict): Theme {
  const m = deckMark(p);
  let e: unknown;
  try {
    e = m && m[2] ? JSON.parse(m[2]) : {};
  } catch {
    return {};
  }
  if (!e || typeof e !== "object" || Array.isArray(e)) return {};
  const o = e as Dict;
  const colors = "colors" in o ? o.colors : {};
  if (!colors || typeof colors !== "object" || Array.isArray(colors)) return {};
  const out: Theme = {};
  for (const [k, v] of Object.entries(o)) if (k !== "colors") out[k] = v;
  return Object.assign(out, colors);
}

export const placeholders = (page: Dict): string[] => (page.pageElements ?? []).filter((e: Dict) => "placeholder" in (e.shape ?? {})).map((e: Dict) => e.shape.placeholder.type);
export const isBlank = (layout: Dict): boolean => { const ph = placeholders(layout); return ph.length === 1 && ph[0] === "SLIDE_NUMBER"; };

// ---- テーマのファイル ----

/** テーマのファイル path（kind theme）を確かめて、テーマの表にする。 */
export function readTheme(path: string, fs: VirtualFS = defaultFs): Theme {
  return inputFile(path, () => {
    const stem = basename(path).replace(/\.[^.]*$/, "");
    if (!/^[A-Za-z0-9_-]+$/.test(stem)) throw new KumuError(`${path}: テーマのファイルの名前は英数字と - _ だけにする（名前がテーマの名前）`);
    const json = readJson(path, fs);
    attachOrigins(json, path); // 版面の領域の中身の誤りを、テーマのファイルの場所で示す
    const t = themeOf(json, path);
    t.$file = path; // 版面の領域の content の画像を、このファイルから解く（目印には書かない）
    return t;
  });
}

/** 公開 JSON の divider と、Google に保存する section の境界だけを変換する。 */
function themeLayoutNames(t: Theme, from: string, to: string): Theme {
  const name = (v: unknown) => v === from ? to : v;
  return Object.fromEntries(Object.entries(t).map(([k, v]) => {
    if (k === "pageLayouts" && v && typeof v === "object" && !Array.isArray(v))
      return [k, Object.fromEntries(Object.entries(v).map(([n, l]: [string, any]) => [name(n), { ...l, ...(Object.hasOwn(l, "extends") ? { extends: name(l.extends) } : {}) }]))];
    if ((k === "cover" || k === from) && Array.isArray(v))
      return [name(k), v.map((l) => l && typeof l === "object" && Object.hasOwn(l, "pageLayout") ? { ...l, pageLayout: name(l.pageLayout) } : l)];
    return [k, v];
  }));
}

/** テーマのファイルの中身 o を確かめて、テーマの表にする（path はエラーに書く名前）。 */
function themeOf(o: any, path: string): Theme {
  if (!o || typeof o !== "object" || Array.isArray(o) || o.apiVersion !== API_VERSION || o.kind !== "theme")
    throw new KumuError(`${path}: ファイルの先頭は {"apiVersion": "${API_VERSION}", "kind": "theme", …}`);
  const { apiVersion: _v, kind: _k, $schema: _s, ...rest } = o;
  if (rest.colors && typeof rest.colors === "object") rest.colors = themeColorsFromRoles(rest.colors, `${path}（theme）`); // 中では 内部の名前で持つ
  for (const k of ["cover", "divider"]) if (Array.isArray(rest[k])) rest[k] = fromRoleColors(rest[k], `${path}（theme）.${k}`); // パターンの地の色も
  specCheck(rest, SPEC_THEME, `${path}（theme）`);
  for (const [n, l] of Object.entries(rest.pageLayouts ?? {}) as [string, any][])
    if (n === "section" || l?.extends === "section") throw new KumuError(`${path}（theme）.pageLayouts.${n}: section は divider に変わった`);
  for (const k of ["cover", "divider"]) for (const l of rest[k] ?? [])
    if (l?.pageLayout === "section") throw new KumuError(`${path}（theme）.${k}.pageLayout: section は divider に変わった`);
  const input = themeLayoutNames(rest, "divider", "section");
  const t: Theme = {};
  for (const [k, v] of Object.entries(input)) if (k !== "colors") t[k] = v;
  for (const [k, v] of Object.entries((rest.colors ?? {}) as Record<string, string>)) t[k] = v.toUpperCase();
  for (const k of ["cover", "section"]) if (k in t) t[k] = t[k].map((l: Pattern) => (l.backgroundColor ? { ...l, backgroundColor: specColor(l.backgroundColor) } : l)); // Deck が塗る名前にする
  themeValues(t);
  themeFont(t);
  const defs = layoutDefs(t, `${path}（theme）`);
  for (const k of ["cover", "section"] as const)
    (t[k] ?? []).forEach((l: Pattern, i: number) => { if (l.pageLayout !== undefined) checkPattern(defs, k, l.pageLayout, `${path}（theme）.${k === "section" ? "divider" : k}[${i}]`); });
  return t;
}

/** 呼ぶ側が渡したテーマのファイル（wsFiles）のうち、テーマ name のもの。組み込みに勝つ。 */
export const wsTheme = (name: string, wsFiles: string[] = [], fs: VirtualFS = defaultFs): string | undefined => wsFiles.find((f) => basename(f) === `${name}.json` && isFile(f, fs));

export function themeNames(wsFiles: string[] = []): string[] {
  const b = Object.keys(BUILTIN).map((n) => `${n}.json`).sort();
  return [...new Set([...b, ...wsFiles.map((f) => basename(f)).filter((f) => f.endsWith(".json")).sort()].map((f) => f.slice(0, -5)))];
}

export function loadTheme(name: string | null | undefined, wsFiles: string[] = [], fs: VirtualFS = defaultFs): Theme | null {
  if (!name) return null;
  const f = wsTheme(name, wsFiles, fs);
  if (f) return readTheme(f, fs);
  return Object.hasOwn(BUILTIN, name) ? themeOf(structuredClone(BUILTIN[name]), `${name}.json`) : null;
}

/** テーマの表 t の 12 の枠の色。書いていない役割は navy の色。 */
export function themeSlots(t: Theme): Record<string, string> {
  const out = { ...VISUAL };
  for (const k of Object.keys(ROLE)) if (k in t) out[ROLE[k]!] = t[k];
  return out;
}

/** マスターの配色・書体に入らない値（テーマの目印の JSON）。 */
export function themeExtras(t: Theme): Dict {
  const c: Dict = {};
  for (const k of [...Object.keys(FIXED), ...Object.keys(NAMED)]) if (k in t) c[k] = t[k];
  const out: Dict = {};
  for (const k of ["description", "mono", "copyright", "company", "cornerRadius"]) if (k in t) out[k] = t[k];
  if (Object.keys(c).length) out.colors = c;
  for (const k of ["footer", "badgeSlot", "pageLayouts", "cover", "section"]) if (k in t) out[k] = t[k]; // 書いたとおりに（組み込みと合わせない。書いたかどうかで動きが変わる項目がある）
  return out;
}

export const themeMark = (name: string, t: Theme): string => `ai-deck-factory theme=${name} ` + JSON.stringify(themeExtras(t));

/** プレゼン p が持つテーマの表（read_theme の形）。 */
export function themeFrom(p: Dict): Theme {
  const sch = scheme(p), t = markValues(p);
  t.font = deckFont(p);
  for (const [r, s] of Object.entries(ROLE)) if (s in sch) t[r] = sch[s];
  return t;
}

/** テーマ t を当てたデッキの masters・layouts（presentations.get の形。kumu new が作るもの）。lint・dry が Google を読まずに見る。 */
export function themePages(name: string, t: Theme): Pages {
  const font = themeFont(t);
  const num = (oid: string, desc: string) => ({ objectId: oid, description: desc, shape: { placeholder: { type: "SLIDE_NUMBER" }, text: { textElements: [{ textRun: { content: "\n", style: { fontFamily: font } } }] } } });
  return {
    masters: [{ objectId: "theme_m", pageProperties: { colorScheme: { colors: Object.entries(themeSlots(t)).map(([k, v]) => ({ type: k, color: rgb(v) })) } }, pageElements: [num("theme_m_n", themeMark(name, t))] }],
    layouts: [{ objectId: "theme_blank", layoutProperties: { displayName: BLANK, masterObjectId: "theme_m" }, pageElements: [num("theme_blank_n", themeMark(name, t))] }],
  };
}

/** テーマの表 t の固定の色（名前 → 6 桁）。FIXED は書いていなければ既定の値、NAMED は書いたものだけ。 */
export function themeFixed(t: Theme): Record<string, string> {
  const bad = COLOR_KEYS.slice(Object.keys(ROLE).length).filter((k) => k in t && !/^#?[0-9A-Fa-f]{6}$/.test(String(t[k])));
  if (bad.length) throw new KumuError(`テーマの ${bad.join(", ")} が 6 桁の 16 進の色でない（例: "TEXT": "37352F"）`);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(FIXED)) out[k] = String(t[k] ?? v).replace(/^#+/, "").toUpperCase();
  for (const k of Object.keys(NAMED)) if (k in t) out[k] = String(t[k]).replace(/^#+/, "").toUpperCase();
  return out;
}

/** テーマの表 t の、組むときに引く値（固定の色, 著作権表示, 等幅の書体）。 */
export function themeValues(t: Theme, brandCopyright = ""): [Record<string, string>, string, string] {
  const c = "copyright" in t ? t.copyright : brandCopyright;
  if ("copyright" in t && typeof c !== "string") throw new KumuError(`テーマの copyright ${JSON.stringify(c)} は文字列でない（例: "copyright": "© 2026 Acme, Inc. All rights reserved."）`);
  return [themeFixed(t), c, themeMono(t)];
}

/** ページ番号の枠の [左, 上, 幅, 高さ]（in）。枠の内側の余白が 0 なので、上端を INSET 下げて著作権表示の文字の上端にそろえる。new の styles と build の確かめが使う。 */
export function numberPlace(f: Footer): [number, number, number, number] {
  return footerFrames(f).pageNumber;
}

/** ページ番号の枠 e を numberPlace に置く変形（applyMode ABSOLUTE。縮尺は枠の今の大きさから）。 */
export function numberTransform(e: Dict, f: Footer): Dict {
  const [x, y, w, h] = numberPlace(f), size = e.size;
  return { updatePageElementTransform: { objectId: e.objectId, applyMode: "ABSOLUTE", transform: {
    scaleX: (w * EMU) / size.width.magnitude, scaleY: (h * EMU) / size.height.magnitude, translateX: roundHalfEven(x * EMU), translateY: roundHalfEven(y * EMU), unit: "EMU" } } };
}

/** テーマ t が footer.pageNumber を書いていれば、デッキ p のマスター・Blank のページ番号の枠のうち、位置が違うものを置き直す要求。
 * テーマの目印と別に、枠の実際の位置（transform と size。DECK_FIELDS で読む）と比べる。書いていなければ []（作ったときの位置のまま）。 */
export function numberReqs(t: Theme, p: Dict): Dict[] {
  if (!t.footer || typeof t.footer !== "object" || !("pageNumber" in t.footer)) return [];
  const f = layoutDefs(t).footer, [x, y, w, h] = numberPlace(f).map((v) => roundHalfEven(v * EMU));
  const els = deckParts(p).flatMap((pg) => (pg?.pageElements ?? []).filter(isNum));
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.0005 * EMU; // Google は 3,000,000 EMU の正方形の縮尺を小数 4 けたに丸めて返す（高さ 256032 EMU が 255900 になる。2026-12-03）
  return els.filter((e) => e.size).flatMap((e) => {
    const tr = e.transform ?? {}, sw = e.size.width.magnitude * (tr.scaleX ?? 1), sh = e.size.height.magnitude * (tr.scaleY ?? 1);
    if (tr.unit === "EMU" && near(tr.translateX ?? 0, x!) && near(tr.translateY ?? 0, y!) && near(sw, w!) && near(sh, h!)) return [];
    return [numberTransform(e, f)];
  });
}

export type ContextOpts = {
  themeFiles?: string[];
  title?: string;
  themeFromDeck?: Pick<Pages, "masters" | "layouts">;
  copyright?: string;
  company?: string;
  fs?: VirtualFS;
  segmentJa?: (text: string) => ReadonlySet<number> | null;
};

/** 組む・見るデッキのテーマを決める（Google を読まない。テーマはファイルから。themeFromDeck を渡せば、そのデッキが持つ値から）。戻り: [テーマの名前, テーマの表, masters・layouts, ThemeContext]。 */
export function deckContext(name = "navy", o: ContextOpts = {}): [string, Theme, Pages, ThemeContext] {
  const fs = o.fs ?? defaultFs;
  const t = o.themeFromDeck ? themeFrom(o.themeFromDeck) : loadTheme(name, o.themeFiles, fs);
  if (t === null)
    throw new KumuError(`テーマ ${name} のファイルがない（${themeNames(o.themeFiles).join(", ")}。テーマのファイル ${name}.json を書いて --theme-file で渡す）`);
  const p: Pages = { title: o.title ?? "", ...(o.themeFromDeck ?? themePages(name, t)) };
  const ctx = createThemeContext(t, { copyright: o.copyright, company: o.company, pages: p, segmentJa: o.segmentJa });
  return [name, t, p, ctx];
}

/** 組む requests の書体 FONT を font にする（fontFamily の値だけ）。 */
export function refont(o: any, font: string): any {
  if (Array.isArray(o)) return o.map((v) => refont(v, font));
  if (o && typeof o === "object") return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "fontFamily" && v === FONT ? font : refont(v, font)]));
  return o;
}

/** deck の要求に、デッキ p の書体と、Blank のレイアウトの ID を入れたもの。 */
export function resolved(deck: { reqs: Dict[] }, p: Dict): Dict[] {
  const ls = p.layouts.filter(isBlank);
  const layout = ls.find((l: Dict) => l.layoutProperties.displayName === BLANK)?.objectId ?? (p.layouts.length === 1 && ls.length ? ls[0].objectId : null);
  if (!layout) throw new KumuError(`レイアウト「${BLANK}」がない。kumu new で作ったデッキではない（kumu new で作り直す）`);
  return JSON.parse(JSON.stringify(refont(deck.reqs, deckFont(p))).replaceAll('"@LAYOUT"', JSON.stringify(layout)));
}

// ---- テーマを当てる ----

/** xs に x があるか（dict は値で比べる）。 */
export const pyIn = (x: unknown, xs: readonly unknown[]): boolean => xs.some((y) => y === x || isDeepStrictEqual(y, x));

/** デッキ p の [マスター, Blank のレイアウト]。テーマを当てる枠（themeReqs）。Blank がなければ null。 */
export function deckParts(p: Dict): [Dict, Dict | null] {
  const ls = (p.layouts ?? []).filter(isBlank);
  return [p.masters[0], ls.find((l: Dict) => l.layoutProperties?.displayName === BLANK) ?? ls[0] ?? null];
}

const isNum = (e: Dict) => { const ph = placeholders({ pageElements: [e] }); return ph.length === 1 && ph[0] === "SLIDE_NUMBER"; };

/** マスター master とレイアウト blank を、テーマ t の配色・書体・目印にする要求。目印はページ番号の枠の代替テキストに書く。new と build が送る。 */
export function themeReqs(name: string, t: Theme, master: Dict, blank: Dict | null): Dict[] {
  const font = themeFont(t);
  const reqs: Dict[] = [{ updatePageProperties: { objectId: master.objectId, pageProperties: { colorScheme: { colors: Object.entries(themeSlots(t)).map(([k, v]) => ({ type: k, color: rgb(v) })) } }, fields: "colorScheme.colors" } }];
  for (const pg of [master, blank])
    for (const e of pg?.pageElements ?? []) {
      const ph = e.shape?.placeholder?.type;
      if (!ph) continue;
      reqs.push({ updateTextStyle: { objectId: e.objectId, textRange: { type: "ALL" }, style: { fontFamily: font }, fields: "fontFamily" } });
      if (isNum(e)) reqs.push({ updatePageElementAltText: { objectId: e.objectId, description: themeMark(name, t) } });
    }
  return reqs;
}

/** [slides-component-020] デッキ p のマスターとテーマのファイルの値 t の違い（値の違うキーの並び。同じなら []）。build がマスターをそろえる（themeReqs）。 */
export function themeDiff(name: string, t: Theme, p: Dict): string[] {
  const want = themeFrom(themePages(name, t)), have = themeFrom(p);
  return [...new Set([...Object.keys(want), ...Object.keys(have)])].filter((k) => !isDeepStrictEqual(want[k], have[k]));
}
