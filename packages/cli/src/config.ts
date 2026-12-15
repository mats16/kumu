// 設定ファイルを読むのは CLI だけ。ライブラリには解決した値を引数で渡す。
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmdirSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { AUTHOR_FIELDS, type Author } from "@kumu/core/author";
import { KumuError } from "@kumu/core/errors";
import { kumuHome, writeFileAtomic } from "@kumu/core/home";
import { childOrigin, formatOrigin } from "@kumu/core/origin";
import { nearKey } from "@kumu/core/schema";
import { BUILTIN_COMPOSERS } from "@kumu/elements/composer";
import { formatJsonLike } from "./source-file.ts";
import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import { parseJson } from "@kumu/core/json";

export const ENV: Readonly<Record<string, string>> = {
  "--copyright": "KUMU_COPYRIGHT", "--company": "KUMU_COMPANY", "--theme-dir": "KUMU_THEME_DIR",
  "--author-name": "KUMU_AUTHOR_NAME", "--author-role": "KUMU_AUTHOR_ROLE",
  "--assets": "KUMU_ASSETS",
  "--composer": "KUMU_COMPOSER", "--theme-file": "KUMU_DOCS_THEME_FILE",
  "--default-theme": "KUMU_DOCS_DEFAULT_THEME", "--logo": "KUMU_DOCS_LOGO", "--lang": "KUMU_DOCS_LANG",
};
const ADDITIVE = new Set(["--theme-dir", "--assets"]);
const MANY = new Set(["--theme-file"]);
const PATHS = new Set(["--theme-file", "--logo"]);
const keyOf = (name: string) => name === "KUMU_COMPANY" ? "author.company"
  : name.replace(/^KUMU_/, "").toLowerCase().replace(/^(docs|author)_/, "$1.");
const dict = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
type SettingSource = "flag" | "env" | "config" | "default";
export type Setting = { value: string[] | null; source: SettingSource | SettingSource[] };
export type SettingsArgs = { flags: Map<string, string[]> };
export type Config = { text?: string; path: string; raw?: Record<string, unknown>; errors: KumuError[]; exists: boolean };
export type Settings = { config: Config; values: Record<string, Setting>; errors: KumuError[] };

function configError(path: string, pointer: string, message: string): KumuError {
  const origin = { file: path, pointer };
  return new KumuError(`${formatOrigin(origin)}: ${message}`, origin);
}

const configPath = (env: NodeJS.ProcessEnv) => join(kumuHome(env), "config.json");

function configTarget(file: string): string {
  if (!lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) return file;
  try { return realpathSync.native(file); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    throw configError(file, "", "The config symlink target is missing. Create a JSON file there (e.g. {}) or repair the link.");
  }
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return readConfigFile(configPath(env));
}

function readConfigFile(path: string): Config {
  const result: Config = { path, errors: [], exists: true };
  let text: string;
  try { text = readFileSync(configTarget(path), "utf8"); }
  catch (e) {
    if (e instanceof KumuError) result.errors.push(e);
    else if ((e as NodeJS.ErrnoException).code === "ENOENT") result.exists = false;
    else result.errors.push(configError(path, "", `Cannot read config (${(e as Error).message}). Check the file and read permissions.`));
    return result;
  }
  result.text = text;
  let raw: unknown;
  try { raw = parseJson(text); }
  catch (e) { result.errors.push(configError(path, "", `${(e as Error).message}. Fix the JSON syntax.`)); return result; }
  if (!dict(raw)) { result.errors.push(configError(path, "", 'Expected an object, e.g. {"copyright": "© Example"}')); return result; }
  result.raw = raw;
  const keys = Object.entries(ENV).filter(([flag]) => !ADDITIVE.has(flag)).map(([, name]) => keyOf(name));
  const checkKeys = (obj: Record<string, unknown>, allowed: readonly string[], section = "") => {
    for (const key of Object.keys(obj)) if (!allowed.includes(key)) {
      if (!section && key === "company") {
        result.errors.push(configError(path, "/company", 'Move company to author.company and remove the top-level company field.'));
        continue;
      }
      const near = nearKey(key, allowed) ?? allowed.find((k) => key === `KUMU_${section ? section.toUpperCase() + "_" : ""}${k.toUpperCase()}`);
      const pointer = childOrigin({ file: path, pointer: section ? "/" + section : "" }, key).pointer;
      result.errors.push(configError(path, pointer, `Unknown setting: ${key}. ${near ? `Use ${near}` : `Allowed keys: ${allowed.join(", ")}`}. Remove unused keys.`));
    }
  };
  checkKeys(raw, [...new Set(keys.map((k) => k.split(".")[0]!)), "display_language", "agent"]);
  if (dict(raw.author)) checkKeys(raw.author, AUTHOR_FIELDS, "author");
  else if (Object.hasOwn(raw, "author")) result.errors.push(configError(path, "/author", 'Use an object, e.g. "author": {"name": "Aki"}.'));
  if (dict(raw.docs)) checkKeys(raw.docs, keys.filter((k) => k.startsWith("docs.")).map((k) => k.slice(5)), "docs");
  else if (Object.hasOwn(raw, "docs")) result.errors.push(configError(path, "/docs", 'Expected an object, e.g. "docs": {"lang": "ja"}. Remove the key if unused.'));
  if (dict(raw.agent)) checkKeys(raw.agent, ["reply_language", "model", "reasoning_effort"], "agent");
  else if (Object.hasOwn(raw, "agent")) result.errors.push(configError(path, "/agent", 'Expected an object, e.g. "agent": {"reply_language": "ja"}'));
  return result;
}

export function resolveSettings(args: SettingsArgs, keys: readonly string[] = Object.keys(ENV), env: NodeJS.ProcessEnv = process.env, config?: Config): Settings {
  const selected = Object.entries(ENV).filter(([flag]) => keys.includes(flag));
  config ??= selected.length ? readConfig(env) : { path: configPath(env), errors: [], exists: false };
  const errors = [...config.errors], values: Record<string, Setting> = {};
  for (const [flag, name] of selected) {
    if (ADDITIVE.has(flag)) {
      const flags = args.flags.get(flag) ?? [];
      const extra = (env[name] ?? "").split(delimiter).filter(Boolean);
      const fixed = join(kumuHome(env), flag === "--theme-dir" ? "theme" : "assets");
      values[flag] = {
        value: [...flags, ...extra, fixed],
        source: [...flags.map(() => "flag" as const), ...extra.map(() => "env" as const), "default"],
      };
      continue;
    }
    const parts = keyOf(name).split("."), section = config.raw?.[parts[0]!];
    const v = parts.length === 1 ? section : dict(section) ? section[parts[1]!] : undefined;
    let fromConfig: string[] | undefined;
    if (v !== undefined) {
      const valid = MANY.has(flag)
        ? Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && x.trim().length > 0)
        : typeof v === "string" && v.trim().length > 0;
      if (!valid) {
        const example = MANY.has(flag) ? `"${parts.at(-1)}": ["./themes"]` : `"${parts.at(-1)}": "value"`;
        errors.push(configError(config.path, `/${parts.join("/")}`, `Expected ${MANY.has(flag) ? "an array of nonempty strings" : "a nonempty string"}, e.g. ${example}. Remove the key if unused.`));
      } else fromConfig = (Array.isArray(v) ? v : [v as string]).map((s: string) => {
        const path = PATHS.has(flag) && !(flag === "--logo" && /^https?:\/\//.test(s))
          || flag === "--composer" && !Object.hasOwn(BUILTIN_COMPOSERS, s) && /[\\/]|\.(m?js|cjs|m?ts)$/.test(s);
        return path ? resolve(dirname(config.path), s) : s;
      });
    }
    let setting: Setting = { value: null, source: "default" };
    if (fromConfig !== undefined) setting = { value: fromConfig, source: "config" };
    const fromEnv = env[name];
    const explicit = args.flags.has(flag);
    if (fromEnv && !explicit) setting = { value: MANY.has(flag) ? fromEnv.split(delimiter).filter(Boolean) : [fromEnv], source: "env" };
    if (explicit) setting = { value: args.flags.get(flag)!, source: "flag" };
    values[flag] = setting;
  }
  return { config, values, errors };
}

export function applySettings(args: SettingsArgs, settings: Settings): void {
  if (settings.errors.length) throw settings.errors[0];
  for (const [flag, { value }] of Object.entries(settings.values)) {
    if (Array.isArray(value)) args.flags.set(flag, value);
  }
}

export const BRAND_FLAGS = ["--copyright", "--author-name", "--author-role", "--company"];

export type UiSettings = { language?: "ja" | "en"; reply_language?: "ja" | "en"; model?: string; reasoning_effort?: EffortLevel };

export function uiErrors(config: Config): KumuError[] {
  const { display_language, agent } = config.raw ?? {};
  const errors = [];
  if (display_language !== undefined && display_language !== "ja" && display_language !== "en")
    errors.push(configError(config.path, "/display_language", 'Set display_language to "ja" or "en"'));
  if (!dict(agent)) return errors;
  if (agent.reply_language !== undefined && agent.reply_language !== "ja" && agent.reply_language !== "en")
    errors.push(configError(config.path, "/agent/reply_language", 'Set reply_language to "ja" or "en"'));
  if (agent.model !== undefined && (typeof agent.model !== "string" || !agent.model.trim()))
    errors.push(configError(config.path, "/agent/model", "Specify a nonempty model ID"));
  const efforts: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];
  if (agent.reasoning_effort !== undefined && !efforts.some((level) => level === agent.reasoning_effort))
    errors.push(configError(config.path, "/agent/reasoning_effort", `Choose a reasoning effort from ${efforts.join(", ")}. Remove the key for automatic selection.`));
  return errors;
}

export function uiSettings(config = readConfig()): UiSettings {
  const error = config.errors[0] ?? uiErrors(config)[0];
  if (error) throw error;
  const { display_language, agent } = config.raw ?? {};
  return { language: display_language, ...dict(agent) ? agent : {} } as UiSettings;
}

/** configure と Live で編集するのはファイルの値だけ。環境変数や引数の値は保存しない。 */
export function editableSettings(config: Config) {
  const { language } = uiSettings(config);
  const { values, errors } = resolveSettings({ flags: new Map() }, BRAND_FLAGS, {}, config);
  if (errors.length) throw errors[0];
  const value = (flag: string) => values[flag]!.value?.[0] ?? "";
  return {
    language, copyright: value("--copyright"),
    author: { name: value("--author-name"), role: value("--author-role"), company: value("--company") },
  };
}

/** configure と複数の Live が同じファイルを更新するので、読み直しから置き換えまでを排他する。 */
export async function saveSettings(change: UiSettings & { author?: Author; copyright?: string }, env = process.env): Promise<void> {
  const path = configTarget(configPath(env));
  const lock = `${path}.lock`;
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try { mkdirSync(lock); break; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      if (attempt === 50) throw new KumuError(`Config is busy. Try again. If this persists after other live sessions exit, check ${lock}`);
      await delay(10);
    }
  }
  try {
    const config = readConfigFile(path);
    const { author, copyright, language, ...preferences } = change;
    const raw = { ...config.raw };
    uiSettings(config);
    if (Object.hasOwn(change, "language")) raw.display_language = language;
    if (Object.keys(preferences).length) {
      const next = { ...dict(raw.agent) ? raw.agent : {}, ...preferences };
      if (Object.values(next).some(v => v !== undefined)) raw.agent = next;
      else delete raw.agent;
    }
    if (author) {
      const next = { ...dict(raw.author) ? raw.author : {} };
      for (const [key, value] of Object.entries(author)) {
        if (value.trim()) next[key] = value;
        else delete next[key];
      }
      if (Object.keys(next).length) raw.author = next;
      else delete raw.author;
    }
    if (copyright !== undefined) {
      if (copyright.trim()) raw.copyright = copyright;
      else delete raw.copyright;
    }
    writeFileAtomic(path, formatJsonLike(raw, config.text ?? ""));
  } finally { rmdirSync(lock); }
}
