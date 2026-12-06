// kumu の CLI の引数の誤り。どれも Google を呼ぶ前・デッキを読む前に、直し方の分かる OdError で止まる。
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OdError } from "@od/core/errors";
import { main } from "../src/cli.ts";
import { net } from "../src/google/net.ts";
import pkg from "../package.json";

const realNet = { ...net }, print = console.log;
afterEach(() => {
  Object.assign(net, realNet);
  console.log = print;
});
beforeEach(() => { net.fetch = async (url) => { throw new Error(`Google を呼んだ: ${url}`); }; });

test("--version は package.json の版を出す", async () => {
  const out: unknown[] = [];
  console.log = (s: unknown) => out.push(s);
  await main(["--version"]);
  expect(out).toEqual([pkg.version]);
});

test.each([
  [[], "usage: kumu"],
  [["unknown"], "usage: kumu"],
  [["lint"], "usage: kumu"],
  [["build", "pid"], "usage: kumu"],
  [["new", "folder", "deck"], "usage: kumu"],
  [["inspect", "pid"], "--out <フォルダ>"],
  [["template", "navy"], "usage: kumu"],
  [["new", "folder", "2026_名前", "deck.json"], "YYYYMMDD_ で始める"],
  [["compare", "deck.json"], "--presentation か --google のどちらか 1 つ"],
  [["compare", "deck.json", "--presentation", "pid", "--google", "dir"], "--presentation か --google のどちらか 1 つ"],
  [["thumbnails", "pid", "--pages", "0"], "--pages は 1 から始まる番号"],
  [["thumbnails", "pid", "--pages", "3,x"], "--pages は 1 から始まる番号"],
  [["thumbnails", "pid", "--size", "huge"], "--size は large・medium・small"],
  [["lint", "deck.json", "--copyright"], "--copyright の値がない"],
] as [string[], string][])("%j: %s で止まる", async (argv, message) => {
  const e = await main(argv).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(OdError);
  expect((e as Error).message).toContain(message);
});

test("頭に apiVersion: docs/v1 がない .md は、文書として組まずに止める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-args-"));
  try {
    const md = join(dir, "doc.md");
    writeFileSync(md, "---\nname: 文書\n---\n本文\n");
    await expect(main(["build", "pid", md])).rejects.toThrow("apiVersion: docs/v1 がない");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
