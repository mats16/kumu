import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    const of = () => installOf(true, join(dir, "bin/kumu"), () => undefined);
    writeFileSync(join(dir, "pyvenv.cfg"), "");
    expect(of()).toEqual({ via: "pip", command: [join(dir, "bin/python"), "-m", "pip", "install", "--upgrade", "kumu"] });
    expect(installOf(true, join(dir, "bin/kumu"), (via) => via === "uv" ? dir : undefined).via).toBe("uvx");
    writeFileSync(join(dir, "pipx_metadata.json"), "{}");
    expect(of().via).toBe("pipx");
    expect(installOf(true, join(dir, "bin/kumu"), (via) => via === "pipx" ? dir : undefined).via).toBe("pipx run");
    expect(installOf(true, join(dir, "bin/kumu"), (via) => via === "pipx" ? `${dir}-other` : undefined).via).toBe("pipx");
    writeFileSync(join(dir, "uv-receipt.toml"), "");
    expect(of().via).toBe("uv");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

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
