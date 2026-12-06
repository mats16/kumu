// テーマと配色の状態、テーマのファイル。
import { basename, isDeepStrictEqual } from "#host";
import blue from "../themes/blue.json" with { type: "json" };
import navy from "../themes/navy.json" with { type: "json" };
import white from "../themes/white.json" with { type: "json" };
import { inputFile, isFile, readJson } from "./read.ts";
import { FONT, FONT_EM, JP_FONTS, MONO_DEFAULT, needBrand as brandNeed, themeFont, themeMono, WHITE, TEXT, COPYRIGHT_PT } from "@od/core/brand";
import { contrast } from "@od/core/color";
import { OdError } from "@od/core/errors";
import { pyRound } from "@od/core/py";
import { useFont, useMono } from "@od/core/text";
import { SPEC_THEME, specCheck } from "./spec/schema.ts";
import { themeColorsFromRoles, themeColorsToRoles } from "./spec/colors.ts";
import { API_VERSION, BG, BLANK, CORNER_RADIUS, EMU, FIXED, INSET, LAYOUT_MARK, NAMED, NAVY, RED, ROLE, SLOTS, SUB, THEME_KEYS, VISUAL } from "./consts.ts";
import { checkPattern, footerFrames, layoutDefs, layoutWarnings, type Footer, type LayoutDefs } from "./layouts.ts";

export type Dict = Record<string, any>;
export type Layout = { layout: string; w?: number; tone?: string; pageLayout?: string };
/** テーマの表（colors を開いた平らな dict。read_theme の形）。 */
export type Theme = Dict;
/** presentations.get の形の masters・layouts（と title）。 */
export type Pages = { title?: string; masters: Dict[]; layouts: Dict[] };

/** テーマの目印。マスターのページ番号の枠の代替テキストに、名前と theme_extras の JSON を書く。 */
export const THEME_MARK = /ai-deck-factory theme=([A-Za-z0-9_-]+)(?: (\{.*\}))?/s;
/** 組み込みのテーマのファイルの中身（ファイルを読まずに、ブラウザーでも使えるように） */
const BUILTIN: Record<string, Dict> = { blue, navy, white };

// shortcut: 組んでいるデッキのテーマをモジュールの値に持つ（compile() で 1 つずつ組む）。並べて組むなら、文脈のオブジェクトに移す
export const state = {
  /** 著作権表示と社名（呼ぶ側が useBrand で渡す） */
  brandCopyright: "",
  brandCompany: "",
  copyright: "",
  company: "",
  mono: MONO_DEFAULT,
  /** 出典の行頭（ja でなければ "Source: "） */
  sourceHead: "出典: ",
  /** FIXED の既定の値 → テーマの値 */
  swap: {} as Record<string, string>,
  /** テーマが書いた NAMED の値 */
  named: {} as Record<string, string>,
  /** 組むデッキの配色（枠 → 6 桁） */
  palette: { ...VISUAL } as Record<string, string>,
  /** {"cover"・"section": 番号 → [文字の幅 in か null, tone, 版面の名前か null]} */
  variants: {} as Record<string, Map<number, [number | null, string, string | null]>>,
  /** 組み込みとテーマの pageLayouts・footer を合わせた値（useTheme） */
  layouts: layoutDefs({}) as LayoutDefs,
  /** 版面とフッターの重なり（組むときに警告する） */
  layoutWarns: [] as string[],
  /** 角丸の半径（in。テーマの cornerRadius） */
  radius: CORNER_RADIUS,
};

/** 全ページの著作権表示と表紙の社名。useTheme の前に呼ぶ。 */
export function useBrand(copyright: string, company = ""): void {
  state.brandCopyright = state.copyright = copyright;
  state.brandCompany = state.company = company;
}

export function needBrand(): void {
  brandNeed(state.copyright);
}

const HEX6 = /^[0-9A-Fa-f]{6}$/;

export const rgb = (h: string) => ({ red: parseInt(h.slice(0, 2), 16) / 255, green: parseInt(h.slice(2, 4), 16) / 255, blue: parseInt(h.slice(4, 6), 16) / 255 });
export const emu = (v: number) => ({ magnitude: pyRound(v * EMU), unit: "EMU" });
export const pt = (v: number) => ({ magnitude: v, unit: "PT" });

/** FIXED の既定の値なら、デッキのテーマの値。ほかはそのまま。 */
export function fixed<T>(c: T): T {
  return typeof c === "string" ? ((state.swap[c.toUpperCase()] ?? c) as T) : c;
}

const lookup = (c: string): string => (c in state.named ? state.named[c]! : fixed(NAMED[c] ?? c));

/** 役割の名前か 6 桁の色を、組むデッキの 6 桁にする。 */
export function hexOf(c: string): string {
  const k = lookup(c);
  return state.palette[k] ?? k;
}

/** 役割の名前ならテーマの色、6 桁ならその色。 */
export function paint(c: string): Dict {
  const k = lookup(c);
  return (SLOTS as readonly string[]).includes(k) ? { themeColor: k } : { rgbColor: rgb(k) };
}

/** 番号の数字の色。WHITE・TEXT・NAVY の順に、塗りとのコントラストが need に届く最初のもの。届かなければ WHITE か 000000 の高いほう。 */
export function numInk(fill: string, need = 3): string {
  const hx = hexOf(fill);
  if (!HEX6.test(hx)) return WHITE;
  const score: Record<string, number> = {};
  for (const ink of [WHITE, TEXT, NAVY, "000000"]) {
    const h = hexOf(ink);
    score[ink] = HEX6.test(h) ? contrast(h, hx) : 0;
  }
  return [WHITE, TEXT, NAVY].find((ink) => score[ink]! >= need) ?? (score["000000"]! > score[WHITE]! ? "000000" : WHITE);
}

/** デッキ p のマスターの配色（枠 → 6 桁）。 */
export function scheme(p: Dict): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of (p.masters?.length ? p.masters : [{}])[0]?.pageProperties?.colorScheme?.colors ?? [])
    if ("color" in c) out[c.type] = ["red", "green", "blue"].map((k) => pyRound((c.color[k] ?? 0) * 255).toString(16).toUpperCase().padStart(2, "0")).join("");
  return out;
}

export function usePalette(p: Dict): void {
  state.palette = { ...VISUAL, ...scheme(p) };
}

export function numberStyle(oid: string, color = SUB): Dict[] {
  return [
    { updateTextStyle: { objectId: oid, textRange: { type: "ALL" }, style: { fontSize: pt(COPYRIGHT_PT), foregroundColor: { opaqueColor: paint(color) } }, fields: "fontSize,foregroundColor" } },
    { updateParagraphStyle: { objectId: oid, textRange: { type: "ALL" }, style: { lineSpacing: 100, spaceAbove: pt(0), spaceBelow: pt(0) }, fields: "lineSpacing,spaceAbove,spaceBelow" } },
  ];
}

export function place(sid: string, x: number, y: number, w: number, h: number, sx = 1, sy = 1): Dict {
  return { pageObjectId: sid, size: { width: emu(w), height: emu(h) }, transform: { scaleX: sx, scaleY: sy, translateX: pyRound(x * EMU), translateY: pyRound(y * EMU), unit: "EMU" } };
}

/** parts の書式を updateTextStyle の style と fields にする。ページへのリンク（数か {page}）は finish で付ける。 */
export function runStyle(st: Dict, color: string): [Dict, string] {
  const style: Dict = {}, fields: string[] = [];
  if ("bold" in st) (style.bold = st.bold), fields.push("bold");
  if ("size" in st) (style.fontSize = pt(st.size)), fields.push("fontSize");
  if (typeof st.link === "string") style.link = { url: st.link };
  if ("link" in st) (style.underline = true), fields.push("link", "underline");
  if ("color" in st || "link" in st) (style.foregroundColor = { opaqueColor: paint(st.color ?? color) }), fields.push("foregroundColor");
  return [style, fields.join(",")];
}

/** s の中の ASCII の続きを等幅の書体にする updateTextStyle（位置は UTF-16。JS の添字のまま）。 */
export function monoReqs(oid: string, s: string, cell: Dict | null = null): Dict[] {
  const loc = cell ? { cellLocation: cell } : {};
  return [...s.matchAll(/[ -~]+/g)].map((m) => ({
    updateTextStyle: { objectId: oid, ...loc, textRange: { type: "FIXED_RANGE", startIndex: m.index, endIndex: m.index + m[0].length }, style: { fontFamily: state.mono }, fields: "fontFamily" },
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

export function layoutMarks(p: Dict): [Dict, RegExpMatchArray][] {
  const out: [Dict, RegExpMatchArray][] = [];
  for (const l of p.layouts ?? [])
    for (const e of l.pageElements ?? []) {
      const m = (e.description ?? "").match(LAYOUT_MARK);
      if (m) out.push([l, m]);
    }
  return out;
}

export function layoutMark(kind: string, n: number, l: Layout): string {
  // w=9.0 と書いた目印も 9 と書き直す。読めば同じ値なので、themeDiff もページのハッシュも変わらない（test: 目印の数の表記）
  return `ai-deck-factory layout=${kind}:${n}` + (l.w ? ` w=${l.w}` : "") + (l.tone ? ` tone=${l.tone}` : "") + (l.pageLayout ? ` pageLayout=${l.pageLayout}` : "");
}

/** {"cover:1": レイアウト} の形の {(種類, 番号): レイアウト}。 */
export function deckLayouts(p: Dict): Map<string, Dict> {
  const out = new Map<string, Dict>();
  for (const [l, m] of layoutMarks(p)) out.set(`${m[1]}:${parseInt(m[2]!, 10)}`, l);
  return out;
}

/** 表紙・扉のパターン（文字の幅と地の明るさ）を、デッキの目印から決める。 */
export function useLayouts(p: Dict): void {
  state.variants = {};
  for (const [, m] of layoutMarks(p)) (state.variants[m[1]!] ??= new Map()).set(parseInt(m[2]!, 10), [m[3] ? parseFloat(m[3]) : null, m[4] ?? "dark", m[5] ?? null]);
}

// ---- テーマのファイル ----
const COLOR_KEYS = [...Object.keys(ROLE), ...Object.keys(FIXED), ...Object.keys(NAMED)];

/** テーマのファイル path（kind theme）を確かめて、テーマの表にする。 */
export function readTheme(path: string): Theme {
  return inputFile(path, () => {
    const stem = basename(path).replace(/\.[^.]*$/, "");
    if (!/^[A-Za-z0-9_-]+$/.test(stem)) throw new OdError(`${path}: テーマのファイルの名前は英数字と - _ だけにする（名前がテーマの名前）`);
    const t = themeOf(readJson(path), path);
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
    throw new OdError(`${path}: ファイルの先頭は {"apiVersion": "${API_VERSION}", "kind": "theme", …}`);
  const { apiVersion: _v, kind: _k, $schema: _s, ...rest } = o;
  if (rest.colors && typeof rest.colors === "object") rest.colors = themeColorsFromRoles(rest.colors, `${path}（theme）`); // 中では 内部の名前で持つ
  specCheck(rest, SPEC_THEME, `${path}（theme）`);
  for (const [n, l] of Object.entries(rest.pageLayouts ?? {}) as [string, any][])
    if (n === "section" || l?.extends === "section") throw new OdError(`${path}（theme）.pageLayouts.${n}: section は divider に変わった`);
  for (const k of ["cover", "divider"]) for (const l of rest[k] ?? [])
    if (l?.pageLayout === "section") throw new OdError(`${path}（theme）.${k}.pageLayout: section は divider に変わった`);
  const input = themeLayoutNames(rest, "divider", "section");
  const t: Theme = {};
  for (const [k, v] of Object.entries(input)) if (k !== "colors") t[k] = v;
  for (const [k, v] of Object.entries((rest.colors ?? {}) as Record<string, string>)) t[k] = v.toUpperCase();
  for (const k of ["cover", "section"]) if (k in t) t[k] = t[k].map((l: unknown) => (typeof l === "string" ? { layout: l } : l));
  const covers = new Set((t.cover ?? []).map((l: Layout) => l.layout));
  const both = [...new Set((t.section ?? []).map((l: Layout) => l.layout))].filter((l) => covers.has(l)).sort();
  if (both.length) throw new OdError(`${path}: レイアウト「${both.join("」「")}」が cover と divider の両方にある。どちらか一方に書く`);
  themeValues(t);
  themeFont(t);
  const defs = layoutDefs(t, `${path}（theme）`);
  for (const k of ["cover", "section"] as const)
    (t[k] ?? []).forEach((l: Layout, i: number) => { if (l.pageLayout !== undefined) checkPattern(defs, k, l.pageLayout, `${path}（theme）.${k === "section" ? "divider" : k}[${i}]`); });
  return t;
}

/** 呼ぶ側が渡したテーマのファイル（wsFiles）のうち、テーマ name のもの。組み込みに勝つ。 */
export const wsTheme = (name: string, wsFiles: string[] = []): string | undefined => wsFiles.find((f) => basename(f) === `${name}.json` && isFile(f));

export function themeNames(wsFiles: string[] = []): string[] {
  const b = Object.keys(BUILTIN).map((n) => `${n}.json`).sort();
  return [...new Set([...b, ...wsFiles.map((f) => basename(f)).filter((f) => f.endsWith(".json")).sort()].map((f) => f.slice(0, -5)))];
}

export function loadTheme(name: string | null | undefined, wsFiles: string[] = []): Theme | null {
  if (!name) return null;
  const f = wsTheme(name, wsFiles);
  if (f) return readTheme(f);
  return Object.hasOwn(BUILTIN, name) ? themeOf(structuredClone(BUILTIN[name]), `${name}.json`) : null;
}

/** テーマの表 t の 12 の枠の色。書いていない役割は navy の色。 */
export function themeSlots(t: Theme): Record<string, string> {
  const out = { ...VISUAL };
  for (const k of Object.keys(ROLE)) if (k in t) out[ROLE[k]!] = t[k];
  return out;
}

/** マスターの配色・書体・表紙と扉の目印に入らない値（テーマの目印の JSON）。 */
export function themeExtras(t: Theme): Dict {
  const c: Dict = {};
  for (const k of [...Object.keys(FIXED), ...Object.keys(NAMED)]) if (k in t) c[k] = t[k];
  const out: Dict = {};
  for (const k of ["description", "mono", "copyright", "company", "cornerRadius"]) if (k in t) out[k] = t[k];
  if (Object.keys(c).length) out.colors = c;
  for (const k of ["footer", "pageLayouts"]) if (k in t) out[k] = t[k]; // 書いたとおりに（組み込みと合わせない。書いたかどうかで動きが変わる項目がある）
  return out;
}

export const themeMark = (name: string, t: Theme): string => `ai-deck-factory theme=${name} ` + JSON.stringify(themeExtras(t));

/** プレゼン p が持つテーマの表（read_theme の形）。 */
export function themeFrom(p: Dict): Theme {
  const sch = scheme(p), t = markValues(p);
  t.font = deckFont(p);
  for (const [r, s] of Object.entries(ROLE)) if (s in sch) t[r] = sch[s];
  const marks = layoutMarks(p).sort((a, b) => (a[1][1]! < b[1][1]! ? -1 : a[1][1]! > b[1][1]! ? 1 : parseInt(a[1][2]!, 10) - parseInt(b[1][2]!, 10)));
  for (const [l, m] of marks)
    (t[m[1]!] ??= []).push({ layout: l.layoutProperties?.displayName ?? "", ...(m[3] ? { w: parseFloat(m[3]) } : {}), tone: m[4] ?? "dark", ...(m[5] ? { pageLayout: m[5] } : {}) });
  return t;
}

/** テーマ t を当てたテンプレートの masters・layouts（presentations.get の形）。lint・dry が Google を読まずに見る。 */
export function themePages(name: string, t: Theme): Pages {
  const font = themeFont(t);
  const num = (oid: string, desc: string) => ({ objectId: oid, description: desc, shape: { placeholder: { type: "SLIDE_NUMBER" }, text: { textElements: [{ textRun: { content: "\n", style: { fontFamily: font } } }] } } });
  const lay = (oid: string, title: string, desc: string, fill: string | null = null) => ({
    objectId: oid, layoutProperties: { displayName: title, masterObjectId: "theme_m" }, pageElements: [num(oid + "_n", desc)],
    ...(fill ? { pageProperties: { pageBackgroundFill: { solidFill: { color: { themeColor: fill } } } } } : {}),
  });
  // ponytail: 表紙・扉の地は、地の明るさの代表の色で塗る（写真や図形の地は見ない）
  const tone: Record<string, string> = { dark: NAVY, accent: RED, light: BG };
  return {
    masters: [{ objectId: "theme_m", pageProperties: { colorScheme: { colors: Object.entries(themeSlots(t)).map(([k, v]) => ({ type: k, color: rgb(v) })) } }, pageElements: [num("theme_m_n", themeMark(name, t))] }],
    layouts: [lay("theme_blank", BLANK, themeMark(name, t)), ...["cover", "section"].flatMap((k) => (t[k] ?? []).map((l: Layout, i: number) => lay(`theme_${k}${i + 1}`, l.layout, layoutMark(k, i + 1, l), tone[l.tone ?? "dark"]!)))],
  };
}

/** テーマの表 t の固定の色（名前 → 6 桁）。FIXED は書いていなければ既定の値、NAMED は書いたものだけ。 */
export function themeFixed(t: Theme): Record<string, string> {
  const bad = COLOR_KEYS.slice(Object.keys(ROLE).length).filter((k) => k in t && !/^#?[0-9A-Fa-f]{6}$/.test(String(t[k])));
  if (bad.length) throw new OdError(`テーマの ${bad.join(", ")} が 6 桁の 16 進の色でない（例: "TEXT": "37352F"）`);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(FIXED)) out[k] = String(t[k] ?? v).replace(/^#+/, "").toUpperCase();
  for (const k of Object.keys(NAMED)) if (k in t) out[k] = String(t[k]).replace(/^#+/, "").toUpperCase();
  return out;
}

/** テーマの表 t の、組むときに引く値（固定の色, 著作権表示, 等幅の書体）。 */
export function themeValues(t: Theme): [Record<string, string>, string, string] {
  const c = "copyright" in t ? t.copyright : state.brandCopyright;
  if ("copyright" in t && typeof c !== "string") throw new OdError(`テーマの copyright ${JSON.stringify(c)} は文字列でない（例: "copyright": "© 2026 Acme, Inc. All rights reserved."）`);
  return [themeFixed(t), c, themeMono(t)];
}

/** テーマの表 t の固定の色・著作権表示・等幅の書体で組む。Deck を作る前に呼ぶ。 */
export function useTheme(t: Theme): void {
  const [colors, copyright, mono] = themeValues(t);
  state.copyright = copyright;
  state.mono = mono;
  useMono(mono);
  state.company = "company" in t ? t.company : state.brandCompany;
  state.swap = {};
  for (const k of Object.keys(FIXED)) if (colors[k] !== FIXED[k]) state.swap[FIXED[k]!] = colors[k]!;
  state.named = {};
  for (const k of Object.keys(NAMED)) if (k in colors) state.named[k] = colors[k]!;
  state.radius = t.cornerRadius ?? CORNER_RADIUS;
  state.layouts = layoutDefs(t);
  state.layoutWarns = layoutWarnings(state.layouts);
  for (const k of ["cover", "section"]) { // パターンの版面は、テーマに書いた値が勝つ（保存したテンプレートの目印は、作ったときの値）
    const vs = state.variants[k];
    if (vs && Array.isArray(t[k])) (t[k] as Layout[]).forEach((l, i) => { const v = vs.get(i + 1); if (v) vs.set(i + 1, [v[0], v[1], l.pageLayout ?? null]); });
  }
}

/** ページ番号の枠の [左, 上, 幅, 高さ]（in）。枠の内側の余白が 0 なので、上端を INSET 下げて著作権表示の文字の上端にそろえる。template の styles と build の確かめが使う。 */
export function numberPlace(f: Footer): [number, number, number, number] {
  return footerFrames(f).pageNumber;
}

/** ページ番号の枠 e を numberPlace に置く変形（applyMode ABSOLUTE。縮尺は枠の今の大きさから）。 */
export function numberTransform(e: Dict, f: Footer): Dict {
  const [x, y, w, h] = numberPlace(f), size = e.size;
  return { updatePageElementTransform: { objectId: e.objectId, applyMode: "ABSOLUTE", transform: {
    scaleX: (w * EMU) / size.width.magnitude, scaleY: (h * EMU) / size.height.magnitude, translateX: pyRound(x * EMU), translateY: pyRound(y * EMU), unit: "EMU" } } };
}

/** テーマ t が footer.pageNumber を書いていれば、デッキ p のマスター・Blank・表紙と扉のレイアウトのページ番号の枠のうち、位置が違うものを置き直す要求。
 * テーマの目印と別に、枠の実際の位置（transform と size。DECK_FIELDS で読む）と比べる。書いていなければ []（テンプレートの位置のまま）。 */
export function numberReqs(t: Theme, p: Dict): Dict[] {
  if (!t.footer || typeof t.footer !== "object" || !("pageNumber" in t.footer)) return [];
  const f = layoutDefs(t).footer, [x, y, w, h] = numberPlace(f).map((v) => pyRound(v * EMU));
  const [master, blank, extras] = deckParts(p);
  const els = [master, blank].flatMap((pg) => (pg?.pageElements ?? []).filter(isNum));
  for (const l of Object.values(extras).flat()) { const e = (l.pageElements ?? []).find(isNum); if (e) els.push(e); }
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.0005 * EMU; // Google は 3,000,000 EMU の正方形の縮尺を小数 4 けたに丸めて返す（高さ 256032 EMU が 255900 になる。2026-12-03）
  return els.filter((e) => e.size).flatMap((e) => {
    const tr = e.transform ?? {}, sw = e.size.width.magnitude * (tr.scaleX ?? 1), sh = e.size.height.magnitude * (tr.scaleY ?? 1);
    if (tr.unit === "EMU" && near(tr.translateX ?? 0, x!) && near(tr.translateY ?? 0, y!) && near(sw, w!) && near(sh, h!)) return [];
    return [numberTransform(e, f)];
  });
}

export function usePages(p: Dict): void {
  useLayouts(p);
  usePalette(p);
  useFont(deckFont(p));
}

export type ContextOpts = { themeFiles?: string[]; title?: string; pages?: Pick<Pages, "masters" | "layouts">; deck?: Pick<Pages, "masters" | "layouts"> };

/** 組む・見るデッキのテーマを決める（Google を読まない。テーマはファイルから。deck を渡せば、そのデッキが持つ値から）。戻り: [テーマの名前, テーマの表, masters・layouts]。 */
export function deckContext(name = "navy", o: ContextOpts = {}): [string, Theme, Pages] {
  const t = o.deck ? themeFrom(o.deck) : loadTheme(name, o.themeFiles);
  if (t === null)
    throw new OdError(`テーマ ${name} のファイルがない（${themeNames(o.themeFiles).join(", ")}。テーマのファイル ${name}.json を書いて --theme-file で渡す）`);
  // pages は保存したテンプレートの masters・layouts（手元で装飾まで描く）。なければテーマから作る
  const p: Pages = { title: o.title ?? "", ...(o.deck ?? o.pages ?? themePages(name, t)) };
  usePages(p);
  useTheme(t);
  return [name, t, p];
}

/** 組む requests の書体 FONT を font にする（fontFamily の値だけ）。 */
export function refont(o: any, font: string): any {
  if (Array.isArray(o)) return o.map((v) => refont(v, font));
  if (o && typeof o === "object") return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "fontFamily" && v === FONT ? font : refont(v, font)]));
  return o;
}

/** deck の要求に、デッキ p の書体と、Blank・表紙・扉のレイアウトの ID を入れたもの）。 */
export function resolved(deck: { reqs: Dict[] }, p: Dict): Dict[] {
  const kinds = new Map<string, string>();
  for (const [k, l] of deckLayouts(p)) {
    const [kind, n] = k.split(":");
    kinds.set(l.objectId, `@${kind!.toUpperCase()}${n}`);
  }
  const ls = p.layouts.filter((l: Dict) => isBlank(l) && !kinds.has(l.objectId));
  const layout = ls.find((l: Dict) => l.layoutProperties.displayName === BLANK)?.objectId ?? (p.layouts.length === kinds.size + 1 && ls.length ? ls[0].objectId : null);
  if (!layout) throw new OdError(`レイアウト「${BLANK}」がない。kumu new で作ったデッキではない（kumu new で作り直す）`);
  const lay: Record<string, string> = { "@LAYOUT": layout };
  for (const [i, k] of kinds) lay[k] = i;
  const raw = JSON.stringify(deck.reqs);
  const miss = [...new Set([...raw.matchAll(/"(@(?:COVER|SECTION)\d+)"/g)].map((m) => m[1]!))].filter((k) => !(k in lay)).sort();
  if (miss.length) throw new OdError(`デッキに表紙・扉のパターン ${miss.join(", ")} のレイアウトがない（テンプレートを作り直す前に複製したデッキ）。番号を変えるか、kumu new で作り直す`);
  return JSON.parse(JSON.stringify(refont(deck.reqs, deckFont(p))).replace(/"(@LAYOUT|@COVER\d+|@SECTION\d+)"/g, (_, k: string) => JSON.stringify(lay[k])));
}

// ---- テーマを当てる ----

/** xs に x があるか（dict は値で比べる）。 */
export const pyIn = (x: unknown, xs: readonly unknown[]): boolean => xs.some((y) => y === x || isDeepStrictEqual(y, x));

/** テーマの表 t を、テーマのファイルの形（apiVersion・kind と colors の入れ子）にする（read_theme の逆）。 */
export function themeFile(t: Theme): Dict {
  if (t.pageLayouts && Object.hasOwn(t.pageLayouts, "divider"))
    throw new OdError("テーマの書き出し: 保存済みのカスタム版面 divider は、公開 JSON の組み込み名 divider と衝突する。カスタム版面とその参照先を別名へ移行してから書き出す（保存済みテンプレートの読み戻しはできる）");
  const out: Dict = { apiVersion: API_VERSION, kind: "theme" };
  for (const k of THEME_KEYS) {
    if (k === "colors") {
      const colors: Dict = {};
      for (const c of COLOR_KEYS) if (c in t) colors[c] = t[c];
      if (Object.keys(colors).length) out[k] = themeColorsToRoles(colors);
    } else if (k in t) out[k] = t[k];
  }
  return themeLayoutNames(out, "section", "divider");
}

const markNum = (m: RegExpMatchArray) => parseInt(m[2]!, 10);

/** デッキ p の [マスター, Blank のレイアウト, {"cover"・"section": [レイアウト, …]}（番号の順）]。テーマを当てる枠（themeReqs）。Blank がなければ null。 */
export function deckParts(p: Dict): [Dict, Dict | null, Record<string, Dict[]>] {
  const marks = layoutMarks(p);
  const marked = new Set(marks.map(([l]) => l.objectId));
  const ls = (p.layouts ?? []).filter((l: Dict) => isBlank(l) && !marked.has(l.objectId));
  const blank = ls.find((l: Dict) => l.layoutProperties?.displayName === BLANK) ?? ls[0] ?? null;
  const extras: Record<string, Dict[]> = {};
  for (const [l, m] of [...marks].sort((a, b) => markNum(a[1]) - markNum(b[1]))) (extras[m[1]!] ??= []).push(l);
  return [p.masters[0], blank, extras];
}

const isNum = (e: Dict) => { const ph = placeholders({ pageElements: [e] }); return ph.length === 1 && ph[0] === "SLIDE_NUMBER"; };

/** マスター master と、レイアウト blank・表紙と扉のパターン extras を、テーマ t の配色・書体・目印にする要求。目印はページ番号の枠の代替テキストに書く。template と build が送る。 */
export function themeReqs(name: string, t: Theme, master: Dict, blank: Dict | null, extras: Record<string, Dict[]>): Dict[] {
  const font = themeFont(t);
  const reqs: Dict[] = [{ updatePageProperties: { objectId: master.objectId, pageProperties: { colorScheme: { colors: Object.entries(themeSlots(t)).map(([k, v]) => ({ type: k, color: rgb(v) })) } }, fields: "colorScheme.colors" } }];
  const marks: Record<string, string> = {};
  for (const pg of [master, blank]) for (const e of pg?.pageElements ?? []) if (isNum(e)) marks[e.objectId] = themeMark(name, t);
  for (const [k, ls] of Object.entries(extras)) {
    const vs: Layout[] = t[k] ?? [];
    ls.slice(0, vs.length).forEach((l, i) => { // 目印はページ番号の枠に書く（2 つ目は template の strip が消した）
      const e = (l.pageElements ?? []).find(isNum);
      if (e) marks[e.objectId] = layoutMark(k, i + 1, vs[i]!);
    });
  }
  const mb = [master, blank];
  for (const pg of [master, blank, ...Object.values(extras).flat()]) {
    for (const e of pg?.pageElements ?? []) {
      const ph = e.shape?.placeholder?.type;
      if (!ph || (!pyIn(pg, mb) && !(e.objectId in marks))) continue; // 表紙・扉のほかの枠は template の strip が消した
      reqs.push({ updateTextStyle: { objectId: e.objectId, textRange: { type: "ALL" }, style: { fontFamily: font }, fields: "fontFamily" } });
      if (ph === "SLIDE_NUMBER") reqs.push({ updatePageElementAltText: { objectId: e.objectId, description: marks[e.objectId] } });
    }
  }
  return reqs;
}

/** [slides-component-020] デッキ p のマスターとテーマのファイルの値 t の違い（値の違うキーの並び。同じなら []）。build がマスターをそろえる（themeReqs）。
 * 表紙・扉のパターンが違えば止める（図形やロゴはテンプレートのレイアウトにしかない）。 */
export function themeDiff(name: string, t: Theme, p: Dict): string[] {
  const want = themeFrom(themePages(name, t)), have = themeFrom(p);
  if (isDeepStrictEqual(want, have)) return [];
  const pats = (x: Theme) => Object.fromEntries(["cover", "section"].map((k) => [k, (x[k] ?? []).map((l: Layout) => l.layout)]));
  if (!isDeepStrictEqual(pats(want), pats(have)))
    throw new OdError(`テーマ ${name} の表紙・扉のパターン ${JSON.stringify(pats(want))} が、デッキのもの ${JSON.stringify(pats(have))} と違う。マスターの色と書体だけでは合わせられないので、`
      + `kumu template ${name} --presentation <テンプレート> でテンプレートを合わせ直し、kumu new で作り直す`);
  const bare = ["cover", "section"].flatMap((k) => (t[k] ?? []).filter((l: Layout) => !("tone" in l)).map((l: Layout) => l.layout));
  if (bare.length) throw new OdError(`テーマ ${name} のファイルの表紙・扉「${bare.join("」「")}」に地の明るさ（tone）がない。kumu template ${name} --presentation <テンプレート> --write-theme <フォルダ> で測って書き込んでから組む`);
  return [...new Set([...Object.keys(want), ...Object.keys(have)])].filter((k) => !isDeepStrictEqual(want[k], have[k]));
}
