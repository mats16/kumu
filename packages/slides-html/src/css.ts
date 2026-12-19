import { parseHTML } from "linkedom";
import { KumuError } from "@kumu/core/errors";
import type { readHtml } from "./source.ts";

export type Styles = Record<string, string>;
const fields = new Set(
  "position left top width height min-height margin padding border border-radius background background-color color font font-size font-weight font-family font-style line-height text-align align-content align-items align-self gap text-decoration display box-sizing white-space fill stroke stroke-width stroke-dasharray rx ry".split(
    " ",
  ),
);
const sides = ["top", "right", "bottom", "left"];
const fontFields = ["font-weight", "font-size", "line-height", "font-family"];
export function fail(message: string): never {
  throw new KumuError(message);
}

function declarations(text: string) {
  return text
    .split(";")
    .filter(s => s.trim())
    .map(s => {
      const i = s.indexOf(":"),
        name = s.slice(0, i).trim(),
        value = s.slice(i + 1).trim();
      if (i < 1 || !value || /[!{}\\]/.test(value)) fail("Unsupported declaration: " + s + ". Use simple static CSS without !important.");
      if (!fields.has(name) && !/^--[\w-]+$|^(padding|margin)-(left|top|right|bottom)$/.test(name))
        fail("Unsupported CSS property " + name + ". Use absolute parts with vertical flow inside.");
      return [name === "background-color" ? "background" : name, value] as const;
    });
}

export function resolve(value: string, vars: Styles, path: string[] = []): string {
  if (path.length > 32 || value.length > 16384) fail("CSS variable expansion is too large.");
  let result = "",
    at = 0;
  for (const m of value.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) {
    const key = m[1]!;
    if (!Object.hasOwn(vars, key) || path.includes(key)) fail("Missing or cyclic CSS variable " + key + ".");
    result += value.slice(at, m.index) + resolve(vars[key]!, vars, [...path, key]);
    if (result.length > 16384) fail("CSS variable expansion is too large.");
    at = m.index! + m[0].length;
  }
  return result + value.slice(at);
}

export function px(value: string, base?: number): number {
  if (value === "0") return 0;
  if (/^-?(?:\d+\.?\d*|\.\d+)px$/.test(value)) return parseFloat(value);
  if (base !== undefined && /^\d+(\.\d+)?%$/.test(value)) return (parseFloat(value) * base) / 100;
  const m = /^calc\(([\d.]+px)\s+([+-])\s+([\d.]+px)\)$/.exec(value);
  if (m) return px(m[1]!) + (m[2] === "+" ? 1 : -1) * px(m[3]!);
  return fail("Use a pixel length. Received " + value + ".");
}

const colors: Styles = {
  black: "000000",
  white: "FFFFFF",
  red: "FF0000",
  blue: "0000FF",
  green: "008000",
  gray: "808080",
  yellow: "FFFF00",
  orange: "FFA500",
  navy: "000080",
};
export function hex(value: string): string {
  if (/^#([\da-f]{3}|[\da-f]{6})$/i.test(value))
    return (value.length === 4 ? value.slice(1).replace(/./g, "$&$&") : value.slice(1)).toUpperCase();
  if (Object.hasOwn(colors, value.toLowerCase())) return colors[value.toLowerCase()]!;
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(value);
  if (rgb && rgb.slice(1).every(v => +v <= 255))
    return rgb
      .slice(1)
      .map(v => (+v).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  return fail("Use an opaque #RGB, #RRGGBB or rgb() color. Received " + value + ".");
}

export function cascade(doc: ReturnType<typeof readHtml>, defaults: Styles, baseCss: string) {
  const { document } = parseHTML("<html><head></head><body>" + doc.pages.map(p => p.markup).join("") + "</body></html>");
  [document.documentElement, document.body].forEach((e, i) => Object.entries(doc.attrs[i]!).forEach(([k, v]) => e.setAttribute(k, v)));
  const rules = new Map<Element, { layer: number; rank: number; props: ReturnType<typeof declarations> }[]>();
  // 共通の詳細なセレクターも、原稿側では単純な指定で上書きできる。
  for (const [layer, sheet] of [baseCss, doc.css].entries()) {
    let css = sheet.replace(/\/\*[\s\S]*?\*\//g, "").trim();
    while (css) {
      const m = /^([^{}]+)\{([^{}]*)\}/.exec(css);
      if (!m) fail("Invalid CSS. Use flat selector rules.");
      const props = declarations(m[2]!);
      for (let selector of m[1]!.split(",")) {
        selector = selector.trim();
        const low = selector === ":where(:root)";
        if (low) selector = ":root";
        if (!/^[\w. #*>:\[\]\s-]+$/.test(selector) || /:(?!root\b|first-child\b|last-child\b|only-child\b)|\[(?!data-slide\])/.test(selector))
          fail("Unsupported CSS selector " + selector + ". Use classes, IDs and child or descendant selectors.");
        const rank =
          (selector.match(/#/g)?.length ?? 0) * 1000000 +
          (selector.match(/[.\[:]/g)?.length ?? 0) * 1000 +
          (selector.match(/(?:^|[\s>])[a-z]/gi)?.length ?? 0);
        try {
          document.querySelectorAll(selector).forEach(e => {
            const list = rules.get(e) ?? [];
            list.push({ layer, rank: low ? 0 : rank, props });
            rules.set(e, list);
          });
        } catch {
          fail("Invalid CSS selector " + selector + ".");
        }
      }
      css = css.slice(m[0].length).trimStart();
    }
  }
  function style(e: Element, inherited: Styles, omitDefaults?: string[]) {
    const entries = (rules.get(e) ?? [])
      .sort((a, b) => a.layer - b.layer || a.rank - b.rank)
      .flatMap(r => r.layer === 0 && omitDefaults ? r.props.filter(([key]) => !omitDefaults.includes(key)) : r.props);
    entries.push(...declarations(e.getAttribute("style") ?? ""));
    const vars = { ...inherited };
    const local = new Map(entries.filter(([k]) => k.startsWith("--")));
    // 子で同名の変数を上書きしても親で宣言した別名の参照先は変わらない。
    if (local.size && e !== document.documentElement) {
      for (const [key, value] of Object.entries(inherited)) {
        if (!local.has(key)) vars[key] = value.replace(/var\(\s*(--[\w-]+)\s*\)/g, (ref, name) =>
          local.has(name) ? resolve(ref, inherited) : ref);
      }
    }
    for (const [k, v] of local) vars[k] = v;
    const raw: Styles = Object.create(null),
      values: Styles = Object.create(null);
    // 一括指定は個別のプロパティが一つでも採用される場合だけ展開する。
    for (const [k, v] of entries.reverse()) {
      if (k.startsWith("--")) continue;
      const keys = k === "margin" || k === "padding" ? sides.map(side => k + "-" + side) : k === "font" ? fontFields : [k];
      if (keys.every(key => Object.hasOwn(values, key))) continue;
      const val = resolve(v, vars);
      if (k === "margin" || k === "padding") {
        const a = val.split(/\s+/);
        if (a.length > 4) fail("Use one to four pixel lengths for " + k + ".");
        keys.forEach((key, i) => (values[key] ??= a[i] ?? a[i % 2] ?? a[0]!));
      } else if (k === "font") {
        const f = /^(?:(bold|normal|400|700)\s+)?([\d.]+px)(?:\/([\d.]+(?:px)?))?\s+(.+)$/.exec(val);
        if (!f) fail("Use font: 24px/1.2 var(--font-body).");
        const parts = [f[1] ?? "400", f[2], f[3] ?? "1.2", f[4]];
        keys.forEach((key, i) => (values[key] ??= parts[i]!));
      } else {
        raw[k] = v;
        values[k] = val;
      }
    }
    if (values.display && !["block", "inline", "flex"].includes(values.display))
      fail("Unsupported display: " + values.display + ". Use absolute parts with vertical flow inside.");
    if (values.display !== "flex" && (values.gap || values["align-items"]))
      fail("Set gap and align-items on the display:flex icon card only.");
    if (values["box-sizing"] && values["box-sizing"] !== "border-box") fail("Use box-sizing: border-box.");
    if (e.hasAttribute("hidden") || e.hasAttribute("data-raster")) fail("Remove hidden or data-raster. Use an SVG or PNG for decoration.");
    return { vars, raw, values };
  }
  const root = style(document.documentElement, defaults);
  return { document, style, root };
}
