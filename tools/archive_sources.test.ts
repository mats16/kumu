import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

test("対応するソースは公開済みで、全ファイルがあるときだけ通す", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-source-release-"));
  try {
    writeFileSync(join(dir, "gh"), '#!/bin/sh\nprintf "%s" "$KUMU_TEST_RELEASE"\n', { mode: 0o755 });
    const manifest = JSON.parse(readFileSync(join(import.meta.dir, "licenses/sources.json"), "utf8"));
    const assets = [...manifest.files.map((f: { file: string }) => ({ name: f.file })), { name: "SHA256SUMS" }];
    const check = (isDraft: boolean, list = assets) => Bun.spawnSync(["sh", join(import.meta.dir, "archive_sources.sh"), "--check"], {
      env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, KUMU_TEST_RELEASE: JSON.stringify({ isDraft, assets: list }) }, stdout: "pipe", stderr: "pipe",
    });
    expect(check(false).exitCode).toBe(0);
    expect(check(true).stderr.toString()).toContain("公開されていない");
    expect(check(true).exitCode).not.toBe(0);
    expect(check(false, assets.slice(1)).exitCode).not.toBe(0);
    expect(check(false, assets.slice(0, -1)).exitCode).not.toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
