// kumu の CLI の引数の誤り。どれも Google を呼ぶ前・デッキを読む前に、直し方の分かる OdError で止まる。
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OdError } from "@od/core/errors";
import { main, OPTIONS, USAGE } from "../src/cli.ts";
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
  [["new", "tpl", "folder", "deck"], "usage: kumu"],
  [["template", "save", "tpl"], "--out <フォルダ>"],
  [["new", "tpl", "folder", "2026_名前", "deck.json"], "YYYYMMDD_ で始める"],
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

test("組むときの値は環境変数でも渡せ、引数が勝つ", async () => {
  process.env.KUMU_COMPONENTS = "nope";
  try {
    await expect(main(["schema", "--brief"])).rejects.toThrow("--components nope: プリセットにない");
    console.log = () => {};
    await main(["schema", "--brief", "--components", "default"]);
  } finally {
    delete process.env.KUMU_COMPONENTS;
  }
});

test("文書のコマンドは KUMU_COMPONENTS を読まない（壊れたパスでも custom components で止まらない）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-args-"));
  process.env.KUMU_COMPONENTS = "./nope.ts";
  try {
    const md = join(dir, "doc.md");
    writeFileSync(md, "---\nname: 文書\n---\n本文\n");
    await expect(main(["build", "pid", md])).rejects.toThrow("apiVersion: docs/v1 がない");
  } finally {
    delete process.env.KUMU_COMPONENTS;
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([
  [["schema", "--design", "./acme.ts"], "知らないオプション: --design"],
  [["schema", "--componets", "./acme.ts"], "知らないオプション: --componets（--components のことなら、そう書く）"],
  [["render", "deck.json", "--logo", "x.png"], "知らないオプション: --logo"],
] as [string[], string][])("%j: 知らないオプションで止まる", async (argv, message) => {
  await expect(main(argv)).rejects.toThrow(message);
});

test("知らないオプションは、custom components のモジュールを読む前に止める", async () => {
  process.env.KUMU_COMPONENTS = "./nope.ts";
  try {
    await expect(main(["schema", "--componets", "x"])).rejects.toThrow("知らないオプション: --componets");
  } finally {
    delete process.env.KUMU_COMPONENTS;
  }
});

test("--components に JSON を渡すと、描く JSON と別々に渡す例を出して止める", async () => {
  const e = await main(["render", "part.json", "--components", "part.json"]).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(OdError);
  expect((e as Error).message).toContain("kind: element の JSON は、deck.json の位置に渡す");
  expect((e as Error).message).toContain("kumu render part.json --components ./components.ts");
});

test("USAGE に載せたオプションと、受け取るオプションの一覧が一致する", () => {
  expect([...new Set(USAGE.match(/--[a-z][a-z0-9-]*/g))].filter((k) => k !== "--version").sort()).toEqual([...OPTIONS].sort());
});

test("文書のコマンドに渡す文書のオプション（--lang）は、kumu の側で止めない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-args-")), cwd = process.cwd();
  try {
    const tpl = join(dir, "tpl.md");
    writeFileSync(tpl, "---\napiVersion: docs/v1\nname: テンプレート\n---\n本文\n");
    process.chdir(dir);
    console.log = () => {};
    await main(["init", tpl, "--lang", "en"]); // docs に渡り、Google を呼ばずに ./doc.md を書く
    expect(existsSync(join(dir, "doc.md"))).toBe(true);
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});
