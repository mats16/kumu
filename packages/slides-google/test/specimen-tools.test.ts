import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "../../..");

for (const tool of ["gen_corpus.ts", "gen_fit.ts"]) {
  test(`${tool} は現在の記法で組める見本と測定結果を生成する`, () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-specimen-success-"));
    try {
      const result = spawnSync(process.execPath, [join(ROOT, "packages/slides-google/tools", tool), "--out", relative(ROOT, dir),
        ...(tool === "gen_corpus.ts" ? ["--pages", "1"] : [])], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
      expect({ status: result.status, error: result.error?.message }).toEqual({ status: 0, error: undefined });
      expect(JSON.parse(readFileSync(join(dir, "frames.json"), "utf8")).length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 65_000);

  test(`${tool} は出力先の省略と空文字を引数の検証で止める`, () => {
    for (const args of [[], ["--out", ""]]) {
      const result = spawnSync(process.execPath, [join(ROOT, "packages/slides-google/tools", tool), ...args], { cwd: ROOT, encoding: "utf8" });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("--out で空の出力先を指定する");
    }
  });
  test(`${tool} は既存のファイルとフォルダとリンクを消さずに止まる`, () => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-specimen-")), out = join(dir, "out");
    try {
      mkdirSync(join(out, "unrelated"), { recursive: true });
      writeFileSync(join(out, "keep.txt"), "keep");
      writeFileSync(join(out, "unrelated/note.txt"), "nested");
      writeFileSync(join(dir, "target.txt"), "target");
      symlinkSync(join(dir, "target.txt"), join(out, "link"));
      const result = spawnSync(process.execPath, [join(ROOT, "packages/slides-google/tools", tool), "--out", relative(ROOT, out), ...(tool === "gen_corpus.ts" ? ["--pages", "1"] : [])], { cwd: ROOT, encoding: "utf8" });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("出力先は空のフォルダを指定する");
      expect(readFileSync(join(out, "keep.txt"), "utf8")).toBe("keep");
      expect(readFileSync(join(out, "unrelated/note.txt"), "utf8")).toBe("nested");
      expect(readFileSync(join(out, "link"), "utf8")).toBe("target");
      expect(readFileSync(join(dir, "target.txt"), "utf8")).toBe("target");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
