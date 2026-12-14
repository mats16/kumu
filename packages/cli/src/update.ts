// kumu update: 動いているファイルの場所から入れた経路を見分け、その経路で最新の版にする。
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { KumuError } from "@kumu/core/errors";
import { version } from "../package.json";

const REPO = "https://github.com/mats16/kumu";
/** release.yml の matrix・install.sh の case と同じ（tools/install.test.ts で照らす）。 */
export const TARGETS = ["darwin-arm64", "linux-x64", "linux-arm64"];

export type Install =
  | { via: "binary"; path: string }
  | { via: "npm" | "bun" | "uv" | "pipx" | "pip"; command: string[] }
  | { via: "npx" | "bunx" | "uvx" | "pipx run" | "project" | "source" | "uv" | "pipx" | "pip"; hint: string };

type InstallPath = "npm" | "bun" | "pipx" | "uv" | "uv-tools" | "pipx-venvs";

function managedInstall(via: "uv" | "pipx", venv: string, root: string | undefined): Install {
  const name = basename(venv);
  if (root === dirname(venv)) return { via, command: via === "uv" ? ["uv", "tool", "upgrade", name] : ["pipx", "upgrade", name] };
  const setting = via === "uv" ? "UV_TOOL_DIR" : "PIPX_HOME";
  const home = via === "uv" ? dirname(venv) : dirname(dirname(venv));
  return { via, hint: `The current ${via} location (${root ?? "unreadable"}) differs from the running environment (${venv}). No installation changed. Restore the original setting (${setting}: ${home}) and run kumu update.` };
}

/** install.sh と pip --user は同じ bin を使うため、場所だけでは所有者を決められない。 */
function pipInstall(path: string): Install | undefined {
  const prefix = dirname(dirname(path));
  for (const library of ["lib", "lib64"]) {
    const lib = join(prefix, library);
    let directories: string[];
    try { directories = readdirSync(lib); } catch { continue; }
    for (const directory of directories) for (const site of ["site-packages", "dist-packages"]) {
      const dir = join(lib, directory, site);
      let infos: string[];
      try { infos = readdirSync(dir).filter((n) => /^kumu-[^-]+\.dist-info$/.test(n)); } catch { continue; }
      for (const info of infos) {
        const recordPath = join(dir, info, "RECORD");
        let record: string;
        try { record = readFileSync(recordPath, "utf8"); } catch { continue; }
        const owns = record.split("\n").some((line) => {
          const field = line.match(/^("(?:[^"]|"")*"|[^,]*),/)?.[1];
          if (!field) return false;
          const entry = resolve(dir, field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field);
          try { return realpathSync(entry) === path; } catch { return false; }
        });
        if (!owns) continue;
        // --prefix は pip のアンインストール対象を絞らないため、所有範囲を確かめずに更新コマンドを示せない
        return { via: "pip", hint: `Found kumu installed by pip outside a virtual environment (${recordPath}). No files replaced. Verify which Python owns this RECORD and where it installs packages before updating. Even with --prefix, pip may uninstall another copy of kumu. Only proceed if pip will modify this distribution alone.` };
      }
    }
  }
  return undefined;
}

/** compiled は bun build --compile の単体バイナリ（wheel の中身も同じ）。path はそのとき実行ファイル、でなければこのモジュールの実パス。 */
export function installOf(compiled: boolean, path: string, installPath: (via: InstallPath) => string | undefined): Install {
  if (compiled) {
    if (path.includes("/uv/archive-v")) return { via: "uvx", hint: "Running temporarily via uvx. Run the latest version with uvx kumu@latest" };
    if (path.includes("/pipx/.cache/")) return { via: "pipx run", hint: "Running temporarily via pipx run. Run the latest version with pipx run --no-cache kumu" };
    // uv・pipx が venv に置く記録で見分ける。UV_TOOL_DIR・PIPX_HOME で場所を変えても効く
    const venv = join(dirname(path), "..");
    if (existsSync(join(venv, "uv-receipt.toml"))) return managedInstall("uv", venv, installPath("uv-tools"));
    if (existsSync(join(venv, "pipx_metadata.json"))) {
      const cache = installPath("pipx");
      if (cache && path.startsWith(`${cache}/`)) return { via: "pipx run", hint: "Running temporarily via pipx run. Run the latest version with pipx run --no-cache kumu" };
      return managedInstall("pipx", venv, installPath("pipx-venvs"));
    }
    if (existsSync(join(venv, "pyvenv.cfg"))) {
      const cache = installPath("uv");
      if (cache && path.startsWith(`${cache}/`)) return { via: "uvx", hint: "Running temporarily via uvx. Run the latest version with uvx kumu@latest" };
      return { via: "pip", command: [join(dirname(path), "python"), "-m", "pip", "install", "--upgrade", "kumu"] };
    }
    return pipInstall(path) ?? { via: "binary", path };
  }
  if (path.includes("/_npx/")) return { via: "npx", hint: "Running temporarily via npx. Run the latest version with npx -y -p @mats16/kumu@latest kumu" };
  if (path.includes("/bunx-")) return { via: "bunx", hint: "Running temporarily via bunx. Run the latest version with bunx --bun -p @mats16/kumu@latest kumu" };
  if (path.includes("/node_modules/@mats16/kumu/")) {
    if (installPath("bun") === path) return { via: "bun", command: ["bun", "add", "-g", "@mats16/kumu@latest"] };
    const root = installPath("npm");
    if (root && path.startsWith(`${root}/@mats16/kumu/`)) return { via: "npm", command: ["npm", "install", "-g", "@mats16/kumu@latest"] };
    return { via: "project", hint: `Running as a project dependency (${path.slice(0, path.indexOf("/node_modules/"))}). In that project run npm install @mats16/kumu@latest or bun add @mats16/kumu@latest` };
  }
  return { via: "source", hint: "Running from source. Run git pull followed by bun install" };
}

const semver = (v: string) => v.match(/^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/) ?? (() => { throw new KumuError(`Invalid version format: ${v}`); })();
/** a が b より新しいか（semver。prerelease は同じ番号の正式な版より古い）。 */
export function newer(a: string, b: string): boolean {
  const x = semver(a), y = semver(b);
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]);
  if (!x[4] || !y[4]) return !x[4] && !!y[4];
  return x[4].localeCompare(y[4], "en", { numeric: true }) > 0;
}

/** GitHub Releases の最新の正式な版（v を除いた semver）を返す。 */
export async function latestRelease(f: typeof fetch = fetch): Promise<string> {
  const latest = await f(`${REPO}/releases/latest`, { redirect: "manual" });
  const tag = latest.headers.get("location")?.match(/\/releases\/tag\/(v[^/?#]+)$/)?.[1];
  if (!tag) throw new KumuError(`Cannot check the latest release (${REPO}/releases/latest returned ${latest.status}). Check your connection or install from ${REPO}/releases`);
  return tag.slice(1);
}

/** 最新の正式な版（GitHub の latest。prerelease は選ばない）を取り、SHA256SUMS で確かめてから exe を置き換える。 */
export async function updateBinary(exe: string, current: string, target: string, f: typeof fetch = fetch) {
  if (!TARGETS.includes(target)) throw new KumuError(`No binary for ${target}. Supported targets: ${TARGETS.join(", ")}`);
  const to = await latestRelease(f);
  const tag = `v${to}`;
  if (!newer(to, current)) return { via: "binary", path: exe, from: current, to: current, updated: false };
  const name = `kumu-${target}`;
  const get = async (file: string) => {
    const r = await f(`${REPO}/releases/download/${tag}/${file}`);
    if (!r.ok) throw new KumuError(`${REPO}/releases/download/${tag}/${file} returned ${r.status}. Retry kumu update later.`);
    return Buffer.from(await r.arrayBuffer());
  };
  const want = (await get("SHA256SUMS")).toString().match(new RegExp(`^([0-9a-f]{64}) [ *]${name}$`, "m"))?.[1];
  if (!want) throw new KumuError(`SHA256SUMS for ${tag} has no entry for ${name}`);
  const bin = await get(name);
  const got = createHash("sha256").update(bin).digest("hex");
  if (got !== want) throw new KumuError(`SHA-256 mismatch for ${name} (received ${got}, expected ${want}). No files replaced.`);
  // 同じフォルダに書いてから rename で置き換える。動いている kumu を壊さず、途中で止まっても古い版が残る
  const tmp = join(dirname(exe), `.kumu.${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(tmp, bin);
    chmodSync(tmp, 0o755);
    const v = spawnSync(tmp, ["--version"], { encoding: "utf8" });
    if (v.status !== 0 || v.stdout?.trim() !== to) throw new KumuError(`Downloaded ${name} failed to start (${v.error?.message ?? v.stderr?.trim() ?? v.status}). No files replaced.`);
    renameSync(tmp, exe);
  } catch (e) {
    rmSync(tmp, { force: true });
    if ((e as NodeJS.ErrnoException).code === "EACCES" || (e as NodeJS.ErrnoException).code === "EPERM")
      throw new KumuError(`Cannot write to ${dirname(exe)}. Run kumu update as a user with write access or reinstall with install.sh and set KUMU_INSTALL_DIR to a writable directory.`);
    throw e;
  }
  return { via: "binary", path: exe, from: current, to, updated: true };
}

function installPath(via: InstallPath): string | undefined {
  const commands = {
    npm: ["npm", "root", "-g"], bun: ["bun", "pm", "bin", "-g"],
    pipx: ["pipx", "environment", "--value", "PIPX_VENV_CACHEDIR"], uv: ["uv", "cache", "dir"],
    "uv-tools": ["uv", "tool", "dir"], "pipx-venvs": ["pipx", "environment", "--value", "PIPX_LOCAL_VENVS"],
  };
  const [command, ...args] = commands[via];
  const r = spawnSync(command!, args, { encoding: "utf8" });
  try {
    if (r.status !== 0 || !r.stdout.trim()) return undefined;
    return realpathSync(via === "bun" ? join(r.stdout.trim(), "kumu") : r.stdout.trim());
  } catch { return undefined; }
}

/** 実行中の kumu がどの経路で入ったかを判定する。 */
export function detectInstall(): { compiled: boolean; path: string; install: Install } {
  const compiled = import.meta.url.startsWith("file:///$bunfs/");
  const path = realpathSync(compiled ? process.execPath : fileURLToPath(import.meta.url));
  return { compiled, path, install: installOf(compiled, path, installPath) };
}

export async function update() {
  const { install } = detectInstall();
  if ("hint" in install) throw new KumuError(install.hint);
  if (install.via === "binary") return updateBinary(install.path, version, `${process.platform}-${process.arch}`);
  // 標準出力は結果の JSON だけにするため、パッケージマネージャーの出力は標準エラーに流す
  const r = spawnSync(install.command[0]!, install.command.slice(1), { stdio: ["inherit", 2, "inherit"] });
  if (r.error) throw new KumuError(`Cannot run ${install.command[0]} (${r.error.message}). This installation uses ${install.via}. Run ${install.command.join(" ")} manually.`);
  if (r.status !== 0) throw new KumuError(`${install.command.join(" ")} exited with ${r.status}. Check the output above.`);
  return { via: install.via, command: install.command.join(" "), from: version };
}
