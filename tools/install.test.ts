import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TARGETS } from "../packages/cli/src/update.ts";

const target = `${process.platform}-${process.arch}`;

test.skipIf(!TARGETS.includes(target))("install.sh: SHA256SUMS で確かめて入れ、合わなければ入れずに止める", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-install-"));
  try {
    const rel = join(dir, "rel"), bin = join(dir, "bin"), name = `kumu-${target}`, body = "#!/bin/sh\necho 9.9.9\n";
    mkdirSync(rel);
    writeFileSync(join(rel, name), body);
    const run = (sum: string) => {
      writeFileSync(join(rel, "SHA256SUMS"), `${sum}  ${name}\n`);
      return Bun.spawnSync(["sh", join(import.meta.dir, "install.sh")], {
        env: { ...process.env, KUMU_DOWNLOAD_URL: `file://${rel}`, KUMU_INSTALL_DIR: bin }, stdout: "pipe", stderr: "pipe",
      });
    };
    const bad = run("0".repeat(64));
    expect(bad.exitCode).toBe(2);
    expect(bad.stderr.toString()).toContain("SHA256SUMS と合わない");
    const ok = run(createHash("sha256").update(body).digest("hex"));
    expect(ok.stderr.toString()).toContain(`kumu 9.9.9 を ${bin}/kumu に入れた`);
    expect(ok.exitCode).toBe(0);
    expect(readFileSync(join(bin, "kumu"), "utf8")).toBe(body);
    expect(run("0".repeat(64)).exitCode).toBe(2);
    expect(readFileSync(join(bin, "kumu"), "utf8")).toBe(body);
    const broken = "#!/bin/sh\necho 9.9.9\nexit 1\n";
    writeFileSync(join(rel, name), broken);
    const failed = run(createHash("sha256").update(broken).digest("hex"));
    expect(failed.exitCode).toBe(2);
    expect(failed.stderr.toString()).toContain("起動しない");
    expect(readFileSync(join(bin, "kumu"), "utf8")).toBe(body);
    rmSync(join(bin, "kumu"));
    const folder = join(dir, "folder");
    mkdirSync(folder);
    for (const symlink of [false, true]) {
      if (symlink) symlinkSync(folder, join(bin, "kumu"));
      else mkdirSync(join(bin, "kumu"));
      const rejected = run(createHash("sha256").update(broken).digest("hex"));
      expect(rejected.exitCode).toBe(2);
      expect(rejected.stderr.toString()).toContain("はディレクトリ");
      expect(readdirSync(join(bin, "kumu"))).toEqual([]);
      rmSync(join(bin, "kumu"), { recursive: true });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("対象の OS・CPU は release.yml の matrix・kumu update・install.sh で同じ", () => {
  const yml = readFileSync(join(import.meta.dir, "../.github/workflows/release.yml"), "utf8");
  const sh = readFileSync(join(import.meta.dir, "install.sh"), "utf8");
  const of = (s: string, re: RegExp) => [...new Set([...s.matchAll(re)].map((m) => m[1]!))].sort();
  expect(of(yml, /target: ([a-z0-9-]+)/g)).toEqual([...TARGETS].sort());
  expect(of(sh, /target=([a-z0-9-]+)/g)).toEqual([...TARGETS].sort());
});
