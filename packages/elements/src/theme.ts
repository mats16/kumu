// テーマと配色のコンテキスト、テーマのファイル。
import { pathBasename as basename, defaultFs, inputFile, isFile, readJson, type VirtualFS } from "@kumu/core/fs";
import blue from "../themes/blue.json" with { type: "json" };
import navy from "../themes/navy.json" with { type: "json" };
import white from "../themes/white.json" with { type: "json" };
import { themeFont, themeMono, WHITE, TEXT } from "@kumu/core/brand";
import { contrast } from "@kumu/core/color";
import { KumuError } from "@kumu/core/errors";
import { attachOrigins, childOrigin, cloneWithOrigins, getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { createTextMetrics, type TextMetrics } from "@kumu/core/text";
import { checkInlineTheme, checkThemeSelection, DECK_THEME_KEYS, isDict, SPEC_THEME, specCheck } from "./spec/schema.ts";
import { specColor } from "./spec/md.ts";
import { API_VERSION } from "./spec/vocabulary.ts";
import { FIXED, NAMED, INVERSE, ROLE, VISUAL, ACCENT, ON_ACCENT } from "./palette.ts";
import { checkPattern, layoutDefs } from "./layouts.ts";

export type Dict = Record<string, any>;
/** 表紙・扉のパターン（テーマの cover・divider の 1 つ）。backgroundColor は内部の色の名前（読むときに直す） */
export type Pattern = { pageLayout?: string; tone?: string; backgroundColor?: string };
/** テーマの表（colors を開いた平らな dict。read_theme の形）。 */
export type Theme = Dict;
export type ThemeSelection = { theme?: unknown; theme_name?: unknown; theme_file?: unknown };
export const themeSelection = (deck: Record<string, unknown>): ThemeSelection => Object.fromEntries(DECK_THEME_KEYS.filter((k) => Object.hasOwn(deck, k)).map((k) => [k, deck[k]]));
export type ResolvedTheme = { name: string; table: Theme; file?: string; baseDir: string | null; label: string };
/** 組み込みのテーマのファイルの中身（ファイルを読まずに、ブラウザーでも使えるように） */
const BUILTIN: Record<string, Dict> = { blue, navy, white };
const COLOR_KEYS = [...Object.keys(ROLE), ...Object.keys(FIXED), ...Object.keys(NAMED)];

/** 1 回のコンパイルで共有する不変のテーマ・配色・字幅コンテキスト。 */
export type ElementTheme = {
  readonly font: string;
  readonly mono: string;
  /** FIXED の既定の値 → テーマの値 */
  readonly swap: Readonly<Record<string, string>>;
  /** テーマが書いた NAMED の値 */
  readonly named: Readonly<Record<string, string>>;
  /** 組むデッキの配色（枠 → 6 桁） */
  readonly palette: Readonly<Record<string, string>>;
  /** 角丸の半径（in。テーマの cornerRadius） */
  readonly radius: number;
  /** テーマの書体と等幅書体に基づく字幅・文節分割 */
  readonly metrics: TextMetrics;
};

export type ElementThemeOptions = {
  palette?: Record<string, string>;
  font?: string;
  segmentJa?: (text: string) => ReadonlySet<number> | null;
};

/** テーマの表 t と ブランド設定から不変の ElementTheme を作る。 */
export function createElementTheme(t: Theme = {}, o: ElementThemeOptions = {}): ElementTheme {
  const [colors, , mono] = themeValues(t);
  const swap: Record<string, string> = {};
  for (const k of Object.keys(FIXED)) if (colors[k] !== FIXED[k]) swap[FIXED[k]!] = colors[k]!;
  const named: Record<string, string> = {};
  for (const k of Object.keys(NAMED)) if (k in colors) named[k] = colors[k]!;
  const palette: Record<string, string> = { ...VISUAL, ...o.palette };
  const font = o.font ?? themeFont(t);
  const radius = t.cornerRadius ?? 0.1;
  const metrics = createTextMetrics(font, mono, o.segmentJa);
  return { font, mono, swap, named, palette, radius, metrics };
}

export const DEFAULT_THEME_CONTEXT: ElementTheme = createElementTheme({});

const HEX6 = /^[0-9A-Fa-f]{6}$/;

export const rgb = (h: string) => ({ red: parseInt(h.slice(0, 2), 16) / 255, green: parseInt(h.slice(2, 4), 16) / 255, blue: parseInt(h.slice(4, 6), 16) / 255 });

/** FIXED の既定の値なら、デッキのテーマの値。ほかはそのまま。 */
export function fixed<T>(c: T, ctx: ElementTheme = DEFAULT_THEME_CONTEXT): T {
  return typeof c === "string" ? ((ctx.swap[c.toUpperCase()] ?? c) as T) : c;
}

const lookup = (c: string, ctx: ElementTheme): string => (c in ctx.named ? ctx.named[c]! : fixed(NAMED[c] ?? c, ctx));

/** 役割の名前か 6 桁の色を、組むデッキの 6 桁にする。 */
export function hexOf(c: string, ctx: ElementTheme = DEFAULT_THEME_CONTEXT): string {
  if (c.startsWith("#")) return c.slice(1);
  const k = lookup(c, ctx);
  return ctx.palette[k] ?? k;
}

/** 番号の数字の色。WHITE・TEXT・INVERSE の順に、塗りとのコントラストが need に届く最初のもの。届かなければ WHITE か 000000 の高いほう。 */
export function numInk(fill: string, need = 3, ctx: ElementTheme = DEFAULT_THEME_CONTEXT): string {
  const hx = hexOf(fill, ctx);
  if (!HEX6.test(hx)) return WHITE;
  const score: Record<string, number> = {};
  for (const ink of [WHITE, TEXT, INVERSE, "000000"]) {
    const h = hexOf(ink, ctx);
    score[ink] = HEX6.test(h) ? contrast(h, hx) : 0;
  }
  return [WHITE, TEXT, INVERSE].find((ink) => score[ink]! >= need) ?? (score["000000"]! > score[WHITE]! ? "000000" : WHITE);
}

/** 番号の丸と札の文字色。ACCENT の地は ON_ACCENT、ほかは pt に応じたコントラストで numInk が選ぶ。 */
export function markInk(fill: string, pt: number, ctx: ElementTheme = DEFAULT_THEME_CONTEXT): string {
  return fill === ACCENT ? ON_ACCENT : numInk(fill, pt >= 11 ? 3 : 4.5, ctx);
}

/** 札の文字色。候補の色が 4.5:1 に届かないか ACCENT の地なら、番号の丸と同じ markInk で選ぶ。 */
export function badgeInk(fill: string, ink: string, pt: number, ctx: ElementTheme = DEFAULT_THEME_CONTEXT): string {
  return fill !== ACCENT && contrast(hexOf(ink, ctx), hexOf(fill, ctx)) >= 4.5 ? ink : markInk(fill, pt, ctx);
}

// ---- テーマのファイル ----

/** テーマのファイル path（kind theme）を確かめて、テーマの表にする。 */
export function readTheme(path: string, fs: VirtualFS = defaultFs): Theme {
  return inputFile(path, () => {
    const stem = basename(path).replace(/\.[^.]*$/, "");
    if (!/^[A-Za-z0-9_-]+$/.test(stem)) throw new KumuError(`${path}: the theme filename defines its name. Use only letters, digits, hyphens and underscores.`);
    checkThemeName(stem, path);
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

/** ファイルと直書きのテーマを検証して平らな表にする（label はエラーの場所）。 */
export function themeOf(o: any, label: string, inline = false, origin?: SourceOrigin): Theme {
  origin ??= getOrigin(o);
  const at = (...keys: (string | number)[]) => keys.reduce<SourceOrigin | undefined>((p, k) => p && childOrigin(p, k), origin);
  if (!inline && (!o || typeof o !== "object" || Array.isArray(o) || o.apiVersion !== API_VERSION || o.kind !== "theme"))
    throw new KumuError(`${label}: expected {"apiVersion": "${API_VERSION}", "kind": "theme", …}`);
  const rest = inline ? o : Object.fromEntries(Object.entries(o).filter(([k]) => !["apiVersion", "kind", "$schema"].includes(k)));
  const where = inline ? label : `${label} (theme)`;
  if (inline) checkInlineTheme(rest, where, origin);
  for (const k of Object.keys(rest.colors && typeof rest.colors === "object" ? rest.colors : {}))
    if (!COLOR_KEYS.includes(k)) throw new KumuError(`${where}: unknown color role ${k}. Allowed roles: ${COLOR_KEYS.join(", ")}`, at("colors", k));
  specCheck(rest, SPEC_THEME, where, null, origin);
  for (const [n, l] of Object.entries(rest.pageLayouts ?? {}) as [string, any][])
    if (n === "section" || l?.extends === "section") throw new KumuError(`${where}.pageLayouts.${n}: replace section with divider`, at("pageLayouts", n, ...(n === "section" ? [] : ["extends"])));
  for (const k of ["cover", "divider"]) for (const [i, l] of (rest[k] ?? []).entries())
    if (l?.pageLayout === "section") throw new KumuError(`${where}.${k}.pageLayout: replace section with divider`, at(k, i, "pageLayout"));
  const input = themeLayoutNames(rest, "divider", "section");
  const t: Theme = {};
  for (const [k, v] of Object.entries(input)) if (k !== "colors") t[k] = v;
  for (const [k, v] of Object.entries((rest.colors ?? {}) as Record<string, string>)) t[k] = v.toUpperCase();
  for (const k of ["cover", "section"]) if (k in t) t[k] = t[k].map((l: Pattern) => (l.backgroundColor ? { ...l, backgroundColor: specColor(l.backgroundColor) } : l)); // Deck が塗る名前にする
  themeValues(t, "", origin);
  themeFont(t, at("font"));
  const defs = layoutDefs(t, where, origin);
  for (const k of ["cover", "section"] as const)
    (t[k] ?? []).forEach((l: Pattern, i: number) => { if (l.pageLayout !== undefined) checkPattern(defs, k, l.pageLayout, `${where}.${k === "section" ? "divider" : k}[${i}]`, at(k === "section" ? "divider" : k, i, "pageLayout")); });
  return t;
}

function checkThemeName(name: string, where: string, origin?: SourceOrigin): void {
  if (name === "inline") throw new KumuError(`${where}: inline is reserved for inline themes. Choose a different theme name or filename, or set theme to an object.`, origin);
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new KumuError(`${where}: theme names allow only letters, digits, hyphens and underscores. Use theme_file for a path.`, origin);
}

/** 名前を探索フォルダの先頭から探す（相対フォルダは fs.cwd() 基準）。 */
export function wsTheme(name: string, themeDirs: string[] = [], fs: VirtualFS = defaultFs): string | undefined {
  checkThemeName(name, "theme");
  for (const dir of themeDirs) {
    if (typeof dir !== "string" || /\.json$/i.test(dir)) throw new KumuError(`themeDirs: ${JSON.stringify(dir)} is not a search directory. Pass a directory to --theme-dir or set theme_file in deck.json for a single file.`);
  }
  return themeDirs.map((dir) => fs.resolve(dir, `${name}.json`)).find((f) => isFile(f, fs));
}

export function themeNames(): string[] {
  return Object.keys(BUILTIN).sort();
}

export function loadTheme(name: string | null | undefined, themeDirs: string[] = [], fs: VirtualFS = defaultFs): Theme | null {
  if (!name) return null;
  const f = wsTheme(name, themeDirs, fs);
  if (f) return readTheme(f, fs);
  return Object.hasOwn(BUILTIN, name) ? themeOf(structuredClone(BUILTIN[name]), `${name}.json`) : null;
}

/** 名前・パス・直書きを同じ形へ解く。 */
export function resolveTheme(input: ThemeSelection = {}, o: { sourceFile?: string; themeDirs?: string[]; fs?: VirtualFS; origin?: SourceOrigin; preset?: ResolvedTheme } = {}): ResolvedTheme {
  const fs = o.fs ?? defaultFs, label = o.sourceFile ?? "deck";
  const origin = o.origin ?? { ...(o.sourceFile ? { file: o.sourceFile } : {}), pointer: "" };
  const at = (key: string) => childOrigin(origin, key);
  checkThemeSelection(input, label, origin);
  if (Object.hasOwn(input, "theme") && !isDict(input.theme)) throw new KumuError(`${label}.theme: expected a theme object. Use theme_name for a name or theme_file for a path.`, at("theme"));
  for (const key of ["theme_name", "theme_file"] as const)
    if (Object.hasOwn(input, key) && (typeof input[key] !== "string" || !input[key])) throw new KumuError(`${label}.${key}: expected a nonempty string`, at(key));
  if (o.preset) return o.preset;
  if (isDict(input.theme)) {
    const body = cloneWithOrigins(input.theme);
    attachOrigins(body, origin.file, at("theme").pointer);
    return { name: "inline", table: themeOf(body, `${label}.theme`, true, at("theme")), baseDir: o.sourceFile ? fs.dirname(o.sourceFile) : fs.cwd(), label: `${label}.theme` };
  }
  if (typeof input.theme_file === "string") {
    const file = fs.resolve(o.sourceFile ? fs.dirname(o.sourceFile) : fs.cwd(), input.theme_file);
    return { name: basename(file).replace(/\.[^.]*$/, ""), table: readTheme(file, fs), file, baseDir: fs.dirname(file), label: `${file} (theme)` };
  }
  const name = typeof input.theme_name === "string" ? input.theme_name : "navy";
  checkThemeName(name, `${label}.theme_name`, at("theme_name"));
  const table = loadTheme(name, o.themeDirs, fs);
  if (!table) {
    const searched = (o.themeDirs ?? []).map((dir) => {
      const path = fs.resolve(dir, `${name}.json`);
      return `${path} (${fs.exists(path) ? "found" : "missing"})`;
    });
    throw new KumuError(`${label}.theme_name: theme ${name} not found. Built-ins: ${themeNames().join(", ")}. Searched: ${searched.join(", ") || "none"}. Pass the directory containing ${name}.json to --theme-dir, set theme_file in deck.json or supply a theme object.`, at("theme_name"));
  }
  const file = typeof table.$file === "string" ? table.$file : undefined;
  return { name, table, ...(file ? { file } : {}), baseDir: file ? fs.dirname(file) : null, label: `${file ?? name} (theme)` };
}

/** テーマの表 t の 12 の枠の色。書いていない役割は navy の色。 */
export function themeSlots(t: Theme): Record<string, string> {
  const out = { ...VISUAL };
  for (const k of Object.keys(ROLE)) if (k in t) out[ROLE[k]!] = t[k];
  return out;
}

/** テーマの表 t の固定の色（名前 → 6 桁）。FIXED は書いていなければ既定の値、NAMED は書いたものだけ。 */
export function themeFixed(t: Theme): Record<string, string> {
  const bad = COLOR_KEYS.slice(Object.keys(ROLE).length).filter((k) => k in t && !/^#?[0-9A-Fa-f]{6}$/.test(String(t[k])));
  if (bad.length) throw new KumuError(`Expected six-digit hex colors for theme roles ${bad.join(", ")}, e.g. "TEXT": "37352F"`);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(FIXED)) out[k] = String(t[k] ?? v).replace(/^#+/, "").toUpperCase();
  for (const k of Object.keys(NAMED)) if (k in t) out[k] = String(t[k]).replace(/^#+/, "").toUpperCase();
  return out;
}

/** テーマの表 t の、組むときに引く値（固定の色, 著作権表示, 等幅の書体）。 */
export function themeValues(t: Theme, brandCopyright = "", origin?: SourceOrigin): [Record<string, string>, string, string] {
  const c = "copyright" in t ? t.copyright : brandCopyright;
  if ("copyright" in t && typeof c !== "string") throw new KumuError(`Invalid theme copyright ${JSON.stringify(c)}. Use a string, e.g. "copyright": "© 2026 Acme, Inc. All rights reserved."`);
  return [themeFixed(t), c, themeMono(t, origin ? childOrigin(origin, "mono") : undefined)];
}
