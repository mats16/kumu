import navy from "./themes/navy.css" with { type: "text" };
import blue from "./themes/blue.css" with { type: "text" };
import white from "./themes/white.css" with { type: "text" };
import { FIXED, NAMED, ROLE } from "@kumu/elements/palette";
import { themeFont, themeMono } from "@kumu/core/brand";
import { TEXT_X } from "@kumu/core/scene";
import type { Footer } from "@kumu/elements/layouts";
import { layoutWarnings } from "@kumu/slides-core/layout/page-layout";
import { KumuError } from "@kumu/core/errors";
import { roundHalfEven } from "@kumu/core/py";
import { createThemeContext, deckContext, themePages, scheme, type ContextOptions } from "@kumu/slides-core/theme";
import { DEFAULT_THEME_CONTEXT, loadTheme, themeSelection, wsTheme, type Dict } from "@kumu/elements/theme";
import { cascade, hex, px, resolve, type Styles } from "./css.ts";
import type { readHtml } from "./source.ts";

const sheets: Record<string, string> = { navy, blue, white };
const names = Object.keys({ ...ROLE, ...FIXED, ...NAMED });
export const tokens = Object.fromEntries(names.map(k => [k, k === "STAGE_GA" ? "accent-2" : k.toLowerCase().replaceAll("_", "-")]));

// CSS は文字領域の px。Google の著作権表示には内側の余白があり、番号枠にはない。
function footerBox(vars: Styles, key: "copyright" | "page-number") {
  const length = (prop: string) => {
    const name = "--" + key + "-" + prop;
    return name in vars ? px(resolve(vars[name]!, vars)) : undefined;
  };
  const left = length("left"), top = length("top"), width = length("width"), height = length("height");
  const size = length("font-size");
  if (size !== undefined && size <= 0) throw new KumuError(`Use a positive --${key}-font-size.`);
  const copyright = key === "copyright";
  const xInset = copyright ? TEXT_X / 0.75 : 0;
  const box: Partial<Footer["copyright"]> = {};
  if (left !== undefined) box.x = (left - xInset) / 96 + (copyright ? 0.1 : 0);
  if (top !== undefined) box.y = (top - 9.6) / 96;
  if (width !== undefined) box.w = (width + 2 * xInset) / 96 - (copyright ? 0.2 : 0);
  if (height !== undefined || size !== undefined || Object.keys(box).length) {
    const line = (size ?? 12) * 1.2;
    if (height !== undefined && height < line) throw new KumuError(`Use --${key}-height of at least ${line}px for this font size.`);
    box.h = ((height ?? line) + (copyright ? 19.2 : 0)) / 96;
  }
  return { box, fontSize: (size ?? 12) * 0.75 };
}

export function cssTheme(data: Dict, doc: ReturnType<typeof readHtml>, o: ContextOptions) {
  const builtin = data.theme_name ?? "navy";
  const legacy =
    data.theme || data.theme_file || !Object.hasOwn(sheets, builtin) || wsTheme(builtin, o.themeDirs, o.fs)
      ? deckContext(themeSelection(data), o)
      : undefined;
  const name = legacy?.[0] ?? builtin;
  // 保存済みマスターの説明だけは同名の組み込みテーマと共有する。
  const base: Dict = legacy?.[1] ?? { description: loadTheme(name)?.description };
  let css = sheets[legacy ? "navy" : name]!;
  if (legacy) {
    const values = names.filter(k => k in base).map(k => `--${tokens[k]}:#${base[k]}`);
    values.push(`--font-body:"${legacy[3].font}"`, `--font-mono:"${legacy[3].mono}"`, `--corner-radius:${legacy[3].radius * 96}px`);
    css += "\n:where(:root){" + values.join(";") + "}";
  }
  const defaults: Styles = { "--ON_INVERSE": "#fff", "--cornerRadius": "var(--corner-radius)" };
  for (const k of names) defaults["--" + k] = "var(--" + tokens[k] + ")";
  const styles = cascade({ ...doc, css: css + "\n" + doc.css }, defaults);
  const vars = styles.root.vars;
  const read = (key: string) => resolve("var(--" + key + ")", vars);
  const colors: Styles = {};
  for (const k of names) {
    if ("--" + tokens[k] in vars) colors[k] = hex(read(tokens[k]!));
  }
  vars["--heading"] ??= "var(--inverse)";
  vars["--card"] ??= "#fff";
  vars["--on-accent"] ??= "#fff";
  vars["--on-inverse-muted"] ??= "var(--rule)";
  const family = (key: string) => read(key).replace(/^(['"])(.*)\1$/, "$2");
  const resolved = { colors, font: family("font-body"), mono: family("font-mono"), radius: px(read("corner-radius")) };
  const table: Dict = {
    ...base,
    ...resolved.colors,
    font: themeFont(resolved),
    mono: themeMono(resolved),
    cornerRadius: roundHalfEven(resolved.radius / 96, 6),
  };
  for (const key of Object.keys(FIXED)) if (table[key] === FIXED[key] && !(key in base)) delete table[key];
  if (!Number.isFinite(table.cornerRadius) || table.cornerRadius < 0) throw new KumuError("Use a non-negative --corner-radius.");
  if (!("mono" in base) && table.mono === DEFAULT_THEME_CONTEXT.mono) delete table.mono;
  if (!("cornerRadius" in base) && table.cornerRadius === DEFAULT_THEME_CONTEXT.radius) delete table.cornerRadius;
  const copyright = footerBox(vars, "copyright"), pageNumber = footerBox(vars, "page-number");
  const customFooter = Object.keys(vars).some(k => /^--(copyright|page-number)-(left|top|width|height|font-size|color|dark-color)$/.test(k));
  for (const [key, { box }] of Object.entries({ copyright, pageNumber })) {
    if (Object.keys(box).length) table.footer = { ...table.footer, [key]: { ...base.footer?.[key], ...box } };
  }
  const pages = themePages(name, table);
  const ctx = createThemeContext(table, {
    copyright: o.copyright,
    company: o.company,
    author: o.author,
    segmentJa: o.segmentJa,
    palette: scheme(pages),
    themeSource: legacy?.[4],
  });
  // HTML の本文は実測する。JSON 用の未使用レイアウトとは照合しない。
  const layoutWarns = layoutWarnings({ ...ctx.layouts, pageLayouts: {} });
  return { name, pages, ctx: { ...ctx, layoutWarns }, styles, customFooter, copyright, pageNumber };
}
