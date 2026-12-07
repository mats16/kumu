// kumu-docs の CLI。Google は呼ばない（fetch を差し替える）。
import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { OdError } from "kumu-core/errors";
import { main as kumu } from "../../slides/src/cli.ts";
import { isDoc, main, OPTIONS, USAGE } from "../src/cli.ts";
import { fromMd, readMd } from "../src/md.ts";
import { fakeApi } from "./fake.ts";

const realPath = process.env.PATH;
const realExitCode = process.exitCode;
const work = () => mkdtempSync(join(tmpdir(), "kumu-docs-cli-"));
const quiet = async (f: () => Promise<number>): Promise<[number, string]> => {
  const out: string[] = [], w = process.stdout.write;
  process.stdout.write = ((s: string) => (out.push(s), true)) as typeof w;
  try {
    return [await f(), out.join("")];
  } finally {
    process.stdout.write = w;
  }
};
afterEach(() => {
  process.env.PATH = realPath;
  process.exitCode = realExitCode;
});

const minimal = (title: string, content: object[]) => ({
  title, documentStyle: { pageSize: { width: { magnitude: 595.28 }, height: { magnitude: 841.89 } }, marginLeft: { magnitude: 85.04 }, marginRight: { magnitude: 85.04 }, marginTop: { magnitude: 70.87 } },
  namedStyles: { styles: [{ namedStyleType: "NORMAL_TEXT", textStyle: { weightedFontFamily: { fontFamily: "Noto Sans JP" }, fontSize: { magnitude: 10.5 } } }] },
  body: { content },
});
const p = (t: string, style = "NORMAL_TEXT") => ({ paragraph: { elements: [{ textRun: { content: t + "\n", textStyle: {} } }], paragraphStyle: { namedStyleType: style } } });

describe("CLI", () => {
  test("値が要るオプションは、次のオプションを値として飲み込まない", async () => {
    await expect(main(["build", "doc1", "--copyright", "--composr", "./acme.ts"])).rejects.toThrow("--copyright の値がない");
    await expect(kumu(["build", "doc1", "--lang", "--force"])).rejects.toThrow("--lang の値がない");
  });

  test("知らないオプションで止める。USAGE に載せたものは、どれも受け取る", async () => {
    await expect(main(["themes", "--composer", "./acme.ts"])).rejects.toThrow("知らないオプション: --composer");
    expect([...new Set(USAGE.match(/--[a-z][a-z0-9-]*/g))].filter((k) => k !== "--help").sort()).toEqual([...OPTIONS].sort());
  });

  test("登録したコマンドを直接起動できる", () => {
    const r = spawnSync(join(import.meta.dir, "../../../node_modules/.bin/kumu-docs"), ["--version"], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("0.0.0");
  });

  test("無効な表幅なら既存文書に書き込む前に止まる", async () => {
    const d = work();
    writeFileSync(join(d, "doc.md"), "---\nname: x\n---\n表: 比較 {widths: 0 0}\n|a|b|\n|---|---|\n");
    const api = fakeApi();
    await expect(main(["build", "doc1", join(d, "doc.md"), "--force", "--copyright", "© X"], api.client)).rejects.toThrow(OdError);
    expect(api.calls).toEqual([]);
    rmSync(d, { recursive: true });
  });

  test("区切り行だけの表は本文を書き換える前に止まる", async () => {
    const d = work();
    writeFileSync(join(d, "doc.md"), "---\nname: x\n---\n本文\n\n|---|---|\n");
    const api = fakeApi();
    await expect(main(["build", "doc1", join(d, "doc.md"), "--force", "--copyright", "© X"], api.client)).rejects.toThrow("1 行以上・1 列以上");
    expect(api.calls).toEqual([]);
    rmSync(d, { recursive: true });
  });

  test("不正な画像幅は本文を書き換える前に止まる", async () => {
    const d = work();
    for (const width of ["1..5", "0", "0.001"]) {
      writeFileSync(join(d, "doc.md"), `---\nname: x\n---\n![図](https://example.com/x.png){width=${width}}\n`);
      const api = fakeApi();
      await expect(main(["build", "doc1", join(d, "doc.md"), "--force", "--copyright", "© X"], api.client)).rejects.toThrow(OdError);
      expect(api.calls).toEqual([]);
    }
    rmSync(d, { recursive: true });
  });

  test("幅の不正な属性を本文や題として組まず、Google を呼ぶ前に拒否する", async () => {
    const d = work();
    const attrs = ["-10", "abc", "", "NaN", "Infinity", "100oops", "0x10"];
    const contents = attrs.flatMap((v) => [
      `![図](https://example.com/x.png){width=${v}}`,
      `表: 比較 {widths: ${v}}\n|a|b|\n|---|---|`,
      `図: 流れ {width: ${v}}\n\x60\x60\x60mermaid\nflowchart LR; A --> B\n\x60\x60\x60`,
    ]);
    contents.push("![図](https://example.com/x.png){width-10}", "表: 比較 {widths-1 2}\n|a|b|\n|---|---|", "![図](https://example.com/x.png){width=100", "![図](https://example.com/x.png){width=100}{width=200}",
      "表: 比較 {widths: 1,,2}\n|a|b|\n|---|---|", "表: 比較 {widths: -1 2}\n|a|b|\n|---|---|");
    for (const content of contents) {
      writeFileSync(join(d, "doc.md"), `---\nname: x\n---\n${content}\n`);
      const api = fakeApi();
      await expect(main(["build", "doc1", join(d, "doc.md"), "--force", "--copyright", "© X"], api.client)).rejects.toThrow(OdError);
      expect(api.calls).toEqual([]);
    }
    rmSync(d, { recursive: true });
  });

  test("lint は要修正があれば 1", async () => {
    const d = work();
    writeFileSync(join(d, "a.json"), JSON.stringify(minimal("a", [p("要旨", "HEADING_1"), p("TODO を書く。")])));
    writeFileSync(join(d, "b.json"), JSON.stringify(minimal("b", [p("要旨", "HEADING_1"), p("本文です。")])));
    const [bad, out] = await quiet(() => main(["lint", join(d, "a.json")]));
    expect(bad).toBe(1);
    expect(out).toContain("[置き換え忘れ] 段落 2: 「TODO を書く。」");
    expect((await quiet(() => main(["lint", join(d, "b.json")])))[0]).toBe(0);
    rmSync(d, { recursive: true });
  });

  test("終了コード: 0 は成功、1 は点検で要修正、2 は動かせなかった（プロセスの終わり方で確かめる）", () => {
    const d = work(), cli = join(import.meta.dir, "../src/cli.ts");
    writeFileSync(join(d, "a.json"), JSON.stringify(minimal("a", [p("要旨", "HEADING_1"), p("TODO を書く。")])));
    const run = (...argv: string[]) => spawnSync(process.execPath, [cli, ...argv], { encoding: "utf8" }).status;
    try {
      expect([run("--help"), run("-h"), run("help"), run("lint", join(d, "a.json")), run(), run("lint", join(d, "missing.json")), run("themes", "--nope")]).toEqual([0, 0, 0, 1, 2, 2, 2]);
    } finally {
      rmSync(d, { recursive: true });
    }
  });

  test("kumu は頭が apiVersion: docs/v1 の doc.md を文書として扱う", async () => {
    const d = work();
    writeFileSync(join(d, "doc.md"), "---\napiVersion: docs/v1\nname: x\n---\n本文\n");
    writeFileSync(join(d, "plain.md"), "---\nname: x\n---\n本文\n");
    const api = fakeApi();
    await expect(kumu(["new", "folder", "x", join(d, "doc.md"), "--copyright", "© X"], api.client)).rejects.toThrow("YYYYMMDD_"); // kumu-docs の new（引数 3 つ）として止まる
    await expect(kumu(["build", "doc1", join(d, "plain.md")], api.client)).rejects.toThrow("apiVersion: docs/v1 がない");
    rmSync(d, { recursive: true });
  });

  test("kumu は同名のファイルがあっても文書名や対象 ID を入力にしない", async () => {
    const d = work(), cwd = process.cwd();
    try {
      process.chdir(d);
      writeFileSync("20261204_notes.md", "名前と同じ別のファイル\n");
      writeFileSync("input.md", "---\napiVersion: docs/v1\nname: 20261204_notes.md\n---\n本文\n");
      writeFileSync("plain.md", "---\nname: 別の入力\n---\n本文\n");
      const api = fakeApi({ get: (u) => u.includes("/files?") ? { id: "made" } : undefined });
      const [, out] = await quiet(async () => {
        await kumu(["new", "folder", "20261204_notes.md", "input.md", "--copyright", "© X"], api.client);
        return 0;
      });
      expect(JSON.parse(out).documentId).toBe("made");
      expect(api.calls.some((c) => c.method === "POST" && c.body?.name === "20261204_notes.md")).toBe(true);
      for (const cmd of ["build", "check"]) {
        await expect(kumu([cmd, "input.md", "plain.md"], api.client)).rejects.toThrow("plain.md の頭に apiVersion: docs/v1 がない");
      }
    } finally {
      process.chdir(cwd);
      rmSync(d, { recursive: true });
    }
  });

  test("振り分けと本文の読み取りは HTML コメントと CRLF を同じように扱う", async () => {
    const d = work(), path = join(d, "template.md");
    try {
      writeFileSync(path, "---\r\napiVersion: docs/v1 <!-- 文書の形式 -->\r\nname: x\r\n---\r\n本文<!-- 注記 -->です。\r\n");
      expect(isDoc(path)).toBe(true);
      expect(fromMd(path).meta.apiVersion).toBe("docs/v1");
      await expect(kumu(["new", "folder", "x", path, "--copyright", "© X"])).rejects.toThrow("YYYYMMDD_");
      const r = spawnSync(process.execPath, [join(import.meta.dir, "../../slides/src/cli.ts"), "init", path], { cwd: d, encoding: "utf8" });
      expect(r.status).toBe(0);
      expect(isDoc(join(d, "doc.md"))).toBe(true);
      expect(fromMd(join(d, "doc.md")).meta.apiVersion).toBe("docs/v1");
    } finally {
      rmSync(d, { recursive: true });
    }
  });

  test("init は振り分けが読める区切りを受け入れ、頭と本文の注記を残す", () => {
    const metadata = [
      "apiVersion: docs/v1\nname: x\nsource: original\nskeleton_ok:\n  - 要旨: 確認済み\n",
      "apiVersion: docs/v1\n<!-- 題 -->name: x\n<!-- 出典 -->source: original\n<!-- 型 -->template: old\n<!-- 差 -->skeleton_ok:\n<!-- 項目 -->  - 要旨: 確認済み\n",
      "apiVersion: docs/v1\nna<!-- 題の途中 -->me: x\nsou<!-- 複数行\n---\nの注記 -->rce: original\ntemplate: old <!-- 行末 -->\nskeleton_ok:\n\n# 差の注記\n<!-- リストの注記 -->\n- 要旨: 確認済み\n",
      "apiVersion: docs/v1\n  name: x\n\tsource: original\n template: old\n skeleton_ok:\n\t- 要旨: 確認済み\nname: 最後の題\n",
    ].map((head) => head + "custom: 値<!-- 保持する値の注記 -->\ncustom_list:\n<!-- 保持するリストの注記 -->  - 項目\n");
    const body = "<!-- 書き手への注記\n---\nここも残す -->\n本文\n";
    const templates = metadata.flatMap((metadata) => [
      `---<!-- 頭 -->\n${metadata}---\n${body}`,
      `---\n${metadata}---<!-- 頭の終わり -->\n${body}`,
      `---\n${metadata}---<!-- 頭の終わり\n複数行の注記 -->\n${body}`,
      `---\n${metadata}# 頭の注記\n<!-- 頭の注記\n---\nここも残す -->\n---\n${body}`,
    ]);
    for (const template of templates) {
      const d = work(), path = join(d, "template.md");
      try {
        writeFileSync(path, template);
        expect(isDoc(path)).toBe(true);
        const r = spawnSync(process.execPath, [join(import.meta.dir, "../../slides/src/cli.ts"), "init", path], { cwd: d, encoding: "utf8" });
        expect(r.status).toBe(0);
        const output = join(d, "doc.md"), doc = fromMd(output);
        expect(isDoc(output)).toBe(true);
        const { name, source, skeleton_ok, template: oldTemplate, ...retained } = readMd(path).meta;
        expect(doc.meta).toEqual({ ...retained, name: "<資料名>", template: basename(d) });
        const generated = readFileSync(output, "utf8");
        expect(generated).toContain(body);
        for (const comment of readMd(path).head!.matchAll(/<!--.*?-->/gs)) expect(generated).toContain(comment[0]);
        if (template.includes("# 頭の注記")) {
          expect(readFileSync(output, "utf8")).toContain("# 頭の注記");
          expect(readFileSync(output, "utf8")).toContain("<!-- 頭の注記\n---\nここも残す -->");
        }
      } finally {
        rmSync(d, { recursive: true });
      }
    }
  });

  test("new は作る前に止める（名前・著作権表示・テーマを選んでいない）", async () => {
    const d = work();
    writeFileSync(join(d, "doc.md"), "---\nname: x\n---\n本文\n");
    const api = fakeApi();
    expect(main(["new", "folder", "x", join(d, "doc.md"), "--copyright", "© X"], api.client)).rejects.toThrow("YYYYMMDD_");
    expect(main(["new", "folder", "20261204_x", join(d, "doc.md")], api.client)).rejects.toBeInstanceOf(OdError);
    writeFileSync(join(d, "t.json"), JSON.stringify({ apiVersion: "docs/v1", kind: "theme" }));
    const [, out] = await quiet(async () => {
      await expect(main(["new", "folder", "20261204_x", join(d, "doc.md"), "--copyright", "© X", "--theme-file", join(d, "t.json")], api.client)).rejects.toThrow("テーマを選んでから");
      return 0;
    });
    expect(out).toContain("standard（既定）");
    expect(api.calls.filter((c) => c.method === "POST")).toEqual([]); // 何も作っていない
    rmSync(d, { recursive: true });
  });

  test("new が組めなければ、作った文書をゴミ箱に移す", async () => {
    const d = work();
    writeFileSync(join(d, "doc.md"), "---\nname: x\n---\n本文\n");
    const api = fakeApi({ get: (u) => (u.includes("/files?") ? { id: "made" } : u.includes("body(content(endIndex))") ? { body: { content: [] } } : undefined) });
    const err = process.stderr.write;
    process.stderr.write = (() => true) as typeof err;
    try {
      await expect(main(["new", "folder", "20261204_x", join(d, "doc.md"), "--copyright", "© X"], api.client)).rejects.toThrow();
    } finally {
      process.stderr.write = err;
    }
    expect(api.calls.some((c) => c.method === "PATCH" && c.url.includes("/files/made") && c.body?.trashed === true)).toBe(true);
    rmSync(d, { recursive: true });
  });

  test("check は JSON・テキストを書き、doc.md との差を要修正にする", async () => {
    const d = work(), out = join(d, "out");
    cpSync(join(import.meta.dir, "..", "..", "..", "fixtures", "docs", "samples", "themed.md"), join(d, "doc.md"));
    writeFileSync(join(d, "letter.json"), readFileSync(join(import.meta.dir, "..", "..", "..", "fixtures", "docs", "samples", "themes", "letter.json")));
    const doc = minimal("20261204_試し_米国向け", [p("Lakebase の導入の検討", "TITLE")]);
    const api = fakeApi({ get: (u) => (u.endsWith("/documents/doc1") ? doc : u.includes("appProperties") ? { appProperties: {} } : u.includes("/export?") ? "%PDF" : undefined) });
    process.env.PATH = ""; // pdftoppm を使わない
    const [code, text] = await quiet(() => main(["check", "doc1", join(d, "doc.md"), "--out", out, "--theme-file", join(d, "letter.json")], api.client));
    expect(code).toBe(1);
    expect(text).toContain("== 要修正（doc.md と組んだ文書の差。- が doc.md、+ が組んだ文書）:");
    expect(text).toContain("-PAGE 216x279 余白 13/13");
    expect(existsSync(join(out, "doc.json")) && existsSync(join(out, "text.md")) && existsSync(join(out, "doc.pdf"))).toBe(true);
    rmSync(d, { recursive: true });
  });
});
