import { KumuError } from "@kumu/core/errors";
import { defaultFs, inputFile, isFile, pathBasename, type VirtualFS } from "@kumu/core/fs";
import { attachOrigins, childOrigin, type SourceOrigin } from "@kumu/core/origin";
import { FIXED, NAMED, ROLE, ROLE_COLOR_NAMES } from "@kumu/elements/palette";
import { BUILTIN, PAGE_H, PAGE_W, snap } from "@kumu/elements/layouts";
import { checkThemeSelection, type Obj } from "@kumu/elements/spec/schema";
import { themeOf, type ResolvedTheme, type ThemeSelection } from "@kumu/elements/theme";
import { cascade, parseCss, type StyleNode } from "./cascade.ts";
import navy from "../../themes/navy.css" with { type: "text" };
import blue from "../../themes/blue.css" with { type: "text" };
import white from "../../themes/white.css" with { type: "text" };

const builtins: Record<string, string> = { blue, navy, white };
const roles = Object.keys({ ...ROLE, ...FIXED, ...NAMED });
const structural = ["footer", "badgeSlot", "pageLayouts", "cover", "divider"];
const variable = (key: string) => "--" + key.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
const roleVariable = (role: string) => "--" + role.toLowerCase().replaceAll("_", "-");
const properties = ["color", "background-color", "border-color", "border-width", "border-radius", "font-family", "font-size", "font-weight", "text-align", "vertical-align", "gap", "padding", "line-height", "row-height", "title-font-size", "shape"];
export type Sheet = { source: string; rules: ReturnType<typeof parseCss>; root: StyleNode };
export type SlideTheme = ResolvedTheme & { sheet?: Sheet };

export function length(value: string, points: boolean, fail: (message: string) => never) {
  const match = /^(\d*\.?\d+)(px|pt|in)$/.exec(value);
  if (value === "0") return 0;
  if (!match || !Number.isFinite(Number(match[1]) * 72)) return fail(`Invalid length ${value}. Use px, pt or in.`);
  const units = match[2] === "in" ? 1 : match[2] === "pt" ? 72 : 96;
  return Number(match[1]) * (points ? 72 : 1) / units;
}

export function color(value: string, fail: (message: string) => never): string {
  if (ROLE_COLOR_NAMES.includes(value)) return value;
  if (/^#[a-fA-F0-9]{6}$/.test(value)) return value.toUpperCase();
  return fail(`Invalid color ${value}. Use #RRGGBB or a color role such as ACCENT.`);
}

function compile(source: string, name: string, label: string, origin: SourceOrigin, baseDir: string | null, file?: string): SlideTheme {
  const fail = (message: string): never => { throw new KumuError(`${label}: ${message}`, origin); };
  const rules = parseCss(source, label, origin, properties);
  for (const rule of rules) {
    const target = rule.path.at(-1)!;
    for (const declaration of rule.declarations) {
      if (declaration.name === "font-family" && target.type !== "root") declaration.fail("Set font-family on :root. Slides use one measured text font per deck.");
      if (declaration.name === "padding" && target.type === "page" && (rule.path.length !== 1 || target.attributes.length || target.id || target.classes.length)) declaration.fail("Use page { padding: ... } for the default layout or --page-layouts for named layouts.");
    }
  }
  const root = cascade(rules, "root", {});
  for (const role of ROLE_COLOR_NAMES) {
    if (!roles.includes(role) && root.variables.has(roleVariable(role)))
      fail(`${role} is fixed. Remove ${roleVariable(role)} and set color or background-color on the component instead.`);
  }
  if (root.variables.has("--section")) fail("Use --divider instead of --section.");
  const settings: Obj = {}, colors: Obj = {};
  for (const key of roles) {
    const value = root.variables.get(roleVariable(key));
    if (value === undefined) continue;
    if (!/^#[a-fA-F0-9]{6}$/.test(value)) fail(`Use a #RRGGBB value for ${roleVariable(key)}.`);
    colors[key] = value.slice(1);
  }
  for (const [key, role] of [["color", "TEXT"], ["background-color", "BACKGROUND"]] as const) {
    const declaration = root.properties.get(key);
    if (declaration) {
      if (!/^#[a-fA-F0-9]{6}$/.test(declaration.value)) declaration.fail(`Use #RRGGBB for :root ${key}.`);
      colors[role] = declaration.value.slice(1);
      root.properties.delete(key);
    }
  }
  if (Object.keys(colors).length) settings.colors = colors;
  for (const key of ["font", "mono", "description", "company", "copyright"]) {
    const value = (key === "font" ? root.properties.get("font-family")?.value : undefined) ?? root.variables.get(variable(key));
    if (value !== undefined) settings[key] = value.replace(/^(['"])(.*)\1$/, "$2");
  }
  const radius = root.properties.get("border-radius");
  if (radius) settings.cornerRadius = length(radius.value, false, radius.fail);
  for (const key of structural) {
    const value = root.variables.get(variable(key));
    if (value !== undefined) {
      try { settings[key] = JSON.parse(value); }
      catch { fail(`Use a JSON value for ${variable(key)}.`); }
    }
  }
  const padding = cascade(rules, "page", {}, root).properties.get("padding");
  if (padding && (settings.pageLayouts === undefined || typeof settings.pageLayouts === "object" && settings.pageLayouts !== null && !Array.isArray(settings.pageLayouts))) {
    const parts = padding.value.split(/\s+/).map(value => length(value, false, padding.fail));
    if (parts.length > 4) padding.fail("Specify one to four lengths for page padding.");
    const [top, right = top, bottom = top, left = right] = parts as [number, number?, number?, number?];
    const base = BUILTIN.page!, width = snap(PAGE_W - left - right);
    const bodyTop = snap(top + base.body!.y - base.title.y);
    const bodyHeight = snap(Math.min(PAGE_H - bottom, base.body!.bottom) - bodyTop);
    if (width <= 0 || bodyHeight <= 0) padding.fail("Reduce page padding to leave space for the body.");
    const layouts = settings.pageLayouts ??= {};
    if (Object.hasOwn(layouts, "page") && (!layouts.page || typeof layouts.page !== "object" || Array.isArray(layouts.page))) padding.fail("Use an object for the page layout.");
    const page = layouts.page ??= {};
    page.title = { x: left, y: top, w: width, ...page.title };
    page.body = { x: left, y: bodyTop, w: width, h: bodyHeight, ...page.body };
    page.citation = { x: left, w: width, ...page.citation };
  }
  for (const [key, declaration] of root.properties) if (!["font-family", "border-radius", "font-size", "font-weight", "text-align"].includes(key)) declaration.fail(`Set ${key} on a component, not :root.`);
  attachOrigins(settings, origin.file, origin.pointer);
  const table = themeOf(settings, label, true, origin);
  if (file) table.$file = file;
  const styled = rules.some(rule => rule.path.length !== 1 || rule.path[0]!.type !== "root") || ["font-size", "font-weight", "text-align"].some(key => root.properties.has(key));
  if (styled) table.requiresCss = true;
  return { name, table, file, baseDir, label, ...(styled ? { sheet: { source, rules, root } } : {}) };
}

function checkName(name: string, origin?: SourceOrigin) {
  if (name === "inline") throw new KumuError("inline is reserved for inline CSS. Choose a different name.", origin);
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new KumuError(`Invalid theme name ${name}. Use letters, digits, hyphens and underscores, or theme_file for a CSS path.`, origin);
}

export function readSlideTheme(path: string, fs: VirtualFS): SlideTheme {
  const name = pathBasename(path).replace(/\.[^.]*$/, "");
  const origin = { file: path, pointer: "" };
  checkName(name, origin);
  if (!/\.css$/i.test(path)) throw new KumuError(`${path}: Slides themes must be CSS. Replace the JSON theme with a .css file using :root { --accent: #0055CC; }.`, origin);
  return inputFile(path, () => compile(fs.readText(path), name, `${path} (theme)`, origin, fs.dirname(path), path));
}

export function findSlideTheme(name: string, dirs: string[] = [], fs: VirtualFS = defaultFs): SlideTheme | undefined {
  checkName(name);
  for (const dir of dirs) {
    if (typeof dir !== "string" || /\.(json|css)$/i.test(dir)) throw new KumuError("Pass a directory to --theme-dir or use theme_file for one CSS file.");
    const path = fs.resolve(dir, `${name}.css`);
    if (isFile(path, fs)) return readSlideTheme(path, fs);
  }
  return Object.hasOwn(builtins, name) ? compile(builtins[name]!, name, `${name}.css`, { pointer: "" }, null) : undefined;
}

export function cssTheme(input: ThemeSelection, options: { deckFile?: string; themeDirs?: string[]; fs?: VirtualFS; origin?: SourceOrigin }): SlideTheme {
  const { fs = defaultFs, deckFile, themeDirs = [], origin = { file: deckFile, pointer: "" } } = options;
  const label = deckFile ?? "deck";
  checkThemeSelection(input, label, origin);
  const at = (key: string) => childOrigin(origin, key);
  const base = deckFile ? fs.dirname(deckFile) : fs.cwd();
  if (Object.hasOwn(input, "theme")) {
    if (typeof input.theme !== "string") throw new KumuError(`${label}.theme: use an inline CSS string such as ":root { --accent: #0055CC; }" or theme_file: "brand.css".`, at("theme"));
    return compile(input.theme, "inline", `${label}.theme`, at("theme"), base);
  }
  for (const key of ["theme_name", "theme_file"] as const) if (Object.hasOwn(input, key) && (typeof input[key] !== "string" || !input[key])) throw new KumuError(`${label}.${key}: expected a nonempty string`, at(key));
  if (typeof input.theme_file === "string") return readSlideTheme(fs.resolve(base, input.theme_file), fs);
  const name = typeof input.theme_name === "string" ? input.theme_name : "navy";
  checkName(name, at("theme_name"));
  const found = findSlideTheme(name, themeDirs, fs);
  if (found) return found;
  const searched = themeDirs.map(dir => `${fs.resolve(dir, `${name}.css`)} (missing)`);
  throw new KumuError(`${label}.theme_name: theme ${name} not found. Built-ins: blue, navy, white. Searched: ${searched.join(", ") || "none"}. Pass the directory containing ${name}.css to --theme-dir or set theme_file.`, at("theme_name"));
}
