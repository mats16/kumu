// プレゼンテーションのマスター・レイアウトとテーマの相互変換。
import { cssTheme, type SlideTheme } from "./css/theme.ts";
import { KumuError } from "@kumu/core/errors";
import type { Author } from "@kumu/core/author";
import { defaultCopyright } from "@kumu/core/copyright";
import { type VirtualFS } from "@kumu/core/fs";
import { FONT, FONT_EM, JP_FONTS, themeFont } from "@kumu/core/brand";
import { type SourceOrigin } from "@kumu/core/origin";
import { roundHalfEven } from "@kumu/core/py";
import { BLANK } from "./layout/constants.ts";
import { INVERSE, FIXED, NAMED, ROLE } from "@kumu/elements/palette";
import { footerFrames, layoutDefs, type LayoutDefs, type Footer } from "@kumu/elements/layouts";
import { layoutWarnings } from "./layout/page-layout.ts";

import { createElementTheme, rgb, themeSlots, type Dict, type Theme, type ElementTheme, type ElementThemeOptions, type Pattern, type ThemeSelection, type ResolvedTheme } from "@kumu/elements/theme";

/** 組むときのパターン（書かない値を既定にしたもの） */
export type Variant = { tone: string; pageLayout: string | null; bg: string };
export type ThemeContext = ElementTheme & {
  readonly brandCopyright: string;
  readonly brandCompany: string;
  readonly copyright: string;
  readonly author: Readonly<Author>;
  /** 出典の行頭（ja でなければ "Source: "） */
  readonly sourceHead: string;
  /** {"cover"・"section": パターンの並び（1 番から）}。テーマが書かなければ空（1 番だけの既定のパターン） */
  readonly variants: Readonly<Record<string, Variant[]>>;
  /** 組み込みとテーマの pageLayouts・footer を合わせた値 */
  readonly layouts: LayoutDefs;
  /** 版面とフッターの重なり（組むときに警告する） */
  readonly layoutWarns: readonly string[];
};

export function createThemeContext(t: Theme = {}, o: ElementThemeOptions & {
  copyright?: string;
  company?: string;
  author?: Author;
  themeSource?: Pick<ResolvedTheme, "baseDir" | "label">;
} = {}): ThemeContext {
  const brandCopyright = o.copyright ?? "", brandCompany = o.company ?? o.author?.company ?? "";
  const company = t.company ?? brandCompany;
  const copyright = t.copyright ?? (brandCopyright || defaultCopyright(company));
  const layouts = { ...layoutDefs(t), ...(o.themeSource ? { themeBaseDir: o.themeSource.baseDir, themeLabel: o.themeSource.label } : {}) };
  const layoutWarns = layoutWarnings(layouts);
  const variants: Record<string, Variant[]> = {};
  for (const k of ["cover", "section"])
    if (Array.isArray(t[k]) && t[k].length) variants[k] = (t[k] as Pattern[]).map((l) => ({ tone: l.tone ?? "dark", pageLayout: l.pageLayout ?? null, bg: l.backgroundColor ?? INVERSE }));
  return {
    ...createElementTheme(t, o), brandCopyright, brandCompany, copyright, author: { ...o.author, company },
    sourceHead: "出典: ", variants, layouts, layoutWarns,
  };
}

/** presentations.get の形の masters・layouts（と title）。 */
export type Pages = { title?: string; masters: Dict[]; layouts: Dict[] };

/** テーマの目印。マスターのページ番号の枠の代替テキストに、名前と theme_extras の JSON を書く。 */
export const THEME_MARK = /kumu theme=([A-Za-z0-9_-]+)(?: (\{.*\}))?/s;

/** デッキ p のマスターの配色（枠 → 6 桁）。 */
export function scheme(p: Dict): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of (p.masters?.length ? p.masters : [{}])[0]?.pageProperties?.colorScheme?.colors ?? [])
    if ("color" in c) out[c.type] = ["red", "green", "blue"].map((k) => roundHalfEven((c.color[k] ?? 0) * 255).toString(16).toUpperCase().padStart(2, "0")).join("");
  return out;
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


/** マスターの配色・書体に入らない値（テーマの目印の JSON）。 */
export function themeExtras(t: Theme): Dict {
  const c: Dict = {};
  for (const k of [...Object.keys(FIXED), ...Object.keys(NAMED)]) if (k in t) c[k] = t[k];
  const out: Dict = {};
  for (const k of ["description", "mono", "copyright", "company", "cornerRadius", "requiresCss"]) if (k in t) out[k] = t[k];
  if (Object.keys(c).length) out.colors = c;
  for (const k of ["footer", "badgeSlot", "pageLayouts", "cover", "section"]) if (k in t) out[k] = t[k]; // 書いたとおりに（組み込みと合わせない。書いたかどうかで動きが変わる項目がある）
  return out;
}

export const themeMark = (name: string, t: Theme): string => `kumu theme=${name} ` + JSON.stringify(themeExtras(t));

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


/** ページ番号の枠の [左, 上, 幅, 高さ]（in）。枠の内側の余白が 0 なので、上端を INSET 下げて著作権表示の文字の上端にそろえる。new の styles と build の確かめが使う。 */
export function numberPlace(f: Footer): [number, number, number, number] {
  return footerFrames(f).pageNumber;
}

export type ContextOptions = {
  themeDirs?: string[];
  deckFile?: string;
  deckOrigin?: SourceOrigin;
  title?: string;
  themeFromDeck?: Pick<Pages, "masters" | "layouts">;
  copyright?: string;
  company?: string;
  author?: Author;
  fs?: VirtualFS;
  segmentJa?: (text: string) => ReadonlySet<number> | null;
};

export class MissingThemeCssError extends KumuError {}

export function checkSavedCss(remote: Dict, selection: ThemeSelection, localFile?: string) {
  if (localFile || selection.theme !== undefined || selection.theme_file !== undefined) return;
  if (selection.theme_name !== undefined && selection.theme_name !== deckTheme(remote)) return;
  if (markValues(remote).requiresCss) throw new MissingThemeCssError("This presentation uses CSS component rules. Restore the original inline CSS in theme or supply its stylesheet via theme_file or --theme-dir before updating it.");
}

export function resolveDeckTheme(input: ThemeSelection = {}, o: Pick<ContextOptions, "deckFile" | "themeDirs" | "themeFromDeck" | "fs"> & { origin?: SourceOrigin } = {}): SlideTheme {
  if (o.themeFromDeck) checkSavedCss(o.themeFromDeck, {});
  const preset = o.themeFromDeck && {
    name: typeof input.theme_name === "string" ? input.theme_name : deckTheme(o.themeFromDeck) ?? "navy",
    table: themeFrom(o.themeFromDeck), baseDir: null, label: "deck theme (theme)",
  };
  return preset ?? cssTheme(input, o);
}

/** 組む・見るデッキのテーマを決める（Google を読まない。テーマはファイルから。themeFromDeck を渡せば、そのデッキが持つ値から）。戻り: [テーマの名前, テーマの表, masters・layouts, ThemeContext, 解決元]。 */
export function deckContext(input: ThemeSelection = {}, o: ContextOptions = {}): [string, Theme, Pages, ThemeContext, SlideTheme] {
  const resolved = resolveDeckTheme(input, { ...o, origin: o.deckOrigin });
  const { name, table: t } = resolved;
  const p: Pages = { title: o.title ?? "", ...(o.themeFromDeck ?? themePages(name, t)) };
  const ctx = createThemeContext(t, { copyright: o.copyright, company: o.company, author: o.author, palette: scheme(p), font: deckFont(p), segmentJa: o.segmentJa, themeSource: resolved });
  return [name, t, p, ctx, resolved];
}
