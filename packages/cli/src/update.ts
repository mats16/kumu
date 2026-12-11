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
  return { via, hint: `${via} の現在の保存先（${root ?? "読めない"}）は実行中の環境（${venv}）と一致しない。別のインストールを変えずに止めた。この環境を作った設定（${setting}: ${home}）に戻して kumu update を動かす` };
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
        // RECORD からは元の Python や --user・--prefix の指定を復元できない
        return { via: "pip", hint: `venv の外に pip で入れた kumu（${recordPath}）なので、置き換えずに止めた。インストールに使った Python の絶対パスと、元の --user・--prefix・PYTHONUSERBASE などの設定を確認し、同じ保存先を指定して上げる: '<インストールに使った Python の絶対パス>' -m pip install --upgrade kumu` };
      }
    }
  }
  return undefined;
}

/** compiled は bun build --compile の単体バイナリ（wheel の中身も同じ）。path はそのとき実行ファイル、でなければこのモジュールの実パス。 */
export function installOf(compiled: boolean, path: string, installPath: (via: InstallPath) => string | undefined): Install {
  if (compiled) {
    if (path.includes("/uv/archive-v")) return { via: "uvx", hint: "uvx で動いている（入れていない）。最新の版は uvx kumu@latest で動かす" };
    if (path.includes("/pipx/.cache/")) return { via: "pipx run", hint: "pipx run で動いている（入れていない）。最新の版は pipx run --no-cache kumu で動かす" };
    // uv・pipx が venv に置く記録で見分ける。UV_TOOL_DIR・PIPX_HOME で場所を変えても効く
    const venv = join(dirname(path), "..");
    if (existsSync(join(venv, "uv-receipt.toml"))) return managedInstall("uv", venv, installPath("uv-tools"));
    if (existsSync(join(venv, "pipx_metadata.json"))) {
      const cache = installPath("pipx");
      if (cache && path.startsWith(`${cache}/`)) return { via: "pipx run", hint: "pipx run で動いている（入れていない）。最新の版は pipx run --no-cache kumu で動かす" };
      return managedInstall("pipx", venv, installPath("pipx-venvs"));
    }
    if (existsSync(join(venv, "pyvenv.cfg"))) {
      const cache = installPath("uv");
      if (cache && path.startsWith(`${cache}/`)) return { via: "uvx", hint: "uvx で動いている（入れていない）。最新の版は uvx kumu@latest で動かす" };
      return { via: "pip", command: [join(dirname(path), "python"), "-m", "pip", "install", "--upgrade", "kumu"] };
    }
    return pipInstall(path) ?? { via: "binary", path };
  }
  if (path.includes("/_npx/")) return { via: "npx", hint: "npx で動いている（入れていない）。最新の版は npx -y -p @mats16/kumu@latest kumu で動かす" };
  if (path.includes("/bunx-")) return { via: "bunx", hint: "bunx で動いている（入れていない）。最新の版は bunx --bun -p @mats16/kumu@latest kumu で動かす" };
  if (path.includes("/node_modules/@mats16/kumu/")) {
    if (installPath("bun") === path) return { via: "bun", command: ["bun", "add", "-g", "@mats16/kumu@latest"] };
    const root = installPath("npm");
    if (root && path.startsWith(`${root}/@mats16/kumu/`)) return { via: "npm", command: ["npm", "install", "-g", "@mats16/kumu@latest"] };
    return { via: "project", hint: `プロジェクトの依存として動いている（${path.slice(0, path.indexOf("/node_modules/"))}）。そのプロジェクトで npm install @mats16/kumu@latest（bun なら bun add @mats16/kumu@latest）を動かす` };
  }
  return { via: "source", hint: "リポジトリのソースから動いている。git pull して bun install を動かす" };
}

const semver = (v: string) => v.match(/^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/) ?? (() => { throw new KumuError(`版の形が違う: ${v}`); })();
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
  if (!tag) throw new KumuError(`最新の版を読めない（${REPO}/releases/latest が ${latest.status}）。ネットワークを確かめるか、${REPO}/releases から入れる`);
  return tag.slice(1);
}

/** 最新の正式な版（GitHub の latest。prerelease は選ばない）を取り、SHA256SUMS で確かめてから exe を置き換える。 */
export async function updateBinary(exe: string, current: string, target: string, f: typeof fetch = fetch) {
  if (!TARGETS.includes(target)) throw new KumuError(`${target} 向けのバイナリはない（${TARGETS.join("・")} だけ）`);
  const to = await latestRelease(f);
  const tag = `v${to}`;
  if (!newer(to, current)) return { via: "binary", path: exe, from: current, to: current, updated: false };
  const name = `kumu-${target}`;
  const get = async (file: string) => {
    const r = await f(`${REPO}/releases/download/${tag}/${file}`);
    if (!r.ok) throw new KumuError(`${REPO}/releases/download/${tag}/${file} が ${r.status}。時間をおいて kumu update をやり直す`);
    return Buffer.from(await r.arrayBuffer());
  };
  const want = (await get("SHA256SUMS")).toString().match(new RegExp(`^([0-9a-f]{64}) [ *]${name}$`, "m"))?.[1];
  if (!want) throw new KumuError(`${tag} の SHA256SUMS に ${name} の行がない`);
  const bin = await get(name);
  const got = createHash("sha256").update(bin).digest("hex");
  if (got !== want) throw new KumuError(`${name} の SHA-256 が SHA256SUMS と合わない（${got}、期待は ${want}）。置き換えずに止めた`);
  // 同じフォルダに書いてから rename で置き換える。動いている kumu を壊さず、途中で止まっても古い版が残る
  const tmp = join(dirname(exe), `.kumu.${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(tmp, bin);
    chmodSync(tmp, 0o755);
    const v = spawnSync(tmp, ["--version"], { encoding: "utf8" });
    if (v.status !== 0 || v.stdout?.trim() !== to) throw new KumuError(`取った ${name} が起動しない（${v.error?.message ?? v.stderr?.trim() ?? v.status}）。置き換えずに止めた`);
    renameSync(tmp, exe);
  } catch (e) {
    rmSync(tmp, { force: true });
    if ((e as NodeJS.ErrnoException).code === "EACCES" || (e as NodeJS.ErrnoException).code === "EPERM")
      throw new KumuError(`${dirname(exe)} に書けない。そのフォルダに書ける利用者で kumu update を動かすか、install.sh で書けるフォルダ（KUMU_INSTALL_DIR）に入れ直す`);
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
  if (r.error) throw new KumuError(`${install.command[0]} を動かせない（${r.error.message}）。${install.via} で入れたので、${install.command.join(" ")} を自分で動かす`);
  if (r.status !== 0) throw new KumuError(`${install.command.join(" ")} が ${r.status} で終わった。上の出力を見て直す`);
  return { via: install.via, command: install.command.join(" "), from: version };
}
