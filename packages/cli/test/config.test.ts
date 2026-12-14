import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { nodeFs } from "@kumu/core/fs-node";
import { compileDocument } from "@kumu/docs-core/compile-document";
import { compileDeck } from "@kumu/slides-core/compile-deck";
import { fetchFonts } from "@kumu/render/raster";
import { KumuError } from "@kumu/core/errors";
import { applySettings, readConfig, resolveSettings, saveSettings, uiSettings } from "../src/config.ts";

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
function cli(argv: string[], env: NodeJS.ProcessEnv, input?: string) {
  return spawnSync(process.execPath, [resolve("packages/cli/src/cli.ts"), ...argv], { env, input, encoding: "utf8" });
}

test("configure は対話で著者と表示言語を保存し、再実行で空入力は維持、- は削除する", () => {
  const { path, env } = setup();
  const help = cli(["help", "configure"], env);
  expect(help.stdout).toContain("interactively");
  expect(help.stdout).toContain("$KUMU_HOME/config.json");
  expect(existsSync(path)).toBe(false);
  const first = cli(["configure"], env, "山田 太郎\n技術部長\nExample\n© 部門\nfr\nja\n");
  expect(first.status, first.stderr).toBe(0);
  expect(first.stdout.trim()).toBe(path);
  expect(first.stderr).toContain("ja or en");
  const saved = JSON.parse(readFileSync(path, "utf8"));
  expect(saved).toEqual({ author: { name: "山田 太郎", role: "技術部長", company: "Example" }, copyright: "© 部門", display_language: "ja" });
  const other = { composer: "sharp", docs: { lang: "en" }, agent: { model: "sonnet" } };
  writeFileSync(path, JSON.stringify({ ...saved, ...other }, null, 4));
  const again = cli(["configure"], { ...env, KUMU_AUTHOR_NAME: "環境", KUMU_COMPANY: "別会社" }, "\n-\n\n-\n-\n");
  expect(again.status, again.stderr).toBe(0);
  expect(again.stderr).toContain("[山田 太郎]");
  const text = readFileSync(path, "utf8");
  expect(JSON.parse(text)).toEqual({ author: { name: "山田 太郎", company: "Example" }, ...other });
  expect(text).toBe(JSON.stringify(JSON.parse(text), null, 4));
});

test("旧 init と引数付きの configure は対話せず設定も作らない", () => {
  const { env, path } = setup();
  for (const argv of [["init"], ["configure", "deck.json"], ["configure", "--out", "draft"]]) {
    const result = cli(argv, env, "名前\n\n\n\n\n");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("configure");
    expect(result.stderr).not.toContain("Settings file:");
    expect(existsSync(path)).toBe(false);
  }
  expect(cli(["--help"], env).stdout).not.toMatch(/^ +init\b/m);
});

test("configure は途中終了や壊れた設定で上書きしない", () => {
  const { path, env } = setup();
  expect(cli(["configure"], env, "途中\n").status).toBe(2);
  expect(existsSync(path)).toBe(false);
  for (const raw of ['{"company":"旧社名"}', '{"author":{"role":false}}', "{"]) {
    writeFileSync(path, raw);
    const result = cli(["configure"], env, "氏名\n\n\n\n\n");
    expect(result.status).toBe(2);
    if (raw.includes("company")) expect(result.stderr).toContain("author.company");
    expect(readFileSync(path, "utf8")).toBe(raw);
  }
});

test("author の設定値は項目ごとに引数と環境変数を優先し、文書は氏名と役職を使わない", () => {
  const { env, path } = setup({ author: { name: "名前", role: "役職", company: "会社" } });
  const settings = resolveSettings(args([["--author-name", ["引数"]]]), undefined, { ...env, KUMU_AUTHOR_NAME: "別名", KUMU_AUTHOR_ROLE: "環境" });
  expect(settings.values).toMatchObject({
    "--author-name": { value: ["引数"], source: "flag" }, "--author-role": { value: ["環境"], source: "env" },
    "--company": { value: ["会社"], source: "config" },
  });
  writeFileSync(path, '{"author":{"nme":"typo"}}');
  expect(readConfig(env).errors[0]!.message).toMatch(/\/author\/nme.*Use name/);
  writeFileSync(path, '{"author":{"role":12}}');
  expect(resolveSettings(args(), ["--company"], env).errors).toEqual([]);
  expect(cli(["requests", "fixtures/samples/cover.json"], env).stderr).toContain("/author/role");
});

test("会社名だけで著作権表示を生成し、指定した表示とテーマの設定を優先する", async () => {
  const page = { apiVersion: "slides/v1", kind: "page", title: "題" };
  const notice = async (options: Parameters<typeof compileDeck>[1]) => (await compileDeck(page, options)).scene?.copyright;
  expect(await notice({})).toBe("");
  expect(await notice({ company: "Acme" })).toBe("© 2026 Acme All rights reserved.");
  expect(await notice({ company: "Acme", copyright: "指定" })).toBe("指定");
  expect(await notice({ company: "Acme", theme: { company: "別名" } })).toBe("© 2026 別名 All rights reserved.");
  expect(await notice({ company: "Acme", copyright: "指定", theme: { copyright: "固定" } })).toBe("固定");
});

test("ファイルがなくても既定値で動き、環境変数と引数は配列ごと置き換える", () => {
  const { env, path } = setup();
  expect(readConfig(env)).toMatchObject({ exists: false, errors: [] });
  expect(resolveSettings(args(), ["--company"], env).values["--company"]).toEqual({ value: null, source: "default" });
  writeFileSync(path, JSON.stringify({ author: { company: "設定" }, docs: { theme_file: ["a", "b"] } }));
  expect(resolveSettings(args(), ["--company"], { ...env, KUMU_COMPANY: "" }).values["--company"]).toEqual({ value: ["設定"], source: "config" });
  const settings = resolveSettings(args([["--company", ["引数"]]]), ["--company", "--theme-file"], { ...env, KUMU_COMPANY: "環境", KUMU_DOCS_THEME_FILE: "env" });
  expect(settings.values["--company"]).toEqual({ value: ["引数"], source: "flag" });
  expect(settings.values["--theme-file"]).toEqual({ value: ["env"], source: "env" });
});

test("パスは設定ファイルの位置から解き、URL・組み込み名・絶対パスは保つ", () => {
  const { env, home } = setup({ composer: "sharp", docs: { logo: "https://example.com/logo.png", theme_file: ["themes/doc.json"] } });
  const settings = resolveSettings(args(), ["--theme-dir", "--assets", "--composer", "--logo", "--theme-file"], env);
  expect(settings.errors).toEqual([]);
  for (const [flag, value] of [["--theme-file", "themes/doc.json"]]) {
    expect(settings.values[flag!]!.value).toEqual([join(home, value!)]);
  }
  expect(settings.values["--logo"]!.value).toEqual(["https://example.com/logo.png"]);
  expect(settings.values["--composer"]!.value).toEqual(["sharp"]);
  const absolute = setup({ docs: { theme_file: ["/absolute/doc.json"] } });
  expect(resolveSettings(args(), ["--theme-file"], absolute.env).values["--theme-file"]!.value).toEqual(["/absolute/doc.json"]);
  const local = setup({ composer: "./composer.mjs", docs: { logo: "logo.png" } });
  expect(resolveSettings(args(), ["--composer", "--logo"], local.env).values).toMatchObject({ "--composer": { value: [join(local.home, "composer.mjs")] }, "--logo": { value: [join(local.home, "logo.png")] } });
});

test.each([null, "", [], 1, [""]].map((value) => [value]))("不正な型や空の値 %j は上書きされても位置と修正方法を示す", (value) => {
  const { env, path } = setup({ docs: { lang: value } });
  const settings = resolveSettings(args([["--lang", ["ja"]]]), ["--lang"], env);
  expect(settings.errors[0]).toBeInstanceOf(KumuError);
  expect(settings.errors[0]!.origin).toEqual({ file: path, pointer: "/docs/lang" });
  expect(settings.errors[0]!.message).toContain("Remove the key if unused");
  expect(resolveSettings(args(), ["--company"], env).errors).toEqual([]);
});

test.each([{ "theme-dir": [] }, { KUMU_COPYRIGHT: "x" }, { author: [] }, { docs: { langage: "ja" } }, { docs: [] }, []].map((value) => [value]))("全体の誤り %j は構造とキーを点検する", (value) => {
  const { env } = setup(value);
  expect(readConfig(env).errors.length).toBeGreaterThan(0);
});

test("配列に文字列は渡せず、近いキーと構文位置を示す", () => {
  const { env, path } = setup({ docs: { theme_file: "themes" } });
  expect(resolveSettings(args(), ["--theme-file"], env).errors[0]!.message).toContain('"theme_file": ["./themes"]');
  writeFileSync(path, '{"docs": {"theme-file": []}}');
  expect(readConfig(env).errors[0]!.message).toContain("Use theme_file");
  writeFileSync(path, '{\n "company": }');
  expect(readConfig(env).errors[0]!.message).toMatch(/Line 2, column \d+/);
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
  const { env } = setup({ author: { company: "設定" } }); env.KUMU_DOCS_LANG = "ja";
  const result = cli(["doctor", "--composer", "sharp"], env);
  const config = JSON.parse(result.stdout).checks.find((c: { id: string }) => c.id === "config");
  expect(config.detail.settings).toMatchObject({ "--composer": { source: "flag" }, "--lang": { source: "env" }, "--company": { source: "config" }, "--copyright": { source: "default" } });
});

test("cwd・deck・KUMU_HOME が別でも assets は各入力元の基準から探す", async () => {
  const { env, dir, home } = setup();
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
  expect(configured.stdout).toContain("brand (default)");
  const overridden = cli(["themes", "--default-theme", "brand"], { ...env, KUMU_DOCS_DEFAULT_THEME: "standard" });
  expect(overridden.stdout).toContain("brand (default)");
  const fromEnv = cli(["themes"], { ...env, KUMU_DOCS_DEFAULT_THEME: "standard" });
  expect(fromEnv.stdout).toContain("standard (default)");
});


test.each(["config", "env", "flag"])("copy-template は %s の既定ロゴをテンプレートの依存に含めない", (source) => {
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
  const result = cli(["copy-template", manifest, "--out", out, ...extra], env);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  expect(JSON.parse(readFileSync(join(out, "doc.json"), "utf8")).cover).toEqual({ lines: ["題"] });
  expect(readFileSync(join(out, "body.md"), "utf8")).toContain("本文です");
  expect(existsSync(join(out, "logo.png"))).toBe(false);
  const document = compileDocument(join(out, "doc.json"), { fs: nodeFs(), logo });
  expect(document.blocks.find((b) => b.kind === "cover")).toMatchObject({ logo });
  writeFileSync(manifest, JSON.stringify({ ...meta, cover: { ...meta.cover, logo } }));
  const blocked = join(dir, "blocked");
  const explicit = cli(["copy-template", manifest, "--out", blocked, ...extra], env);
  expect(explicit.status).toBe(2);
  expect(explicit.stderr).toContain("cannot resolve all sources and images in the copy");
  expect(existsSync(blocked)).toBe(false);
});

test("doctor は全設定キーを検証し、JSON と brief にすべての不正な位置を示す", () => {
  const invalid = {
    copyright: null, author: { company: "", name: null, role: [] },
    composer: [], docs: { theme_file: [], default_theme: null, logo: "", lang: false },
  };
  const { env } = setup(invalid);
  const result = cli(["doctor"], env);
  expect(result.status).toBe(1);
  const report = JSON.parse(result.stdout), config = report.checks.find((c: { id: string }) => c.id === "config");
  expect(config.status).toBe("error");
  const brief = cli(["doctor", "--brief"], env);
  expect(brief.status).toBe(1);
  for (const pointer of ["/copyright", "/author/company", "/author/name", "/author/role", "/composer", "/docs/theme_file", "/docs/default_theme", "/docs/logo", "/docs/lang"]) {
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


test("テーマと素材は引数・環境変数・固定先の順に連結し、出どころを保持する", () => {
  const { env, home } = setup();
  const keys = ["--theme-dir", "--assets"];
  const defaults = resolveSettings(args(), keys, env);
  expect(defaults.values).toEqual({
    "--theme-dir": { value: [join(home, "theme")], source: ["default"] },
    "--assets": { value: [join(home, "assets")], source: ["default"] },
  });
  for (const flag of ["--theme-dir", "--assets"]) {
    const variable = flag === "--theme-dir" ? "KUMU_THEME_DIR" : "KUMU_ASSETS";
    const fixed = join(home, flag === "--theme-dir" ? "theme" : "assets");
    expect(resolveSettings(args([[flag, ["first", "second"]]]), keys, { ...env, [variable]: ["env1", "env2"].join(delimiter) }).values[flag]).toEqual({
      value: ["first", "second", "env1", "env2", fixed], source: ["flag", "flag", "env", "env", "default"],
    });
  }
});

test("CLI は既定のテーマを探し、Slides・Canvas・Docs で同じ画像を使える", async () => {
  const { env, home, dir } = setup();
  mkdirSync(join(home, "theme")); mkdirSync(join(home, "assets", "acme"), { recursive: true });
  writeFileSync(join(home, "theme", "brand.json"), readFileSync("packages/elements/themes/navy.json", "utf8"));
  const logo = readFileSync("skills/kumu-slides/examples/gallery/assets/logo.png");
  writeFileSync(join(home, "assets", "acme", "logo-color.png"), logo);
  const image = { type: "image", src: "asset:acme/logo-color.png", alt: "Acme logo", w: 2 };
  const deck = join(dir, "deck.json");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "既定", theme_name: "brand", pages: ["p.json"] }));
  writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "素材", body: [image] }));
  await fetchFonts(join(home, "cache/fonts"));
  const slide = cli(["requests", deck, "--theme-dir", dir, "--assets", "missing"], { ...env, KUMU_THEME_DIR: dir, KUMU_ASSETS: "also-missing" });
  expect(slide.status, slide.stderr).toBe(0);
  expect(JSON.parse(slide.stdout).some((r: { createImage?: unknown }) => r.createImage)).toBe(true);
  const canvas = join(dir, "canvas.json");
  writeFileSync(canvas, JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "素材", nodes: [{ id: "logo", ...image }], edges: [] }));
  const board = cli(["html", canvas, "--out", dir], env);
  expect(board.status, board.stderr).toBe(0);
  expect(readFileSync(join(dir, "index.html"), "utf8")).toContain(logo.toString("base64"));
  const doc = join(dir, "doc.json");
  writeFileSync(doc, JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "素材", cover: { lines: ["素材"], logo: "acme/logo-color.png" }, body: ["body.md"] }));
  writeFileSync(join(dir, "body.md"), "# 素材\n\n![Acme logo](acme/logo-color.png)\n");
  const docs = cli(["lint", doc, "--assets", "missing"], { ...env, KUMU_ASSETS: "also-missing" });
  expect(docs.status, docs.stderr).toBe(0);
});

test.each(["theme_dir", "assets", "external", "browser"])("%s は設定ファイルから指定できない", (key) => {
  const { env } = setup({ [key]: key === "external" ? true : ["custom"] });
  expect(readConfig(env).errors[0]!.origin?.pointer).toBe(`/${key}`);
});


test("Slides と Docs は追加先の同名素材を優先し、不在なら次の探索先へ進む", async () => {
  const { env, home, dir } = setup();
  const flagDir = join(dir, "flag"), envDir = join(dir, "env"), fixed = join(home, "assets");
  const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=", "base64");
  for (const folder of [flagDir, envDir, fixed]) { mkdirSync(folder); writeFileSync(join(folder, "logo.png"), image); }
  const deck = join(dir, "deck.json"), doc = join(dir, "doc.json");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "素材", pages: ["page.json"] }));
  writeFileSync(join(dir, "page.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "素材", body: [{ type: "image", src: "asset:logo.png", h: 1 }] }));
  writeFileSync(doc, JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "素材", body: ["body.md"] }));
  writeFileSync(join(dir, "body.md"), "# 素材\n\n![ロゴ](logo.png)\n");
  const a = args([["--assets", [flagDir]]]);
  applySettings(a, resolveSettings(a, ["--assets"], { ...env, KUMU_ASSETS: envDir }));
  const options = { fs: nodeFs(), copyright: "", assetsDirs: a.flags.get("--assets") };
  for (const expected of [flagDir, envDir, fixed]) {
    const slides = await compileDeck(deck, options);
    expect(slides.scene).not.toBeNull();
    expect(JSON.stringify(slides.scene)).toContain(join(expected, "logo.png"));
    expect(JSON.stringify(compileDocument(doc, options))).toContain(join(expected, "logo.png"));
    rmSync(join(expected, "logo.png"));
  }
});

test("compare のブラウザー比較は CLI オプションだけで追加する", async () => {
  const { env, home, dir } = setup();
  await fetchFonts(join(home, "cache/fonts"));
  const missingBrowser = join(dir, "missing-chrome");
  env.KUMU_BROWSER = missingBrowser;
  const base = ["compare", "fixtures/parity/deck.json", "--pages", "3", "--google", "fixtures/compare/parity/medium", "--out", join(dir, "compare"), "--copyright", "© Example", "--company", "Example", "--assets", resolve("fixtures/assets")];
  const without = cli(base, env);
  expect(without.status, without.stderr).toBe(0);
  const report = JSON.parse(without.stdout)[0];
  expect(report.pixels).toHaveProperty("gslides");
  expect(report.pixels).not.toHaveProperty("local");
  expect(report.pixels).not.toHaveProperty("browser");
  expect(report).not.toHaveProperty("drift");
  const explicit = cli([...base, "--browser", missingBrowser], env);
  expect(explicit.status).toBe(2);
  expect(explicit.stderr).toContain(missingBrowser);
});

test("live の設定は変更した項目だけを書き戻し、文書の言語と分ける", async () => {
  const { env, path } = setup();
  await saveSettings({ language: "en", reply_language: "ja" }, env);
  expect(readConfig(env).raw).toEqual({ display_language: "en", agent: { reply_language: "ja" } });
  const raw = { ...JSON.parse(readFileSync(path, "utf8")), docs: { lang: "ja" }, author: { company: "Example" } };
  writeFileSync(path, JSON.stringify(raw, null, 4));
  await saveSettings({ model: "test/sonnet", reasoning_effort: "high" }, env);
  expect(uiSettings(readConfig(env))).toEqual({ language: "en", reply_language: "ja", model: "test/sonnet", reasoning_effort: "high" });
  await saveSettings({ model: undefined, reasoning_effort: undefined }, env);
  expect(readFileSync(path, "utf8")).toBe(JSON.stringify(raw, null, 4));
  writeFileSync(path, "{");
  await expect(saveSettings({ language: "ja" }, env)).rejects.toThrow();
  expect(readFileSync(path, "utf8")).toBe("{");
  expect(existsSync(path + ".lock")).toBe(false);
});

test("設定ファイルのリンク先がないときは読み書きとも直し方を示し、リンクを置き換えない", async () => {
  const { env, path, home } = setup();
  symlinkSync("shared.json", path);
  const error = /config\.json.*symlink target is missing.*Create.*repair the link/;
  expect(() => uiSettings(readConfig(env))).toThrow(error);
  await expect(saveSettings({ language: "ja" }, env)).rejects.toThrow(error);
  expect(lstatSync(path).isSymbolicLink()).toBe(true);
  expect(existsSync(join(home, "shared.json"))).toBe(false);
});

test("別の live が設定を保存し終えてからリンク先を読み直す", async () => {
  const { env, path } = setup();
  const target = path + ".shared";
  writeFileSync(target, "{}");
  symlinkSync(target, path);
  mkdirSync(target + ".lock");
  const saving = saveSettings({ language: "ja" }, env);
  writeFileSync(target, JSON.stringify({ agent: { model: "test/sonnet" } }));
  rmdirSync(target + ".lock");
  await saving;
  expect(lstatSync(path).isSymbolicLink()).toBe(true);
  expect(uiSettings(readConfig(env))).toEqual({ language: "ja", model: "test/sonnet" });
});

test.each([
  ["display_language", { display_language: "" }],
  ["agent/reply_language", { agent: { reply_language: "fr" } }],
  ["agent/model", { agent: { model: "" } }],
  ["agent/reasoning_effort", { agent: { reasoning_effort: "" } }],
] as const)("%s の不正な値は live と doctor でだけ検査する", (key, settings) => {
  const { env } = setup(settings);
  expect(() => uiSettings(readConfig(env))).toThrow(`/${key}`);
  expect(resolveSettings(args(), ["--company"], env).errors).toEqual([]);
  expect(cli(["doctor", "--brief"], env).stdout).toContain(`/${key}`);
});

test.each([
  [{ ui: { language: "en" } }, "/ui"],
  [{ agent: "sonnet" }, "/agent"],
  [{ reply_language: "ja" }, "/reply_language"],
  [{ agent: { display_language: "en" } }, "/agent/display_language"],
] as const)("Live の設定の構造が違うときは該当箇所を示す %j", (settings, pointer) => {
  const { env } = setup(settings);
  expect(readConfig(env).errors[0]?.origin?.pointer).toBe(pointer);
});

test("agent の未知キーは近い設定名を示す", () => {
  const { env } = setup({ agent: { reasoning_effor: "low" } });
  expect(readConfig(env).errors[0]!.message).toContain("Use reasoning_effort");
});
