import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { KumuError } from "../src/errors.ts";
import { fitCacheDir, fontsCacheDir, iconsCacheDir, iconsVerifiedPath, kumuHome, slidesPlacedPath, thumbnailsPacePath, writeFileAtomic } from "../src/home.ts";

test("保存先は既定・相対パス・環境変数の変更を呼び出しごとに解決する", () => {
  expect(kumuHome({})).toBe(join(homedir(), ".kumu"));
  expect(kumuHome({ KUMU_HOME: "" })).toBe(join(homedir(), ".kumu"));
  expect(kumuHome({ KUMU_HOME: "relative" })).toBe(resolve("relative"));
  const before = process.env.KUMU_HOME;
  try {
    for (const name of ["first", "second"]) {
      process.env.KUMU_HOME = name;
      expect(fontsCacheDir()).toBe(resolve(name, "cache/fonts"));
      expect(iconsCacheDir()).toBe(resolve(name, "cache/icons"));
      expect(iconsVerifiedPath()).toBe(resolve(name, "cache/icons/verified.txt"));
      expect(fitCacheDir()).toBe(resolve(name, "cache/fit"));
      expect(thumbnailsPacePath()).toBe(resolve(name, "state/thumbnails-pace"));
      expect(slidesPlacedPath("abcdefgh-full_ID-123")).toBe(resolve(name, "cache/slides/abcdefgh-full_ID-123/images.json"));
      expect(fontsCacheDir("explicit")).toBe(join("explicit", "cache/fonts"));
    }
  } finally {
    if (before === undefined) delete process.env.KUMU_HOME;
    else process.env.KUMU_HOME = before;
  }
});

test("プレゼンテーション ID で保存先の外を参照できない", () => {
  for (const pid of ["", "..", "../x", "a/b", "a\\b", "/abs", "a.b", "a\n"]) {
    expect(() => slidesPlacedPath(pid)).toThrow(KumuError);
  }
});

test("原子書き込みは親を作り、内容を置き換え、成功時と失敗時の一時ファイルを残さない", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-atomic-"));
  try {
    const parent = join(dir, "new"), file = join(parent, "entry");
    writeFileAtomic(file, "first");
    expect(readFileSync(file, "utf8")).toBe("first");
    writeFileAtomic(file, new Uint8Array([1, 2, 3]));
    expect([...readFileSync(file)]).toEqual([1, 2, 3]);
    const blocked = join(parent, "blocked");
    mkdirSync(join(blocked, "child"), { recursive: true });
    expect(() => writeFileAtomic(blocked, "failed")).toThrow();
    expect(readdirSync(parent).sort()).toEqual(["blocked", "entry"]);
    expect(readdirSync(blocked)).toEqual(["child"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test("原子書き込みは既存ファイルの権限を umask にかかわらず保つ", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-atomic-mode-"));
  const before = process.umask();
  try {
    const file = join(dir, "private.json");
    writeFileAtomic(file, "first");
    for (const mode of [0o600, 0o640]) {
      chmodSync(file, mode);
      process.umask(0o077);
      writeFileAtomic(file, "replaced");
      expect(statSync(file).mode & 0o777).toBe(mode);
      expect(readFileSync(file, "utf8")).toBe("replaced");
    }
  } finally { process.umask(before); rmSync(dir, { recursive: true, force: true }); }
});
