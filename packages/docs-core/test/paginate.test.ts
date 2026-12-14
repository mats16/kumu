import { expect, test } from "bun:test";
import { memoryFs } from "@kumu/core/fs";
import { win32 } from "node:path";
import type { SceneNode, TextNode } from "@kumu/core/scene";
import { Doc } from "../src/doc.ts";
import { paginateDocument, documentGlyphs } from "../src/paginate.ts";
import { imageSize, resolveImageSizes } from "../src/images.ts";
import { defaultTheme } from "../src/theme.ts";
const small = () => { const t = defaultTheme(); t.page = [100, 100]; t.marginTb = 10; t.marginLr = 10; t.textMm = 80; return t; };
const text = (node: SceneNode): string => node.kind === "text" ? node.lines?.flatMap((l) => l.pieces.map((p) => p.text)).join("") ?? "" : "";

test("見出しと次の本文を同居させ、段落間は max、ページ番号を消し、表紙だけフッターを消す", () => {
  const t = small(), d = new Doc("題｜Internal Only", { theme: t });
  d.cover(["表紙"]); d.para("本文".repeat(70)); d.para("次の節", "HEADING_1"); d.para("後続の本文");
  const scene = paginateDocument(d, documentGlyphs(), new Map(), { copyright: "© Example" });
  expect(scene.pageNumbers).toBe(false);
  expect(scene.copyright).toBe("© Example｜Internal Only");
  expect(scene.pages[0]!.footer).toBe(false);
  const page = scene.pages.find((p) => p.nodes.some((n) => text(n) === "次の節"))!;
  expect(page.nodes.some((n) => text(n) === "後続の本文")).toBe(true);
  const s = defaultTheme(); s.styles.NORMAL_TEXT[3] = 30; s.styles.NORMAL_TEXT[4] = 20;
  const spaced = new Doc("題", { theme: s }); spaced.para("前"); spaced.para("後");
  const nodes = paginateDocument(spaced).pages[0]!.nodes as TextNode<"resolved">[];
  expect(nodes[1]!.rect.y - nodes[0]!.rect.y - nodes[0]!.rect.h).toBeCloseTo(30);
});

test("改ページをまたぐ見出しもアウトラインには元の階層で一度だけ載る", () => {
  const d = new Doc("題", { theme: small() });
  d.para("長い見出し".repeat(80), "HEADING_2");
  const { pages } = paginateDocument(d);
  expect(pages.length).toBeGreaterThan(1);
  expect(pages.flatMap((p) => p.nodes.flatMap((n) => n.kind === "text" && n.headingLevel ? [n.headingLevel] : []))).toEqual([2]);
});

test("表はデータを欠落させずページをまたぎ、各ページにヘッダーと 5pt のセル余白を持つ", () => {
  const d = new Doc("題", { theme: small() });
  d.table([["項目", "値"], ...Array.from({ length: 30 }, (_, i) => [`項目${i}`, `${i}`])], "比較");
  const scene = paginateDocument(d);
  expect(scene.pages.length).toBeGreaterThan(1);
  const tables = scene.pages.flatMap((p) => p.nodes.filter((n) => n.kind === "table"));
  const data: string[] = [];
  for (const t of tables) {
    expect(t.cellPadX).toBe(5); expect(t.cellPadY).toBe(5);
    expect(t.cells.find((c) => c.row === 0 && c.col === 0)!.paragraphs[0]!.runs[0]!.text).toBe("項目");
    data.push(...t.cells.filter((c) => c.row > 0 && c.col === 0).map((c) => c.paragraphs[0]!.runs[0]!.text));
  }
  expect(data).toEqual(Array.from({ length: 30 }, (_, i) => `項目${i}`));
});

test("見出しだけの表もデータ 1 行の表も、行とセルを重複させない", () => {
  for (const rows of [[["列 A", "列 B"]], [["列 A", "列 B"], ["値 A", "値 B"]]]) {
    const d = new Doc("題", { theme: small() }); d.table(rows);
    const tables = paginateDocument(d).pages.flatMap((p) => p.nodes.filter((n) => n.kind === "table"));
    expect(tables).toHaveLength(1);
    expect(tables[0]!.rowHeights).toHaveLength(rows.length);
    expect(tables[0]!.cells.map((c) => c.paragraphs[0]!.runs[0]!.text)).toEqual(rows.flat());
  }
});

test("長大段落とコードは行を落とさず分割し、箇条書きの段・番号を保持する", () => {
  const d = new Doc("題", { theme: small() }), body = "長文です。".repeat(700);
  d.para(body); d.code(Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n"));
  d.bullets(["一", "\t二", "三"], true);
  const nodes = paginateDocument(d).pages.flatMap((p) => p.nodes);
  expect(nodes.filter((n) => n.id.startsWith("paragraph_")).map(text).join("")).toBe(body);
  expect(nodes.filter((n) => n.kind === "text" && n.id.startsWith("code_")).flatMap((n) => (n as TextNode<"resolved">).lines.map((l) => l.pieces.map((p) => p.text).join("")))).toEqual(Array.from({ length: 50 }, (_, i) => `line ${i}`));
  expect(nodes.filter((n) => n.kind === "text" && n.id.startsWith("list_")).map((n) => (n as TextNode).paragraphs[0]!.bulletLabel)).toEqual(["1.", "a.", "2."]);
});

test("画像のヘッダを読み、ローカル画像は doc.json 基準で解き、URL の失敗は警告と仮枠にする", async () => {
  const b = new Uint8Array(24); b.set([0x89, 80, 78, 71, 13, 10, 26, 10], 0); const v = new DataView(b.buffer); v.setUint32(16, 640); v.setUint32(20, 480);
  expect(imageSize(b)).toEqual({ w: 640, h: 480 });
  const fs = memoryFs({ "draft/images/a.png": b }), d = new Doc("題", { theme: defaultTheme(), fs, base: "/draft" });
  d.image("images/a.png", "手元"); d.image("https://example.com/missing.png", "外部");
  const warnings: string[] = [];
  const sizes = await resolveImageSizes(d, fs, (w) => warnings.push(w.message), (async () => { throw new Error("offline"); }));
  expect(warnings).toHaveLength(1);
  expect(sizes.get("images/a.png")).toEqual({ w: 640, h: 480 });
  const nodes = paginateDocument(d, documentGlyphs(), sizes).pages.flatMap((p) => p.nodes);
  expect(nodes.some((n) => n.kind === "image" && n.ref === "/draft/images/a.png")).toBe(true);
  expect(nodes.some((n) => n.kind === "shape" && n.id.startsWith("missing_image"))).toBe(true);
});

test("GIF は本文と表紙、ローカルと URL のどちらでも画像として残る", async () => {
  expect(() => imageSize(new TextEncoder().encode('<svg viewBox="0 0 640 480"></svg>'))).toThrow("PNG, JPEG, WebP or GIF");
  const gif = new Uint8Array(Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"));
  expect(imageSize(gif)).toEqual({ w: 1, h: 1 });
  const old = gif.slice(); old[4] = 55;
  expect(imageSize(old)).toEqual({ w: 1, h: 1 });
  const fs = memoryFs({ "draft/a.gif": gif }), d = new Doc("題", { fs, base: "/draft", theme: defaultTheme() });
  d.cover(["表紙"], null, "a.gif"); d.image("https://example.com/a.gif");
  const warnings: string[] = [];
  const sizes = await resolveImageSizes(d, fs, (w) => warnings.push(w.message), async () => new Response(gif));
  expect(warnings).toEqual([]);
  expect(paginateDocument(d, undefined, sizes).pages.flatMap((p) => p.nodes).filter((n) => n.kind === "image")).toHaveLength(2);
});

test("Windows の共有画像・ドライブ画像・相対画像は寸法解決から描画まで参照先を保つ", async () => {
  const gif = new Uint8Array(Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"));
  const unc = "\\\\server\\share\\image.gif", drive = "D:\\assets\\image.gif", base = "C:\\draft";
  const files = new Map([unc, drive, win32.resolve(base, "image.gif")].map((p) => [p, gif]));
  const fs = { ...memoryFs(), ...win32, exists: (p: string) => files.has(p), readBytes: (p: string) => files.get(p)! };
  const d = new Doc("題", { theme: defaultTheme(), fs, base });
  d.cover(["表紙"], null, unc); d.image(unc); d.image(drive); d.image("image.gif"); d.image("https://example.com/image.gif");
  const warnings: string[] = [];
  const sizes = await resolveImageSizes(d, fs, (w) => warnings.push(w.message), async () => new Response(gif));
  expect(warnings).toEqual([]);
  const refs = paginateDocument(d, undefined, sizes).pages.flatMap((p) => p.nodes.filter((n) => n.kind === "image").map((n) => n.ref));
  expect(refs).toEqual([unc, unc, drive, base + "/image.gif", "https://example.com/image.gif"]);
  for (const ref of refs.filter((r) => !r.startsWith("https:"))) expect(fs.exists(win32.resolve(ref))).toBe(true);
});

test("連続する同種のリストは番号と枝番号を継続し、段落・改ページ・種類変更でリセットする", () => {
  const d = new Doc("題", { theme: small() });
  d.bullets(["一", "\t子一"], true); d.bullets(["\t子二", "二"], true);
  d.pagebreak(); d.bullets(["三"], true);
  d.p("本文"); d.bullets(["四"], true);
  d.bullets(["点"], false); d.bullets(["五"], true);
  expect(paginateDocument(d).pages.flatMap((p) => p.nodes).filter((n) => n.kind === "text" && n.id.startsWith("list_")).map((n) => (n as TextNode).paragraphs[0]!.bulletLabel)).toEqual(["1.", "a.", "b.", "2.", "1.", "1.", "•", "1."]);
});
