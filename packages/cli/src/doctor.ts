// kumu doctor: 実行環境・スキル配置・書体キャッシュ・Google 認証・composer・テーマ・外部ツールをまとめて診断する。
// 既定はオフライン・読み取り専用。--online を付けたときだけ GitHub Releases と Google トークン更新を確認する。
import { resolveSettings } from "./config.ts";
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { FONT, MONO_DEFAULT } from "@kumu/core/brand";
import { readFont } from "@kumu/core/font";
import { fontsCacheDir, kumuHome } from "@kumu/core/home";
import { nodeFs } from "@kumu/core/fs-node";
import { readDocTheme } from "@kumu/docs-core/theme";
import { LOGIN, refresh } from "@kumu/google";
import { resolveComposer, type Composer } from "@kumu/slides-core/composer";
import { loadTheme } from "@kumu/slides-core/theme";
import { version as CLI_VERSION } from "../package.json";
import { composerModulePath } from "./composer-input.ts";
import { inspectInstalledSkills, readSkillBundle, whichInPath, type SkillBundle } from "./skills.ts";
import { detectInstall, latestRelease, newer, type Install } from "./update.ts";

export type CheckStatus = "ok" | "warn" | "error";
export type DoctorCheck = {
  id: string;
  status: CheckStatus;
  message: string;
  detail?: Record<string, unknown>;
  fix?: string;
};
export type DoctorReport = {
  version: string;
  ok: boolean;
  summary: { ok: number; warn: number; error: number };
  checks: DoctorCheck[];
};

export type DoctorOptions = {
  online?: boolean;
  executeComposer?: boolean;
  composer?: string;
  themeDirs?: string[];
  browser?: string;
  loadComposer: (v: string) => Promise<string | Composer>;
  // テスト用の依存注入（省略時は実環境を読む）
  env?: NodeJS.ProcessEnv;
  home?: string;
  cwd?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  version?: string;
  nodeVersion?: string;
  bunVersion?: string;
  install?: { compiled: boolean; path: string; install: Install };
  which?: (cmd: string) => string | null;
  fetch?: typeof fetch;
  bundle?: SkillBundle;
};

const DEFAULT_FONTS = [FONT, MONO_DEFAULT].flatMap((f) => [400, 700].map((w) => `${f.replace(/[^A-Za-z0-9]/g, "")}-${w}.ttf`));

const expandHome = (p: string, home: string): string => (p === "~" || p.startsWith("~/") ? join(home, p.slice(1)) : p);

function isExecutableFile(p: string): boolean {
  try {
    if (!statSync(p).isFile()) return false;
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** カスタム composer のフォルダから上へ辿り、隣接する package.json / node_modules の @mats16/kumu の版を拾う。 */
function findComposerKumuVersion(composerFile: string): { installed?: string; declared?: string; packageJson?: string } {
  let dir = dirname(resolve(composerFile));
  while (true) {
    const pkgPath = join(dir, "package.json");
    const installedPath = join(dir, "node_modules", "@mats16", "kumu", "package.json");
    let installed: string | undefined;
    let declared: string | undefined;
    if (existsSync(installedPath)) {
      try {
        const v = JSON.parse(readFileSync(installedPath, "utf8")).version;
        if (typeof v === "string") installed = v;
      } catch { /* 無視 */ }
    }
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
        const v = pkg.dependencies?.["@mats16/kumu"] ?? pkg.devDependencies?.["@mats16/kumu"] ?? pkg.peerDependencies?.["@mats16/kumu"];
        if (typeof v === "string") declared = v;
      } catch { /* 無視 */ }
    }
    if (installed || declared) return { ...(installed ? { installed } : {}), ...(declared ? { declared } : {}), ...(existsSync(pkgPath) ? { packageJson: pkgPath } : {}) };
    const parent = dirname(dir);
    if (parent === dir) return {};
    dir = parent;
  }
}

function majorMinor(v: string): [number, number] | null {
  const m = v.match(/(\d+)\.(\d+)\.\d+/);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

async function checkRuntime(opts: DoctorOptions, ver: string): Promise<DoctorCheck> {
  const inst = opts.install ?? detectInstall();
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const bunVer = opts.bunVersion ?? process.versions.bun;
  const nodeVer = opts.nodeVersion ?? process.versions.node;
  const detail: Record<string, unknown> = {
    version: ver,
    via: inst.install.via,
    path: inst.path,
    target: `${platform}-${arch}`,
    runtime: inst.compiled ? "standalone" : bunVer ? `bun ${bunVer}` : `node ${nodeVer}`,
  };
  if (!inst.compiled && !bunVer && nodeVer) {
    const major = Number(nodeVer.split(".")[0]);
    if (Number.isFinite(major) && major < 24) {
      return {
        id: "runtime",
        status: "error",
        message: `Node.js ${nodeVer} は古すぎる（Node 24 以上が要る）`,
        detail,
        fix: "Node.js 24 以上を入れるか、単体バイナリ（install.sh・uv tool install kumu）を使う",
      };
    }
  }
  if (opts.online) {
    try {
      const latest = await latestRelease(opts.fetch ?? fetch);
      detail.latest = latest;
      if (newer(latest, ver)) {
        return {
          id: "runtime",
          status: "warn",
          message: `kumu ${ver}（${inst.install.via}、${platform}-${arch}）。新しい版 ${latest} がある`,
          detail,
          fix: "kumu update",
        };
      }
    } catch (e) {
      detail.latestError = e instanceof Error ? e.message : String(e);
      return {
        id: "runtime",
        status: "warn",
        message: `kumu ${ver}（${inst.install.via}、${platform}-${arch}）。最新の版を GitHub から確認できなかった`,
        detail,
        fix: "ネットワークを確かめて kumu doctor --online をやり直す",
      };
    }
  }
  return {
    id: "runtime",
    status: "ok",
    message: `kumu ${ver}（${inst.install.via}: ${inst.path}、${platform}-${arch}）`,
    detail,
  };
}

function checkSkills(opts: DoctorOptions, ver: string, home: string, cwd: string, which: (cmd: string) => string | null): DoctorCheck {
  const bundle = opts.bundle ?? readSkillBundle();
  const states = inspectInstalledSkills({ home, cwd, which, bundle, version: ver });
  if (!states.length) {
    return {
      id: "skills",
      status: "ok",
      message: "検出されたエージェント設定フォルダはない（必要なら kumu skills --agent <名前> または --out <フォルダ> で配置する）",
      detail: { targets: [] },
    };
  }
  const problems: string[] = [];
  const scopes = new Set<string>();
  for (const s of states) {
    const label = `${s.agents.join("/")}（${s.dir}）`;
    if (s.outdated.length) {
      scopes.add(s.scope);
      const versions = [...new Set(s.outdated.map((o) => o.installedVersion ?? "版不明"))].join("・");
      problems.push(`${label} のスキルが古い・不一致（${versions} → ${ver}）`);
    }
    if (s.missing.length) {
      scopes.add(s.scope);
      problems.push(`${label} に不足あり（${s.missing.join("・")}）`);
    }
  }
  if (problems.length) {
    const fix = [...scopes].map((sc) => (sc === "project" ? "kumu skills --scope project" : "kumu skills")).join(" / ");
    const protectedPaths = [...new Set(states.filter((s) => scopes.has(s.scope)).flatMap((s) => s.protected.map((name) => join(s.dir, name))))];
    return {
      id: "skills",
      status: "warn",
      message: problems.join(" / "),
      detail: { targets: states },
      fix: protectedPaths.length ? `保護対象（${protectedPaths.join("・")}）を別の場所へ移して保管（リンクはリンク自体）してから ${fix}` : fix,
    };
  }
  const covered = states.filter((s) => s.installed.length > 0).map((s) => `${s.agents.join("/")}(${s.scope})`).join("・");
  return {
    id: "skills",
    status: "ok",
    message: `スキル配置済み・版一致（${covered}、v${ver}）`,
    detail: { targets: states },
  };
}

function checkFonts(dir: string): DoctorCheck {
  if (!existsSync(dir)) {
    return {
      id: "fonts",
      status: "warn",
      message: `書体キャッシュがまだない（${dir}）。初回 render・lint・html 時に Google Fonts から自動取得される`,
      detail: { dir, present: [], missing: DEFAULT_FONTS },
      fix: `オフライン環境なら ${dir} に ${DEFAULT_FONTS.join("・")} を置く`,
    };
  }
  if (!statSync(dir).isDirectory()) {
    return {
      id: "fonts",
      status: "error",
      message: `書体キャッシュのパスがフォルダではない: ${dir}`,
      detail: { dir },
      fix: `${dir} のファイルを移動して、同じ場所にフォルダを作る`,
    };
  }
  const entries = readdirSync(dir).filter((f) => f.endsWith(".ttf")).sort();
  const broken: string[] = [];
  for (const name of entries) {
    const p = join(dir, name);
    try {
      readFont(readFileSync(p), name, 400);
    } catch {
      broken.push(name);
    }
  }
  if (broken.length) {
    return {
      id: "fonts",
      status: "error",
      message: `壊れた書体ファイルがある（${dir}）: ${broken.join("・")}`,
      detail: { dir, broken, count: entries.length },
      fix: `壊れたファイル（${broken.map((f) => join(dir, f)).join(" ")}）を消して、render か lint をもう一度動かす`,
    };
  }
  const missing = DEFAULT_FONTS.filter((f) => !entries.includes(f));
  if (missing.length) {
    return {
      id: "fonts",
      status: "warn",
      message: `既定の書体が一部未取得（${dir}、不足: ${missing.join("・")}）。初回描画時に自動取得される`,
      detail: { dir, present: entries, missing },
      fix: `オフライン環境なら ${dir} に ${missing.join("・")} を置く`,
    };
  }
  return {
    id: "fonts",
    status: "ok",
    message: `書体キャッシュあり（${dir}、既定の 4 ファイル揃い・計 ${entries.length} ファイル）`,
    detail: { dir, count: entries.length },
  };
}

async function checkGoogle(opts: DoctorOptions, env: NodeJS.ProcessEnv, home: string): Promise<DoctorCheck> {
  const tokenEnv = env.GOOGLE_OAUTH_ACCESS_TOKEN;
  const credsPath = expandHome(env.GOOGLE_APPLICATION_CREDENTIALS || "~/.config/gcloud/application_default_credentials.json", home);
  const quotaEnv = env.GOOGLE_CLOUD_QUOTA_PROJECT;
  if (tokenEnv) {
    return {
      id: "google",
      status: "ok",
      message: `GOOGLE_OAUTH_ACCESS_TOKEN が設定されている${quotaEnv ? `（quota project: ${quotaEnv}）` : ""}`,
      detail: { source: "env", hasToken: true, ...(quotaEnv ? { quotaProject: quotaEnv } : {}) },
    };
  }
  if (!existsSync(credsPath)) {
    return {
      id: "google",
      status: "warn",
      message: `Google 認証情報がない（${credsPath}）。手元の lint・render・html には不要`,
      detail: { source: "adc", path: credsPath, exists: false },
      fix: LOGIN,
    };
  }
  if (!statSync(credsPath).isFile()) {
    return {
      id: "google",
      status: "error",
      message: `Google 認証情報のパスがファイルではない: ${credsPath}`,
      detail: { source: "adc", path: credsPath },
      fix: LOGIN,
    };
  }
  let creds: Record<string, unknown>;
  try {
    creds = JSON.parse(readFileSync(credsPath, "utf8")) as Record<string, unknown>;
    if (!creds || typeof creds !== "object" || Array.isArray(creds)) throw new Error("object expected");
  } catch {
    return {
      id: "google",
      status: "error",
      message: `Google 認証情報の JSON が壊れている: ${credsPath}`,
      detail: { source: "adc", path: credsPath },
      fix: LOGIN,
    };
  }
  if (creds.type !== "authorized_user") {
    return {
      id: "google",
      status: "error",
      message: `Google 認証情報の type が ${String(creds.type ?? "なし")}（authorized_user のみ対応。サービスアカウントは GOOGLE_OAUTH_ACCESS_TOKEN を使う）`,
      detail: { source: "adc", path: credsPath, type: creds.type ?? null },
      fix: LOGIN,
    };
  }
  const missingFields = ["client_id", "client_secret", "refresh_token"].filter((k) => typeof creds[k] !== "string" || !creds[k]);
  if (missingFields.length) {
    return {
      id: "google",
      status: "error",
      message: `Google 認証情報に必要な欄が欠けている（${missingFields.join("・")}）: ${credsPath}`,
      detail: { source: "adc", path: credsPath, missingFields },
      fix: LOGIN,
    };
  }
  const quota = quotaEnv || (typeof creds.quota_project_id === "string" && creds.quota_project_id ? creds.quota_project_id : undefined);
  if (opts.online) {
    try {
      await refresh(creds, opts.fetch ?? fetch);
    } catch (e) {
      return {
        id: "google",
        status: "error",
        message: `Google のトークン更新に失敗した（認証の期限切れ・失効・回線エラー）`,
        detail: { source: "adc", path: credsPath, ...(quota ? { quotaProject: quota } : {}), reason: e instanceof Error ? e.message.split("\n")[0] : String(e) },
        fix: LOGIN,
      };
    }
  }
  return {
    id: "google",
    status: "ok",
    message: `Google ADC あり（${credsPath}${quota ? `、quota project: ${quota}` : "、quota project 未設定"}${opts.online ? "、トークン更新確認済み" : ""}）`,
    detail: { source: "adc", path: credsPath, ...(quota ? { quotaProject: quota } : {}), verified: !!opts.online },
  };
}

async function checkComposer(opts: DoctorOptions, value: string | undefined, ver: string): Promise<DoctorCheck> {
  if (value === undefined) {
    return { id: "composer", status: "ok", message: "既定の default を使用", detail: { name: "default", builtin: true } };
  }
  try {
    const builtin = composerModulePath(value) === null;
    const resolved = builtin || opts.executeComposer ? resolveComposer(builtin ? value : await opts.loadComposer(value)) : undefined;
    const name = resolved?.name ?? value;
    const detail: Record<string, unknown> = {
      input: value,
      name,
      builtin,
      verified: !!resolved,
      ...(resolved ? { components: Object.keys(resolved.schemas).length } : { path: resolve(value) }),
    };
    if (!builtin) {
      const dep = findComposerKumuVersion(value);
      if (dep.installed && dep.installed !== ver) {
        return {
          id: "composer",
          status: "warn",
          message: `composer「${name}」の隣接する @mats16/kumu（${dep.installed}）と実行中の kumu（${ver}）の版が違う`,
          detail: { ...detail, composerKumuVersion: dep.installed, cliVersion: ver, packageJson: dep.packageJson },
          fix: `composer 側の @mats16/kumu を ${ver} に揃えるか、kumu update で本体を合わせる`,
        };
      }
      if (!dep.installed && dep.declared) {
        const a = majorMinor(dep.declared), b = majorMinor(ver);
        if (a && b && (a[0] !== b[0] || (a[0] === 0 && a[1] !== b[1]))) {
          return {
            id: "composer",
            status: "warn",
            message: `composer「${name}」の package.json の @mats16/kumu（${dep.declared}）と実行中の kumu（${ver}）の版系列が違う`,
            detail: { ...detail, composerKumuDeclared: dep.declared, cliVersion: ver, packageJson: dep.packageJson },
            fix: `package.json の @mats16/kumu の版と実行中の kumu（${ver}）を揃える`,
          };
        }
      }
    }
    return {
      id: "composer",
      status: "ok",
      message: resolved ? `composer「${name}」読み込み OK（${builtin ? "組み込み" : resolve(value)}）` : `composer のパス確認済み（${resolve(value)}）。モジュールは未実行（実行して検証するには --execute-composer）`,
      detail,
    };
  } catch (e) {
    return {
      id: "composer",
      status: "error",
      message: e instanceof Error ? e.message : String(e),
      detail: { input: value },
      fix: "--composer か KUMU_COMPOSER の指定・中身を直す",
    };
  }
}

function checkThemes(themeDirs: string[], docsThemeFiles: string[], optionalDefaultIndex = -1): DoctorCheck {
  if (!themeDirs.length && !docsThemeFiles.length) {
    return { id: "themes", status: "ok", message: "組み込みのテーマだけ使用", detail: { slidesThemeDirs: [], docsThemeFiles: [] } };
  }
  const errors: string[] = [];
  const fs = nodeFs();
  let slideCount = 0;
  const scanned = new Set<string>();
  for (const [index, dir] of themeDirs.entries()) {
    const abs = resolve(dir);
    try {
      if (index === optionalDefaultIndex && !existsSync(abs)) continue;
      if (!existsSync(abs) || !statSync(abs).isDirectory()) {
        errors.push(`--theme-dir ${dir}: フォルダがないか読めない（${abs}）`);
        continue;
      }
      const canonical = realpathSync(abs);
      if (scanned.has(canonical)) continue;
      scanned.add(canonical);
      for (const f of readdirSync(abs).filter((x) => x.endsWith(".json")).sort()) {
        const name = basename(f, ".json");
        try {
          loadTheme(name, [abs], fs);
          slideCount++;
        } catch (e) {
          errors.push(`${join(abs, f)}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } catch (e) {
      errors.push(`${abs}: テーマフォルダを読めない（${e instanceof Error ? e.message : String(e)}）`);
    }
  }
  for (const file of docsThemeFiles) {
    const abs = resolve(file);
    try {
      if (!existsSync(abs) || !statSync(abs).isFile()) {
        errors.push(`KUMU_DOCS_THEME_FILE ${file}: ファイルがないか読めない（${abs}）`);
        continue;
      }
      readDocTheme(abs, fs);
    } catch (e) {
      errors.push(`${abs}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (errors.length) {
    return {
      id: "themes",
      status: "error",
      message: errors.join(" / "),
      detail: { slidesThemeDirs: themeDirs, docsThemeFiles, errors },
      fix: "テーマのパス・読み取り権限・JSON の中身を直す",
    };
  }
  return {
    id: "themes",
    status: "ok",
    message: `テーマ設定 OK（スライド探索フォルダ ${scanned.size} 件・${slideCount} テーマ、文書テーマ ${docsThemeFiles.length} 件）`,
    detail: { slidesThemeDirs: themeDirs, docsThemeFiles, slideCount },
  };
}

function checkMermaid(which: (cmd: string) => string | null): DoctorCheck {
  const npx = which("npx");
  if (!npx) {
    return {
      id: "mermaid",
      status: "warn",
      message: "npx が PATH に見つからない（kumu-docs で Mermaid 図を描画するときだけ要る）",
      detail: { npx: null },
      fix: "Mermaid 図を使うなら Node.js を入れる",
    };
  }
  const node = which("node");
  let nodeVer: string | undefined;
  if (node) {
    const r = spawnSync(node, ["-v"], { encoding: "utf8", timeout: 3000 });
    if (r.status === 0) nodeVer = r.stdout.trim();
  }
  return {
    id: "mermaid",
    status: "ok",
    message: `npx あり（${npx}${nodeVer ? `、Node ${nodeVer}` : ""}）`,
    detail: { npx, ...(nodeVer ? { node: nodeVer } : {}) },
  };
}

function checkPoppler(which: (cmd: string) => string | null): DoctorCheck {
  const pdftoppm = which("pdftoppm");
  const pdffonts = which("pdffonts");
  if (!pdftoppm || !pdffonts) {
    const missing = [!pdftoppm && "pdftoppm", !pdffonts && "pdffonts"].filter(Boolean).join("・");
    return {
      id: "poppler",
      status: "warn",
      message: `${missing} が PATH に見つからない（kumu check の PDF ページ画像化・書体確認に要る）`,
      detail: { pdftoppm, pdffonts },
      fix: "poppler を入れる（macOS: brew install poppler、Debian/Ubuntu: apt install poppler-utils）",
    };
  }
  return {
    id: "poppler",
    status: "ok",
    message: `poppler あり（${pdftoppm}）`,
    detail: { pdftoppm, pdffonts },
  };
}

function checkBrowser(explicit: string | undefined, platform: NodeJS.Platform, which: (cmd: string) => string | null): DoctorCheck {
  if (explicit) {
    const found = isExecutableFile(explicit) ? explicit : which(explicit);
    if (!found) {
      return {
        id: "browser",
        status: "error",
        message: `指定されたブラウザーが見つからないか実行できない: ${explicit}`,
        detail: { browser: explicit, explicit: true },
        fix: "--browser か KUMU_BROWSER に Chrome の実行ファイルパスを渡す",
      };
    }
    return {
      id: "browser",
      status: "ok",
      message: `ブラウザーあり（${found}）`,
      detail: { browser: found, explicit: true },
    };
  }
  const candidates = platform === "darwin"
    ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
    : [];
  const found = candidates.find(isExecutableFile)
    ?? which("google-chrome")
    ?? which("chromium")
    ?? which("chromium-browser");
  if (!found) {
    return {
      id: "browser",
      status: "warn",
      message: "Chrome / Chromium が見つからない（kumu compare --browser を使わなければ不要）",
      detail: { browser: null, explicit: false },
      fix: "compare --browser を使うなら Chrome を入れるか KUMU_BROWSER にパスを設定する",
    };
  }
  return {
    id: "browser",
    status: "ok",
    message: `Chrome あり（${found}）`,
    detail: { browser: found, explicit: false },
  };
}

/** すべての診断を走らせてレポートを返す。 */
export async function runDoctor(opts: DoctorOptions): Promise<DoctorReport> {
  const env = opts.env ?? process.env;
  const home = opts.home ?? homedir();
  const cwd = opts.cwd ?? process.cwd();
  const platform = opts.platform ?? process.platform;
  const ver = opts.version ?? CLI_VERSION;
  const which = opts.which ?? ((cmd: string) => whichInPath(cmd, env.PATH ?? ""));

  const flags = new Map<string, string[]>();
  for (const [flag, value] of [["--composer", opts.composer], ["--browser", opts.browser]] as const) {
    if (value !== undefined) flags.set(flag, [value]);
  }
  if (opts.themeDirs !== undefined) flags.set("--theme-dir", opts.themeDirs);
  const settingsEnv = { ...env, KUMU_HOME: env.KUMU_HOME || join(home, ".kumu") };
  const settings = resolveSettings({ flags, bools: new Set() }, undefined, settingsEnv);
  const configErrors = settings.errors.filter((e) => e.origin !== undefined);
  const strings = (flag: string): string[] => {
    const value = settings.values[flag]?.value;
    return Array.isArray(value) ? value : [];
  };
  const fonts = fontsCacheDir(kumuHome(settingsEnv));
  const themeDirs = strings("--theme-dir"), docsThemeFiles = strings("--theme-file");
  const composerValue = strings("--composer").at(-1), browserValue = strings("--browser").at(-1);
  settings.values["--composer"]!.value ??= ["default"];
  const sources = Object.entries(settings.values).map(([flag, value]) => `${flag}=${Array.isArray(value.source) ? value.source.join("+") : value.source}`).join("・");

  const checks: DoctorCheck[] = [
    {
      id: "config", status: configErrors.length ? "error" : "ok",
      message: `${settings.config.path}（${settings.config.exists ? "設定あり" : "ファイルなし"}）。${configErrors.map((e) => e.message).join("・") || sources}`,
      detail: { path: settings.config.path, settings: settings.values },
      ...(configErrors.length ? { fix: "表示された設定のキー・値・JSON の構文を直す" } : {}),
    },
    await checkRuntime(opts, ver),
    checkSkills(opts, ver, home, cwd, which),
    checkFonts(fonts),
    await checkGoogle(opts, env, home),
    await checkComposer(opts, composerValue, ver),
    checkThemes(themeDirs, docsThemeFiles, themeDirs.length - 1),
    checkMermaid(which),
    checkPoppler(which),
    checkBrowser(browserValue, platform, which),
  ];

  if (env.KUMU_EXTERNAL && !["true", "false"].includes(env.KUMU_EXTERNAL)) {
    checks.push({
      id: "env",
      status: "error",
      message: `KUMU_EXTERNAL の値が不正（${env.KUMU_EXTERNAL}）。true または false で書く`,
      detail: { KUMU_EXTERNAL: env.KUMU_EXTERNAL },
      fix: "KUMU_EXTERNAL を true・false に直すか、設定を外す",
    });
  }

  const summary = {
    ok: checks.filter((c) => c.status === "ok").length,
    warn: checks.filter((c) => c.status === "warn").length,
    error: checks.filter((c) => c.status === "error").length,
  };
  return { version: ver, ok: summary.error === 0, summary, checks };
}

/** --brief 用の 1 項目 1 行表示（lint --brief と同じ揃え方）。 */
export function doctorLines(report: DoctorReport): string {
  const rows = report.checks.map((c) => [c.status, c.id, c.fix ? `${c.message} → ${c.fix}` : c.message]);
  const w = [0, 1].map((col) => Math.max(...rows.map((r) => r[col]!.length)));
  return rows.map((r) => [r[0]!.padEnd(w[0]!), r[1]!.padEnd(w[1]!), r[2]!].join("  ")).join("\n");
}
