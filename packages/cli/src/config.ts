// 設定ファイルを読むのは CLI だけ。ライブラリには解決した値を引数で渡す。
import { readFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { kumuHome } from "@kumu/core/home";
import { childOrigin, formatOrigin } from "@kumu/core/origin";
import { nearKey } from "@kumu/core/schema";
import { BUILTIN_COMPOSERS } from "@kumu/slides-core/composer";
import { parseJson } from "@kumu/slides-core/spec/json";

const ENV: Readonly<Record<string, string>> = {
  "--copyright": "KUMU_COPYRIGHT", "--company": "KUMU_COMPANY", "--theme-dir": "KUMU_THEME_DIR",
  "--assets": "KUMU_ASSETS", "--browser": "KUMU_BROWSER",
  "--composer": "KUMU_COMPOSER", "--external": "KUMU_EXTERNAL", "--theme-file": "KUMU_DOCS_THEME_FILE",
  "--default-theme": "KUMU_DOCS_DEFAULT_THEME", "--logo": "KUMU_DOCS_LOGO", "--lang": "KUMU_DOCS_LANG",
};
const ADDITIVE = new Set(["--theme-dir", "--assets"]);
const MANY = new Set(["--theme-file"]);
const PATHS = new Set(["--browser", "--theme-file", "--logo"]);
const keyOf = (name: string) => name.replace(/^KUMU_/, "").toLowerCase().replace(/^docs_/, "docs.");
const dict = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
type SettingSource = "flag" | "env" | "config" | "default";
export type Setting = { value: string[] | boolean | null; source: SettingSource | SettingSource[] };
export type SettingsArgs = { flags: Map<string, string[]>; bools: Set<string> };
export type Config = { path: string; raw?: Record<string, unknown>; errors: KumuError[]; exists: boolean };
export type Settings = { config: Config; values: Record<string, Setting>; errors: KumuError[] };

function configError(path: string, pointer: string, message: string): KumuError {
  const origin = { file: path, pointer };
  return new KumuError(`${formatOrigin(origin)}: ${message}`, origin);
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const path = join(kumuHome(env), "config.json");
  const result: Config = { path, errors: [], exists: true };
  let text: string;
  try { text = readFileSync(path, "utf8"); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") result.exists = false;
    else result.errors.push(configError(path, "", `設定ファイルを読めない（${(e as Error).message}）。読み取り権限とファイルを確認する`));
    return result;
  }
  let raw: unknown;
  try { raw = parseJson(text); }
  catch (e) { result.errors.push(configError(path, "", `${(e as Error).message}。JSON の構文を直す`)); return result; }
  if (!dict(raw)) { result.errors.push(configError(path, "", 'オブジェクトで書く（例: {"copyright": "© Example"}）')); return result; }
  result.raw = raw;
  const keys = Object.entries(ENV).filter(([flag]) => !ADDITIVE.has(flag)).map(([, name]) => keyOf(name));
  for (const [obj, prefix] of [[raw, ""], ...(dict(raw.docs) ? [[raw.docs, "docs."]] : [])] as [Record<string, unknown>, string][]) {
    const allowed = [...new Set(keys.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length).split(".")[0]!))];
    for (const key of Object.keys(obj)) if (!allowed.includes(key)) {
      const near = nearKey(key, allowed) ?? allowed.find((k) => key === `KUMU_${prefix ? "DOCS_" : ""}${k.toUpperCase()}`);
      const pointer = childOrigin({ file: path, pointer: prefix ? "/docs" : "" }, key).pointer;
      result.errors.push(configError(path, pointer, `知らない設定: ${key}。${near ? `${near} に書き直す` : `使えるキー: ${allowed.join("・")}`}。使わないキーは消す`));
    }
  }
  if (Object.hasOwn(raw, "docs") && !dict(raw.docs)) result.errors.push(configError(path, "/docs", 'オブジェクトで書く（例: "docs": {"lang": "ja"}）。使わないならキーを消す'));
  return result;
}

export function resolveSettings(args: SettingsArgs, keys: readonly string[] = Object.keys(ENV), env: NodeJS.ProcessEnv = process.env, config?: Config): Settings {
  const selected = Object.entries(ENV).filter(([flag]) => keys.includes(flag));
  config ??= selected.length ? readConfig(env) : { path: join(kumuHome(env), "config.json"), errors: [], exists: false };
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
    const key = keyOf(name), parts = key.split("."), raw = config.raw;
    const v = parts.length === 2 ? (dict(raw?.docs) ? raw.docs[parts[1]!] : undefined) : raw?.[key];
    let fromConfig: string[] | boolean | undefined;
    if (v !== undefined) {
      const valid = flag === "--external" ? typeof v === "boolean" : MANY.has(flag)
        ? Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && x.trim().length > 0)
        : typeof v === "string" && v.trim().length > 0;
      if (!valid) {
        const example = flag === "--external" ? `"${parts.at(-1)}": true` : MANY.has(flag) ? `"${parts.at(-1)}": ["./themes"]` : `"${parts.at(-1)}": "値"`;
        errors.push(configError(config.path, `/${parts.join("/")}`, `${flag === "--external" ? "真偽値" : MANY.has(flag) ? "空でない文字列の配列" : "空でない文字列"}で書く（例: ${example}）。使わないならキーを消す`));
      } else if (typeof v === "boolean") fromConfig = v;
      else fromConfig = (Array.isArray(v) ? v : [v as string]).map((s: string) => {
        const path = PATHS.has(flag) && !(flag === "--logo" && /^https?:\/\//.test(s))
          || flag === "--composer" && !Object.hasOwn(BUILTIN_COMPOSERS, s) && /[\\/]|\.(m?js|cjs|m?ts)$/.test(s);
        return path ? resolve(dirname(config.path), s) : s;
      });
    }
    const defaults = flag === "--external" ? false : null;
    let setting: Setting = { value: defaults, source: "default" };
    if (fromConfig !== undefined) setting = { value: fromConfig, source: "config" };
    const fromEnv = env[name];
    const explicit = flag === "--external" ? args.bools.has(flag) : args.flags.has(flag);
    if (fromEnv && !explicit) {
      if (flag === "--external") {
        if (!["true", "false"].includes(fromEnv)) errors.push(new KumuError("KUMU_EXTERNAL は true または false で書く"));
        else setting = { value: fromEnv === "true", source: "env" };
      } else setting = { value: MANY.has(flag) ? fromEnv.split(delimiter).filter(Boolean) : [fromEnv], source: "env" };
    }
    if (explicit) setting = { value: flag === "--external" ? true : args.flags.get(flag)!, source: "flag" };
    values[flag] = setting;
  }
  return { config, values, errors };
}

export function applySettings(args: SettingsArgs, settings: Settings): void {
  if (settings.errors.length) throw settings.errors[0];
  for (const [flag, { value }] of Object.entries(settings.values)) {
    if (Array.isArray(value)) args.flags.set(flag, value);
    else if (value === true) args.bools.add(flag);
  }
}
