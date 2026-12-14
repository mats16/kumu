// 版面・名前付きスタイル・色・書体。モジュールの値は書き換えず、Theme の値を作って Doc に持たせる。
import { defaultFs, pathBasename, type VirtualFS } from "@kumu/core/fs";
const basename = (p: string, ext = "") => pathBasename(p).slice(0, ext ? -ext.length : undefined);
const extname = (p: string) => /\.[^.\/]+$/.exec(p)?.[0] ?? "";
import { FONT, MONO_DEFAULT, RULE, TEXT, WHITE, themeFont, themeMono } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import { attachOrigins, childOrigin, getOrigin } from "@kumu/core/origin";
import { roundHalfEven } from "@kumu/core/py";
import { s, validateObject } from "@kumu/core/schema";

export const NAVY = "1B3139", SUB = "5A6F77", PANEL = "EEEDE9"; // テーマ navy の DARK1・ACCENT5・LIGHT2。Docs にはテーマの色がない
export const RED_TEXT = "CC2B17"; // <mark>強調の色の太字</mark>。白の地で 4.5:1 に届く
export const BODY_PT = 10.5, SMALL_PT = 9, CODE_PT = 9.5, COVER_PT = 30, COPYRIGHT_PT = 9; // 本文、図表の題・出典・表の中、コード、表紙の題、著作権表示
export const TIGHT = 80, CODE_LS = 85; // 表の中・図表の題・出典の行間と、コードの行間（%）

export type StyleName = "TITLE" | "SUBTITLE" | "HEADING_1" | "HEADING_2" | "HEADING_3" | "NORMAL_TEXT";
/** 大きさ、太字、色、上の空き、下の空き、行間（%）。行送りは「字の 1.88 倍 × 行間の %」（Noto Sans JP） */
export type Style = [number, boolean, string, number, number, number];

export interface Theme {
  page: [number, number]; // 用紙の幅・高さ（mm）
  marginTb: number;
  marginLr: number;
  textMm: number; // 本文の幅
  scale: number; // 図の幅は本文の幅 150 mm で書く。本文の幅が変わったら、この比で広げる
  font: string;
  mono: string;
  head: string;
  text: string;
  sub: string;
  rule: string;
  panel: string;
  red: string;
  tableHead: [string, string]; // 表の見出しの行の地と文字の色
  styles: Record<StyleName, Style>;
}

export const defaultTheme = (): Theme => ({
  page: [210, 297], marginTb: 25, marginLr: 30, textMm: 150, scale: 1, font: FONT, mono: MONO_DEFAULT,
  head: NAVY, text: TEXT, sub: SUB, rule: RULE, panel: PANEL, red: RED_TEXT, tableHead: [NAVY, WHITE],
  styles: {
    TITLE: [20, true, NAVY, 0, 4, 75],
    SUBTITLE: [11, false, SUB, 0, 18, 100],
    HEADING_1: [15, true, NAVY, 20, 8, 75],
    HEADING_2: [12.5, true, NAVY, 16, 6, 75],
    HEADING_3: [11, true, NAVY, 12, 4, 75],
    NORMAL_TEXT: [BODY_PT, false, TEXT, 0, 6, 100],
  },
});

export const STANDARD = "standard"; // 組み込みのテーマ（既定の値）。doc.json に "theme": "standard" とも書ける
export const DEFAULT_NOTE = "Default. A4, 10.5pt body text, navy headings and navy table header backgrounds (deck-design → docs).";
export const API_VERSION = "docs/v1";
export const COLOR_ROLES: Record<string, string> = {
  HEADING: "Title and headings", TEXT: "Body text", MUTED: "Secondary text (subtitle, captions, citations, quotes and footer)", RULE: "Rules and quote borders", PANEL: "Code background",
  ACCENT_TEXT: "<mark>Bold accent text</mark>", TABLE_HEADER: "Table header background", TABLE_HEADER_TEXT: "Table header text",
};
export const STYLE_KEYS: Record<string, StyleName> = { TITLE: "TITLE", SUBTITLE: "SUBTITLE", H1: "HEADING_1", H2: "HEADING_2", H3: "HEADING_3", BODY: "NORMAL_TEXT" };
const STYLE_PROPS = ["size", "color", "above", "below", "spacing"] as const;

export type ThemeFile = {
  description?: string; font?: string; mono?: string; colors?: Record<string, string>;
  page?: [number, number]; margins?: [number, number]; styles?: Record<string, Partial<Record<(typeof STYLE_PROPS)[number], number | string>>>;
};

const DOC_THEME_OPT = {
  apiVersion: s.string(),
  kind: s.string(),
  description: s.string(),
  font: s.string(),
  mono: s.string(),
  page: s.tuple([s.positiveNumber(), s.positiveNumber()], "two positive numbers [width, height] in mm"),
  margins: s.tuple([s.nonNegativeNumber(), s.nonNegativeNumber()], "two nonnegative numbers [vertical, horizontal] in mm"),
  colors: s.custom<Record<string, string>>("colors", "map from role to six-digit hexadecimal color without #", (v): v is Record<string, string> => !!v && typeof v === "object" && !Array.isArray(v)),
  styles: s.custom<Record<string, Record<string, number | string>>>("styles", "map from style name to {size, color, above, below, spacing}", (v): v is Record<string, Record<string, number | string>> => !!v && typeof v === "object" && !Array.isArray(v)),
} as const;

const DOC_COLOR_SCHEMA = Object.fromEntries(Object.keys(COLOR_ROLES).map((k) => [k, s.hex6()]));
const DOC_STYLE_SCHEMA = {
  size: s.positiveNumber("positive number in pt"),
  color: s.hex6(),
  above: s.nonNegativeNumber("nonnegative number in pt"),
  below: s.nonNegativeNumber("nonnegative number in pt"),
  spacing: s.positiveNumber("positive percentage"),
} as const;

/** テーマのファイル（kind theme）を @kumu/core/schema で確かめて読む。色のコントラストでは止めない（会社の文書のテンプレートの色に合わせるので）。 */
export function readDocTheme(path: string, fs: VirtualFS = defaultFs): ThemeFile {
  if (!/^[A-Za-z0-9_-]+$/.test(basename(path, extname(path)))) throw new KumuError(`${path}: Use only letters, digits, - and _ in the theme filename. The filename determines the theme name.`, { file: path, pointer: "" });
  let o: any;
  try {
    o = JSON.parse(fs.readText(path));
  } catch (e) {
    throw new KumuError(`${path}: Could not read theme (${(e as Error).message})`, { file: path, pointer: "" });
  }
  attachOrigins(o, path);
  if (!o || typeof o !== "object" || Array.isArray(o) || o.apiVersion !== API_VERSION || o.kind !== "theme")
    throw new KumuError(`${path}: Expected {"apiVersion": "${API_VERSION}", "kind": "theme", …} at the top level`, { file: path, pointer: "" });
  validateObject(o, {}, DOC_THEME_OPT, { loc: path, origin: getOrigin(o) });
  if (o.colors !== undefined) validateObject(o.colors, {}, DOC_COLOR_SCHEMA, { loc: `${path}.colors`, origin: getOrigin(o.colors) });
  if (o.styles !== undefined) {
    const stylesOrigin = getOrigin(o.styles);
    validateObject(o.styles, {}, Object.fromEntries(Object.keys(STYLE_KEYS).map((k) => [k, s.custom("style", 'object of the form {"size": …}', (v): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v))])), { loc: `${path}.styles`, origin: stylesOrigin });
    for (const [n, props] of Object.entries(o.styles)) {
      validateObject(props, {}, DOC_STYLE_SCHEMA, { loc: `${path}.styles.${n}`, origin: getOrigin(props) ?? (stylesOrigin ? childOrigin(stylesOrigin, n) : undefined) });
    }
  }
  themeFont(o), themeMono(o); // 書体の確かめ方はスライドと同じ（和文を描けない書体、リガチャのある等幅を止める）
  return o;
}

/** テーマのファイルの値を base に重ねる。書いていない値は base のまま。styles に color を書かなければ、題と見出しは HEADING、副題は MUTED、本文は TEXT。 */
export function resolveDocTheme(t: ThemeFile, base: Theme = defaultTheme()): Theme {
  const c = Object.fromEntries(Object.entries(t.colors ?? {}).map(([k, v]) => [k, v.toUpperCase()]));
  const page: [number, number] = t.page ? [t.page[0], t.page[1]] : base.page;
  const [marginTb, marginLr] = t.margins ?? [base.marginTb, base.marginLr];
  const textMm = roundHalfEven(page[0] - 2 * marginLr, 1);
  const out: Theme = {
    page, marginTb, marginLr, textMm, scale: textMm / 150, font: themeFont(t), mono: themeMono(t),
    head: c.HEADING ?? base.head, text: c.TEXT ?? base.text, sub: c.MUTED ?? base.sub, rule: c.RULE ?? base.rule, panel: c.PANEL ?? base.panel, red: c.ACCENT_TEXT ?? base.red,
    tableHead: [c.TABLE_HEADER ?? base.tableHead[0], c.TABLE_HEADER_TEXT ?? base.tableHead[1]], styles: { ...base.styles },
  };
  for (const [key, name] of Object.entries(STYLE_KEYS)) {
    const [size, bold, , above, below, spacing] = base.styles[name];
    const col = ({ SUBTITLE: out.sub, NORMAL_TEXT: out.text } as Record<string, string>)[name] ?? out.head;
    const p = { size, color: col, above, below, spacing, ...t.styles?.[key] } as { size: number; color: string; above: number; below: number; spacing: number };
    out.styles[name] = [p.size, bold, p.color.toUpperCase(), p.above, p.below, p.spacing];
  }
  return out;
}

/** テーマの名前 → ファイルのパス（ファイルの名前がテーマの名前）。 */
export const themeIndex = (files: string[]): Record<string, string> => Object.fromEntries(files.map((f) => [basename(f, extname(f)), f]));

/** 名前のテーマ。files（themeIndex）になければ、standard は既定の値、ほかは止める。 */
export function themeNamed(name: string, files: Record<string, string>, fs: VirtualFS = defaultFs): Theme {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new KumuError(`Invalid theme name ${JSON.stringify(name)}. Use only letters, digits, - and _ in themes/docs/<name>.json.`);
  if (files[name]) return resolveDocTheme(readDocTheme(files[name], fs));
  if (name !== STANDARD) throw new KumuError(`Theme ${name} not found. Pass --theme-file ${name}.json or run kumu-docs themes to list themes.`);
  return defaultTheme();
}
