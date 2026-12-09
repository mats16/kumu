import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
      expect(refused.stderr.toString()).toContain("一致しない");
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
    await expect(updateBinary(exe, "0.4.2", "linux-x64", release("v0.5.0", next, "0".repeat(64)))).rejects.toThrow("SHA-256 が SHA256SUMS と合わない");
    expect(readFileSync(exe, "utf8")).toBe("old");
    for (const broken of ["#!/bin/sh\nexit 1\n", "#!/bin/sh\necho 0.5.0\nexit 1\n", "#!/bin/sh\necho 0.4.2\n"]) {
      await expect(updateBinary(exe, "0.4.2", "linux-x64", release("v0.5.0", broken))).rejects.toThrow("起動しない");
      expect(readFileSync(exe, "utf8")).toBe("old");
    }
    expect(await updateBinary(exe, "0.5.0", "linux-x64", release("v0.5.0", next))).toMatchObject({ updated: false });
    expect(await updateBinary(exe, "0.4.2", "linux-x64", release("v0.5.0", next))).toEqual({ via: "binary", path: exe, from: "0.4.2", to: "0.5.0", updated: true });
    expect(readFileSync(exe, "utf8")).toBe(next);
    expect(statSync(exe).mode & 0o111).toBeTruthy();
    await expect(updateBinary(exe, "0.4.2", "darwin-x64", release("v0.5.0", next))).rejects.toThrow("darwin-x64 向けのバイナリはない");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
