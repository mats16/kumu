// fit: cover の仮の画像。Google は壊れた PNG を読まないので、チャンクの長さ・CRC と画素を解いて確かめる。
import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { fitName } from "@kumu/slides-google/fit-png";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kumu-fit-test-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("fitImage: 大きさの名前の PNG を書き、チャンクの CRC が合い、灰色 1 色の画素になる。2 度目は書かずに同じパスを返す", () => {
  const [pw, ph, name] = fitName(7, 3);
  // ほかのテストの保存先を変えないよう、子プロセスへ渡す。
  const fit = () => execFileSync(process.execPath, ["--eval", `import { fitImage } from ${JSON.stringify(new URL("../src/fit-png.ts", import.meta.url).href)}; process.stdout.write(fitImage(7, 3));`], {
    env: { ...process.env, KUMU_HOME: dir }, encoding: "utf8",
  });
  const f = fit();
  expect(f).toBe(join(dir, "cache", "fit", name));
  const png = readFileSync(f);
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks: [string, Buffer][] = [];
  for (let at = 8; at < png.length;) {
    const len = png.readUInt32BE(at), type = png.toString("latin1", at + 4, at + 8), body = png.subarray(at + 8, at + 8 + len);
    expect(png.readUInt32BE(at + 8 + len)).toBe(Bun.hash.crc32(png.subarray(at + 4, at + 8 + len)));
    chunks.push([type, body]);
    at += 12 + len;
  }
  expect(chunks.map((c) => c[0])).toEqual(["IHDR", "IDAT", "IEND"]);
  const ihdr = chunks[0]![1];
  expect([ihdr.readUInt32BE(0), ihdr.readUInt32BE(4), ...ihdr.subarray(8)]).toEqual([pw, ph, 8, 0, 0, 0, 0]);
  const raw = inflateSync(chunks[1]![1]);
  expect(raw.length).toBe((pw + 1) * ph);
  for (let y = 0; y < ph; y += ph - 1) {
    expect(raw[y * (pw + 1)]).toBe(0);
    expect(new Set(raw.subarray(y * (pw + 1) + 1, (y + 1) * (pw + 1)))).toEqual(new Set([0xc0]));
  }
  const mtime = Bun.file(f).lastModified;
  expect(fit()).toBe(f);
  expect(Bun.file(f).lastModified).toBe(mtime);
});


test("fitImage: キャッシュを書けなくても OS の一時領域で同じ PNG を作り、次も再利用する", () => {
  const blocked = join(dir, "blocked"), temp = join(dir, "temp");
  writeFileSync(blocked, "キャッシュ先の親がファイル");
  mkdirSync(temp);
  const code = `import { fitImage } from ${JSON.stringify(new URL("../src/fit-png.ts", import.meta.url).href)}; process.stdout.write(fitImage(7, 3));`;
  const fit = (home: string) => execFileSync(process.execPath, ["--eval", code], { env: { ...process.env, KUMU_HOME: home, TMPDIR: temp, TMP: temp, TEMP: temp }, encoding: "utf8" });
  const normal = fit(join(dir, "normal")), fallback = fit(blocked);
  expect(fallback).toBe(join(temp, "kumu-slides-fit", fitName(7, 3)[2]));
  expect(readFileSync(fallback)).toEqual(readFileSync(normal));
  const mtime = Bun.file(fallback).lastModified;
  expect(fit(blocked)).toBe(fallback);
  expect(Bun.file(fallback).lastModified).toBe(mtime);
});
