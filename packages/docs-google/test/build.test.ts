import { writeDocument } from "./source.ts";
import { nodeFs } from "@kumu/core/fs-node";
// doc.json の読み取りと組む要求を、期待値（fixtures/docs/expected。KUMU_WRITE_FIXTURES=1 bun test で書き直す）と比べる。
import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { Doc, runs } from "@kumu/docs-core/doc";
import { bodyHash, build, builtFonts, FONTS, STAMP } from "../src/google.ts";
import { compileDocument } from "@kumu/docs-core/compile-document";
import { mermaidConfig } from "../src/mermaid.ts";
import { defaultTheme, readDocTheme, resolveDocTheme, themeNamed } from "@kumu/docs-core/theme";
import { color, font, footerText, pt, styleReqs, Writer } from "../src/write.ts";
import { fakeApi, fakeMermaid } from "./fake.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const SAMPLES = join(ROOT, "fixtures", "docs", "samples");
const tmps: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-docs-"));
  tmps.push(d);
  return d;
};
afterEach(() => {
  for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true });
});
const plain = (o: unknown) => JSON.parse(JSON.stringify(o));
const read = (path: string, extra: Parameters<typeof compileDocument>[1] = {}) =>
  compileDocument(path, { fs: nodeFs(), themeFiles: [join(SAMPLES, "themes", "letter.json")], logo: "https://example.com/logo.png", renderDiagram: fakeMermaid(join(path, "..")), ...extra });

describe("見本", () => {
  for (const name of ["basic", "themed"]) {
    test(`${name}.md の塊・警告と組む要求が期待値と同じ`, async () => {
      const file = join(ROOT, "fixtures", "docs", "expected", `${name}.json`);
      const dir = tmp();
      cpSync(SAMPLES, dir, { recursive: true });
      const d = read(join(dir, `${name}.json`));
      const images = new Set(d.blocks.filter((b) => b.kind === "image" && !/^https?:/.test(b.src)).flatMap((b) => b.kind === "image" ? [b.src] : [])).size;
      const api = fakeApi({ images });
      const r = await build("doc1", d, { copyright: "© Example", force: true, client: api.client });
      const got = plain({ meta: d.meta, blocks: d.blocks, warnings: d.warnings, batches: api.batches });
      for (const b of got.blocks) if (b.origin?.file?.startsWith(dir)) b.origin.file = b.origin.file.slice(dir.length + 1);
      if (process.env.KUMU_WRITE_FIXTURES) writeFileSync(file, JSON.stringify(got, null, 1) + "\n");
      const want = JSON.parse(readFileSync(file, "utf8"));
      expect(got.meta).toEqual(want.meta);
      expect(got.blocks).toEqual(want.blocks);
      expect(got.warnings).toEqual(want.warnings);
      expect(got.batches).toEqual(want.batches);
      const table = (b: any[]) => b.some((x) => x.insertTable || x.pinTableHeaderRows);
      expect(r.requests).toBe(want.batches.slice(1, -2).filter((b: any[]) => !table(b)).flat().length); // 数えるのは表と頭と足のほかの要求
      expect(api.calls.some((c) => c.method === "DELETE" && c.url.includes("carrier"))).toBe(images > 0); // 仮のファイルは消す
    });
  }
});

describe("runs と Writer", () => {
  const t = defaultTheme();
  test("本文の中の書き方", () => {
    expect(runs("**太字**と[リンク](https://a.b/c)と`x=1`")).toEqual([["太字", { bold: true }], ["と", {}], ["リンク", { link: { url: "https://a.b/c" } }], ["と", {}], ["x=1", { code: true }]]);
    expect(runs("ふつう")).toEqual([["ふつう", {}]]);
    expect(runs("")).toEqual([]);
    expect(runs("a<mark>b[c](https://x)</mark>\\*d")).toEqual([["a", {}], ["b", { bold: true, red: true }], ["c", { bold: true, red: true, link: { url: "https://x" } }], ["*d", {}]]);
    expect(runs("**`x`**")).toEqual([["x", { bold: true, code: true }]]);
  });

  test("段落・赤・コード・箇条書き・図の位置", () => {
    let w = new Writer(t, 1);
    w.text(runs("<mark>赤</mark>"));
    expect(w.reqs.at(-1)!.updateTextStyle.textStyle).toEqual({ bold: true, foregroundColor: color(t.red) });
    w = new Writer(t, 1);
    w.text(runs("あ**い**")); // 「あい\n」は 3 単位。太字は 2〜3
    expect(w.cur).toBe(4);
    expect(w.reqs[0]!.insertText).toEqual({ location: { index: 1 }, text: "あい\n" });
    expect(w.reqs.at(-1)!.updateTextStyle.range).toEqual({ startIndex: 2, endIndex: 3 });
    w = new Writer(t, 10);
    w.block({ kind: "code", text: "a = 1\nprint(a)" }, {});
    expect(w.cur).toBe(10 + "a = 1\vprint(a)\n".length);
    w = new Writer(t, 1);
    w.block({ kind: "list", ordered: false, items: [{ level: 1, runs: runs("a") }, { level: 2, runs: runs("b") }] }, {}); // 2 段目のタブは消えるので、次の位置は「a\nb\n」の後ろ
    expect(w.cur).toBe(1 + "a\nb\n".length);
    w = new Writer(t, 1);
    w.text(runs("**`x`**")); // コードの中の太字も入れる
    expect(w.reqs.slice(-2).map((r) => r.updateTextStyle.textStyle)).toEqual([{ ...font(t.mono), fontSize: pt(9.5) }, { bold: true }]);
    w = new Writer(t, 5);
    w.block({ kind: "image", src: "u", caption: "図 1　構成", widthMm: 100 }, { u: "https://x/y.png" });
    expect(w.reqs[1]!.insertInlineImage.location.index).toBe(5);
    expect(w.cur).toBe(5 + 2 + "図 1　構成\n".length);
    expect(w.reqs.filter((r) => r.insertText).map((r) => r.insertText.location.index)).toEqual([5, 7]);
  });

  test("UTF-16 の位置（絵文字・サロゲートの対）", () => {
    const w = new Writer(t, 1);
    w.text(runs("𝄞**a**"));
    expect(w.reqs.at(-1)!.updateTextStyle.range).toEqual({ startIndex: 3, endIndex: 4 });
  });

  test("フッターは著作権表示と秘密区分だけ", () => {
    expect(footerText("A｜Internal Only", "© X")).toBe("© X｜Internal Only");
    expect(footerText("A", "© X")).toBe("© X");
  });

  test("著作権表示がなければ組まない", async () => {
    const api = fakeApi();
    expect(build("d", new Doc("t", { fs: nodeFs(), theme: t }), { copyright: "", force: true, client: api.client })).rejects.toBeInstanceOf(KumuError);
  });
});

describe("Doc", () => {
  test("表の幅・足りないセル・前置きの段落", () => {
    const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme() });
    d.table([["a", "b"], ["c"]], "比べる", [80, 80]); // 幅は本文の幅に合わせて縮め、足りないセルは空にする
    expect(d.blocks[0]).toEqual({ kind: "table", rows: [[runs("a"), runs("b")], [runs("c"), []]], caption: "表 1　比べる", widths: [75, 75] });
    expect(d.warnings).toEqual([]);
    d.table([["a", "b"]], null, [10, 20, 30]); // 列の数に合わない幅は均等に
    expect(d.blocks[1]).toHaveProperty("widths", null);
    expect(d.warnings.length).toBe(1);
    d.p("次のとおりです。");
    d.bullets(["a", "b"]); // 前置きの段落は、箇条書きと同じページに置く
    expect(d.blocks[2]).toHaveProperty("keepWithNext", true);
  });

  test("空の表は追加しない", () => {
    for (const rows of [[], [[]], [[], []]]) {
      const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme() });
      expect(() => d.table(rows)).toThrow("at least one row and one column");
      expect(d.blocks).toEqual([]);
    }
  });

  test("本文の画像と表紙ロゴは絶対パスと原稿からのパスを使える", async () => {
    for (const absolute of [false, true]) {
      const dir = tmp();
      const path = join(dir, "x.png");
      cpSync(join(SAMPLES, "img.png"), path);
      const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme(), base: dir });
      const src = absolute ? path : "x.png";
      d.image(src);
      d.cover(["題"], null, src);
      expect(d.blocks[0]).toHaveProperty("src", "x.png");
      expect(d.blocks[1]).toHaveProperty("logo", "x.png");
      const api = fakeApi({ images: 1 });
      await build("doc1", d, { copyright: "© X", force: true, client: api.client });
    }
  });

  test("表幅は正の有限数だけを受け付ける", () => {
    for (const widths of [[], [-1], [NaN], [Infinity], [0, 0], [-1, 2], [NaN, 1], [Infinity, 1], [1e308, 1e308], [1e-300, 1]]) {
      const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme() });
      expect(() => d.table([["a", "b"]], null, widths)).toThrow(KumuError);
      expect(d.blocks).toEqual([]);
    }
  });

  test("相対 assets の画像と表紙ロゴを絶対パスで保持する", async () => {
    const a = tmp();
    writeFileSync(join(a, "x.png"), readFileSync(join(SAMPLES, "img.png")));
    const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme(), base: tmp(), assetsDirs: [relative(process.cwd(), a)] });
    d.image("x.png");
    d.cover(["題"], null, "x.png");
    expect(d.blocks[0]).toHaveProperty("src", resolve(a, "x.png"));
    expect(d.blocks[1]).toHaveProperty("logo", resolve(a, "x.png"));
    const api = fakeApi({ images: 1 });
    await build("doc1", d, { copyright: "© X", force: true, client: api.client });
    expect(api.calls.some((c) => c.method === "DELETE" && c.url.includes("carrier"))).toBe(true);
  });

  test("画像の幅は指定値と拡縮後の値を検証する", () => {
    for (const width of [0, -1, NaN, Infinity, 0.001]) {
      const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme() });
      expect(() => d.image("https://example.com/x.png", null, width)).toThrow(KumuError);
      expect(d.blocks).toEqual([]);
    }
    for (const scale of [0, -1, NaN, Infinity]) {
      const d = new Doc("t", { fs: nodeFs(), theme: { ...defaultTheme(), scale } });
      expect(() => d.image("https://example.com/x.png")).toThrow(KumuError);
      expect(d.blocks).toEqual([]);
    }
  });

  test("Mermaid の幅も画像と同じく検証する", () => {
    const dir = tmp();
    const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme(), base: dir, renderDiagram: fakeMermaid(dir) });
    for (const width of [0, -1, NaN, Infinity, 0.001]) {
      expect(() => d.mermaid("flowchart LR; A --> B", null, width)).toThrow(KumuError);
      expect(d.blocks).toEqual([]);
    }
  });

  test("英語の図表の題と出典", () => {
    const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme(), lang: "en" });
    d.table([["a"]], "x");
    d.image("https://x/y.png", "y");
    d.src("[docs](https://d)");
    expect(d.blocks.map((b) => "runs" in b ? b.runs[0]![0] : "caption" in b ? b.caption : "")).toEqual(["Table 1. x", "Figure 1. y", "Source: "]);
  });

  test("assets の画像", () => {
    const a = tmp();
    writeFileSync(join(a, "x.png"), "");
    const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme(), base: tmp(), assetsDirs: [a] });
    d.image("x.png");
    expect(d.blocks[0]).toHaveProperty("src", join(a, "x.png"));
    expect(() => d.image("nope.png")).toThrow("Asset not found");
  });
});

describe("doc.json の読み取り", () => {
  test("幅属性の省略・空白区切り・カンマ区切りを読み分ける", () => {
    const dir = tmp(), md = join(dir, "doc.json");
    writeDocument(md, {"name":"図表","apiVersion":"docs/v1","kind":"document"}, "![図](https://x/y.png)\n\n表: 比較 {width: 1, 2}\n|a|b|\n|---|---|\n\n図: 流れ {width=+100}\n```mermaid\nflowchart LR; A --> B\n```\n");
    const d = compileDocument(md, { fs: nodeFs(), renderDiagram: fakeMermaid(dir) });
    expect(d.blocks[0]).toHaveProperty("widthMm", 120);
    expect(d.blocks[1]).toHaveProperty("widths", [50, 100]);
    expect(d.blocks[2]).toHaveProperty("widthMm", 100);
  });

  test("区切りを省いた幅属性も同じ値で読む", () => {
    const dir = tmp(), md = join(dir, "doc.json");
    for (const value of ["100", ".5"]) {
      writeDocument(md, {"name":"図表","apiVersion":"docs/v1","kind":"document"}, `![図](https://x/y.png){width${value}}\n\n図: 流れ {width${value}}\n\x60\x60\x60mermaid\nflowchart LR; A --> B\n\x60\x60\x60\n`);
      const d = compileDocument(md, { fs: nodeFs(), renderDiagram: fakeMermaid(dir) });
      expect(d.blocks[0]).toHaveProperty("widthMm", Number(value));
      expect(d.blocks[1]).toHaveProperty("widthMm", Number(value));
    }
    for (const key of ["width", "widths"]) {
      writeDocument(md, {"name":"表","apiVersion":"docs/v1","kind":"document"}, `表: 比較 {${key}1 2}\n|a|b|\n|---|---|\n`);
      const d = compileDocument(md, { fs: nodeFs() });
      expect(d.blocks[0]).toHaveProperty("widths", [50, 100]);
      expect(d.blocks[0]).toHaveProperty("caption", "表 1　比較");
    }
  });

  test("幅に似た識別子を題に残し、後続の幅属性を読む", () => {
    const dir = tmp(), md = join(dir, "doc.json");
    for (const key of ["widthPx", "widthsize", "widthsExtra", "width_value"]) {
      const caption = `CSS option \x60{${key}}\x60`;
      for (const explicit of [false, true]) {
        writeDocument(md, {"name":"図表","apiVersion":"docs/v1","kind":"document"}, `Table: ${caption}${explicit ? " {widths: 1 2}" : ""}\n|a|b|\n|---|---|\n\nFigure: ${caption}${explicit ? " {width100}" : ""}\n\x60\x60\x60mermaid\nflowchart LR; A --> B\n\x60\x60\x60\n`);
        const d = compileDocument(md, { fs: nodeFs(), renderDiagram: fakeMermaid(dir) });
        expect(d.blocks[0]).toHaveProperty("caption", `表 1　${caption}`);
        expect(d.blocks[0]).toHaveProperty("widths", explicit ? [50, 100] : null);
        expect(d.blocks[1]).toHaveProperty("caption", `図 1　${caption}`);
        if (explicit) expect(d.blocks[1]).toHaveProperty("widthMm", 100);
      }
    }
  });

  test("テンプレート照合でも Mermaid の不正な幅を描く前に拒否する", () => {
    const dir = tmp(), md = join(dir, "doc.json");
    writeDocument(md, {"name":"図","apiVersion":"docs/v1","kind":"document"}, "図: 流れ {width: -10}\n```mermaid\nflowchart LR; A --> B\n```\n");
    expect(() => compileDocument(md, { fs: nodeFs(), applyTheme: false, renderDiagram: () => { throw new Error("描いた"); } })).toThrow(KumuError);
  });

  test("mermaid の幅と、浮いた題・英語の題", () => {
    const dir = tmp();
    const md = join(dir, "doc.json");
    writeDocument(md, {"name":"図","apiVersion":"docs/v1","kind":"document"}, "図: 流れ {width: 100}\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n```mermaid\nflowchart TB\n  A\n```\n\n図: 浮いた題\n\n本文\n");
    const d = compileDocument(md, { fs: nodeFs(), renderDiagram: fakeMermaid(dir) }); // 文字を本文の大きさで描くと 80 mm の図
    expect(d.blocks.map((b) => b.kind)).toEqual(["image", "image", "paragraph", "paragraph"]);
    expect(d.blocks[0]).toMatchObject({ caption: "図 1　流れ", widthMm: 100 });
    expect(d.blocks[1]).toMatchObject({ caption: null, widthMm: 80 });
    expect(d.warnings).toEqual([]);
    writeDocument(join(dir, "en.json"), {"name":"e","apiVersion":"docs/v1","kind":"document"}, "Table: x\n\n| a |\n|---|\n| b |\n\nTable: not a caption\n");
    expect(compileDocument(join(dir, "en.json"), { fs: nodeFs() }).blocks.map((b) => b.kind)).toEqual(["table", "paragraph"]); // 次が表でない「Table: 」は本文の行のまま
    expect(compileDocument(md, { fs: nodeFs(), applyTheme: false, renderDiagram: () => { throw new Error("描いた"); } }).blocks.map((b) => b.kind)).toEqual(["paragraph", "paragraph"]); // 照合に読むときは描かない
  });

  test("本文の幅より広い mermaid の図は縮め、9pt 未満なら警告", () => {
    const dir = tmp();
    const d = new Doc("w", { fs: nodeFs(), theme: defaultTheme(), base: dir, renderDiagram: fakeMermaid(dir, Math.round((200 / 25.4) * 96 * 3)) });
    d.mermaid("x");
    expect(d.blocks[0]).toHaveProperty("widthMm", 150);
    expect(d.warnings[0]).toMatchObject({ rule: "layout/min-size", message: expect.stringContaining("below 9pt") });
  });

  test("name がなければ止める・テーマがなければ止める", () => {
    const dir = tmp();
    writeDocument(join(dir, "a.json"), {}, "# x\n");
    const missing = JSON.parse(readFileSync(join(dir, "a.json"), "utf8"));
    delete missing.name;
    writeFileSync(join(dir, "a.json"), JSON.stringify(missing));
    expect(() => compileDocument(join(dir, "a.json"), { fs: nodeFs() })).toThrow("Missing required key name");
    writeDocument(join(dir, "b.json"), {"name":"b","theme":"nope","apiVersion":"docs/v1","kind":"document"}, "");
    expect(() => compileDocument(join(dir, "b.json"), { fs: nodeFs() })).toThrow("Theme nope not found");
    writeDocument(join(dir, "c.json"), {"name":"c","theme":"standard","apiVersion":"docs/v1","kind":"document"}, "本文\n");
    expect(compileDocument(join(dir, "c.json"), { fs: nodeFs() }).theme).toEqual(defaultTheme());
    expect(() => themeNamed("../x", {})).toThrow("letters, digits");
  });

  test("CRLF の doc.json も同じに読む", () => {
    const dir = tmp();
    writeDocument(join(dir, "a.json"), { name: "a" }, "# 見出し\r\n\r\n本文\r\n");
    expect(compileDocument(join(dir, "a.json"), { fs: nodeFs() }).blocks.map((b) => "runs" in b && b.runs[0]![0])).toEqual(["見出し", "本文"]);
  });
});

describe("テーマ", () => {
  test("書いた値だけを入れ替え、本文の幅に合わせて図の倍率も変える", () => {
    const base = defaultTheme();
    const t = resolveDocTheme({ page: [215.9, 279.4], margins: [12.7, 12.7], colors: { HEADING: "4a86e8", TABLE_HEADER: "F3F3F3", TABLE_HEADER_TEXT: "303F47" },
      styles: { BODY: { size: 10 }, H1: { size: 12 }, H2: { size: 11 }, H3: { size: 10.5, color: "303F47", above: 6, spacing: 90 } } });
    expect(t.page).toEqual([215.9, 279.4]);
    expect(t.textMm).toBe(190.5);
    expect(t.styles.NORMAL_TEXT.slice(0, 3)).toEqual([10, false, "303F47"]);
    expect(t.styles.HEADING_2.slice(0, 3)).toEqual([11, true, "4A86E8"]);
    expect(t.tableHead).toEqual(["F3F3F3", "303F47"]);
    expect(t.styles.HEADING_1.slice(3)).toEqual(base.styles.HEADING_1.slice(3));
    expect(t.styles.TITLE[2]).toBe("4A86E8"); // 題も HEADING の色
    expect(t.styles.HEADING_3).toEqual([10.5, true, "303F47", 6, 4, 90]);
    expect(mermaidConfig(t).themeVariables.primaryBorderColor).toBe("#4A86E8");
    expect(mermaidConfig(t).themeVariables.fontSize).toBe("13.3333px"); // Python の f"{px:g}"
    expect([t.font, t.mono]).toEqual(["Noto Sans JP", "Cascadia Mono"]);
    const f = resolveDocTheme({ font: "BIZ UDPGothic", mono: "IBM Plex Mono" });
    const w = new Writer(f, 1);
    w.mono(1, "a あ", 9);
    expect(new Set(w.reqs.map((r) => r.updateTextStyle.textStyle.weightedFontFamily.fontFamily))).toEqual(new Set(["IBM Plex Mono"]));
    expect(styleReqs(f).some((r) => r.updateNamedStyle?.namedStyle.textStyle.weightedFontFamily.fontFamily === "BIZ UDPGothic")).toBe(true);
    for (const bad of [{ font: "Inter" }, { font: ["BIZ UDPGothic"] }, { mono: "Fira Code" }]) expect(() => resolveDocTheme(bad as any)).toThrow(KumuError);
  });

  test("テーマのファイルの確かめ", () => {
    const dir = tmp();
    const put = (o: object, name = "t") => {
      const f = join(dir, `${name}.json`);
      writeFileSync(f, JSON.stringify({ apiVersion: "docs/v1", kind: "theme", ...o }));
      return f;
    };
    expect(readDocTheme(put({ description: "d", styles: { H1: { size: 14, above: 0 } } }), nodeFs()).styles!.H1!.above).toBe(0);
    const cases: [object, string, string][] = [
      [{ leading: 1.3 }, "Unknown key leading", "/leading"],
      [{ colors: { NAVY: "000000" } }, "Unknown key NAVY", "/colors/NAVY"],
      [{ colors: { TEXT: "#303F47" } }, "six-digit", "/colors/TEXT"],
      [{ styles: { H4: {} } }, "Unknown key H4", "/styles/H4"],
      [{ styles: { H1: { size: 0 } } }, "styles.H1.size", "/styles/H1/size"],
      [{ styles: { H1: { bold: true } } }, "Unknown key bold", "/styles/H1/bold"],
      [{ page: [210] }, "page", "/page"],
      [{ font: "Inter" }, "Inter", ""],
    ];
    for (const [o, want, ptr] of cases) {
      let err: unknown;
      try { readDocTheme(put(o), nodeFs()); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(KumuError);
      expect((err as KumuError).message).toContain(want);
      if (ptr) expect((err as KumuError).origin?.pointer).toBe(ptr);
    }
    expect(() => readDocTheme(put({}, "a b"), nodeFs())).toThrow("letters, digits");
    expect(existsSync(join(dir, "a b.json"))).toBe(true);
  });
});


test("書体は記録から読み、不正な記録やなければ既定にする", async () => {
  const fallback: [string, string] = ["Noto Sans JP", "Cascadia Mono"];
  const props: Record<string, string> = { [FONTS]: "BIZ UDPGothic\tIBM Plex Mono" };
  const api = fakeApi({ get: () => ({ appProperties: props }) });
  expect(await builtFonts("doc1", fallback, api.client)).toEqual(["BIZ UDPGothic", "IBM Plex Mono"]);
  props[FONTS] = "不正な書体の記録";
  expect(await builtFonts("doc1", fallback, api.client)).toEqual(fallback);
  delete props[FONTS];
  expect(await builtFonts("doc1", fallback, api.client)).toEqual(fallback);
});

describe("組む途中の共同編集", () => {
  test("すべての書き込みは直前の応答のリビジョンを条件にする", async () => {
    const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme() });
    d.p("本文");
    d.table([["列"], ["値"]]);
    const api = fakeApi();
    await build("doc1", d, { copyright: "© X", force: true, client: api.client });
    const writes = api.calls.filter((c) => c.url.endsWith(":batchUpdate") && c.url.includes("/documents/"));
    expect(writes.length).toBeGreaterThan(4);
    expect(writes.map((c) => c.body.writeControl.requiredRevisionId)).toEqual(writes.map((_, i) => String(i + 1)));
  });

  for (const phase of ["画像の転送", "表の挿入後", "フッター", "指紋の記録前"] as const) {
    test(`${phase}の共同編集では続きと本文の指紋を残さない`, async () => {
      const dir = tmp();
      cpSync(join(SAMPLES, "img.png"), join(dir, "x.png"));
      const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme(), base: dir });
      d.image("x.png");
      d.table([["列"], ["値"]]);
      let reads = 0, edited = false;
      const api = fakeApi({ images: 1, before: (call) => {
        if (call.method !== "GET") return;
        const trigger = phase === "画像の転送" ? call.url.includes("slides(pageElements(image(contentUrl)))")
          : phase === "表の挿入後" ? call.url.includes("tableCells")
          : phase === "フッター" ? call.url.includes("defaultFooterId")
          : call.url.endsWith("?fields=body,revisionId") && ++reads === 2;
        if (trigger && !edited) { api.revision++; edited = true; }
      } });
      await expect(build("doc1", d, { copyright: "© X", force: true, client: api.client })).rejects.toThrow();
      expect(edited).toBe(true);
      expect(api.calls.some((c) => c.method === "PATCH" && c.body?.appProperties?.[STAMP])).toBe(false);
      expect(api.calls.some((c) => c.method === "DELETE" && c.url.includes("carrier"))).toBe(true);
      if (phase === "画像の転送") expect(api.batches).toEqual([]);
      if (phase === "表の挿入後") expect(api.batches.some((b) => b.some((r) => r.pinTableHeaderRows))).toBe(false);
      await build("doc1", d, { copyright: "© X", force: true, client: api.client });
      expect(api.calls.some((c) => c.body?.appProperties?.[STAMP])).toBe(true);
    });
  }

  test("事前の指紋が違う場合と、リビジョンがない場合は書き込まない", async () => {
    const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme() });
    const api = fakeApi({ get: (u) => u.includes("appProperties") ? { appProperties: { [STAMP]: bodyHash({ different: true }) } } : u.includes("/comments?") ? { comments: [] } : undefined });
    await expect(build("doc1", d, { copyright: "© X", client: api.client })).rejects.toThrow("manual edits since the last build");
    expect(api.batches).toEqual([]);
    const missing = fakeApi({ get: (u) => u.endsWith("?fields=body,revisionId") ? { body: { content: [] } } : undefined });
    await expect(build("doc1", d, { copyright: "© X", force: true, client: missing.client })).rejects.toThrow("Could not retrieve the Google Docs revision");
    expect(missing.batches).toEqual([]);
  });

  test("書き込み応答にリビジョンがなければ次を送らない", async () => {
    const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme() });
    d.p("本文");
    const api = fakeApi({ before: (c) => c.url.includes("/documents/") && c.url.endsWith(":batchUpdate") ? {} : undefined });
    await expect(build("doc1", d, { copyright: "© X", force: true, client: api.client })).rejects.toThrow("revision after writing");
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(api.calls.some((c) => c.body?.appProperties?.[STAMP])).toBe(false);
  });
});


test("組み直しても隣の mermaid フォルダの PNG は消さない", async () => {
  const dir = tmp();
  mkdirSync(join(dir, "mermaid"));
  const names = ["architecture.png", "012345abcdef.png"];
  for (const name of names) writeFileSync(join(dir, "mermaid", name), name);
  const d = new Doc("t", { fs: nodeFs(), theme: defaultTheme(), base: dir });
  d.p("本文だけ");
  const api = fakeApi();
  await build("doc1", d, { copyright: "© X", force: true, client: api.client });
  await build("doc1", d, { copyright: "© X", force: true, client: api.client });
  for (const name of names) expect(readFileSync(join(dir, "mermaid", name), "utf8")).toBe(name);
});
