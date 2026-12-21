import { documentSource } from "@kumu/docs-core/frontmatter";
// kumu の CLI の引数の誤り。どれも Google を呼ぶ前・デッキを読む前に、直し方の分かる KumuError で止まる。
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { DOCS_COMMANDS } from "../src/doc-options.ts";
import { COMMANDS as CANVAS_COMMANDS } from "../src/canvas.ts";
import { COMMANDS, OPTIONS, USAGE, helpOf, usageOf } from "../src/commands.ts";
import { main } from "@kumu/cli";
import { GoogleClient } from "@kumu/google";
import pkg from "../package.json";

const print = console.log;
const noGoogle = () => new GoogleClient({ token: "t", fetch: async (url) => { throw new Error(`Google を呼んだ: ${url}`); } });
afterEach(() => {
  console.log = print;
});
beforeEach(() => {});

test("--version は package.json の版を出す", async () => {
  const out: unknown[] = [];
  console.log = (s: unknown) => out.push(s);
  await main(["--version"]);
  expect(out).toEqual([pkg.version]);
});

test.each([
  [[], "usage: kumu"],
  [["unknown"], "Unknown command: unknown"],
  [["rendr", "deck.json"], "Unknown command: rendr (did you mean render?)"],
  [["schema", "slidez"], "Unknown schema target: slidez (did you mean slides?)"],
  [["schema", "slides", "refs"], "Specify only one schema target"],
  [["schema", "refs", "extra"], "Specify only one schema target"],
  [["schema", "--brief", "canvas"], "Canvas schema does not accept --brief"],
  [["lint"], "Missing arguments for lint:\n    lint <deck.json>"],
  [["lint", "slides.html"], "Use slides/v1 JSON"],
  [["live", "slides.html"], "Use slides/v1 JSON"],
  [["new", "folder", "20261221_deck", "slides.html"], "Use slides/v1 JSON"],
  [["search"], "Missing arguments for search:\n    search <query>"],
  [["search", "東京", "--theme-file", "a.json"], "kumu search --help"],
  [["index", "--theme-file", "a.json"], "kumu index --help"],
  [["dict", "download", "--theme-file", "a.json"], "kumu dict --help"],
  [["refs-search", "unity"], "Use kumu search --kind refs"],
  [["build", "deck.json", "--pages", "3"], "Replace kumu build with kumu apply and keep the same arguments"],
  [["aply", "deck.json"], "Unknown command: aply (did you mean apply?)"],
  [["apply"], "Missing arguments for apply:\n    apply <deck.json>"],
  [["apply", "pid"], "kumu apply does not accept a Google ID or URL as an argument. Set \"remote\": {\"google\": {\"fileId\": \"pid\"}} in deck.json"],
  [["plan", "https://docs.google.com/presentation/d/1AbC-_x/edit", "my.json"], "Set \"remote\": {\"google\": {\"fileId\": \"1AbC-_x\"}} in my.json, remove the ID or URL argument and keep the source path and options"],
  [["apply", "pid", "deck.json", "--pages", "3"], "remove the ID or URL argument and keep the source path and options"],
  [["apply", "deck.json", "p1.json"], "Select pages with --pages 3,5 using numbers from kumu pages deck.json"],
  [["plan", "deck.json", "--force"], "plan does not accept it"],
  [["new", "folder", "deck"], "Missing arguments for new"],
  [["inspect", "pid"], "Specify the output directory for inspect with --out <dir> (e.g. --out src"],
  [["template", "navy"], "Unknown command: template"],
  [["new", "folder", "2026_名前", "deck.json"], "Start the Drive file name with YYYYMMDD_"],
  [["compare", "deck.json", "--out", "cmp"], "exactly one of --presentation and --google"],
  [["compare", "deck.json", "--out", "cmp", "--presentation", "pid", "--google", "dir"], "exactly one of --presentation and --google"],
  [["render", "deck.json", "--changed", "--base64"], "--changed requires a directory"],
  [["thumbnails", "pid", "--changed", "--out", "dir"], "--changed applies to render. thumbnails does not accept it"],
  [["render", "deck.json", "--lossless", "--out", "dir"], "--lossless applies to thumbnails. render does not accept it"],
  [["html", "deck.json", "--base64"], "--base64 applies to render, thumbnails. html does not accept it"],
  [["thumbnails", "pid", "--base64", "--pages", "0"], "--pages requires comma-separated page numbers starting at 1"],
  [["thumbnails", "pid", "--base64", "--pages", "3,x"], "--pages requires comma-separated page numbers starting at 1"],
  [["thumbnails", "pid", "--base64", "--size", "huge"], "Choose --size large, medium or small"],
  [["lint", "deck.json", "--copyright"], "Missing value for --copyright"],
  [["render", "deck.json", "--hook"], "--hook applies to lint"],
  [["requests", "deck.json", "--copyright", "--composr", "./acme.ts"], "Missing value for --copyright"],
  [["schema", "--composer", "--brief"], "Missing value for --composer"],
  [["skills", "extra"], "skills takes no positional arguments"],
  [["skills", "--agent", "claud"], "Unknown agent: claud (did you mean claude?)"],
  [["skills", "--scope", "global"], "Choose --scope user or project"],
  [["skills", "--out", "dir", "--agent", "claude"], "Use --out without --agent or --scope"],
  [["skills", "--out", "dir", "--scope", "project"], "Use --out without --agent or --scope"],
  [["skills", "--out", ""], "--out cannot be empty"],
  [["doctor", "--browser", "/unused/chrome"], "--browser applies to compare"],
  [["doctor", "extra"], "doctor takes no positional arguments"],
] as [string[], string][])("%j: %s で止まる", async (argv, message) => {
  const e = await main(argv, noGoogle()).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(KumuError);
  expect((e as Error).message).toContain(message);
});

test("版のない front matter は組む前に止める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-args-"));
  try {
    const md = join(dir, "doc.md");
    writeFileSync(md, "---\nname: 文書\n---\n本文\n");
    await expect(main(["apply", md])).rejects.toThrow("apiVersion");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("組むときの値は環境変数でも渡せ、引数が勝つ", async () => {
  process.env.KUMU_COMPOSER = "nope";
  try {
    await expect(main(["schema", "--brief"])).rejects.toThrow("--composer nope: Unknown built-in composer");
    console.log = () => {};
    await main(["schema", "--brief", "--composer", "default"]);
  } finally {
    delete process.env.KUMU_COMPOSER;
  }
});

test("文書のコマンドは KUMU_COMPOSER を読まない（壊れたパスでも composer で止まらない）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-args-"));
  process.env.KUMU_COMPOSER = "./nope.ts";
  try {
    const md = join(dir, "doc.md");
    writeFileSync(md, documentSource({apiVersion:"docs/v1",kind:"document",name:"文書",body:[]}));
    await expect(main(["apply", md])).rejects.toThrow("body");
  } finally {
    delete process.env.KUMU_COMPOSER;
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([
  [[], "usage: kumu"],
  [["unknown"], "Unknown command: unknown"],
  [["thumbnails", "pid", "--base64"], "Google を呼んだ"],
  [["inspect", "pid"], "--out <dir>"],
  [["inspect", "pid", "--out", "unused-inspect"], "Google を呼んだ"],
] as [string[], string][])("%j: composer を使わないので、モジュールを読まない", async (argv, message) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-unused-")), previous = process.env.KUMU_COMPOSER;
  const module = join(dir, "composer.mjs"), marker = join(dir, "loaded");
  writeFileSync(module, `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "loaded"); export default { name: "unused" };`);
  const client = new GoogleClient({ token: "t", fetch: async () => new Response("Google を呼んだ", { status: 400 }) });
  try {
    for (const value of [join(dir, "missing.mjs"), module]) {
      process.env.KUMU_COMPOSER = value;
      await expect(main(argv, client)).rejects.toThrow(message);
      expect(existsSync(marker)).toBe(false);
    }
  } finally {
    if (previous === undefined) delete process.env.KUMU_COMPOSER;
    else process.env.KUMU_COMPOSER = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(["schema", "lint", "requests", "render", "html", "live", "new", "plan", "apply", "compare"])("%s: composer を使うので、壊れた設定で止める", async (cmd) => {
  const previous = process.env.KUMU_COMPOSER;
  process.env.KUMU_COMPOSER = "./missing-composer.mjs";
  try {
    await expect(main([cmd, ...(cmd === "live" ? ["unused-deck.json"] : []), ...(["render", "html", "compare"].includes(cmd) ? ["--out", "unused-out"] : [])])).rejects.toThrow("--composer ./missing-composer.mjs: File not found");
  } finally {
    if (previous === undefined) delete process.env.KUMU_COMPOSER;
    else process.env.KUMU_COMPOSER = previous;
  }
});

test.each([
  [["schema", "--design", "./acme.ts"], "Unknown option: --design"],
  [["schema", "--components", "./acme.ts"], "Unknown option: --components"],
  [["schema", "--composr", "./acme.ts"], "Unknown option: --composr (did you mean --composer?)"],
  [["render", "deck.json", "--logo", "x.png"], "Unknown option: --logo"],
] as [string[], string][])("%j: 知らないオプションで止まる", async (argv, message) => {
  await expect(main(argv)).rejects.toThrow(message);
});

test("知らないオプションは、composer のモジュールを読む前に止める", async () => {
  process.env.KUMU_COMPOSER = "./nope.ts";
  try {
    await expect(main(["schema", "--composr", "x"])).rejects.toThrow("Unknown option: --composr");
  } finally {
    delete process.env.KUMU_COMPOSER;
  }
});

test("--composer に JSON を渡すと、PHP の composer.json ではない旨と描く JSON と別々に渡す例を出して止める", async () => {
  for (const file of ["part.json", "composer.json"]) {
    const e = await main(["render", "part.json", "--out", "render", "--composer", file]).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(KumuError);
    expect((e as Error).message).toContain("PHP composer.json and slide JSON are invalid here");
    expect((e as Error).message).toContain("Pass kind: element JSON as input");
    expect((e as Error).message).toContain("kumu render part.json --composer ./composer.ts --out render");
  }
});

test("概要には全形式のコマンドが一度ずつ載り、各オプションは個別ヘルプで調べられる", () => {
  const names = Array.from(USAGE.matchAll(/^  ([a-z][a-z-]+)  /gm), (m) => m[1]);
  expect(names.sort()).toEqual(Object.keys({ ...COMMANDS, ...DOCS_COMMANDS, "copy-template": [] }).sort());
  expect(USAGE).toContain("kumu <command> --help");
  expect(USAGE).not.toContain("--copyright");
});

test("コマンド別ヘルプに載せたオプションと、受け取るオプションの一覧が一致する", () => {
  expect([...new Set(Object.keys(COMMANDS).map(helpOf).join("\n").match(/--[a-z][a-z0-9-]*/g))].filter((k) => k !== "--version" && k !== "--help").sort()).toEqual([...OPTIONS].sort());
});

test("composer を読むコマンドは、テストの並びと同じ", () => {
  expect(Object.keys(COMMANDS).filter((c) => COMMANDS[c]!.includes("--composer"))).toEqual(["doctor", "schema", "lint", "requests", "render", "html", "variants", "live", "new", "plan", "apply", "compare"]);
});

const COMPILE = ["--copyright", "--author-name", "--author-role", "--company", "--theme-dir", "--assets", "--composer"];
test.each(Object.keys(COMMANDS))("%s: 受け取るオプションは、ヘルプのコマンドの行（と組むときの値）と同じ", (cmd) => {
  const line = usageOf(cmd);
  expect(line.startsWith(`    ${cmd} `)).toBe(true);
  const own = (ks: readonly string[]) => [...new Set(ks)].filter((k) => !COMPILE.includes(k) || cmd === "schema" || cmd === "doctor").sort();
  expect(own(line.match(/--[a-z][a-z0-9-]*/g) ?? [])).toEqual(own(COMMANDS[cmd]!));
});

test.each([[["--help"]], [["-h"]], [["help"]]] as [string[]][])("%j: USAGE の全体を出す（エラーにしない）", async (argv) => {
  const got: unknown[] = [];
  console.log = (s: unknown) => got.push(s);
  await main(argv);
  expect(got).toEqual([USAGE]);
  expect(USAGE).not.toMatch(/[ぁ-んァ-ヶ一-龠]/);
});

test("Canvas 非対応のコマンドでもヘルプなら使えるコマンドを示す", async () => {
  const got: string[] = [];
  console.log = (s: string) => got.push(s);
  await main(["plan", "fixtures/canvas/flow.json", "--help"]);
  expect(got[0]).toContain("Canvas does not support plan");
  expect(got[1]).toContain("kumu render canvas.json");
});

test.each(Object.keys(CANVAS_COMMANDS))("Canvas の %s は受け付けるオプションだけを案内する", async (cmd) => {
  const got: string[] = [];
  console.log = (s: string) => got.push(s);
  await main([cmd, cmd === "schema" ? "canvas" : "fixtures/canvas/flow.json", "--help"]);
  expect(got[0]).toStartWith(`usage: kumu ${cmd} canvas`);
  expect([...new Set(got[0]!.match(/--[a-z-]+/g))].sort()).toEqual([...CANVAS_COMMANDS[cmd]!].sort());
  if (cmd !== "schema") expect(got[0]).toContain("KUMU_COMPOSER");
});

test.each([[["render", "--help"]], [["help", "render"]], [["render", "deck.json", "-h"]], [["render", "--base64", "-h"]], [["render", "--copyright", "-h", "--help"]],
  [["render", "--out", "--help"]], [["render", "--out", "--company", "-h", "--help"]], [["render", "--out", "--base64", "--help"]]] as [string[]][])("%j: そのコマンドの行と組むときの値を出す", async (argv) => {
  const got: string[] = [];
  console.log = (s: string) => got.push(s);
  await main(argv);
  expect(got[0]).toStartWith("usage: kumu render <deck.json>");
  expect(got[0]).toContain("--copyright <text>");
  expect(got[0]).not.toContain("thumbnails <presentation>");
});

test.each(["--out", "--copyright", "--company"])("%s の値の -h はヘルプにせず、デッキを読もうとして止まる", async (flag) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-help-")), got: unknown[] = [];
  console.log = (s: unknown) => got.push(s);
  try {
    await expect(main(["html", join(dir, "missing.json"), "--out", join(dir, "out"), flag, "-h"])).rejects.toThrow("missing.json: Could not read file");
    expect(got).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(["small", "medium", "large", "invalid"])("compare --google と --size %s は読み込み・通信・書き出しの前に止める", async (size) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-compare-"));
  try {
    const error = await main(["compare", join(dir, "missing.json"), "--google", join(dir, "missing-images"), "--size", size,
      "--composer", join(dir, "missing.mjs"), "--out", join(dir, "out")]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KumuError);
    expect((error as Error).message).toContain("Cannot combine --google and --size");
    expect((error as Error).message).toContain("Pass a directory of images at the desired dimensions to --google");
    expect(readdirSync(dir)).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("組むときの値を受けないコマンドの --help には、その節を付けない", async () => {
  const got: string[] = [];
  console.log = (s: string) => got.push(s);
  await main(["thumbnails", "--help"]);
  expect(got[0]).toStartWith("usage: kumu thumbnails <presentation>");
  expect(got[0]).not.toContain("--copyright");
});

test.each(Object.keys(COMMANDS))("%s: ヘルプに受け取らないオプションを出さない", async (cmd) => {
  const got: string[] = [];
  console.log = (s: string) => got.push(s);
  await main([cmd, "--help"]);
  const listed = [...new Set([...(usageOf(cmd).match(/--[a-z][a-z0-9-]*/g) ?? []),
    ...Array.from(got[0]!.matchAll(/^    (--[a-z][a-z0-9-]*) /gm), (m) => m[1]!)])].sort();
  expect(listed).toEqual([...COMMANDS[cmd]!].sort());
});

test("環境変数から埋めた値は、使わないコマンドを止めない。同じ値を引数で渡すと止める", async () => {
  process.env.KUMU_COPYRIGHT = "© 環境変数";
  try {
    console.log = () => {};
    await main(["schema", "--brief"]);
    await expect(main(["schema", "--copyright", "x"])).rejects.toThrow("--copyright applies to lint, requests, render, html, variants, live, new, plan, apply, compare. schema does not accept it");
  } finally {
    delete process.env.KUMU_COPYRIGHT;
  }
});

describe("書き出すコマンドは --out を求める", () => {
  let dir = "", cwd = "", previous: string | undefined;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kumu-cli-out-"));
    cwd = process.cwd();
    previous = process.env.KUMU_COMPOSER;
    process.chdir(dir);
  });
  afterEach(() => {
    process.chdir(cwd);
    if (previous === undefined) delete process.env.KUMU_COMPOSER;
    else process.env.KUMU_COMPOSER = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  test.each(["render", "thumbnails", "html", "compare", "inspect"])("%s: 空の --out は読み込み・通信の前に止め、cwd のファイルを保つ", async (cmd) => {
    writeFileSync("index.html", "利用者のファイル");
    process.env.KUMU_COMPOSER = "./missing-composer.mjs";
    await expect(main([cmd, "missing.json", "--out", ""])).rejects.toThrow("--out cannot be empty");
    expect(readFileSync("index.html", "utf8")).toBe("利用者のファイル");
    expect(readdirSync(dir)).toEqual(["index.html"]);
  });
  test.each([
    [["render", "missing.json"], "Specify the output directory for render with --out <dir> (e.g. --out render or --out render --changed for changed pages only. For MCP or SDK image responses use --base64 instead of --out)"],
    [["thumbnails", "pid"], "Specify the output directory for thumbnails with --out <dir>"],
    [["html", "missing.json"], "Specify the output directory for html with --out <dir> (e.g. --out view"],
    [["compare", "missing.json", "--google", "refs"], "Specify the output directory for compare with --out <dir>"],
    [["render", "missing.json", "--out", "render", "--base64"], "For render choose either --out to save images and return paths or --base64"],
    [["thumbnails", "pid", "--out", "google", "--base64"], "For thumbnails choose either --out to save images and return paths or --base64"],
  ] as [string[], string][])("%j: デッキ・composer を読む前と Google を呼ぶ前に止め、フォルダを作らない", async (argv, message) => {
    for (const composer of [undefined, "./missing-composer.mjs"]) {
      if (composer) process.env.KUMU_COMPOSER = composer;
      await expect(main(argv)).rejects.toThrow(message);
      expect(readdirSync(dir)).toEqual([]);
    }
  });
});

const run = (...argv: string[]) => spawnSync(process.execPath, [join(import.meta.dir, "../src/cli.ts"), ...argv], { encoding: "utf8", env: { ...process.env, KUMU_COMPOSER: "" } });

test("CLI の終了コード: 0 は成功、2 は動かせなかった（1 は点検で要修正。docs の cli.test.ts）", () => {
  const help = run("--help");
  expect([help.status, help.stdout.startsWith("usage: kumu")]).toEqual([0, true]);
  for (const argv of [[], ["rendr"], ["render", "missing.json"], ["render", "missing.json", "--out", join(tmpdir(), "kumu-never-written")], ["schema", "--nope"]]) {
    const r = run(...argv);
    expect([argv, r.status]).toEqual([argv, 2]);
    expect(r.stderr.length).toBeGreaterThan(0);
  }
});

test("lint --hook は対象外の JSON を無出力で通し、入力や引数の誤りは標準エラーに残して 0 で終える", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-hook-")), file = join(dir, "input.json");
  try {
    writeFileSync(file, "{}");
    expect(run("lint", file).status).toBe(2);
    for (const flags of [["--brief"], ["--hook", "--brief"], ["--composer", "sharp"]]) {
      const r = run(...flags, "lint", file, "--hook");
      expect([r.status, r.stdout, r.stderr]).toEqual([0, "", ""]);
    }
    expect(run("--brief", "render", "lint", "--hook").status).toBe(2);
    expect(run("lint", "--", "--hook").status).toBe(2);
    for (const args of [["--hook", "--", "lint"], ["lint", "--hook", "--"]]) {
      const r = run(...args, file);
      expect([r.status, r.stdout, r.stderr]).toEqual([0, "", ""]);
    }
    expect(run("--brief", "lint", file, "--hook", "--pages").status).toBe(0);
    expect(run("lint", file, "--hook", "--assets", "live", "--composer").status).toBe(0);
    for (const source of [
      "{}", '{"apiVersion":"apps/v1"}', '{"nested":{"apiVersion":"docs/v1"}}', '{"documentId":"x"}', "[]", "null",
      '{"apiVersion":3,"name":"demo/example"}', '{"apiVersion":null}', '{"apiVersion":["slides/v1"]}',
    ]) {
      writeFileSync(file, source);
      const r = run("lint", "--hook", file, "--composer", "./missing.mjs");
      expect([r.status, r.stdout, r.stderr]).toEqual([0, "", ""]);
    }
    for (const source of ['{"apiVersion":"slides/v99"}', "{"]) {
      writeFileSync(file, source);
      const r = run("lint", file, "--hook");
      expect(r.status).toBe(0);
      expect(r.stderr).not.toBe("");
    }
    const args = run("lint", "--hook", "--pages");
    expect(args.status).toBe(0);
    expect(args.stderr).toContain("Missing value for --pages");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("HTML は lint --hook だけが黙って読み飛ばす", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-html-hook-"));
  try {
    for (const name of ["index.html", "preview.HTM"]) {
      const file = join(dir, name);
      writeFileSync(file, "<!doctype html><title>Preview</title>");
      const hook = run("lint", file, "--hook", "--brief");
      expect([hook.status, hook.stdout, hook.stderr]).toEqual([0, "", ""]);
      expect(run("lint", file).status).toBe(2);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("lint --hook はテーマ単体をページや文書として検査しない", () => {
  for (const file of ["fixtures/samples/theme.json", "fixtures/docs/samples/themes/letter.json"]) {
    expect(run("lint", file).status).toBe(2);
    const r = run("lint", file, "--hook", "--brief");
    expect([r.status, r.stdout, r.stderr]).toEqual([0, "", ""]);
  }
});

test("lint --hook は YAML の版で文書を見分け、本文中のパスを無視する", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-hook-")), file = join(dir, "doc.md");
  try {
    writeFileSync(file, "---\n[Link](docs/v1)\n");
    expect(run("lint", file, "--hook")).toMatchObject({ stdout: "", stderr: "", status: 0 });
    writeFileSync(file, '---\napiVersion: "docs\\/v1"\nkind: document\nname: 題\n---\n# 要旨。\n');
    expect(run("lint", file, "--hook", "--brief").stdout).toContain("structure/head-period");
    writeFileSync(file, "---\napiVersion: docs/v1\nkind: document\n");
    expect(run("lint", file, "--hook").stderr).toContain("YAML front matter");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("lint --hook は各形式で指摘を残して 0 で終える", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-hook-")), file = join(dir, "input.json");
  try {
    for (const input of [
      { apiVersion: "slides/v1", kind: "page", title: "句点。", body: [] },
      { apiVersion: "canvas/v1" },
      { apiVersion: "docs/v1", kind: "document", name: "題" },
    ]) {
      const source = input.kind === "document" ? join(dir, "doc.md") : file;
      writeFileSync(source, input.kind === "document" ? documentSource(input, "# 要旨\n\nTODO を書く。\n") : JSON.stringify(input));
      const strict = run("lint", source, "--brief");
      expect(strict.status, strict.stderr).toBe(1);
      expect(strict.stdout).toContain("error");
      const hook = run("lint", source, "--brief", "--hook");
      expect([hook.status, hook.stdout, hook.stderr]).toEqual([0, strict.stdout, strict.stderr]);
    }
    writeFileSync(file, JSON.stringify({ apiVersion: "refs/v1", kind: "refs", sources: {}, facts: { F1: { claim: "3倍", category: "number" } } }));
    const ledger = run("lint", file, "--hook", "--brief");
    expect(ledger.status).toBe(0);
    expect(ledger.stdout).toContain("ref/sourceless-fact");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("統合 CLI の候補と一覧に copy-template を含める", async () => {
  await expect(main(["copy-templat"])).rejects.toThrow(/did you mean copy-template.*Available commands: .*copy-template/);
});

test("copy-template のヘルプは統合 CLI の呼び出し方と文書用の設定を案内する", async () => {
  const got: string[] = [];
  console.log = (s: string) => got.push(s);
  await main(["help", "copy-template"]);
  expect(got[0]).toStartWith("usage: kumu copy-template <template-doc.md> --out <dir>");
  expect(got[0]).toContain("--lang <language>");
  expect(got[0]).not.toContain("--composer");
});

test("文書のコマンドに渡す文書のオプション（--lang）は、kumu の側で止めない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-args-")), cwd = process.cwd();
  try {
    const tpl = join(dir, "tpl.md");
    writeFileSync(tpl, documentSource({apiVersion:"docs/v1",kind:"document",name:"テンプレート"}, "本文\n"));
    process.chdir(dir);
    console.log = () => {};
    await expect(main(["init", tpl, "--out", join(dir, "out")])).rejects.toThrow("kumu copy-template");
    expect(existsSync(join(dir, "out"))).toBe(false);
    await expect(main(["copy-template", tpl, "--out", join(dir, "out"), "--force"])).rejects.toThrow("copy-template does not accept");
    expect(existsSync(join(dir, "out"))).toBe(false);
    await main(["copy-template", tpl, "--out", join(dir, "out"), "--lang", "en"]); // docs に渡り、Google を呼ばずに doc.md と本文を書く
    expect(existsSync(join(dir, "out/doc.md"))).toBe(true);
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});
