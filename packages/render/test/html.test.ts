import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { iconify } from "@kumu/core/icons";
import { memoryFs } from "@kumu/core/fs";
import { Faces, resolveTextLayout, type SceneDeck, type SceneNode, type TextNode } from "@kumu/core/scene";
import { sceneFonts, iconCacheFile, imageResolver } from "../src/html.ts";
import { renderScenePageToSvg } from "../src/page-svg.ts";
import { pageFontNeeds } from "../src/page-fonts.ts";

test("空白だけの番号付き文字は本文・表・配置・行確定の状態によらず書体を取らず、見える本文と同居する番号は残す", () => {
  const rect = { x: 0, y: 0, w: 100, h: 50 };
  const run = (text: string, fontFamily: string) => ({ text, fontFamily, fontSize: 12, color: { hex: "000000" } });
  for (const blank of ["", " "]) for (const visible of [false, true]) for (const table of [false, true]) for (const place of ["nodes", "backgroundNodes", "overlayNodes", "group"] as const) {
    const paragraphs = [{ align: "START" as const, lineSpacing: 100, bulletLabel: "1.", runs: [run(blank, "Unused")] },
      ...(visible ? [{ align: "START" as const, lineSpacing: 100, runs: [run("本文", "Body")] }] : [])];
    const node: SceneNode<"estimated"> = table
      ? { kind: "table", id: "t", rect, colWidths: [100], rowHeights: [50], minRowHeights: [50], cells: [{ row: 0, col: 0, rowSpan: 1, colSpan: 1, valign: "TOP", paragraphs, lines: undefined }] }
      : { kind: "text", id: "t", rect, valign: "TOP", paragraphs, lines: undefined };
    const deck: SceneDeck<"estimated"> = { format: "kumu-scene/1", title: "", pageSize: { w: 100, h: 100 }, themeName: "t", font: "Main", mono: "", cornerRadius: 0, copyright: "", composer: "default", textLayout: "estimated", diagnostics: [],
      pages: [{ id: "p", pageLayout: "page", notes: "", footer: false, nodes: place === "group" ? [{ kind: "group", id: "g", children: [node] }] : place === "nodes" ? [node] : [], ...(place === "backgroundNodes" || place === "overlayNodes" ? { [place]: [node] } : {}) }] };
    for (const candidate of [deck, resolveTextLayout(deck, new Faces([]))]) {
      const drawn = new Set<string>();
      renderScenePageToSvg(candidate, 0, { fonts: drawn });
      const needed = [...pageFontNeeds(candidate)].filter(([, chars]) => [...chars].some((c) => c.trim())).map(([key]) => key);
      expect(new Set(needed)).toEqual(drawn);
      expect(drawn.size > 0).toBe(visible);
    }
  }
});

test("書体の収集は配置を読まず、選んだページの描く字と確定済みの代替書体を使う", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-font-needs-"));
  try {
    for (const family of ["Main", "Body", "Hidden", "Empty", "Space", "Base", "Back", "Overlay", "Fallback"]) {
      for (const weight of [400, 700]) writeFileSync(join(dir, `${family}-${weight}.ttf`), family);
    }
    let geometryReads = 0;
    const text = (fontFamily: string, value = "文字"): TextNode<"estimated"> => ({
      kind: "text", id: fontFamily, valign: "TOP", lines: undefined,
      get rect() { geometryReads++; return { x: 0, y: 0, w: 100, h: 50 }; },
      baseStyle: { fontFamily: "Base", fontSize: 12, color: { hex: "000000" } },
      paragraphs: [{ align: "START", lineSpacing: 100, runs: [{ text: value, fontFamily, fontSize: 12, color: { hex: "000000" } }] }],
    });
    const body = text("Body");
    const labelled = { ...body.paragraphs[0]!, bulletLabel: "1.", runs: [...text("Empty", "").paragraphs[0]!.runs, ...body.paragraphs[0]!.runs] };
    const deck: SceneDeck<"estimated"> = { format: "kumu-scene/1", title: "", pageSize: { w: 100, h: 100 }, themeName: "t", font: "Main", mono: "", cornerRadius: 0, copyright: "著作権", composer: "default", textLayout: "estimated", diagnostics: [],
      pages: [{ id: "p1", pageLayout: "page", notes: "", nodes: [text("Hidden")] },
        { id: "p2", pageLayout: "page", notes: "", backgroundNodes: [text("Back")], overlayNodes: [text("Overlay")], nodes: [{ ...body, paragraphs: [labelled] }, text("Space", " ")] }] };
    geometryReads = 0;
    const families = async (d: SceneDeck, pages?: number[]) => [...new Set((await sceneFonts(dir, d, pages)).map((f) => f.family))];
    expect(await families(deck, [2, 0, 1.5, 3, NaN, 2])).toEqual(["Main", "Back", "Body", "Overlay"]);
    expect(geometryReads).toBe(0);
    expect(await families(deck, [])).toEqual(["Main"]);
    expect(pageFontNeeds(deck, "layout").has("Empty:400")).toBe(false);
    const resolved = resolveTextLayout({ ...deck, pages: [{ ...deck.pages[0]!, nodes: [body], footer: false }] }, new Faces([]));
    const node = resolved.pages[0]!.nodes[0]!;
    if (node.kind !== "text") throw new Error("文字の見本");
    const fallback: SceneDeck<"resolved"> = { ...resolved, pages: [{ ...resolved.pages[0]!, nodes: [{ ...node, lines: node.lines.map((line) => ({ ...line, pieces: line.pieces.map((piece) => ({ ...piece, fontFamily: "Fallback" })) })) }] }] };
    expect(await families(fallback)).toEqual(["Main", "Fallback"]);
    const emptyPiece: SceneDeck<"resolved"> = { ...fallback, pages: [{ ...fallback.pages[0]!, nodes: [{ ...node, lines: node.lines.map((line) => ({ ...line, pieces: [{ ...line.pieces[0]!, text: "", fontFamily: "Empty", w: 0 }, ...line.pieces] })) }] }] };
    expect(pageFontNeeds(emptyPiece, "layout").has("Empty:400")).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("画像の埋め込みは期限付きで取得し、取得失敗をほかの画像と分ける", async () => {
  const refs = ["https://example.com/image.gif", "https://example.com/fail.gif", "/local.gif"];
  const deck: SceneDeck = { format: "kumu-scene/1", title: "", pageSize: { w: 100, h: 100 }, themeName: "standard", font: "", mono: "", cornerRadius: 0, copyright: "", composer: "default", textLayout: "resolved", diagnostics: [],
    pages: [{ id: "p1", pageLayout: "page", notes: "", nodes: refs.map((ref) => ({ kind: "image", id: ref, ref, rect: { x: 0, y: 0, w: 10, h: 10 } })) }] };
  const signals: AbortSignal[] = [];
  const resolve = await imageResolver(deck, memoryFs({ "/local.gif": "local" }), async (url, init) => {
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    signals.push(init!.signal!);
    if (url.includes("fail")) throw new Error("unavailable");
    return new Response("remote", { headers: { "content-type": "image/gif" } });
  });
  expect(signals).toHaveLength(2);
  expect(resolve(refs[0]!)).toBe("data:image/gif;base64,cmVtb3Rl");
  expect(resolve(refs[1]!)).toBeNull();
  expect(resolve(refs[2]!)).toBe("data:image/gif;base64,bG9jYWw=");
});

test("アイコンだけを PNG として保存し、キャッシュがあれば回線なしで読み、無効化と書き込み失敗も扱う", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-icons-"));
  const png = readFileSync(new URL("../../../fixtures/parity/img/wide.png", import.meta.url));
  const url = iconify("tabler:database", "000000");
  const imageUrl = "https://example.com/image.png";
  const deck: SceneDeck = { format: "kumu-scene/1", title: "", pageSize: { w: 100, h: 100 }, themeName: "standard", font: "", mono: "", cornerRadius: 0, copyright: "", composer: "default", textLayout: "resolved", diagnostics: [],
    pages: [{ id: "p1", pageLayout: "page", notes: "", nodes: [{ kind: "group", id: "g", children: [
      { kind: "icon", id: "i", name: "tabler:database", color: { hex: "000000" }, rect: { x: 0, y: 0, w: 10, h: 10 } },
      { kind: "image", id: "ordinary", ref: imageUrl, rect: { x: 0, y: 0, w: 10, h: 10 } },
    ] }] }] };
  let calls: string[] = [];
  const fetchImage = async (u: string) => { calls.push(u); return new Response(png, { headers: { "content-type": "image/png" } }); };
  try {
    const iconsDir = join(dir, "nested", "icons"), file = iconCacheFile(url, iconsDir);
    const options = { iconsDir };
    const first = await imageResolver(deck, undefined, fetchImage, options);
    expect(calls.sort()).toEqual([url, imageUrl].sort());
    expect(readFileSync(file)).toEqual(png);
    expect(readdirSync(iconsDir)).toEqual([basename(file)]);
    expect(first(url)).toBe(`data:image/png;base64,${png.toString("base64")}`);
    calls = [];
    const offline = await imageResolver(deck, undefined, async (u) => { calls.push(u); throw new Error("オフライン"); }, options);
    expect(calls).toEqual([imageUrl]);
    expect(offline(url)).toBe(first(url));
    expect(offline(imageUrl)).toBeNull();
    calls = [];
    await imageResolver(deck, undefined, fetchImage, { iconsDir: null });
    expect(calls).toContain(url);
    const blocked = join(dir, "blocked");
    writeFileSync(blocked, "file");
    expect((await imageResolver(deck, undefined, fetchImage, { iconsDir: blocked }))(url)).toBe(first(url));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("エラー応答と PNG でない応答はアイコンキャッシュへ保存しない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-invalid-icon-"));
  const url = iconify("tabler:database", "000000");
  const deck: SceneDeck = { format: "kumu-scene/1", title: "", pageSize: { w: 100, h: 100 }, themeName: "standard", font: "", mono: "", cornerRadius: 0, copyright: "", composer: "default", textLayout: "resolved", diagnostics: [],
    pages: [{ id: "p1", pageLayout: "page", notes: "", nodes: [{ kind: "icon", id: "i", name: "tabler:database", color: { hex: "000000" }, rect: { x: 0, y: 0, w: 10, h: 10 } }] }] };
  try {
    for (const status of [200, 500]) {
      await imageResolver(deck, undefined, async () => new Response("<html>error</html>", { status }), { iconsDir: dir });
      expect(existsSync(iconCacheFile(url, dir))).toBe(false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test("途中で切れた PNG は保存せず、壊れたキャッシュは取得をやり直して回復する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-truncated-icon-"));
  const png = readFileSync(new URL("../../../fixtures/parity/img/wide.png", import.meta.url));
  const url = iconify("tabler:database", "000000"), file = iconCacheFile(url, dir);
  const deck: SceneDeck = { format: "kumu-scene/1", title: "", pageSize: { w: 100, h: 100 }, themeName: "standard", font: "", mono: "", cornerRadius: 0, copyright: "", composer: "default", textLayout: "resolved", diagnostics: [],
    pages: [{ id: "p1", pageLayout: "page", notes: "", nodes: [{ kind: "icon", id: "i", name: "tabler:database", color: { hex: "000000" }, rect: { x: 0, y: 0, w: 10, h: 10 } }] }] };
  const corrupt = Buffer.from(png); corrupt[29] = corrupt[29]! ^ 1;
  try {
    for (const bad of [png.subarray(0, 40), png.subarray(0, png.length - 12), corrupt]) {
      rmSync(file, { force: true });
      const invalid = await imageResolver(deck, undefined, async () => new Response(bad), { iconsDir: dir });
      expect(invalid(url)).toBeNull();
      expect(existsSync(file)).toBe(false);
      writeFileSync(file, bad);
      let calls = 0;
      const recovered = await imageResolver(deck, undefined, async () => { calls++; return new Response(png); }, { iconsDir: dir });
      expect(calls).toBe(1);
      expect(recovered(url)).toBe(`data:image/png;base64,${png.toString("base64")}`);
      expect(readFileSync(file)).toEqual(png);
      const cached = await imageResolver(deck, undefined, async () => { throw new Error("オフライン"); }, { iconsDir: dir });
      expect(cached(url)).toBe(recovered(url));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
