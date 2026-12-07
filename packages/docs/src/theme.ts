// 版面・名前付きスタイル・色・書体。モジュールの値は書き換えず、Theme の値を作って Doc に持たせる。
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { FONT, MONO_DEFAULT, RULE, TEXT, WHITE, themeFont, themeMono } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import { roundHalfEven } from "@kumu/core/py";

export const NAVY = "1B3139", SUB = "5A6F77", PANEL = "EEEDE9"; // テーマ navy の DARK1・ACCENT5・LIGHT2。Docs にはテーマの色がない
export const RED_TEXT = "CC2B17"; // ***赤の太字***。白の地で 4.5:1 に届く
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

export const STANDARD = "standard"; // 組み込みのテーマ（既定の値）。doc.md に theme: standard とも書ける
export const DEFAULT_NOTE = "既定。A4・本文 10.5pt・濃紺の見出し・濃紺の地の表の見出しの行（deck-design → docs）";
export const API_VERSION = "docs/v1";
export const COLOR_ROLES: Record<string, string> = {
  HEAD: "題と見出し", TEXT: "本文", SUB: "補助（副題・図表の題・出典・引用・フッター）", RULE: "罫線と引用の線", PANEL: "コードの地",
  RED_TEXT: "***赤の太字***", TABLE_HEAD: "表の見出しの行の地", TABLE_HEAD_TEXT: "表の見出しの行の文字",
};
export const STYLE_KEYS: Record<string, StyleName> = { TITLE: "TITLE", SUBTITLE: "SUBTITLE", H1: "HEADING_1", H2: "HEADING_2", H3: "HEADING_3", BODY: "NORMAL_TEXT" };
const STYLE_PROPS = ["size", "color", "above", "below", "spacing"] as const;

export type ThemeFile = {
  description?: string; font?: string; mono?: string; colors?: Record<string, string>;
  page?: [number, number]; margins?: [number, number]; styles?: Record<string, Partial<Record<(typeof STYLE_PROPS)[number], number | string>>>;
};

/** テーマのファイル（kind theme）を確かめて読む。書けない値は、場所を付けてまとめて止める（組む前に）。色のコントラストでは止めない（会社の文書のテンプレートの色に合わせるので）。 */
export function readTheme(path: string): ThemeFile {
  if (!/^[A-Za-z0-9_-]+$/.test(basename(path, extname(path)))) throw new KumuError(`${path}: テーマのファイルの名前は英数字と - _ だけにする（名前がテーマの名前）`);
  let o: any;
  try {
    o = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new KumuError(`${path}: 読めない（${(e as Error).message}）`);
  }
  if (!o || typeof o !== "object" || Array.isArray(o) || o.apiVersion !== API_VERSION || o.kind !== "theme")
    throw new KumuError(`${path}: ファイルの先頭は {"apiVersion": "${API_VERSION}", "kind": "theme", …}`);
  const num = (v: unknown, pos = false) => typeof v === "number" && (pos ? v > 0 : v >= 0);
  const hex6 = (v: unknown) => typeof v === "string" && /^[0-9A-Fa-f]{6}$/.test(v);
  const isDict = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  const bad: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (k === "apiVersion" || k === "kind") continue;
    if (["description", "font", "mono"].includes(k)) {
      if (typeof v !== "string") bad.push(`${k}: 文字列でない`);
    } else if (k === "page" || k === "margins") {
      if (!(Array.isArray(v) && v.length === 2 && v.every((x) => num(x, k === "page")))) bad.push(`${k}: [${k === "page" ? "幅, 高さ" : "上下, 左右"}]（mm）の 2 つの数でない`);
    } else if (k === "colors" && isDict(v)) {
      for (const [c, x] of Object.entries(v as object))
        if (!(c in COLOR_ROLES)) bad.push(`colors.${c}: 知らない役割（${Object.keys(COLOR_ROLES).join("・")}）`);
        else if (!hex6(x)) bad.push(`colors.${c}: 6 桁の 16 進の色でない（# は付けない）`);
    } else if (k === "styles" && isDict(v)) {
      for (const [n, props] of Object.entries(v as object)) {
        if (!(n in STYLE_KEYS)) bad.push(`styles.${n}: 知らないスタイル（${Object.keys(STYLE_KEYS).join("・")}）`);
        else if (!isDict(props)) bad.push(`styles.${n}: {"size": …} の形でない`);
        else
          for (const [q, x] of Object.entries(props as object)) {
            if (!(STYLE_PROPS as readonly string[]).includes(q)) bad.push(`styles.${n}.${q}: 知らないキー（${STYLE_PROPS.join("・")}）`);
            else if (q === "color" && !hex6(x)) bad.push(`styles.${n}.color: 6 桁の色でない`);
            else if (q !== "color" && !num(x, q === "size" || q === "spacing")) bad.push(`styles.${n}.${q}: 0 以上の数でない（大きさと行間は 0 より大きく）`);
          }
      }
    } else bad.push(`${k}: ${k === "colors" || k === "styles" ? "形が違う" : "知らないキー（description・font・mono・colors・page・margins・styles）"}`);
  }
  if (bad.length) throw new KumuError(`${path}: ` + bad.join("。"));
  themeFont(o), themeMono(o); // 書体の確かめ方はスライドと同じ（和文を描けない書体、リガチャのある等幅を止める）
  return o;
}

/** テーマのファイルの値を base に重ねる。書いていない値は base のまま。styles に color を書かなければ、題と見出しは HEAD、副題は SUB、本文は TEXT。 */
export function loadTheme(t: ThemeFile, base: Theme = defaultTheme()): Theme {
  const c = Object.fromEntries(Object.entries(t.colors ?? {}).map(([k, v]) => [k, v.toUpperCase()]));
  const page: [number, number] = t.page ? [t.page[0], t.page[1]] : base.page;
  const [marginTb, marginLr] = t.margins ?? [base.marginTb, base.marginLr];
  const textMm = roundHalfEven(page[0] - 2 * marginLr, 1);
  const out: Theme = {
    page, marginTb, marginLr, textMm, scale: textMm / 150, font: themeFont(t), mono: themeMono(t),
    head: c.HEAD ?? base.head, text: c.TEXT ?? base.text, sub: c.SUB ?? base.sub, rule: c.RULE ?? base.rule, panel: c.PANEL ?? base.panel, red: c.RED_TEXT ?? base.red,
    tableHead: [c.TABLE_HEAD ?? base.tableHead[0], c.TABLE_HEAD_TEXT ?? base.tableHead[1]], styles: { ...base.styles },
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
export function themeNamed(name: string, files: Record<string, string>): Theme {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new KumuError(`テーマの名前 ${JSON.stringify(name)} は英数字と - _ だけにする（themes/docs/<名前>.json のファイルの名前）`);
  if (files[name]) return loadTheme(readTheme(files[name]));
  if (name !== STANDARD) throw new KumuError(`テーマ ${name} がない（--theme-file で ${name}.json を渡す）。kumu-docs themes が一覧を出す`);
  return defaultTheme();
}
