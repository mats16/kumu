import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { installOf, newer, updateBinary } from "../src/update.ts";

const H = "/home/u";
test.each([
  [true, `${H}/.cache/uv/archive-v0/abc/bin/kumu`, "uvx"],
  [true, `${H}/.local/pipx/.cache/abc/bin/kumu`, "pipx run"],
  [true, `${H}/.local/bin/kumu`, "binary"],
  [false, `${H}/.npm/_npx/abc/node_modules/@mats16/kumu/cli.js`, "npx"],
  [false, "/tmp/bunx-501-@mats16/kumu@latest/node_modules/@mats16/kumu/cli.js", "bunx"],
  [false, `${H}/.bun/install/global/node_modules/@mats16/kumu/cli.js`, "bun"],
  [false, `${H}/custom-bun/global/node_modules/@mats16/kumu/cli.js`, "bun"],
  [false, "/usr/local/lib/node_modules/@mats16/kumu/cli.js", "npm"],
  [false, `${H}/app/node_modules/@mats16/kumu/cli.js`, "project"],
  [false, `${H}/kumu/packages/cli/src/update.ts`, "source"],
] as const)("入れた経路を場所から見分ける: %p %s → %s", (compiled, path, via) => {
  expect(installOf(compiled, path, (manager) => manager === "npm" ? "/usr/local/lib/node_modules" : manager === "bun" && via === "bun" ? path : undefined).via).toBe(via);
});

test("venv の bin にあるバイナリは、uv・pipx の記録があればそのツール、なければその venv の pip で上げる", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-venv-"));
  try {
    const of = () => installOf(true, join(dir, "bin/kumu"), (via) => via === "uv-tools" || via === "pipx-venvs" ? dirname(dir) : undefined);
    writeFileSync(join(dir, "pyvenv.cfg"), "");
    expect(of()).toEqual({ via: "pip", command: [join(dir, "bin/python"), "-m", "pip", "install", "--upgrade", "kumu"] });
    expect(installOf(true, join(dir, "bin/kumu"), (via) => via === "uv" ? dir : undefined).via).toBe("uvx");
    writeFileSync(join(dir, "pipx_metadata.json"), "{}");
    expect(of().via).toBe("pipx");
    expect(of()).toEqual({ via: "pipx", command: ["pipx", "upgrade", basename(dir)] });
    expect(installOf(true, join(dir, "bin/kumu"), (via) => via === "pipx" ? dir : undefined).via).toBe("pipx run");
    expect(installOf(true, join(dir, "bin/kumu"), (via) => via === "pipx" ? `${dir}-other` : undefined).via).toBe("pipx");
    writeFileSync(join(dir, "uv-receipt.toml"), "");
    expect(of().via).toBe("uv");
    expect(of()).toEqual({ via: "uv", command: ["uv", "tool", "upgrade", basename(dir)] });
    for (const root of [undefined, `${dir}-other`]) {
      const refused = installOf(true, join(dir, "bin/kumu"), () => root);
      expect(refused).toHaveProperty("hint");
      expect(refused).not.toHaveProperty("command");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("venv の外の pip は、標準・カスタムの配置で RECORD の所有者だけを見分け、元の Python と設定の確認を求める", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "kumu-pip-")));
  const put = (prefix: string, lib: string, record = "../../../bin/kumu,sha256=x,1\n") => {
    const exe = join(prefix, "bin/kumu"), info = join(prefix, lib, "kumu-0.5.0.dist-info");
    mkdirSync(dirname(exe), { recursive: true });
    mkdirSync(info, { recursive: true });
    writeFileSync(exe, "old");
    writeFileSync(join(info, "RECORD"), record);
    return exe;
  };
  try {
    for (const [prefix, lib] of [
      ["home/.local", "lib/python3.12/site-packages"],
      ["home/Library/Python/3.13", "lib/python/site-packages"],
      ["usr", "lib/python3.12/dist-packages"],
      ["custom-userbase", "lib/python/site-packages"],
      ["home/custom-prefix", "lib64/python3.13t/site-packages"],
      ["pypy-prefix", "lib/pypy3.10/site-packages"],
      ["other-prefix", "lib/other-python/site-packages"],
      ["debian-prefix/local", "lib/python3.14/dist-packages"],
    ]) {
      const exe = put(join(dir, prefix!), lib!);
      mkdirSync(join(dirname(dirname(exe)), "lib/python3.11/site-packages"), { recursive: true });
      const install = installOf(true, exe, () => undefined);
      expect(install.via).toBe("pip");
      expect(install).not.toHaveProperty("command");
      const hint = (install as { hint: string }).hint;
      expect(hint).toContain("RECORD");
      expect(hint).toContain("pip will modify this distribution alone");
      expect(hint).toContain("Verify which Python owns this RECORD");
      expect(hint).not.toContain("pip install");
      expect(readFileSync(exe, "utf8")).toBe("old");
    }
    const quoted = join(dir, 'comma,"base');
    const target = join(quoted, "bin/kumu");
    const alias = join(dir, "alias");
    symlinkSync(quoted, alias);
    const entry = join(alias, "bin/kumu").replaceAll('"', '""');
    expect(installOf(true, put(quoted, "lib/python3.12/site-packages", `"${entry}",,\n`), () => undefined).via).toBe("pip");
    expect(readFileSync(target, "utf8")).toBe("old");
    const standalone = put(join(dir, "standalone"), "lib/python3.12/site-packages", "../../../bin/other,sha256=x,1\n");
    expect(installOf(true, standalone, () => undefined)).toEqual({ via: "binary", path: standalone });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const pip = !!Bun.which("python3") && Bun.spawnSync(["python3", "-m", "pip", "--version"]).exitCode === 0;
test.skipIf(!pip)("同じ Python に user と prefix の kumu があっても、所有範囲が分からない更新を案内せず両方の本体と記録を保つ", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "kumu-pip-user-")));
  const target = `${process.platform}-${process.arch}`, base = join(dir, "userbase"), prefix = join(dir, "prefix");
  const python = Bun.spawnSync(["python3", "-c", "import sys; print(sys.executable)"], { stdout: "pipe" }).stdout.toString().trim();
  const run = (args: string[]) => Bun.spawnSync([python, ...args], { env, stdout: "pipe", stderr: "pipe" });
  const wheel = (v: string) => {
    writeFileSync(join(dir, `kumu-${target}`), `#!/bin/sh\necho ${v}\n`, { mode: 0o755 });
    writeFileSync(join(dir, "THIRD_PARTY_LICENSES.md"), `# x\n\nSPDX-License-Expression ${target}: MIT\n`);
    const r = run([join(import.meta.dir, "../../../tools/build_wheel.py"), join(dir, `kumu-${target}`), target, v, join(dir, v)]);
    expect(r.exitCode).toBe(0);
    return r.stdout.toString().trim();
  };
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(PIP_|PYTHON)/.test(key))),
    PYTHONUSERBASE: base, PIP_CONFIG_FILE: "/dev/null", PIP_NO_CACHE_DIR: "1", PIP_BREAK_SYSTEM_PACKAGES: "1",
    PIP_DISABLE_PIP_VERSION_CHECK: "1", PIP_NO_INDEX: "1",
  };
  try {
    expect(run(["-m", "pip", "install", "--user", "--ignore-installed", "--no-deps", wheel("0.0.1")]).exitCode).toBe(0);
    expect(run(["-m", "pip", "install", "--prefix", prefix, "--ignore-installed", "--no-deps", wheel("0.0.2-rc.1")]).exitCode).toBe(0);
    const paths = run(["-c", `
import csv, json, sys
from pathlib import Path
locations = []
for root in sys.argv[1:]:
    records = list(Path(root).rglob("kumu-*.dist-info/RECORD"))
    assert len(records) == 1, records
    record = records[0]
    with record.open(newline="") as source:
        executables = [(record.parent.parent / row[0]).resolve() for row in csv.reader(source) if Path(row[0]).name == "kumu"]
    assert len(executables) == 1, executables
    locations.append({"record": str(record), "exe": str(executables[0])})
print(json.dumps(locations))
`, base, prefix]);
    expect(paths.exitCode).toBe(0);
    const locations: { record: string; exe: string }[] = JSON.parse(paths.stdout.toString());
    expect(locations).toHaveLength(2);
    const userSite = dirname(dirname(locations[0]!.record));
    const show = run(["-m", "pip", "show", "kumu"]);
    expect(show.exitCode).toBe(0);
    expect(show.stdout.toString()).toContain(`Location: ${userSite}\n`);
    expect(show.stdout.toString()).toContain("Version: 0.0.1\n");
    for (const [index, { exe, record }] of locations.entries()) {
      const site = dirname(dirname(record)), info = basename(dirname(record));
      const version = index === 0 ? "0.0.1" : "0.0.2-rc.1";
      const files = [exe, record, join(site, info, "METADATA")];
      const before = files.map((file) => readFileSync(file, "utf8"));
      const install = installOf(true, exe, () => undefined);
      expect(install.via).toBe("pip");
      expect(install).not.toHaveProperty("command");
      const hint = (install as { hint: string }).hint;
      expect(hint).toContain(record);
      expect(hint).toContain("Even with --prefix, pip may uninstall another copy");
      expect(hint).not.toContain("pip install");
      expect(files.map((file) => readFileSync(file, "utf8"))).toEqual(before);
      expect(readdirSync(site).filter((name) => /^kumu-.*\.dist-info$/.test(name))).toEqual([info]);
      expect(Bun.spawnSync([exe, "--version"], { stdout: "pipe" }).stdout.toString().trim()).toBe(version);
    }
    expect(run(["-m", "pip", "show", "kumu"]).stdout.toString()).toBe(show.stdout.toString());
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60_000);

test("実バイナリは uv・pipx のホームが違うと更新せず、一致すると所有する環境だけを更新する", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-update-scope-"));
  try {
    const compiled = join(dir, "compiled"), bin = join(dir, "bin"), log = join(dir, "upgrade.log");
    mkdirSync(bin);
    const build = Bun.spawnSync([process.execPath, "build", "--compile", join(import.meta.dir, "../src/cli.ts"), "--outfile", compiled], { stdout: "pipe", stderr: "pipe" });
    expect(build.exitCode).toBe(0);
    writeFileSync(join(bin, "uv"), '#!/bin/sh\nif [ "$1 $2" = "tool dir" ]; then echo "$UV_TOOL_DIR"; else echo "$*" >> "$UPGRADE_LOG"; fi\n', { mode: 0o755 });
    writeFileSync(join(bin, "pipx"), '#!/bin/sh\nif [ "$1" = environment ]; then\ncase "$3" in\nPIPX_VENV_CACHEDIR) echo "$PIPX_HOME/.cache" ;;\nPIPX_LOCAL_VENVS) echo "$PIPX_HOME/venvs" ;;\nesac\nelse echo "$*" >> "$UPGRADE_LOG"; fi\n', { mode: 0o755 });
    for (const via of ["uv", "pipx"] as const) {
      const home = join(dir, via), other = join(dir, `${via}-other`);
      const root = via === "uv" ? home : join(home, "venvs");
      const venv = join(root, "kumu"), exe = join(venv, "bin/kumu");
      mkdirSync(dirname(exe), { recursive: true });
      mkdirSync(via === "uv" ? other : join(other, "venvs"), { recursive: true });
      for (const h of [home, other]) mkdirSync(join(h, ".cache"));
      copyFileSync(compiled, exe);
      writeFileSync(join(venv, via === "uv" ? "uv-receipt.toml" : "pipx_metadata.json"), "");
      const run = (selected: string) => Bun.spawnSync([exe, "update"], {
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, UPGRADE_LOG: log, [via === "uv" ? "UV_TOOL_DIR" : "PIPX_HOME"]: selected },
        stdout: "pipe", stderr: "pipe",
      });
      const refused = run(other);
      expect(refused.exitCode).toBe(2);
      expect(refused.stderr.toString()).toContain("differs from");
      expect(existsSync(log)).toBe(false);
      expect(run(home).exitCode).toBe(0);
      expect(readFileSync(log, "utf8")).toBe(via === "uv" ? "tool upgrade kumu\n" : "upgrade kumu\n");
      rmSync(log);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("版の新旧は semver で比べ、prerelease は同じ番号の正式な版より古い", () => {
  expect(newer("0.10.0", "0.9.9")).toBe(true);
  expect(newer("0.5.0", "0.5.0-rc.2")).toBe(true);
  expect(newer("0.5.0-rc.10", "0.5.0-rc.9")).toBe(true);
  expect(newer("0.4.2", "0.5.0-rc.1")).toBe(false);
  expect(newer("0.4.2", "0.4.2")).toBe(false);
});

function release(tag: string, bin: string, sum = createHash("sha256").update(bin).digest("hex")): typeof fetch {
  return (async (url: string) => {
    if (url.endsWith("/releases/latest")) return new Response(null, { status: 302, headers: { location: `https://github.com/mats16/kumu/releases/tag/${tag}` } });
    if (url.endsWith(`/${tag}/SHA256SUMS`)) return new Response(`${sum}  kumu-linux-x64\n`);
    if (url.endsWith(`/${tag}/kumu-linux-x64`)) return new Response(bin);
    return new Response(null, { status: 404 });
  }) as typeof fetch;
}

test("単体バイナリは、新しい版を SHA256SUMS で確かめて置き換え、合わなければ元のまま止める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-update-"));
  const exe = join(dir, "kumu"), next = "#!/bin/sh\necho 0.5.0\n";
  try {
    writeFileSync(exe, "old", { mode: 0o755 });
    await expect(updateBinary(exe, "0.4.2", "linux-x64", release("v0.5.0", next, "0".repeat(64)))).rejects.toThrow("SHA-256 mismatch");
    expect(readFileSync(exe, "utf8")).toBe("old");
    for (const broken of ["#!/bin/sh\nexit 1\n", "#!/bin/sh\necho 0.5.0\nexit 1\n", "#!/bin/sh\necho 0.4.2\n"]) {
      await expect(updateBinary(exe, "0.4.2", "linux-x64", release("v0.5.0", broken))).rejects.toThrow("failed to start");
      expect(readFileSync(exe, "utf8")).toBe("old");
    }
    expect(await updateBinary(exe, "0.5.0", "linux-x64", release("v0.5.0", next))).toMatchObject({ updated: false });
    expect(await updateBinary(exe, "0.4.2", "linux-x64", release("v0.5.0", next))).toEqual({ via: "binary", path: exe, from: "0.4.2", to: "0.5.0", updated: true });
    expect(readFileSync(exe, "utf8")).toBe(next);
    expect(statSync(exe).mode & 0o111).toBeTruthy();
    await expect(updateBinary(exe, "0.4.2", "darwin-x64", release("v0.5.0", next))).rejects.toThrow("No binary for darwin-x64");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
