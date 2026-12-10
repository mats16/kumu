import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { nodeFs } from "@kumu/core/fs-node";
import { compileDocument } from "@kumu/docs-core/compile-document";
import { compileDeck } from "@kumu/slides-core/compile-deck";
import { KumuError } from "@kumu/core/errors";
import { applySettings, readConfig, resolveSettings } from "../src/config.ts";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function setup(raw?: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "kumu-config-")); dirs.push(dir);
  const home = join(dir, "home"); mkdirSync(home);
  const path = join(home, "config.json");
  if (raw !== undefined) writeFileSync(path, JSON.stringify(raw));
  const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("KUMU_")));
  env.KUMU_HOME = home;
  return { dir, home, path, env };
}
const args = (flags: [string, string[]][] = [], bools: string[] = []) => ({ flags: new Map(flags), bools: new Set(bools) });
function cli(argv: string[], env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [resolve("packages/cli/src/cli.ts"), ...argv], { env, encoding: "utf8" });
}

test("ファイルがなくても既定値で動き、環境変数と引数は配列ごと置き換える", () => {
  const { env, path } = setup();
  expect(readConfig(env)).toMatchObject({ exists: false, errors: [] });
  expect(resolveSettings(args(), ["--company"], env).values["--company"]).toEqual({ value: null, source: "default" });
  writeFileSync(path, JSON.stringify({ company: "設定", theme_dir: ["a", "b"] }));
  expect(resolveSettings(args(), ["--company"], { ...env, KUMU_COMPANY: "" }).values["--company"]).toEqual({ value: ["設定"], source: "config" });
  const settings = resolveSettings(args([["--company", ["引数"]]]), ["--company", "--theme-dir"], { ...env, KUMU_COMPANY: "環境", KUMU_THEME_DIR: "env" });
  expect(settings.values["--company"]).toEqual({ value: ["引数"], source: "flag" });
  expect(settings.values["--theme-dir"]).toEqual({ value: ["env"], source: "env" });
});

test.each([
  [false, undefined, true, true, "flag"],
  [true, "false", false, false, "env"],
  [true, undefined, false, true, "config"],
  [false, undefined, false, false, "config"],
] as const)("external=%s env=%s flag=%s を設定の優先順位で解く", (external, envValue, flag, expected, source) => {
  const { env } = setup({ external });
  if (envValue) env.KUMU_EXTERNAL = envValue;
  const a = args([], flag ? ["--external"] : []), settings = resolveSettings(a, ["--external"], env);
  expect(settings.values["--external"]).toEqual({ value: expected, source });
  applySettings(a, settings);
  expect(a.bools.has("--external")).toBe(expected);
});

test("パスは設定ファイルの位置から解き、URL・組み込み名・絶対パスは保つ", () => {
  const { env, home } = setup({ theme_dir: ["themes"], assets: ["assets"], browser: "/absolute/chrome", composer: "sharp", docs: { logo: "https://example.com/logo.png", theme_file: ["themes/doc.json"] } });
  const settings = resolveSettings(args(), ["--theme-dir", "--assets", "--browser", "--composer", "--logo", "--theme-file"], env);
  expect(settings.errors).toEqual([]);
  for (const [flag, value] of [["--theme-dir", "themes"], ["--assets", "assets"], ["--theme-file", "themes/doc.json"]]) {
    expect(settings.values[flag!]!.value).toEqual([join(home, value!)]);
  }
  expect(settings.values["--browser"]!.value).toEqual(["/absolute/chrome"]);
  expect(settings.values["--logo"]!.value).toEqual(["https://example.com/logo.png"]);
  expect(settings.values["--composer"]!.value).toEqual(["sharp"]);
  const local = setup({ composer: "./composer.mjs", docs: { logo: "logo.png" } });
  expect(resolveSettings(args(), ["--composer", "--logo"], local.env).values).toMatchObject({ "--composer": { value: [join(local.home, "composer.mjs")] }, "--logo": { value: [join(local.home, "logo.png")] } });
});

test.each([null, "", [], 1, [""]].map((value) => [value]))("不正な型や空の値 %j は上書きされても位置と修正方法を示す", (value) => {
  const { env, path } = setup({ docs: { lang: value } });
  const settings = resolveSettings(args([["--lang", ["ja"]]]), ["--lang"], env);
  expect(settings.errors[0]).toBeInstanceOf(KumuError);
  expect(settings.errors[0]!.origin).toEqual({ file: path, pointer: "/docs/lang" });
  expect(settings.errors[0]!.message).toContain("使わないならキーを消す");
  expect(resolveSettings(args(), ["--company"], env).errors).toEqual([]);
});

test.each([{ "theme-dir": [] }, { KUMU_COPYRIGHT: "x" }, { docs: { langage: "ja" } }, { docs: [] }, []].map((value) => [value]))("全体の誤り %j は構造とキーを点検する", (value) => {
  const { env } = setup(value);
  expect(readConfig(env).errors.length).toBeGreaterThan(0);
});

test("配列に文字列は渡せず、近いキーと構文位置を示す", () => {
  const { env, path } = setup({ theme_dir: "themes" });
  expect(resolveSettings(args(), ["--theme-dir"], env).errors[0]!.message).toContain('"theme_dir": ["./themes"]');
  writeFileSync(path, '{"theme-dir": []}');
  expect(readConfig(env).errors[0]!.message).toContain("theme_dir に書き直す");
  writeFileSync(path, '{\n "company": }');
  expect(readConfig(env).errors[0]!.message).toMatch(/2 行 \d+ 字目/);
});

test("設定を使わないコマンドと help は壊れたファイルを読まない", () => {
  const { env, path } = setup(); writeFileSync(path, "broken");
  for (const argv of [["--help"], ["schema", "docs", "--brief"], ["pages", "skills/kumu-slides/examples/minimal/deck.json"]]) {
    expect(cli(argv, env).status).toBe(0);
  }
  expect(cli(["schema", "--brief"], env).stderr).toContain("JSON");
});

test("Slides と Docs が同じ設定解決を使い、使わないキーの値は検査しない", () => {
  const { env } = setup({ composer: "sharp", docs: { lang: null } });
  const slides = cli(["schema", "--brief"], env);
  expect(slides.status).toBe(0);
  const docs = cli(["themes"], env);
  expect(docs.status).toBe(0);
  const broken = cli(["lint", "skills/kumu-docs/examples/doc.json"], env);
  expect(broken.status).toBe(2);
  expect(broken.stderr).toContain("/docs/lang");
});

test.each(['{', '{"typo": 1}', '{"copyright": null}'])("doctor は %s を診断にして他の点検を続ける", (text) => {
  const { env, path } = setup(); writeFileSync(path, text);
  const result = cli(["doctor"], env);
  expect(result.status).toBe(1);
  const report = JSON.parse(result.stdout);
  expect(report.checks.find((c: { id: string }) => c.id === "config").status).toBe("error");
  expect(report.checks.length).toBeGreaterThanOrEqual(10);
  const brief = cli(["doctor", "--brief"], env);
  expect(brief.status).toBe(1);
  expect(brief.stdout).toMatch(/error\s+config/);
  expect(brief.stdout).toContain("runtime");
});

test("doctor は flag・env・config・default の出どころを返す", () => {
  const { env } = setup({ theme_dir: ["themes"] }); env.KUMU_COMPOSER = "sharp";
  const result = cli(["doctor", "--browser", "/missing/chrome"], env);
  const config = JSON.parse(result.stdout).checks.find((c: { id: string }) => c.id === "config");
  expect(config.detail.settings).toMatchObject({ "--browser": { source: "flag" }, "--composer": { source: "env" }, "--theme-dir": { source: "config" }, "--copyright": { source: "default" } });
});

test("cwd・deck・config が別でも assets は各入力元の基準から探す", async () => {
  const { env, dir, home } = setup({ assets: ["assets"] });
  const deckDir = join(dir, "deck");
  mkdirSync(deckDir);
  for (const base of [home, deckDir]) {
    mkdirSync(join(base, "assets"));
    writeFileSync(join(base, "assets", "logo.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=", "base64"));
  }
  const deck = join(deckDir, "deck.json");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "設定", pages: ["page.json"] }));
  writeFileSync(join(deckDir, "page.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "画像", body: [{ type: "image", src: "asset:logo.png", h: 1 }] }));
  for (const [explicit, childEnv] of [[false, env], [true, env], [false, { ...env, KUMU_ASSETS: "assets" }]] as [boolean, NodeJS.ProcessEnv][]) {
    const a = args(explicit ? [["--assets", ["assets"]]] : []);
    applySettings(a, resolveSettings(a, ["--assets"], childEnv));
    const result = await compileDeck(deck, { fs: nodeFs(), copyright: "", assetsDirs: a.flags.get("--assets") });
    expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(result.scene).not.toBeNull();
    const expected = explicit || childEnv.KUMU_ASSETS ? deckDir : home;
    expect(JSON.stringify(result.scene)).toContain(join(expected, "assets", "logo.png"));
  }
});


test("Docs のテーマ一覧も設定ファイルと環境変数・引数の優先順位を使う", () => {
  const { env, home } = setup({ docs: { theme_file: ["brand.json"], default_theme: "brand" } });
  writeFileSync(join(home, "brand.json"), JSON.stringify({ apiVersion: "docs/v1", kind: "theme", description: "設定のテーマ" }));
  const configured = cli(["themes"], env);
  expect(configured.status).toBe(0);
  expect(configured.stdout).toContain("brand（既定）");
  const overridden = cli(["themes", "--default-theme", "brand"], { ...env, KUMU_DOCS_DEFAULT_THEME: "standard" });
  expect(overridden.stdout).toContain("brand（既定）");
  const fromEnv = cli(["themes"], { ...env, KUMU_DOCS_DEFAULT_THEME: "standard" });
  expect(fromEnv.stdout).toContain("standard（既定）");
});


test.each(["config", "env", "flag"])("init は %s の既定ロゴをテンプレートの依存に含めない", (source) => {
  const { env, dir, home, path } = setup();
  const logo = join(home, "logo.png");
  writeFileSync(logo, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=", "base64"));
  if (source === "config") writeFileSync(path, JSON.stringify({ docs: { logo: "logo.png" } }));
  if (source === "env") env.KUMU_DOCS_LOGO = logo;
  const extra = source === "flag" ? ["--logo", logo] : [];
  const template = join(dir, "template"); mkdirSync(template);
  const manifest = join(template, "doc.json"), out = join(dir, "out");
  const meta = { apiVersion: "docs/v1", kind: "document", name: "雛形", cover: { lines: ["題"] }, body: ["body.md"] };
  writeFileSync(manifest, JSON.stringify(meta));
  writeFileSync(join(template, "body.md"), "# 要旨\n\n本文です。\n");
  const result = cli(["init", manifest, "--out", out, ...extra], env);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  expect(JSON.parse(readFileSync(join(out, "doc.json"), "utf8")).cover).toEqual({ lines: ["題"] });
  expect(readFileSync(join(out, "body.md"), "utf8")).toContain("本文です");
  expect(existsSync(join(out, "logo.png"))).toBe(false);
  const document = compileDocument(join(out, "doc.json"), { fs: nodeFs(), logo });
  expect(document.blocks.find((b) => b.kind === "cover")).toMatchObject({ logo });
  writeFileSync(manifest, JSON.stringify({ ...meta, cover: { ...meta.cover, logo } }));
  const blocked = join(dir, "blocked");
  const explicit = cli(["init", manifest, "--out", blocked, ...extra], env);
  expect(explicit.status).toBe(2);
  expect(explicit.stderr).toContain("複製先だけで解決できない");
  expect(existsSync(blocked)).toBe(false);
});

test("doctor は全設定キーを検証し、JSON と brief にすべての不正な位置を示す", () => {
  const invalid = {
    copyright: null, company: "", theme_dir: [], assets: "assets", browser: 1,
    composer: [], external: "false", docs: { theme_file: [], default_theme: null, logo: "", lang: false },
  };
  const { env } = setup(invalid);
  const result = cli(["doctor"], env);
  expect(result.status).toBe(1);
  const report = JSON.parse(result.stdout), config = report.checks.find((c: { id: string }) => c.id === "config");
  expect(config.status).toBe("error");
  const brief = cli(["doctor", "--brief"], env);
  expect(brief.status).toBe(1);
  for (const pointer of ["/copyright", "/company", "/theme_dir", "/assets", "/browser", "/composer", "/external", "/docs/theme_file", "/docs/default_theme", "/docs/logo", "/docs/lang"]) {
    expect(config.message).toContain(pointer);
    expect(brief.stdout).toContain(pointer);
  }
  expect(report.checks.find((c: { id: string }) => c.id === "runtime")).toBeDefined();
  expect(brief.stdout).toContain("runtime");
});


test("書体の保存先は設定できず、CLI の --fonts も受け取らない", () => {
  const { env, path } = setup({ fonts: "./fonts" });
  expect(readConfig(env).errors[0]!.origin?.pointer).toBe("/fonts");
  writeFileSync(path, "{}");
  for (const argv of [["render", "skills/kumu-slides/examples/minimal/deck.json"], ["render", "skills/kumu-docs/examples/doc.json"], ["doctor"]]) {
    const result = cli([...argv, "--fonts", "/unused"], env);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--fonts");
  }
});


test("テーマと素材の探索先は KUMU_HOME の直下を既定とし、明示値で置き換える", () => {
  const { env, home } = setup();
  const keys = ["--theme-dir", "--assets", "--external"];
  const defaults = resolveSettings(args(), keys, env);
  expect(defaults.values).toEqual({
    "--theme-dir": { value: [join(home, "theme")], source: "default" },
    "--assets": { value: [join(home, "assets")], source: "default" },
    "--external": { value: false, source: "default" },
  });
  for (const flag of ["--theme-dir", "--assets"]) {
    expect(resolveSettings(args([[flag, ["custom"]]]), keys, env).values[flag]!.value).toEqual(["custom"]);
  }
});

test("CLI は既定のテーマと素材を探索し、Docs も同じ素材フォルダを使う", () => {
  const { env, home, dir } = setup();
  mkdirSync(join(home, "theme")); mkdirSync(join(home, "assets"));
  writeFileSync(join(home, "theme", "brand.json"), readFileSync("packages/slides-core/themes/navy.json", "utf8"));
  writeFileSync(join(home, "assets", "logo.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=", "base64"));
  const deck = join(dir, "deck.json");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "既定", theme_name: "brand", pages: ["p.json"] }));
  writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "素材", body: [{ type: "image", src: "asset:logo.png", h: 1 }] }));
  cpSync("tmp/fonts", join(home, "cache/fonts"), { recursive: true });
  const slide = cli(["requests", deck], env);
  expect(slide.status, slide.stderr).toBe(0);
  expect(JSON.parse(slide.stdout).some((r: { createImage?: unknown }) => r.createImage)).toBe(true);
  const doc = join(dir, "doc.json");
  writeFileSync(doc, JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "素材", body: ["body.md"] }));
  writeFileSync(join(dir, "body.md"), "# 素材\n\n![ロゴ](logo.png)\n");
  const docs = cli(["lint", doc], env);
  expect(docs.status).not.toBe(2);
  expect(docs.stderr).not.toContain("assets にない");
});
