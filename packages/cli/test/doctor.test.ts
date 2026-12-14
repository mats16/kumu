// kumu doctor のテスト: 環境・スキル・書体・Google 認証・composer・テーマ・外部ツール・--online・終了コード。
import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { doctorLines, runDoctor, type DoctorOptions } from "../src/doctor.ts";
import { installSkills, SKILL_STAMP } from "../src/skills.ts";
import { loadComposer } from "../src/composer-input.ts";
import { main } from "../src/slides.ts";

const print = console.log;
afterEach(() => {
  console.log = print;
  process.exitCode = 0;
});

function makeValidFont(): Uint8Array {
  const tables = [["head", 54], ["hhea", 36], ["hmtx", 8], ["cmap", 40], ["maxp", 6]] as const;
  const buf = new Uint8Array(12 + tables.length * 16 + tables.reduce((n, [, size]) => n + size, 0));
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tables.length);
  const offsets: Record<string, number> = {};
  let offset = 12 + tables.length * 16;
  tables.forEach(([tag, size], i) => {
    const row = 12 + i * 16;
    buf.set(new TextEncoder().encode(tag), row);
    view.setUint32(row + 8, offset);
    view.setUint32(row + 12, size);
    offsets[tag] = offset;
    offset += size;
  });
  view.setUint16(offsets.head! + 18, 1000);
  view.setInt16(offsets.hhea! + 4, 800);
  view.setInt16(offsets.hhea! + 6, -200);
  view.setUint16(offsets.hhea! + 34, 2);
  view.setUint16(offsets.hmtx! + 4, 500);
  const cmap = offsets.cmap!;
  view.setUint16(cmap + 2, 1);
  view.setUint16(cmap + 4, 3);
  view.setUint16(cmap + 6, 10);
  view.setUint32(cmap + 8, 12);
  view.setUint16(cmap + 12, 12);
  view.setUint32(cmap + 16, 28);
  view.setUint32(cmap + 24, 1);
  view.setUint32(cmap + 28, 65);
  view.setUint32(cmap + 32, 65);
  view.setUint32(cmap + 36, 1);
  view.setUint16(offsets.maxp! + 4, 2);
  return buf;
}

function makeHealthyEnv(dir: string): { opts: DoctorOptions; home: string; cwd: string; fontsDir: string; credsPath: string } {
  const home = join(dir, "home"), cwd = join(dir, "proj"), fontsDir = join(home, ".kumu", "cache", "fonts"), bin = join(dir, "bin");
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(join(home, ".config", "gcloud"), { recursive: true });
  mkdirSync(cwd, { recursive: true });
  mkdirSync(fontsDir, { recursive: true });
  mkdirSync(bin, { recursive: true });

  installSkills({ scope: "user", home, cwd, which: () => null, version: "0.4.2" });
  for (const f of ["NotoSansJP-400.ttf", "NotoSansJP-700.ttf", "CascadiaMono-400.ttf", "CascadiaMono-700.ttf"]) {
    writeFileSync(join(fontsDir, f), makeValidFont());
  }
  const credsPath = join(home, ".config", "gcloud", "application_default_credentials.json");
  writeFileSync(credsPath, JSON.stringify({
    type: "authorized_user",
    client_id: "cid-secret-123",
    client_secret: "csec-secret-456",
    refresh_token: "rtok-secret-789",
    quota_project_id: "demo-quota",
  }));
  const browser = join(bin, "chrome");
  writeFileSync(browser, "#!/bin/sh\nexit 0\n");
  chmodSync(browser, 0o755);

  const opts: DoctorOptions = {
    loadComposer,
    env: {},
    home,
    cwd,
    platform: "linux",
    arch: "x64",
    version: "0.4.2",
    install: { compiled: true, path: "/usr/local/bin/kumu", install: { via: "binary", path: "/usr/local/bin/kumu" } },
    which: (cmd) => cmd === "google-chrome" ? browser : (["npx", "pdftoppm", "pdffonts"].includes(cmd) ? `/usr/bin/${cmd}` : null),
  };
  return { opts, home, cwd, fontsDir, credsPath };
}

test("すべて揃った環境では全項目 ok になり、シークレットを出力しない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-ok-"));
  try {
    const { opts } = makeHealthyEnv(dir);
    const report = await runDoctor(opts);
    expect(report.ok).toBe(true);
    expect(report.summary).toEqual({ ok: 10, warn: 0, error: 0 });
    const serialized = JSON.stringify(report) + "\n" + doctorLines(report);
    for (const secret of ["cid-secret-123", "csec-secret-456", "rtok-secret-789"]) {
      expect(serialized).not.toContain(secret);
    }
    expect(doctorLines(report)).toContain("ok  runtime");
    expect(doctorLines(report)).toContain("demo-quota");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("GOOGLE_OAUTH_ACCESS_TOKEN は値を出さずに ok と報告する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-token-"));
  try {
    const { opts } = makeHealthyEnv(dir);
    const report = await runDoctor({ ...opts, env: { GOOGLE_OAUTH_ACCESS_TOKEN: "ya29.super-secret-token" } });
    const google = report.checks.find((c) => c.id === "google")!;
    expect(google.status).toBe("ok");
    expect(JSON.stringify(report)).not.toContain("ya29.super-secret-token");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("書体の診断先は KUMU_HOME の cache/fonts に固定する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-home-"));
  try {
    const { opts, home, fontsDir } = makeHealthyEnv(dir);
    const fonts = async (env: NodeJS.ProcessEnv) =>
      (await runDoctor({ ...opts, env })).checks.find((c) => c.id === "fonts")!;
    expect((await fonts({})).detail!.dir).toBe(join(home, ".kumu", "cache", "fonts"));
    const customHome = join(dir, "custom");
    expect((await fonts({ KUMU_HOME: customHome })).detail!.dir).toBe(join(customHome, "cache", "fonts"));
    expect((await fonts({ KUMU_HOME: customHome, KUMU_FONTS: fontsDir })).detail!.dir).toBe(join(customHome, "cache", "fonts"));
    expect((await fonts({ KUMU_FONTS: join(dir, "missing") })).status).toBe("ok");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("別エージェントの全未配置も検出し、未配置のスコープへ配置するコマンドを示す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-skill-targets-"));
  try {
    const { opts, home, cwd } = makeHealthyEnv(dir);
    mkdirSync(join(home, ".codex"));
    let check = (await runDoctor(opts)).checks.find((c) => c.id === "skills")!;
    expect(check.status).toBe("warn");
    expect(check.message).toContain("codex");
    expect(check.fix).toBe("kumu skills");

    rmSync(join(home, ".claude"), { recursive: true });
    rmSync(join(home, ".codex"), { recursive: true });
    mkdirSync(join(cwd, ".claude"));
    check = (await runDoctor(opts)).checks.find((c) => c.id === "skills")!;
    expect(check.status).toBe("warn");
    expect(check.fix).toBe("kumu skills --scope project");

    mkdirSync(join(home, ".codex"));
    check = (await runDoctor(opts)).checks.find((c) => c.id === "skills")!;
    expect(check.fix).toBe("kumu skills / kumu skills --scope project");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(["user", "project"] as const)("%s の保護対象を保管してから配置すれば診断が解消し、管理済みの旧版だけなら直接更新を案内する", async (scope) => {
  for (const kind of ["unmanaged", "modified", "invalid-stamp", "file", "missing-entry", "symlink-current", "symlink-old", "pristine"]) {
    const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-remedy-"));
    try {
      const { opts, home, cwd } = makeHealthyEnv(dir);
      const target = join(scope === "user" ? home : cwd, ".claude", "skills");
      installSkills({ home, cwd, agents: ["claude"], scope, version: kind === "pristine" || kind === "symlink-old" ? "0.4.1" : "0.4.2" });
      const skill = join(realpathSync(target), "kumu-slides");
      if (kind === "unmanaged") {
        rmSync(join(skill, SKILL_STAMP));
        writeFileSync(join(skill, "notes.md"), "local notes");
      }
      if (kind === "modified") writeFileSync(join(skill, "SKILL.md"), "local edits");
      if (kind === "invalid-stamp") writeFileSync(join(skill, SKILL_STAMP), "{");
      if (kind === "missing-entry") rmSync(join(skill, "SKILL.md"));
      if (kind === "file") {
        rmSync(skill, { recursive: true });
        writeFileSync(skill, "local file");
      }
      if (kind.startsWith("symlink")) {
        const source = join(dir, "source");
        renameSync(skill, source);
        symlinkSync(source, skill);
      }
      rmSync(join(target, "kumu-docs"), { recursive: true });
      const check = (await runDoctor(opts)).checks.find((c) => c.id === "skills")!;
      const command = scope === "user" ? "kumu skills" : "kumu skills --scope project";
      expect(check.status).toBe("warn");
      expect(check.fix).toContain(command);
      const states = check.detail!.targets as Array<{ scope: string; protected: string[] }>;
      if (kind === "pristine") {
        expect(check.fix).toBe(command);
        expect(states.find((s) => s.scope === scope)!.protected).toEqual([]);
      } else {
        expect(check.fix).toContain(skill);
        expect(check.fix).toContain("to a backup location");
        expect(states.find((s) => s.scope === scope)!.protected).toContain("kumu-slides");
        expect(() => installSkills({ home, cwd, agents: ["claude"], scope, version: "0.4.2" })).toThrow();
        const saved = join(dir, "saved");
        renameSync(skill, saved);
        if (kind.startsWith("symlink")) expect(lstatSync(saved).isSymbolicLink()).toBe(true);
        if (kind === "unmanaged") expect(readFileSync(join(saved, "notes.md"), "utf8")).toBe("local notes");
        if (kind === "modified") expect(readFileSync(join(saved, "SKILL.md"), "utf8")).toBe("local edits");
      }
      installSkills({ home, cwd, agents: ["claude"], scope, version: "0.4.2" });
      expect((await runDoctor(opts)).checks.find((c) => c.id === "skills")!.status).toBe("ok");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("古いスキル・未配置スキル・壊れた書体・壊れた ADC・外部ツール欠如を的確に診断する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-issues-"));
  try {
    const { opts, fontsDir, credsPath } = makeHealthyEnv(dir);
    // 壊れた TTF と壊れた ADC と古いスキル（CLI 版を 0.5.0 に上げる）
    writeFileSync(join(fontsDir, "Broken-400.ttf"), "not-a-font");
    writeFileSync(join(fontsDir, "NotoSansJP-400.ttf"), makeValidFont().subarray(0, 16));
    writeFileSync(credsPath, "{broken json");
    const report = await runDoctor({
      ...opts,
      version: "0.5.0",
      which: () => null,
    });
    expect(report.ok).toBe(false);
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId.skills!.status).toBe("warn");
    expect(byId.skills!.fix).toContain("kumu skills");
    expect(byId.fonts!.status).toBe("error");
    expect(byId.fonts!.message).toContain("Broken-400.ttf");
    expect(byId.fonts!.message).toContain("NotoSansJP-400.ttf");
    expect(byId.google!.status).toBe("error");
    expect(byId.google!.message).toContain("Invalid Google credentials JSON");
    expect(byId.mermaid!.status).toBe("warn");
    expect(byId.poppler!.status).toBe("warn");
    expect(byId.browser!.status).toBe("warn");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("composer の読み込み失敗と @mats16/kumu バージョン不整合を診断する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-composer-"));
  try {
    const { opts } = makeHealthyEnv(dir);
    // 壊れた composer → error
    const broken = await runDoctor({ ...opts, composer: join(dir, "missing.ts") });
    expect(broken.ok).toBe(false);
    expect(broken.checks.find((c) => c.id === "composer")!.status).toBe("error");

    // 動く composer だが隣接 node_modules/@mats16/kumu の版が違う → warn
    const compDir = join(dir, "acme");
    mkdirSync(join(compDir, "node_modules", "@mats16", "kumu"), { recursive: true });
    writeFileSync(join(compDir, "package.json"), JSON.stringify({ devDependencies: { "@mats16/kumu": "0.3.0" } }));
    writeFileSync(join(compDir, "node_modules", "@mats16", "kumu", "package.json"), JSON.stringify({ name: "@mats16/kumu", version: "0.3.0" }));
    const compFile = join(compDir, "composer.mjs");
    writeFileSync(compFile, `export default { name: "acme" };\n`);

    const mismatch = await runDoctor({ ...opts, composer: compFile });
    expect(mismatch.ok).toBe(true);
    const check = mismatch.checks.find((c) => c.id === "composer")!;
    expect(check.status).toBe("warn");
    expect(check.message).toContain("0.3.0");
    expect(check.message).toContain("0.4.2");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("既定の composer 診断は通常コマンドと同じ入力検証をモジュールの評価なしで行う", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-composer-input-"));
  try {
    const { opts } = makeHealthyEnv(dir);
    const json = join(dir, "composer.json");
    writeFileSync(json, "{}");
    for (const input of [json, "defaul", "", dir]) {
      const error = await loadComposer(input).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      const report = await runDoctor({ ...opts, composer: input, loadComposer: async () => { throw new Error("実行してはいけない"); } });
      const check = report.checks.find((c) => c.id === "composer")!;
      expect(check.status).toBe("error");
      expect(check.message).toBe((error as Error).message);
    }
    expect((await runDoctor({ ...opts, env: { KUMU_COMPOSER: "" } })).checks.find((c) => c.id === "composer")!.status).toBe("ok");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("composer は既定と --online では実行せず、--execute-composer の明示時だけ読み込む", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-composer-effects-"));
  try {
    const { opts } = makeHealthyEnv(dir);
    const composer = join(dir, "composer.mjs"), marker = join(dir, "executed");
    writeFileSync(composer, `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran");\nexport default { name: "side-effect" };\n`);
    const mockFetch = (async (url: string) => url.endsWith("/releases/latest")
      ? new Response(null, { status: 302, headers: { location: "https://github.com/mats16/kumu/releases/tag/v0.4.2" } })
      : new Response(JSON.stringify({ access_token: "test" }))) as typeof fetch;
    for (const online of [false, true]) {
      const report = await runDoctor({ ...opts, env: { KUMU_COMPOSER: composer }, online, fetch: mockFetch });
      expect(report.checks.find((c) => c.id === "composer")!.detail!.verified).toBe(false);
      expect(existsSync(marker)).toBe(false);
    }
    const cli = join(import.meta.dir, "../src/cli.ts");
    const base = [cli, "doctor", "--composer", composer];
    const inspected = spawnSync(process.execPath, base, { encoding: "utf8" });
    expect(JSON.parse(inspected.stdout).checks.find((c: { id: string }) => c.id === "composer").detail.verified).toBe(false);
    expect(existsSync(marker)).toBe(false);
    const executed = spawnSync(process.execPath, [...base, "--execute-composer"], { encoding: "utf8" });
    expect(JSON.parse(executed.stdout).checks.find((c: { id: string }) => c.id === "composer").detail.verified).toBe(true);
    expect(existsSync(marker)).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(["null", "[]", "42", '"credential-secret"'])("ADC がオブジェクトでない %s でも Google のエラーを報告して残りを診断する", async (json) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-adc-type-"));
  try {
    const { opts, credsPath } = makeHealthyEnv(dir);
    writeFileSync(credsPath, json);
    const report = await runDoctor(opts);
    expect(report.checks.find((c) => c.id === "google")!.status).toBe("error");
    expect(report.checks.find((c) => c.id === "browser")!.status).toBe("ok");
    expect(JSON.stringify(report)).not.toContain("credential-secret");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Node 24 未満・不正なテーマを error として報告する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-errors-"));
  try {
    const { opts } = makeHealthyEnv(dir);
    const report = await runDoctor({
      ...opts,
      install: { compiled: false, path: "/usr/lib/node_modules/@mats16/kumu/cli.js", install: { via: "npm", command: ["npm", "install", "-g", "@mats16/kumu@latest"] } },
      bunVersion: "",
      nodeVersion: "22.14.0",
      themeDirs: [join(dir, "no-such-theme-dir")],
      env: { KUMU_DOCS_THEME_FILE: join(dir, "no-such-doc-theme.json") },
    });
    expect(report.ok).toBe(false);
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId.runtime!.status).toBe("error");
    expect(byId.themes!.status).toBe("error");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--online は GitHub Releases の最新版と Google ADC トークン更新を確認する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-online-"));
  try {
    const { opts } = makeHealthyEnv(dir);
    const mockFetch = (async (url: string) => {
      if (url.endsWith("/releases/latest")) return new Response(null, { status: 302, headers: { location: "https://github.com/mats16/kumu/releases/tag/v0.5.0" } });
      if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "ya29.ok" }), { status: 200 });
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const r1 = await runDoctor({ ...opts, online: true, fetch: mockFetch });
    expect(r1.ok).toBe(true);
    expect(r1.checks.find((c) => c.id === "runtime")!.status).toBe("warn");
    expect(r1.checks.find((c) => c.id === "runtime")!.message).toContain("0.5.0");
    expect(r1.checks.find((c) => c.id === "google")!.status).toBe("ok");
    expect(r1.checks.find((c) => c.id === "google")!.message).toContain("token refresh verified");

    // トークン更新が 400 で失敗 → google が error
    const failFetch = (async (url: string) => {
      if (url.endsWith("/releases/latest")) return new Response(null, { status: 302, headers: { location: "https://github.com/mats16/kumu/releases/tag/v0.4.2" } });
      return new Response("invalid_grant", { status: 400 });
    }) as typeof fetch;
    const r2 = await runDoctor({ ...opts, online: true, fetch: failFetch });
    expect(r2.ok).toBe(false);
    expect(r2.checks.find((c) => c.id === "google")!.status).toBe("error");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI 経由の doctor は壊れた KUMU_COMPOSER でも止まらず error レポートを出して終了コード 1 にする", async () => {
  const out: string[] = [];
  console.log = (s: unknown) => out.push(String(s));
  const prev = process.env.KUMU_COMPOSER;
  process.env.KUMU_COMPOSER = "./missing-doctor-composer.ts";
  try {
    await main(["doctor"]);
    expect(process.exitCode).toBe(1);
    const parsed = JSON.parse(out[0]!);
    expect(parsed.ok).toBe(false);
    expect(parsed.checks.find((c: { id: string }) => c.id === "composer").status).toBe("error");
  } finally {
    if (prev === undefined) delete process.env.KUMU_COMPOSER;
    else process.env.KUMU_COMPOSER = prev;
  }

  // サブプロセス実行でも exit code 1 を返す
  const cli = join(import.meta.dir, "../src/cli.ts");
  const r = spawnSync(process.execPath, [cli, "doctor", "--brief", "--composer", "./missing-doctor-composer.ts"], { encoding: "utf8" });
  expect(r.status).toBe(1);
  expect(r.stdout).toContain("error");
  expect(r.stdout).toContain("composer");
});


test("既定のテーマフォルダは未作成でも正常で、中の不正なテーマは診断する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-default-theme-"));
  try {
    const { opts, home } = makeHealthyEnv(dir);
    const themeDir = join(home, ".kumu", "theme");
    const initial = await runDoctor(opts);
    expect(initial.checks.find((c) => c.id === "themes")!.status).toBe("ok");
    expect(initial.checks.find((c) => c.id === "themes")!.detail!.slidesThemeDirs).toEqual([themeDir]);
    const extra = join(dir, "extra"); mkdirSync(extra);
    const withExtras = await runDoctor({ ...opts, themeDirs: [extra], env: { ...opts.env, KUMU_THEME_DIR: extra } });
    expect(withExtras.checks.find((c) => c.id === "themes")!.status).toBe("ok");
    expect(withExtras.checks.find((c) => c.id === "config")!.detail!.settings).toMatchObject({
      "--theme-dir": { value: [extra, extra, themeDir], source: ["flag", "env", "default"] },
    });
    expect(doctorLines(withExtras)).toContain("--theme-dir=flag+env+default");
    const missing = await runDoctor({ ...opts, themeDirs: [themeDir] });
    expect(missing.checks.find((c) => c.id === "themes")!.status).toBe("error");
    mkdirSync(themeDir);
    writeFileSync(join(themeDir, "broken.json"), "{");
    const broken = await runDoctor(opts);
    expect(broken.checks.find((c) => c.id === "themes")!.status).toBe("error");
    expect(broken.checks.find((c) => c.id === "themes")!.message).toContain("broken.json");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test.skipIf(process.getuid?.() === 0 || process.platform === "win32")("読めないテーマフォルダは診断にして JSON と brief の他項目も返す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-doctor-permissions-"));
  const themeDir = join(dir, "home", ".kumu", "theme");
  try {
    const { opts } = makeHealthyEnv(dir);
    mkdirSync(themeDir);
    chmodSync(themeDir, 0);
    const report = await runDoctor(opts);
    const themes = report.checks.find((c) => c.id === "themes")!;
    expect(themes.status).toBe("error");
    expect(themes.message).toContain(themeDir);
    expect(themes.message).toContain("EACCES");
    expect(report.checks.some((c) => c.id === "mermaid")).toBe(true);
    const other = join(dir, "other"); mkdirSync(other);
    writeFileSync(join(other, "broken.json"), "{");
    const explicit = await runDoctor({ ...opts, themeDirs: [themeDir, other] });
    const errors = explicit.checks.find((c) => c.id === "themes")!.message;
    expect(errors).toContain("EACCES");
    expect(errors).toContain("broken.json");
    for (const brief of [false, true]) {
      const result = spawnSync(process.execPath, [join(import.meta.dir, "../src/cli.ts"), "doctor", ...(brief ? ["--brief"] : [])], {
        env: { ...process.env, KUMU_HOME: join(dir, "home", ".kumu"), KUMU_THEME_DIR: "" }, encoding: "utf8",
      });
      expect(result.status).toBe(1);
      if (brief) {
        expect(result.stdout).toMatch(/error\s+themes/);
        expect(result.stdout).toContain("mermaid");
      } else {
        const parsed = JSON.parse(result.stdout);
        expect(parsed.checks.find((c: { id: string }) => c.id === "themes").status).toBe("error");
        expect(parsed.checks.some((c: { id: string }) => c.id === "mermaid")).toBe(true);
      }
    }
  } finally {
    if (existsSync(themeDir)) chmodSync(themeDir, 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
});


test.each(["絶対パス", "シンボリックリンク"])("doctor は同じテーマフォルダの %s を一度だけ走査し、設定の出どころはすべて残す", async (source) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-overlapping-theme-"));
  try {
    const { opts, home } = makeHealthyEnv(dir);
    const themeDir = join(home, ".kumu", "theme"), flagDir = relative(process.cwd(), themeDir);
    mkdirSync(themeDir);
    const theme = join(themeDir, "brand.json");
    writeFileSync(theme, readFileSync("packages/elements/themes/navy.json"));
    const envDir = source === "絶対パス" ? themeDir : join(dir, "theme-link");
    if (source === "シンボリックリンク") symlinkSync(themeDir, envDir, process.platform === "win32" ? "junction" : "dir");
    const options = { ...opts, themeDirs: [flagDir], env: { ...opts.env, KUMU_THEME_DIR: envDir } };
    const report = await runDoctor(options);
    const themes = report.checks.find((c) => c.id === "themes")!;
    expect(themes.status).toBe("ok");
    expect(themes.detail!.slideCount).toBe(1);
    expect(themes.message).toContain("slide directories: 1, slide themes: 1");
    expect(report.checks.find((c) => c.id === "config")!.detail!.settings).toMatchObject({
      "--theme-dir": { value: [flagDir, envDir, themeDir], source: ["flag", "env", "default"] },
    });
    expect(doctorLines(report)).toContain("slide directories: 1, slide themes: 1");
    writeFileSync(theme, "{");
    const broken = await runDoctor(options);
    expect(broken.checks.find((c) => c.id === "themes")!.detail!.errors).toHaveLength(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test.each(["未作成", "通常ファイル", "壊れたリンク"])("doctor は重複した %s のテーマパスのエラーを一度だけ示す", async (state) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-invalid-theme-path-"));
  try {
    const { opts, home } = makeHealthyEnv(dir);
    const themeDir = join(home, ".kumu", "theme"), flagDir = relative(process.cwd(), themeDir);
    if (state === "通常ファイル") writeFileSync(themeDir, "theme");
    if (state === "壊れたリンク") symlinkSync(join(dir, "missing"), themeDir, process.platform === "win32" ? "junction" : "dir");
    const report = await runDoctor({ ...opts, themeDirs: [flagDir], env: { ...opts.env, KUMU_THEME_DIR: themeDir } });
    const themes = report.checks.find((c) => c.id === "themes")!;
    expect(themes.status).toBe("error");
    expect(themes.detail!.errors).toHaveLength(1);
    expect(doctorLines(report).match(/--theme-dir /g)).toHaveLength(1);
    expect(report.checks.find((c) => c.id === "config")!.detail!.settings).toMatchObject({
      "--theme-dir": { value: [flagDir, themeDir, themeDir], source: ["flag", "env", "default"] },
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test.each([["KUMU_EXTERNAL", "--external"], ["KUMU_BROWSER", "--browser"]])("doctor は廃止した %s を読まず、保存設定 %s としても表示しない", async (variable, flag) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-no-external-env-"));
  try {
    const { opts } = makeHealthyEnv(dir);
    for (const value of ["true", "false", "maybe"]) {
      const report = await runDoctor({ ...opts, env: { ...opts.env, [variable!]: value } });
      expect(report.ok).toBe(true);
      expect(report.checks.find((c) => c.id === "config")!.detail!.settings).not.toHaveProperty(flag!);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
