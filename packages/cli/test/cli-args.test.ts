// kumu の CLI の引数の誤り。どれも Google を呼ぶ前・デッキを読む前に、直し方の分かる KumuError で止まる。
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { COMMANDS, OPTIONS, USAGE, usageOf } from "../src/commands.ts";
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
  [["unknown"], "知らないコマンド: unknown"],
  [["rendr", "deck.json"], "知らないコマンド: rendr（render のことなら、そう書く）"],
  [["lint"], "lint の引数が足りない:\n    lint <deck.json>"],
  [["search"], "search の引数が足りない:\n    search <query>"],
  [["search", "東京", "--theme-file", "a.json"], "kumu search --help"],
  [["index", "--theme-file", "a.json"], "kumu index --help"],
  [["dict", "download", "--theme-file", "a.json"], "kumu dict --help"],
  [["refs-search", "unity"], "refs-search は kumu search --kind refs"],
  [["build", "deck.json", "--pages", "3"], "kumu build は kumu apply に変わった。引数はそのまま"],
  [["aply", "deck.json"], "知らないコマンド: aply（apply のことなら、そう書く）"],
  [["apply"], "apply の引数が足りない:\n    apply <deck.json>"],
  [["apply", "pid"], "kumu apply は Google の ID・URL を引数で受けない。deck.json に \"remote\": {\"google\": {\"fileId\": \"pid\"}} と書いて"],
  [["plan", "https://docs.google.com/presentation/d/1AbC-_x/edit", "my.json"], "my.json に \"remote\": {\"google\": {\"fileId\": \"1AbC-_x\"}} と書いて、ID・URL の位置引数だけを外す。オプションはそのままにして、原稿のパスを指定する"],
  [["apply", "pid", "deck.json", "--pages", "3"], "ID・URL の位置引数だけを外す。オプションはそのままにして、原稿のパスを指定する"],
  [["apply", "deck.json", "p1.json"], "組むページは --pages <番号>,… で選ぶ（番号は kumu pages deck.json）"],
  [["plan", "deck.json", "--force"], "plan では使えない"],
  [["new", "folder", "deck"], "new の引数が足りない"],
  [["inspect", "pid"], "inspect は書き出すフォルダを --out <フォルダ> で渡す（例: --out src"],
  [["template", "navy"], "知らないコマンド: template"],
  [["new", "folder", "2026_名前", "deck.json"], "YYYYMMDD_ で始める"],
  [["compare", "deck.json", "--out", "cmp"], "--presentation か --google のどちらか 1 つ"],
  [["compare", "deck.json", "--out", "cmp", "--presentation", "pid", "--google", "dir"], "--presentation か --google のどちらか 1 つ"],
  [["render", "deck.json", "--changed", "--base64"], "--changed は --base64 と一緒に書けない"],
  [["thumbnails", "pid", "--changed", "--out", "dir"], "--changed は render のオプション（thumbnails では使えない）"],
  [["render", "deck.json", "--lossless", "--out", "dir"], "--lossless は thumbnails のオプション（render では使えない）"],
  [["html", "deck.json", "--base64"], "--base64 は render・thumbnails のオプション（html では使えない）"],
  [["thumbnails", "pid", "--base64", "--pages", "0"], "--pages は 1 から始まる番号"],
  [["thumbnails", "pid", "--base64", "--pages", "3,x"], "--pages は 1 から始まる番号"],
  [["thumbnails", "pid", "--base64", "--size", "huge"], "--size は large・medium・small"],
  [["lint", "deck.json", "--copyright"], "--copyright の値がない"],
  [["render", "deck.json", "--hook"], "--hook は lint のオプション"],
  [["requests", "deck.json", "--copyright", "--composr", "./acme.ts"], "--copyright の値がない"],
  [["schema", "--composer", "--brief"], "--composer の値がない"],
  [["skills", "extra"], "skills は位置引数を取らない"],
  [["skills", "--agent", "claud"], "知らないエージェント: claud（claude のことなら、そう書く）"],
  [["skills", "--scope", "global"], "--scope は user か project"],
  [["skills", "--out", "dir", "--agent", "claude"], "--out は --agent・--scope と一緒に書けない"],
  [["skills", "--out", "dir", "--scope", "project"], "--out は --agent・--scope と一緒に書けない"],
  [["skills", "--out", ""], "--out は空にできない"],
  [["doctor", "--browser", "/unused/chrome"], "--browser は compare のオプション"],
  [["doctor", "extra"], "doctor は位置引数を取らない"],
] as [string[], string][])("%j: %s で止まる", async (argv, message) => {
  const e = await main(argv, noGoogle()).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(KumuError);
  expect((e as Error).message).toContain(message);
});

test("頭に 旧 doc.md .md は、文書として組まずに止める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-args-"));
  try {
    const md = join(dir, "doc.md");
    writeFileSync(md, "---\nname: 文書\n---\n本文\n");
    await expect(main(["apply", md])).rejects.toThrow("旧 doc.md");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("組むときの値は環境変数でも渡せ、引数が勝つ", async () => {
  process.env.KUMU_COMPOSER = "nope";
  try {
    await expect(main(["schema", "--brief"])).rejects.toThrow("--composer nope: 組み込みの composer にない");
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
    const md = join(dir, "doc.json");
    writeFileSync(md, JSON.stringify({apiVersion:"docs/v1",kind:"document",name:"文書",body:[]}));
    await expect(main(["apply", md])).rejects.toThrow("body");
  } finally {
    delete process.env.KUMU_COMPOSER;
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([
  [[], "usage: kumu"],
  [["unknown"], "知らないコマンド: unknown"],
  [["thumbnails", "pid", "--base64"], "Google を呼んだ"],
  [["inspect", "pid"], "--out <フォルダ>"],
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
    await expect(main([cmd, ...(cmd === "live" ? ["unused-deck.json"] : []), ...(["render", "html", "compare"].includes(cmd) ? ["--out", "unused-out"] : [])])).rejects.toThrow("--composer ./missing-composer.mjs: ファイルがない");
  } finally {
    if (previous === undefined) delete process.env.KUMU_COMPOSER;
    else process.env.KUMU_COMPOSER = previous;
  }
});

test.each([
  [["schema", "--design", "./acme.ts"], "知らないオプション: --design"],
  [["schema", "--components", "./acme.ts"], "知らないオプション: --components"],
  [["schema", "--composr", "./acme.ts"], "知らないオプション: --composr（--composer のことなら、そう書く）"],
  [["render", "deck.json", "--logo", "x.png"], "知らないオプション: --logo"],
] as [string[], string][])("%j: 知らないオプションで止まる", async (argv, message) => {
  await expect(main(argv)).rejects.toThrow(message);
});

test("知らないオプションは、composer のモジュールを読む前に止める", async () => {
  process.env.KUMU_COMPOSER = "./nope.ts";
  try {
    await expect(main(["schema", "--composr", "x"])).rejects.toThrow("知らないオプション: --composr");
  } finally {
    delete process.env.KUMU_COMPOSER;
  }
});

test("--composer に JSON を渡すと、PHP の composer.json ではない旨と描く JSON と別々に渡す例を出して止める", async () => {
  for (const file of ["part.json", "composer.json"]) {
    const e = await main(["render", "part.json", "--out", "render", "--composer", file]).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(KumuError);
    expect((e as Error).message).toContain("PHP の composer.json やスライドの JSON ではない");
    expect((e as Error).message).toContain("kind: element の JSON は、deck.json の位置に渡す");
    expect((e as Error).message).toContain("kumu render part.json --composer ./composer.ts --out render");
  }
});

test("USAGE に載せたオプションと、受け取るオプションの一覧が一致する", () => {
  expect([...new Set(USAGE.match(/--[a-z][a-z0-9-]*/g))].filter((k) => k !== "--version" && k !== "--help").sort()).toEqual([...OPTIONS].sort());
});

test("composer を読むコマンドは、テストの並びと同じ", () => {
  expect(Object.keys(COMMANDS).filter((c) => COMMANDS[c]!.includes("--composer"))).toEqual(["doctor", "schema", "lint", "requests", "render", "html", "variants", "live", "new", "plan", "apply", "compare"]);
});

const COMPILE = ["--copyright", "--author-name", "--author-role", "--company", "--theme-dir", "--assets", "--composer"];
test.each(Object.keys(COMMANDS))("%s: 受け取るオプションは、USAGE のコマンドの行（と組むときの値）と同じ", (cmd) => {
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
    await expect(main(["html", join(dir, "missing.json"), "--out", join(dir, "out"), flag, "-h"])).rejects.toThrow("missing.json: 読めない");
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
    expect((error as Error).message).toContain("--google と --size は一緒に書けない");
    expect((error as Error).message).toContain("必要な大きさの画像があるフォルダを --google に渡す");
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
    await expect(main(["schema", "--copyright", "x"])).rejects.toThrow("--copyright は lint・requests・render・html・variants・live・new・plan・apply・compare のオプション（schema では使えない）");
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
    await expect(main([cmd, "missing.json", "--out", ""])).rejects.toThrow("--out は空にできない");
    expect(readFileSync("index.html", "utf8")).toBe("利用者のファイル");
    expect(readdirSync(dir)).toEqual(["index.html"]);
  });
  test.each([
    [["render", "missing.json"], "render は書き出すフォルダを --out <フォルダ> で渡す（例: --out render。前に描いたときから変わったページだけを描くなら --out render --changed。画像を MCP・SDK のツールで返すなら --out を外して --base64）"],
    [["thumbnails", "pid"], "thumbnails は書き出すフォルダを --out <フォルダ> で渡す"],
    [["html", "missing.json"], "html は書き出すフォルダを --out <フォルダ> で渡す（例: --out view"],
    [["compare", "missing.json", "--google", "refs"], "compare は書き出すフォルダを --out <フォルダ> で渡す"],
    [["render", "missing.json", "--out", "render", "--base64"], "render には --out と --base64 のどちらか 1 つを渡す"],
    [["thumbnails", "pid", "--out", "google", "--base64"], "thumbnails には --out と --base64 のどちらか 1 つを渡す"],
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
    expect(args.stderr).toContain("--pages の値がない");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("lint --hook はテーマ単体をページや文書として検査しない", () => {
  for (const file of ["fixtures/samples/theme.json", "fixtures/docs/samples/themes/letter.json"]) {
    expect(run("lint", file).status).toBe(2);
    const r = run("lint", file, "--hook", "--brief");
    expect([r.status, r.stdout, r.stderr]).toEqual([0, "", ""]);
  }
});

test("lint --hook は各形式で指摘を残して 0 で終える", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-hook-")), file = join(dir, "input.json");
  try {
    writeFileSync(join(dir, "body.md"), "# 要旨\n\nTODO を書く。\n");
    for (const input of [
      { apiVersion: "slides/v1", kind: "page", title: "句点。", body: [] },
      { apiVersion: "canvas/v1" },
      { apiVersion: "docs/v1", kind: "document", name: "題", body: ["body.md"] },
    ]) {
      writeFileSync(file, JSON.stringify(input));
      const strict = run("lint", file, "--brief");
      expect(strict.status, strict.stderr).toBe(1);
      expect(strict.stdout).toContain("error");
      const hook = run("lint", file, "--brief", "--hook");
      expect([hook.status, hook.stdout, hook.stderr]).toEqual([0, strict.stdout, strict.stderr]);
    }
    writeFileSync(file, JSON.stringify({ apiVersion: "refs/v1", kind: "refs", sources: {}, facts: { F1: { claim: "3倍", category: "number" } } }));
    const ledger = run("lint", file, "--hook", "--brief");
    expect(ledger.status).toBe(0);
    expect(ledger.stdout).toContain("ref/sourceless-fact");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("統合 CLI の候補と一覧に copy-template を含める", async () => {
  await expect(main(["copy-templat"])).rejects.toThrow(/（copy-template のことなら、そう書く）.*使えるもの: .*・copy-template/);
});

test("copy-template のヘルプは統合 CLI の呼び出し方と文書用の設定を案内する", async () => {
  const got: string[] = [];
  console.log = (s: string) => got.push(s);
  await main(["help", "copy-template"]);
  expect(got[0]).toStartWith("usage: kumu copy-template <template-doc.json> --out <dir>");
  expect(got[0]).toContain("--lang <language>");
  expect(got[0]).not.toContain("--composer");
});

test("文書のコマンドに渡す文書のオプション（--lang）は、kumu の側で止めない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-cli-args-")), cwd = process.cwd();
  try {
    const tpl = join(dir, "tpl.json");
    writeFileSync(join(dir, "body.md"), "本文\n");
    writeFileSync(tpl, JSON.stringify({apiVersion:"docs/v1",kind:"document",name:"テンプレート",body:["body.md"]}));
    process.chdir(dir);
    console.log = () => {};
    await expect(main(["init", tpl, "--out", join(dir, "out")])).rejects.toThrow("kumu copy-template");
    expect(existsSync(join(dir, "out"))).toBe(false);
    await expect(main(["copy-template", tpl, "--out", join(dir, "out"), "--force"])).rejects.toThrow("copy-template では使えない");
    expect(existsSync(join(dir, "out"))).toBe(false);
    await main(["copy-template", tpl, "--out", join(dir, "out"), "--lang", "en"]); // docs に渡り、Google を呼ばずに doc.json と本文を書く
    expect(existsSync(join(dir, "out/doc.json"))).toBe(true);
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});
