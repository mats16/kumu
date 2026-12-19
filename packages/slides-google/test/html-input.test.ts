import { expect, test } from "bun:test";
import { deckContext, themeFrom } from "@kumu/slides-core/theme";
import { memoryFs } from "@kumu/core/fs";
import { fontsCacheDir } from "@kumu/core/home";
import { Faces, layoutParagraphs, shapeTextFrame, type TextParagraph } from "@kumu/core/scene";
import { GoogleClient } from "@kumu/google";
import { readHtml } from "@kumu/slides-html/source";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { iconify } from "@kumu/core/icons";
import { htmlLoaded } from "../src/html-deck.ts";
import { iconCacheFile, sceneFonts } from "@kumu/render/html";
import { renderChanged, imagePixels } from "@kumu/render/raster";
import { imageSize } from "@kumu/core/image";
import { lintDeck } from "../src/lint-deck.ts";
import { type HtmlHost, prepareInput, encodePreparedDeck, encodeWithFonts, prepareDeck } from "../src/prepare-deck.ts";
import { numberReqs } from "../src/presentation/theme.ts";
import { buildPlan } from "../src/google/plan.ts";
import { indexPageRequests } from "../src/presentation/page-identity.ts";
import { resolve } from "node:path";

const page = (body: string) => `<section data-slide id="page">${body}</section>`;
const options = { copyright: "© Example", logWarnings: false };
const html = (body: string) => prepareInput("/deck.html", { ...options, fs: memoryFs({ "/deck.html": page(body) }) });

test("計算した折り返しを強制改行と区別し、結合文字は分断しない", () => {
  const style = { fontSize: 18, fontFamily: "Noto Sans JP", color: { hex: "303F47" } };
  const p: TextParagraph = {
    runs: [
      { ...style, text: "😀a" },
      { ...style, text: "bc\vd" },
    ],
    align: "START",
    lineSpacing: 100,
  };
  const lines = (measuredWraps: number[]) => layoutParagraphs(new Faces([]), [{ ...p, measuredWraps }], 1).lines;
  expect(lines([])).toHaveLength(2);
  expect(lines([2]).map(l => [l.at, l.soft])).toEqual([
    [0, false],
    [3, true],
    [6, false],
  ]);
  expect(lines([3]).map(l => l.pieces.map(r => r.text).join(""))).toEqual(["😀ab", "c", "d"]);
  expect(() => lines([2, 2])).toThrow();
  expect(() => layoutParagraphs(new Faces([]), [{ ...p, runs: [{ ...style, text: "a\u0301b" }], measuredWraps: [1] }], 10)).toThrow(
    /grapheme/,
  );
});

test("HTML の元の範囲とノートを保ち、組版の前に不正入力を拒む", async () => {
  const read = (body: string) => readHtml("/deck.html", memoryFs({ "/deck.html": page(body) }));
  const paragraph = '<p id="title">😀 &amp; A</p>';
  const source = paragraph + "<aside data-notes>Notes</aside>";
  const first = read(source).pages[0]!;
  expect(page(source).slice(...first.origins[1]!.range)).toBe(paragraph);
  expect(first.notes).toBe("Notes");
  expect(first.markup).not.toContain("Notes");
  for (const body of [
    paragraph + paragraph,
    '<p><a href="#missing">Unknown</a></p>',
    '<img src="https://example.com/a.png">',
    '<img data-icon="">',
    '<img data-icon="tabler:../database">',
    '<img data-icon="tabler:database?color=red">',
    '<img data-icon="tabler:database" src="icon.png">',
    '<div data-icon="tabler:database"></div>',
    "<script>alert(1)</script>",
    '<p onclick="alert()">X</p>',
    '<a href="javascript:alert()">X</a>',
  ])
    expect(() => read(body)).toThrow();
  await expect(prepareInput("fixtures/html/deck.json", { composer: "sharp" })).rejects.toThrow(/composer/);
});

test("HTML のアイコンは色を継承し、単体 HTML だけに画像を埋め込む", async () => {
  const d = await html(`<div style="position:absolute;left:40px;top:60px;width:120px;height:100px;color:#112233">
    <img data-icon="tabler:database" style="width:48px;height:48px" alt="">
    <img data-icon="tabler:database" width="32" height="32">
  </div>`);
  const name = "tabler:database", url = iconify(name, "112233");
  const icons = d.scene.pages[0]!.nodes.filter(n => n.kind === "icon");
  expect(icons[0]).toMatchObject({ name, color: { hex: "112233" }, rect: { x: 30, y: 45, w: 36, h: 36 }, alt: "" });
  expect(icons[1]?.alt).toBe(name);
  const { loaded } = await encodeWithFonts(d, fontsCacheDir());
  expect(loaded.requests.filter(r => r.createImage?.url === url)).toHaveLength(2);
  expect(loaded.deck.icons?.[loaded.deck.slides[0]!]?.has(name)).toBeTrue();
  const iconsDir = mkdtempSync(resolve(tmpdir(), "kumu-html-icons-"));
  try {
    const png = readFileSync("fixtures/parity/img/wide.png");
    writeFileSync(iconCacheFile(url, iconsDir), png);
    const output = await htmlLoaded(d, { iconsDir });
    const input = JSON.parse(/id="kumu-data"[^>]*>([^<]+)/.exec(output)![1]!);
    const images = input.htmlPages[0].root.children[0].children;
    expect(images[0].src).toBe("data:image/png;base64," + png.toString("base64"));
    expect(images[0].icon).toBeUndefined();
    expect(images[1].src).toBe(images[0].src);
    expect(JSON.stringify(d.htmlPages)).toContain('"icon":{"name":"tabler:database"');
  } finally {
    rmSync(iconsDir, { recursive: true, force: true });
  }
});

test("独立した組版でハッシュとリンクが揃い、差分計画は変更なし", async () => {
  const source = resolve("fixtures/html/deck.json");
  const load = async () => (await encodeWithFonts(await prepareInput(source, options), fontsCacheDir())).loaded;
  const a = await load(),
    b = await load();
  const hashes = (l: typeof a) => Object.values(indexPageRequests(l.deck, l.requests).hashes);
  expect(hashes(a)).toEqual(hashes(b));
  expect(a.deck.images).toHaveLength(2);
  expect(a.requests.some(r => r.createTable)).toBeTrue();
  expect(a.requests.some(r => r.updateTextStyle?.style.link?.pageObjectId === a.deck.slides[1])).toBeTrue();
  expect(a.requests.some(r => r.insertText?.text.startsWith("各拠点") && r.insertText.text.includes("\v"))).toBeTrue();
  const client = new GoogleClient();
  const first = await buildPlan("test", a.deck, { client, p: a.pages });
  const second = await buildPlan("test", b.deck, {
    client,
    p: { ...b.pages, slides: Object.values(first.ids).map(objectId => ({ objectId })) },
  });
  expect(second.rebuilt).toEqual([]);
  expect(second.old).toEqual([]);
}, 30000);

test("JSON のテキスト枠を HTML にして組み直しても座標・書式が一致する", async () => {
  const json = prepareDeck({ type: "page", title: "Example", body: [{ type: "text", text: "Round trip" }] }, options);
  const title = json.scene.pages[0]!.nodes.find(n => n.kind === "text" && n.paragraphs[0]?.runs[0]?.text === "Round trip");
  if (!title || title.kind !== "text") throw Error("本文がない");
  const r = shapeTextFrame(title.shapeType, title.rect),
    run = title.paragraphs[0]!.runs[0]!;
  const out = await html(
    `<p style="position:absolute;left:${r.x / 0.75}px;top:${r.y / 0.75}px;width:${r.w / 0.75}px;height:${r.h / 0.75}px;line-height:1.2;font-size:${run.fontSize / 0.75}px;font-weight:${run.bold ? 700 : 400}">${run.text}</p>`,
  );
  const actual = out.scene.pages[0]!.nodes[0]!;
  if (actual.kind !== "text") throw Error("テキストがない");
  for (const key of ["x", "y", "w", "h"] as const) expect(Math.abs(actual.rect[key] - title.rect[key])).toBeLessThan(0.05);
  expect(actual.paragraphs[0]!.runs[0]).toMatchObject({ text: run.text, fontSize: run.fontSize, bold: !!run.bold });
  expect(actual.paragraphs[0]!.measuredWraps).toEqual([]);
}, 15000);

test("クリップを拒み、明示した要素 ID は前への挿入で変えない", async () => {
  await expect(html('<p style="width:40px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Clipped value</p>')).rejects.toThrow(
    /overflow/,
  );
  const p = '<p id="kept">A &amp; <a href="https://example.com">link</a></p>';
  const a = await html(p),
    b = await html("<p>Added</p>" + p);
  expect(a.scene.pages[0]!.nodes[0]!.id).toBe(b.scene.pages[0]!.nodes[1]!.id);
}, 30000);

test("再変換で画像の倍率を区別し、ノートと名前は並べ替えても同じページに残す", async () => {
  const host: HtmlHost = {};
  const a =
    '<section data-slide id="a"><div style="width:80px;height:40px;background:linear-gradient(red,blue)"></div><aside data-notes>Alpha</aside></section>';
  const b = '<section data-slide id="b"><p>Second</p></section>';
  const load = async (source: string, scale: number) => {
    const deck = await prepareInput("/deck.html", { ...options, files: { "/deck.html": source } }, undefined, host, scale);
    return (await encodeWithFonts(deck, fontsCacheDir())).loaded.deck;
  };
  {
    const first = await load(a + b, 1),
      second = await load(b + a, 2);
    expect(first.notes[first.pageNames.a!]).toBe("Alpha");
    expect(second.notes[second.slides[1]!]).toBe("Alpha");
    const width = (file: string) => imageSize(readFileSync(file), { allow: ["png"] })!.w;
    expect(width(first.images[0]!)).toBe(80);
    expect(width(second.images[0]!)).toBe(160);
    const third = await load(b + a.replace("Alpha", "Edited"), 2);
    expect(third.images).toEqual(second.images);
    expect(third.notes[third.slides[1]!]).toBe("Edited");
  }
}, 20000);

test("ダークページの文字・フッターの重なりと低いコントラストに出典が付く", async () => {
  const source = page(
    '<p style="position:absolute;left:64px;top:660px;width:420px;color:#222222">Overlapping</p><p style="position:absolute;left:70px;top:660px;width:360px">Text</p>',
  ).replace("data-slide", 'data-slide style="background:var(--INVERSE)"');
  const input = await prepareInput("/deck.html", { ...options, files: { "/deck.html": source } });
  expect(input.scene.pages[0]!.dark).toBeTrue();
  const { loaded, metrics } = await encodeWithFonts(input, fontsCacheDir());
  const { diagnostics } = await lintDeck(loaded, { copyright: options.copyright, metrics });
  expect(diagnostics.some(d => d.message.includes("theme footer") && d.origin?.file === "/deck.html")).toBeTrue();
  expect(diagnostics.some(d => d.message.includes("Text areas overlap"))).toBeTrue();
  expect(diagnostics.some(d => d.rule === "layout/contrast")).toBeTrue();
}, 15000);

test("絶対配置のカード内で日本語の自動折り返しと縦フローを共有する", async () => {
  const d = await html(
    '<article style="position:absolute;left:48px;top:48px;width:310px;min-height:80px;background:var(--panel);padding:12px"><p style="margin-bottom:6px">各拠点の観測結果を月末にまとめて確認します。異常値があれば翌月に再測定します。</p><p style="margin-top:8px">次の段落</p></article>',
  );
  const group = d.scene.pages[0]!.nodes[0];
  if (group?.kind !== "group") throw Error("カードがグループになっていない");
  const [card, first, next] = group.children;
  const { loaded } = await encodeWithFonts(d, fontsCacheDir());
  expect(loaded.requests.find(r => r.groupObjects)?.groupObjects.childrenObjectIds).toEqual(
    group.children.map(c => loaded.deck.encoded.idMap.get(c.id)),
  );
  if (card?.kind !== "shape" || first?.kind !== "text" || next?.kind !== "text") throw Error("段落がない");
  expect(first.paragraphs[0]!.measuredWraps!.length).toBeGreaterThan(0);
  expect(next.rect.y - first.rect.y).toBeCloseTo(first.rect.h - 14.4 + 6, 1);
  expect(shapeTextFrame(first.shapeType, first.rect).x).toBeCloseTo(45, 1);
  expect(JSON.stringify(d.htmlPages)).toContain("\\n");
});
test("前のページの文字数を変えても後のページは再描画しない", async () => {
  const host: HtmlHost = {},
    out = mkdtempSync(resolve(tmpdir(), "kumu-range-"));
  async function render(text: string) {
    const source = page(`<p>${text}</p>`) + '<section data-slide id="other"><p>Open <a href="#page">link</a> here</p></section>';
    const { scene } = await prepareInput("/deck.html", { ...options, files: { "/deck.html": source } }, undefined, host);
    const node = scene.pages[1]!.nodes[0]!;
    if (node.kind !== "text") throw Error("本文がない");
    expect(node.paragraphs[0]!.runs.map(run => run.text)).toEqual(["Open ", "link", " here"]);
    return renderChanged(scene, { out, version: "test", fonts: await sceneFonts(fontsCacheDir(), scene) });
  }
  try {
    expect((await render("First")).rendered).toHaveLength(2);
    const next = await render("Edited first page");
    expect(next.rendered).toHaveLength(1);
    expect(next.unchanged).toEqual([resolve(out, "p-02.webp")]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 15000);

test("HTML の head から題とテーマと保存先を読み、曖昧な指定は拒む", () => {
  const read = (head: string) => readHtml("/deck.html", memoryFs({ "/deck.html": head + page("<p>A</p>") })).data;
  const id = '<meta name="kumu-google-file-id" content="known-1">';
  expect(
    read('<title>A &amp; B</title><meta name="description" content="Test"><meta name="kumu-theme" content="white">' + id),
  ).toMatchObject({
    name: "A & B",
    description: "Test",
    theme_name: "white",
    remote: { google: { fileId: "known-1" } },
  });
  expect(() => read(id + id)).toThrow(/Use one/);
  expect(() => read(id.replace("known-1", "https://example.com"))).toThrow(/ID only/);
  expect(() => read(id.replace("file-id", "files"))).toThrow(/Unknown meta/);
  expect(() => read('<meta name="kumu-theme" content="white"><meta name="kumu-theme-file" content="a.json">')).toThrow(/only one/);
});

test("文字枠の空白は重なりに含めず、固定色を集約し、組版で孤立した行だけを報告する", async () => {
  const source =
    '<title>概要</title><meta name="kumu-theme" content="white">' +
    page(`<h1>運行状況</h1>
    <p style="position:absolute;left:60px;top:200px;width:600px;color:#113355">月曜</p>
    <p style="position:absolute;left:60px;top:200px;width:600px;text-align:right;color:#225544">金曜</p>
    <p style="position:absolute;left:80px;top:330px;width:126px">一二三四五六</p>
    <p style="position:absolute;left:480px;top:330px;width:126px">一二三四五<br>六</p>`);
  const deck = await prepareInput("/deck.html", { ...options, files: { "/deck.html": source } });
  expect(deck.theme).toBe("white");
  expect(deck.meta.name).toBe("概要");
  const { loaded, metrics } = await encodeWithFonts(deck, fontsCacheDir());
  const { diagnostics: ds } = await lintDeck(loaded, { copyright: options.copyright, metrics });
  expect(ds.filter(d => d.rule === "html/text-overlap")).toHaveLength(0);
  const colors = ds.filter(d => d.rule === "html/fixed-color");
  expect(colors).toHaveLength(1);
  expect(colors[0]!.message).toContain("#113355");
  expect(colors[0]!.message).toContain("#225544");
  const orphan = ds.filter(d => d.rule === "layout/orphan-line");
  expect(orphan).toHaveLength(1);
  expect(orphan[0]!.origin?.line).toBe(4);
  expect(orphan[0]!.file).toBe("/deck.html");
}, 15000);

test("語間の空白は保ち、文字装飾とメールリンクは出力に残す", async () => {
  const p = await html(
    '<p style="width:72px;font-size:24px">日本語 <span>次</span></p>' +
      '<p><em>A</em><u><span>B</span></u><s>C</s><a href="mailto:test@example.org">Mail</a></p>',
  );
  const { loaded } = await encodeWithFonts(p, fontsCacheDir());
  expect(
    loaded.requests.some(r => r.insertText?.text.replace(/\v/g, "").trim() === "日本語 次" && r.insertText.text.includes("\v")),
  ).toBeTrue();
  for (const field of ["italic", "underline", "strikethrough"])
    expect(loaded.requests.some(r => r.updateTextStyle?.fields === field && r.updateTextStyle.style[field])).toBeTrue();
  expect(renderScenePageToSvg(p.scene, 0)).toContain('href="mailto:test@example.org"');
}, 15000);

test("未対応の装飾・スライド外枠・Flex・Grid は明示的に拒む", async () => {
  await expect(html("<div data-raster><p>Hidden</p></div>")).rejects.toThrow(/data-raster/);
  for (const display of ["flex", "grid"])
    await expect(html('<div style="display:' + display + '"></div>')).rejects.toThrow(/Unsupported display/);
  await expect(
    prepareInput("/a.html", { files: { "/a.html": "<style>section{border:12px solid var(--accent)}</style>" + page("<p>Test</p>") } }),
  ).rejects.toThrow(/full-size child/);
});
test("非表示の文字と位置を再現できない直接の文字を拒む", async () => {
  for (const source of [
    '<table><tr><td style="visibility:hidden">Hidden</td></tr></table>',
    '<table><tr style="opacity:0"><td>Hidden</td></tr></table>',
    '<p><span style="opacity:0">Hidden</span></p>',
    '<p style="color:transparent">Hidden</p>',
    '<p><span style="filter:opacity(0)">Hidden</span></p>',
    '<table><tr><td style="clip-path:inset(100%)">Hidden</td></tr></table>',
    "<p><span data-raster>Text</span></p>",
    "<table><tr><td data-raster>Text</td></tr></table>",
    '<p style="display:flex;align-items:center;height:160px">Center</p>',
    '<div style="display:grid;place-items:center">Center</div>',
  ])
    await expect(html(source)).rejects.toThrow(/opaque|Unsupported CSS|data-raster|Unsupported display/);
  for (const css of ["body{opacity:0}", "section{background:rgba(0,0,0,.5)}"])
    await expect(
      prepareInput("/deck.html", { ...options, files: { "/deck.html": "<style>" + css + "</style>" + page("<p>Hidden</p>") } }),
    ).rejects.toThrow(/opaque|opacity/);
  const p = await html('<p><strong>A</strong> <a href="https://example.com">B</a> </p>');
  const node = p.scene.pages[0]!.nodes[0]!;
  if (node.kind !== "text") throw Error("本文がない");
  expect(node.paragraphs[0]!.runs.map(r => [r.text, !!r.link, !!r.bold])).toEqual([
    ["A", false, true],
    [" ", false, false],
    ["B", true, false],
  ]);
}, 60000);

test("線幅が相対値の SVG は resvg に渡し、等価なピクセル指定と同じ太さになる", async () => {
  const p = await html(
    ["5%", "10px"]
      .map(width => `<svg width="200" height="200"><line x2="200" y1="100" y2="100" stroke="red" stroke-width="${width}"/></svg>`)
      .join(""),
  );
  const images = p.scene.pages[0]!.nodes.flatMap(n => (n.kind === "image" ? [n.ref] : []));
  expect(images).toHaveLength(2);
  const [a, b] = await Promise.all(images.map(path => imagePixels(readFileSync(path))));
  expect(a!.rgba.some(v => v)).toBeTrue();
  expect(a!.rgba.every((v, i) => v === b!.rgba[i])).toBeTrue();
});
test("単独の円に一要素のグループを作らない", async () => {
  const p = await html('<div style="width:48px;height:48px;background:red;border-radius:24px"></div>');
  const { loaded } = await encodeWithFonts(p, fontsCacheDir());
  expect(loaded.requests.some(r => r.groupObjects?.childrenObjectIds.length < 2)).toBeFalse();
});
test("背景の撮影では文字だけを消し currentColor は残す", async () => {
  const p = await html(
    ["currentColor", "red"]
      .map(c => `<p style="width:200px;height:60px;color:red;background:linear-gradient(${c},white)">${c === "red" ? "" : "Label"}</p>`)
      .join(""),
  );
  const refs = p.scene.pages[0]!.nodes.flatMap(n => n.kind === "group" ? n.children : [n]).flatMap(n => n.kind === "image" ? [n.ref] : []);
  expect(refs).toHaveLength(2);
  const [a, b] = await Promise.all(refs.map(ref => imagePixels(readFileSync(ref))));
  expect(a!.rgba.length).toBe(b!.rgba.length);
  expect(a!.rgba.every((v, i) => Math.abs(v - b!.rgba[i]!) <= 1)).toBeTrue();
}, 15000);

test("公開先を書き戻す前に UTF-8 でないノートを拒否する", () => {
  const bytes = Buffer.concat([
    Buffer.from('<section data-slide id="a"><p>A</p><aside data-notes>'),
    Buffer.from([0x93, 0xfa]),
    Buffer.from("</aside></section>"),
  ]);
  expect(() => readHtml("/deck.html", memoryFs({ "/deck.html": bytes }))).toThrow(/UTF-8/);
});

test("画面外の文字を枠内に戻す字下げとインライン位置指定を拒否する", async () => {
  await expect(html('<p><span style="margin-left:-9999px">Hidden</span></p>')).rejects.toThrow(/Position the paragraph/);
  await expect(html('<h1 style="text-indent:-9999px">Hidden</h1>')).rejects.toThrow(/text-indent/);
  await expect(html('<p><span style="position:relative;left:-9999px">Hidden</span></p>')).rejects.toThrow(/Position the paragraph/);
}, 15000);

test("スタイルシートは原稿配下だけを読み、相対パスと記述順を保つ", () => {
  const read = (href: string, css = "p { color: red }") =>
    readHtml(
      "/dir/a.html",
      memoryFs({
        "/dir/a.html": `<style>/*first*/</style><link rel="stylesheet" href="${href}"><style>/*last*/</style>` + page("<p>A</p>"),
        "/dir/t.css": css,
        "/other.css": css,
      }),
    );
  expect(read("./t.css").css).toBe("/*first*/\np { color: red }\n/*last*/");
  for (const href of ["../other.css", "/other.css", "https://example.com/t.css", "data:text/css,body{}", "a.js"])
    expect(() => read(href)).toThrow();
  expect(() => read("t.css", '@import "bad.css";')).toThrow();
  expect(() => read("t.css", 'p{background:url("https://example.com")}')).toThrow();
});

test("共通の絶対配置はスライド直下だけに適用し、入れ子は縦に流す", async () => {
  const doc = `<section data-slide id="p" class="body cover divider">
    <section class="body"><h1>Title</h1><p class="row">Row</p><p class="result">Result</p>
      <p class="meta">Meta</p><p class="chapter">Chapter</p></section>
  </section>`;
  const d = await prepareInput("/deck.html", { ...options, files: { "/deck.html": doc } });
  expect(d.htmlPages![0]!.root.children[0]).toMatchObject({ style: { top: "180px" } });
});

test("本文中で共通クラス名を使ってもインラインにブロックの指定が付かない", async () => {
  const doc = `<section data-slide id="p" class="dark cover">
    <p class="body"><span class="lead">Lead</span> <b class="context">Context</b> <i class="card">Card</i></p>
  </section>`;
  const d = await prepareInput("/deck.html", { ...options, files: { "/deck.html": doc } });
  expect(d.scene.pages[0]!.nodes[0]!.kind).toBe("text");
  await expect(html('<p><span class="lead" style="line-height:1.2">X</span></p>')).rejects.toThrow(/line-height/);
});

test("差分だけのテーマで既定の配置を使い、組み込み配色と詳細なセレクターを上書きできる", async () => {
  const doc = '<meta name="kumu-theme" content="blue"><link rel="stylesheet" href="red.css">' +
    page('<h1>Title</h1><p class="body">Body</p>');
  const d = await prepareInput("/deck.html", { ...options, files: {
    "/deck.html": doc,
    "/red.css": ":root{--accent:#dc2626;--title-font-size:36px;--content-left:48px}h1{top:50px}",
  } });
  expect(d.themeCtx.palette).toMatchObject({ HYPERLINK: "DC2626", DARK1: "0A4783" });
  const [title, body] = d.htmlPages![0]!.root.children;
  expect(title).toMatchObject({ style: { top: "50px", "font-size": "36px" }, children: [{ style: { color: "#0C559B" } }] });
  expect(body).toMatchObject({ style: { left: "48px", top: "180px", "font-size": "24px" } });
});

test("CSS の変数と同値の固定色を区別し、マスター・字幅・角丸・箇条書きに反映する", async () => {
  const css = ":root{--custom:#123456;--accent:var(--custom);--background:#ffffff;--corner-radius:calc(8px + 4px);--accent-2:#56789a}";
  const doc =
    '<link rel="stylesheet" href="theme.css"><style>:root{--background:#f0f0f0}</style>' +
    page(
      '<p style="color:var(--accent)">Role <span style="color:#123456">Fixed</span> <code>ABC</code></p>' +
        '<ul style="padding-left:40px"><li style="width:120px;font-size:24px">一二三四五</li></ul>',
    );
  const p = await prepareInput("/deck.html", { ...options, fs: memoryFs({ "/deck.html": doc, "/theme.css": css }) });
  expect(p.meta.readFiles).toContain("/theme.css");
  expect(p.themeCtx.palette).toMatchObject({ HYPERLINK: "123456", LIGHT1: "F0F0F0", ACCENT2: "56789A" });
  expect(p.themeCtx.radius).toBe(0.125);
  const [text, list] = p.scene.pages[0]!.nodes;
  if (text?.kind !== "text" || list?.kind !== "text") throw Error("本文がない");
  const runs = text.paragraphs[0]!.runs;
  expect(runs[0]!.color).toEqual({ role: "HYPERLINK", hex: "123456" });
  expect(runs[1]!.color).toEqual({ hex: "123456" });
  expect(runs.at(-1)!.fontFamily).toBe(p.themeCtx.mono);
  expect(list.paragraphs[0]!.measuredWraps).toEqual([2, 4]);
  const frame = shapeTextFrame(list.shapeType, list.rect);
  expect(frame.x).toBeCloseTo(30);
  expect(frame.w).toBeCloseTo(90);
  const { loaded } = await encodeWithFonts(p, fontsCacheDir());
  expect(loaded.requests.some(r => r.updateTextStyle?.style.fontFamily === p.themeCtx.mono)).toBeTrue();
  expect(loaded.requests.some(r => r.updateTextStyle?.style.foregroundColor?.opaqueColor.rgbColor)).toBeTrue();
  expect(
    loaded.requests.find(r => r.updateParagraphStyle?.style.indentStart)?.updateParagraphStyle.style.indentStart.magnitude,
  ).toBeCloseTo(36, 1);
}, 15000);

test("HTML と body の属性をマスターと計測に使い、マニフェストは共通のキーで検証する", async () => {
  const load = (body: string, extra = {}) =>
    prepareInput("/deck.json", {
      ...options,
      fs: memoryFs({
        "/deck.json": JSON.stringify({
          $schema: "./schema.json",
          apiVersion: "slides/v1",
          kind: "deck",
          name: "Sample",
          pages: ["a.html"],
          ...extra,
        }),
        "/a.html":
          '<html class="brand"><style>.brand{--accent:#234567}.dark section{background:var(--accent)}</style>' + body + page("<p>Test</p>"),
      }),
    });
  await expect(load("<body hidden>")).rejects.toThrow(/hidden/);
  await expect(load('<body style="opacity:0">')).rejects.toThrow(/opacity/);
  await expect(load("<body>", { type: "page" })).rejects.toThrow(/Unknown key.*type/);
  const deck = await load('<body class="dark">');
  expect(deck.themeCtx.palette.HYPERLINK).toBe("234567");
  expect(deck.scene.pages[0]!.background).toMatchObject({ hex: "234567", role: "HYPERLINK" });
  expect(themeFrom(deck.pages)).not.toHaveProperty("mono");
  expect(themeFrom(deck.pages)).not.toHaveProperty("cornerRadius");
}, 20000);

test("CSS の別名、単独ページのセレクター、SVG の破線と角丸、行末の br を保つ", async () => {
  const source =
    "<style>:root{--accent:var(--PANEL)}body>section:only-child{background:var(--accent)}line{stroke-dasharray:4 3}rect{rx:5px}</style>" +
    page(
      '<p>One<br>Two<br></p><svg width="100" height="40"><line y1="10" x2="100" y2="10" stroke="red"/></svg>' +
        '<svg width="100" height="40"><rect width="80" height="30"/></svg>',
    );
  const fs = memoryFs({ "/a.html": source });
  const a = await prepareInput("/a.html", { ...options, fs });
  const b = await prepareInput("/a.html", { ...options, fs, themeDirs: ["/empty"] });
  expect(a.pages).toEqual(b.pages);
  expect(themeFrom(a.pages).description).toBe(themeFrom(deckContext()[2]).description);
  expect(a.themeCtx.palette.HYPERLINK).toBe(a.themeCtx.palette.LIGHT2);
  const slide = a.scene.pages[0]!;
  expect(slide.background).toMatchObject({ role: "HYPERLINK" });
  expect(slide.nodes.filter(n => n.kind === "image")).toHaveLength(2);
  expect(slide.nodes.flatMap(n => (n.kind === "text" ? n.paragraphs[0]?.runs.map(r => r.text) : [])).join("")).toContain("One\vTwo");
}, 15000);

test("表の行グループも検証し、行の背景と表の指定高を共有する", async () => {
  for (const attr of ["hidden", 'style="display:none"']) {
    await expect(html(`<table><tbody ${attr}><tr><td>Hidden</td></tr></tbody></table>`)).rejects.toThrow(/hidden|display/);
  }
  for (const style of ["padding:12px", "border:1px solid red"]) {
    await expect(html(`<table><tr><td style="${style}">A</td></tr></table>`)).rejects.toThrow(/Unsupported/);
  }
  for (const size of ["height", "min-height"]) {
    const d = await html(`<table style="${size}:160px"><tbody style="background:blue"><tr style="background:var(--inverse);color:white"><td>A</td></tr><tr><td>B</td></tr></tbody></table>`);
    const table = d.scene.pages[0]!.nodes[0]!;
    if (table.kind !== "table") throw Error("表がない");
    expect(table.rowHeights).toEqual([60, 60]);
    expect(table.rect.h).toBe(120);
    expect(table.cells[0]!.fill?.hex).toBe(d.themeCtx.palette.DARK1);
    expect(table.cells[0]!.paragraphs[0]!.runs[0]!.color.hex).toBe("FFFFFF");
    expect(table.cells[1]!.fill?.hex).toBe("0000FF");
    expect(d.htmlPages![0]!.root.children[0]).toMatchObject({ children: [
      { children: [{ style: { background: "#1B3139" }, children: [{ style: { color: "#FFFFFF" } }] }] },
      { children: [{ style: { background: "#0000FF" } }] },
    ] });
    const { requests } = encodePreparedDeck(d).loaded;
    expect(requests.find(r => r.updateTableCellProperties?.tableCellProperties.tableCellBackgroundFill)
      ?.updateTableCellProperties.tableCellProperties.tableCellBackgroundFill.solidFill.color).toEqual({ themeColor: "DARK1" });
    expect(requests.find(r => r.updateTextStyle?.cellLocation)?.updateTextStyle.style.foregroundColor.opaqueColor.rgbColor)
      .toMatchObject({ red: 1, green: 1, blue: 1 });
    expect(JSON.stringify(d.htmlPages)).toContain('"height":"80px"');
  }
});

test("表の塗りと文字色は個別に既定値へ戻り、セルの指定を優先する", async () => {
  const doc = '<link rel="stylesheet" href="table.css">' + page(`<table style="color:blue">
    <thead style="background:red"><tr><th>A</th><th class="special">B</th></tr></thead>
    <tbody style="color:red"><tr><td>C</td><td style="color:blue">D</td></tr></tbody>
  </table>`);
  const d = await prepareInput("/deck.html", { ...options, files: {
    "/deck.html": doc, "/table.css": ".special { background:white; color:black }",
  } });
  const table = d.scene.pages[0]!.nodes[0]!;
  if (table.kind !== "table") throw Error("表がない");
  expect(table.cells.map(c => [c.fill?.hex, c.paragraphs[0]!.runs[0]!.color.hex])).toEqual([
    ["FF0000", "0000FF"], ["FFFFFF", "000000"],
    [d.themeCtx.palette.LIGHT2, "FF0000"], [d.themeCtx.palette.LIGHT2, "0000FF"],
  ]);
});

test("親で解決した変数、空白と固定行高を継承し、枠線の色の役割を保つ", async () => {
  const d = await html('<article style="--x:blue;--y:var(--x);--frame:2px solid var(--accent);white-space:pre-wrap;line-height:30px"><p style="--x:red;color:var(--y);border:var(--frame)">A   B\nC</p><pre style="white-space:normal">A   B</pre><p><span style="font-size:40px">Text</span></p></article>');
  const [box, p, , pre, last] = d.scene.pages[0]!.nodes.flatMap(n => n.kind === "group" ? n.children : [n]);
  if (box?.kind !== "shape" || p?.kind !== "text" || pre?.kind !== "text" || last?.kind !== "text") throw Error("段落がない");
  expect(box.stroke?.color.role).toBe("HYPERLINK");
  expect(p.paragraphs[0]!.runs[0]).toMatchObject({ text: "A   B\vC", color: { hex: "0000FF" } });
  expect(pre.paragraphs[0]!.runs[0]!.text).toBe("A B");
  expect(last.rect.h - 14.4).toBeCloseTo(22.5, 1);
});

test("JSON の本文書体を範囲ごとに指定し直してページハッシュを変えない", () => {
  const json = prepareDeck({ type: "page", title: "Demo", body: [{ type: "text", text: "Hello" }] }, { ...options, theme: { font: "M PLUS 2" } });
  const { loaded } = encodePreparedDeck(json);
  const fonts = loaded.requests.filter(r => r.updateTextStyle?.style.fontFamily);
  expect(fonts.some(r => r.updateTextStyle.style.fontFamily === "M PLUS 2")).toBeTrue();
  expect(fonts.every(r => r.updateTextStyle.textRange.type === "ALL")).toBeTrue();
  expect(Object.values(indexPageRequests(loaded.deck, loaded.requests).hashes)).toEqual(["58fac52bebb6827d"]);
});

test("インラインの空白モードが変わっても保留した空白を次の文字の前に置く", async () => {
  const inline = '<b>A</b> <span style="white-space:pre-wrap">B</span>C';
  const d = await html(`<p>${inline}</p><table><tr><td>${inline}</td></tr></table><p><span style="font-size:14px">small<br>small<br>small</span></p>`);
  const [p, table] = d.scene.pages[0]!.nodes;
  if (p?.kind !== "text" || table?.kind !== "table") throw Error("本文または表がない");
  for (const paragraphs of [p.paragraphs, table.cells[0]!.paragraphs]) expect(paragraphs[0]!.runs.map(r => r.text).join("")).toBe("A BC");
  expect(d.htmlPages![0]!.root.children.at(2)).toMatchObject({ style: { "font-size": "14px" } });
});

test("行高と箇条書きは段落単位で扱い、SVG 専用タグを本文に出さない", async () => {
  await expect(html("<ul><li><p>One</p></li></ul>")).rejects.toThrow(/inline formatting/);
  await expect(html("<text>Example</text>")).rejects.toThrow(/Unsupported <text>/);
  for (const style of ["line-height:60px", "font:24px/2 var(--font-body)"])
    await expect(html(`<p><span style="${style}">X<br>Y</span></p>`)).rejects.toThrow(/line-height/);
  const d = await html('<p style="white-space:pre-wrap">A   </p>');
  const p = d.scene.pages[0]!.nodes[0]!;
  if (p.kind !== "text") throw Error("本文がない");
  expect(p.paragraphs[0]!.runs[0]!.text).toBe("A   ");
});

test("独立した SVG でも親から継承した currentColor で塗りと線を描く", async () => {
  const d = await html('<article style="color:red"><svg width="40" height="40"><circle cx="20" cy="20" r="14" fill="currentColor" stroke="currentColor"/></svg></article>');
  const img = d.scene.pages[0]!.nodes[0]!;
  if (img.kind !== "image") throw Error("画像がない");
  const pixels = await imagePixels(readFileSync(img.ref));
  const mid = 4 * (pixels.width * 20 + 20);
  expect([...pixels.rgba.slice(mid, mid + 4)]).toEqual([255, 0, 0, 255]);
});

test("空セル、改行だけの段落、保持する空白も指定された行高を使う", async () => {
  const d = await html('<table style="line-height:30px"><tr><td>x</td><td></td></tr></table><p style="line-height:32px"><br></p><ul><li style="color:red">Red</li></ul>');
  expect(d.htmlPages![0]!.root.children[1]).toMatchObject({ style: { height: "32px" } });
  expect(d.htmlPages![0]!.root.children[2]).toMatchObject({ children: [{ style: { color: "#FF0000" } }] });
  expect(encodePreparedDeck(d).loaded.requests.some(r => r.insertText?.text === "")).toBeFalse();
  for (const space of ["   ", "<span>   </span>"]) {
    const blank = await html(`<p style="white-space:pre-wrap">${space}</p><p>B</p>`);
    const next = blank.htmlPages![0]!.root.children[1];
    if (!next || typeof next === "string") throw Error("次の段落がない");
    expect(parseFloat(next.style.top!)).toBeCloseTo(33.6);
  }
});

test("英文の自動改行では通常空白を幅に含めず、原文と次の書式位置を保つ", async () => {
  const sentence = "The quick brown fox jumps over the lazy dog. This is an example of ordinary text.";
  const d = await html('<p style="width:60px">Hello <b>all</b></p><table style="width:79.2px"><tr><td>Hello all</td></tr></table>' +
    `<p style="width:400px">${sentence}</p><p style="width:72px;white-space:pre-wrap">Hello all</p>`);
  const { loaded, metrics } = await encodeWithFonts(d, fontsCacheDir());
  const [p, table] = encodePreparedDeck(d, metrics).resolved.pages[0]!.nodes;
  if (p?.kind !== "text" || table?.kind !== "table") throw Error("本文または表がない");
  for (const lines of [p.lines, table.cells[0]!.lines]) {
    expect(lines.map(l => l.pieces.map(r => r.text).join(""))).toEqual(["Hello", "all"]);
    expect(lines[1]!.soft).toBeTrue();
    expect(lines[1]!.at).toBe(6);
  }
  const text = (l: typeof loaded) => l.requests.flatMap(r => r.insertText?.text ?? []);
  expect(text(encodePreparedDeck(d).loaded).slice(0, 3)).toEqual(["Hello all", "Hello all", sentence]);
  const output = text(loaded);
  expect(output.slice(0, 2)).toEqual(["Hello\vall", "Hello\vall"]);
  expect(output[2].replaceAll("\v", " ")).toBe(sentence);
  expect(output[3]).toBe("Hello \vall");
  expect(loaded.requests.some(r => r.updateTextStyle?.style.bold && r.updateTextStyle.textRange.startIndex === 6 && r.updateTextStyle.textRange.endIndex === 9)).toBeTrue();
  const first = d.htmlPages![0]!.root.children[0]!;
  if (typeof first === "string") throw Error("本文がない");
  expect(first.children.flatMap(c => typeof c === "string" ? c : c.children).join("")).toBe("Hello\nall");
});

test("改行しない空白と全角空白の段落は span の有無によらず高さを保つ", async () => {
  for (const space of ["&nbsp;", "　", "<span>&nbsp;</span>", "<span>　</span>", " \n\t "]) {
    const d = await html(`<p>Before</p><p>${space}</p><p>After</p>`);
    const next = d.htmlPages![0]!.root.children[2]!;
    if (typeof next === "string") throw Error("段落がない");
    expect(parseFloat(next.style.top!)).toBeCloseTo(space.includes("\t") ? 33.6 : 67.2);
  }
});

test("同じ行に収まる語は書式や改行しない空白の位置で分けない", async () => {
  const d = await html('<p style="width:110px">Cost 100&nbsp;USD</p><p style="width:100px">Our de<strong>sign</strong></p>');
  const { loaded } = await encodeWithFonts(d, fontsCacheDir());
  expect(loaded.requests.flatMap(r => r.insertText?.text ?? []).slice(0, 2)).toEqual(["Cost\v100\u00a0USD", "Our\vdesign"]);
  const blank = await html('<p><span>  </span></p><p><b><i> </i></b></p><p><span style="white-space:pre-wrap">  </span></p>');
  const heights = blank.htmlPages![0]!.root.children.slice(0, 3).map(c => typeof c === "string" ? -1 : parseFloat(c.style.height!));
  expect(heights.slice(0, 2)).toEqual([0, 0]);
  expect(heights[2]).toBeCloseTo(33.6);
});

test("細い角丸の塗り付き枠でも各部品の幅と高さを正に保つ", async () => {
  const d = await html([[300, 10], [10, 300], [12, 12]].map(([w, h]) =>
    `<div style="width:${w}px;height:${h}px;border:4px solid red;border-radius:5px;background:blue"></div>`).join(""));
  const shapes = encodePreparedDeck(d).loaded.requests.flatMap(r => r.createShape?.elementProperties.size ?? []);
  expect(shapes.length).toBeGreaterThan(3);
  for (const { width, height } of shapes) expect(Math.min(width.magnitude, height.magnitude)).toBeGreaterThan(0);
});

test("行末に収まらない全角空白は次の行に送り、欧文の語中では折り返さない", async () => {
  const d = await html('<p style="width:106px">東京都内　営業所</p><p style="width:92px">Our café</p><p style="width:92px">We don’t</p>');
  const { loaded } = await encodeWithFonts(d, fontsCacheDir());
  expect(loaded.requests.flatMap(r => r.insertText?.text ?? []).slice(0, 3)).toEqual(["東京都内\v　営業所", "Our\vcafé", "We\vdon’t"]);
});

test("空セルと狭い行間でも表の自動行高が組版の最小高を満たす", async () => {
  for (const leading of ["", "line-height:1"]) {
    const d = await html(`<table style="width:300px;min-height:40px;font-size:16px;${leading}"><tr><td></td><td>10</td></tr></table>`);
    const table = d.scene.pages[0]!.nodes[0]!;
    if (table.kind !== "table") throw Error("表がない");
    expect(table.rowHeights[0]).toBeCloseTo(31.2);
  }
});

test("HTML の初回組版で指定したテーマとフォント保存先を使う", async () => {
  const theme = { colors: { ACCENT: "123456" } };
  const input = { ...options, files: { "/a.html": page("<p>Test</p>"), "/theme.json": JSON.stringify({ apiVersion: "slides/v1", kind: "theme", ...theme }) } };
  for (const selection of [{ theme }, { themeFile: "theme.json" }]) {
    const deck = await prepareInput("/a.html", { ...input, ...selection });
    expect(deck.themeCtx.palette.HYPERLINK).toBe("123456");
  }
  expect((await prepareInput("/a.html", { ...input, themeName: "blue" })).theme).toBe("blue");
  await expect(prepareInput("/a.html", { ...input, theme, themeName: "blue" })).rejects.toThrow(/Choose only one/);
  await expect(prepareInput("/a.html", { ...input, fontsDir: import.meta.path })).rejects.toThrow(/EEXIST|ENOTDIR/);
});

test("空行の高さは別の行の大きい文字に影響されない", async () => {
  const d = await html('<p style="height:132px;line-height:1.2">Small<br><br><span style="font-size:60px">Big</span></p>');
  const { metrics } = await encodeWithFonts(d, fontsCacheDir());
  const p = encodePreparedDeck(d, metrics).resolved.pages[0]!.nodes[0];
  if (p?.kind !== "text") throw Error("本文がない");
  expect(p.lines.map(l => l.big)).toEqual([18, 18, 45]);
});

test("改行禁止文字を含む語とキリル文字の語を途中で分けない", async () => {
  const words = ["25\u202fUSD", "co\u2011op", "Москва"];
  const d = await html(words.map(w => `<p style="width:100px">My ${w}</p>`).join(""));
  const { loaded } = await encodeWithFonts(d, fontsCacheDir());
  expect(loaded.requests.flatMap(r => r.insertText?.text ?? []).slice(0, 3)).toEqual(words.map(w => "My\v" + w));
});

test("末尾の空行を閉じる改行の書式を残し、書き出しに余分な行を増やさない", async () => {
  for (const [css, tail] of [["", "<br><br>"], ["white-space:pre-wrap", "\n\n"]] as const) {
    const d = await html(`<p style="height:102px;line-height:1.2;${css}"><span style="font-size:60px">Big</span>${tail}</p>`);
    const { loaded, metrics } = await encodeWithFonts(d, fontsCacheDir());
    const p = encodePreparedDeck(d, metrics).resolved.pages[0]!.nodes[0];
    if (p?.kind !== "text") throw Error("本文がない");
    expect(p.lines.map(l => l.big)).toEqual([45, 18]);
    expect(p.lines.reduce((h, l) => h + l.height, 0) / 0.75).toBeCloseTo(100.8);
    expect(loaded.requests.flatMap(r => r.insertText?.text ?? [])[0]).toBe("Big\v");
    const view = d.htmlPages![0]!.root.children[0];
    if (!view || typeof view === "string") throw Error("段落がない");
    expect(view.children.flatMap(c => typeof c === "string" ? c : c.children).join("")).toBe("Big\n\n");
  }
});

test("末尾空行の書式だけを変えても本文と表の Google リクエストとハッシュに反映する", async () => {
  for (const cell of [false, true]) {
    const hashes = [];
    for (const size of [24, 60]) {
      const body = `<span style="font-size:60px">Big<br></span><br style="font-size:${size}px">`;
      const d = await html(cell ? `<table style="height:200px;width:300px"><tr><td>${body}</td></tr></table>` : `<p style="height:200px">${body}</p>`);
      const { loaded } = await encodeWithFonts(d, fontsCacheDir());
      const styles = loaded.requests.flatMap(r => r.updateTextStyle ?? []);
      expect(styles[0]).toMatchObject({ textRange: { type: "ALL" }, style: { fontSize: { magnitude: size * 0.75 } } });
      if (size === 24) expect(styles[1]).toMatchObject({
        textRange: { type: "FIXED_RANGE", startIndex: 0, endIndex: 4 }, style: { fontSize: { magnitude: 45 } },
      });
      hashes.push(Object.values(indexPageRequests(loaded.deck, loaded.requests).hashes));
    }
    expect(hashes[0]).not.toEqual(hashes[1]);
  }
});

test("ビューアーは html より body の言語を優先する", async () => {
  for (const [tags, lang] of [['<body lang="ja">', "ja"], ['<html lang="ja"><body lang="en">', "en"], ['<html lang="ja">', "ja"]] as const) {
    const d = await prepareInput("/deck.html", { ...options, files: { "/deck.html": tags + page("<p>日本語</p>") } });
    expect(d.htmlPages![0]!.lang).toBe(lang);
  }
});

test("ホストにない仮想ディレクトリからも相対 CSS と画像を読み、親への参照を拒む", async () => {
  const file = "/virtual/dir/a.html";
  const files = {
    [file]: '<link rel="stylesheet" href="a.css">' + page('<img src="a.png" style="width:24px;height:24px">'),
    "/virtual/dir/a.css": ":root{--accent:#123456}",
    "/virtual/dir/a.png": Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64"),
  };
  const d = await prepareInput(file, { ...options, files });
  expect(d.themeCtx.palette.HYPERLINK).toBe("123456");
  expect(d.scene.pages[0]!.nodes[0]!.kind).toBe("image");
  await expect(prepareInput(file, { ...options, files: {
    ...files, [file]: files[file]!.replace("a.css", "../a.css"), "/virtual/a.css": "",
  } })).rejects.toThrow(/inside the HTML directory/);
});

test("保持するタブだけを拒否し、自動改行は前行の文字サイズで描く", async () => {
  for (const body of ['<pre>a\tbcd</pre>', '<p><span style="white-space:pre-wrap">a\tb</span></p>'])
    await expect(html(body)).rejects.toThrow(/tabs with spaces/);
  const d = await html('<p style="width:140px">Hello\t<span style="font-size:60px">Big</span></p>');
  const p = d.htmlPages![0]!.root.children[0];
  if (!p || typeof p === "string") throw Error("段落がない");
  expect(p.children).toMatchObject([{ children: ["Hello\n"] }, { children: ["Big"] }]);
});

test("消える空白が次の書式や独立した書式でも改行は直前の文字に属する", async () => {
  for (const tail of ['<span style="font-size:60px"> Big</span>', '<b> </b><span style="font-size:60px">Big</span>']) {
    const d = await html(`<p style="width:110px">Hello${tail}</p>`);
    const p = d.htmlPages![0]!.root.children[0];
    if (!p || typeof p === "string") throw Error("段落がない");
    expect(p.children[0]).toMatchObject({ children: ["Hello\n"] });
    expect(p.children.at(-1)).toMatchObject({ children: ["Big"] });
    const { loaded } = await encodeWithFonts(d, fontsCacheDir());
    const big = loaded.requests.find(r => r.updateTextStyle?.style.fontSize?.magnitude === 45);
    expect(big?.updateTextStyle.textRange).toMatchObject({ startIndex: 6, endIndex: 9 });
    expect(loaded.requests.find(r => r.insertText)?.insertText.text).toBe("Hello\vBig");
  }
});

test("固定行高の倍率は折り返しで消えた空白のサイズに左右されない", async () => {
  const d = await html('<p style="width:62px;line-height:30px;font-size:32px"><span style="font-size:24px">Hello</span> <span style="font-size:24px">all</span></p>');
  const { metrics } = await encodeWithFonts(d, fontsCacheDir());
  const p = encodePreparedDeck(d, metrics).resolved.pages[0]!.nodes[0];
  if (p?.kind !== "text") throw Error("本文がない");
  expect(p.lines).toHaveLength(2);
  for (const line of p.lines) expect(line.height).toBeCloseTo(22.5);
  await expect(html('<p style="line-height:30px">One<br><span style="font-size:32px">Two</span></p>')).rejects.toThrow(/separate paragraphs/);
});

test("条件つき CSS のエラーは未対応の規則を勧めない", () => {
  expect(() => readHtml("/a.html", memoryFs({ "/a.html": '<style media="screen">p{color:red}</style>' + page("<p>Test</p>") })))
    .toThrow(/unconditional CSS/);
});

test("優先順位で負けた宣言の変数は解決せず、一部が残る一括指定は検証する", async () => {
  const load = (css: string) => prepareInput("/a.html", { ...options, files: {
    "/a.html": `<style>${css}</style>` + page('<p class="title" style="padding-left:4px">Text</p>'),
  } });
  const d = await load(`
    .title { padding: 8px; margin: var(--missing); font: var(--missing); }
    p { color: var(--missing); padding: var(--missing); }
    p { color: var(--accent); }
    .title { margin-left:0; margin-right:0; margin-top:0; margin-bottom:0;
      font-size:24px; font-weight:400; font-family:var(--font-body); line-height:1.2; }
  `);
  const p = d.scene.pages[0]!.nodes[0]!;
  if (p.kind !== "text") throw Error("本文がない");
  expect(p.paragraphs[0]!.runs[0]!.color.role).toBe("HYPERLINK");
  expect(d.htmlPages![0]!.root.children[0]).toMatchObject({ style: { "padding-left": "4px", "padding-top": "8px" } });
  await expect(load("p { padding:var(--missing); padding-top:0 }")).rejects.toThrow(/Missing or cyclic/);
  await expect(load("p { color:red; color:var(--missing) }")).rejects.toThrow(/Missing or cyclic/);
});

test("箇条書きのマーカーと本文を一緒に補正し、項目間の余白を保って一つの枠に出力する", async () => {
  const d = await html(`<ul id="summary-list" style="line-height:1.8;width:240px">
    <li style="margin-bottom:12px">要点は「速く・正しく・伝わる」の 3 つ</li>
    <li style="margin-top:8px">次回までに試作を 1 本作る</li>
  </ul>`);
  expect(d.htmlPages![0]!.root.children[0]).toMatchObject({
    children: Array(2).fill({ children: [{
      style: { "padding-left": "48px", position: "relative", top: expect.stringMatching(/^-/) },
      children: [{ style: { left: (18 - 0.54 * 18) / 0.75 + "px", position: "absolute" } }, { tag: "span" }],
    }] }),
  });
  const { resolved, loaded } = encodePreparedDeck(d);
  const list = resolved.pages[0]!.nodes[0]!;
  if (list.kind !== "text") throw Error("リストがない");
  expect(list.paragraphs).toMatchObject([{ bullet: true }, { bullet: true, spaceAbove: 9 }]);
  const frame = shapeTextFrame(list.shapeType, list.rect);
  expect(frame.x).toBeCloseTo(0);
  expect(frame.w).toBeCloseTo(180);
  for (const line of list.lines) {
    expect(line.indent + line.w).toBeLessThanOrEqual(frame.w + 0.001);
    if (line.first) expect(line.indentFirstLine).toBe(18);
  }
  await expect(html('<ul style="width:20px"><li>本文</li></ul>')).rejects.toThrow(/list item width/);
  const second = list.lines.findIndex(l => l.paraIndex === 1);
  expect(second).toBeGreaterThan(1);
  const previous = list.lines[second - 1]!;
  expect(list.lines[second]!.top).toBeCloseTo(previous.top + previous.height + 9);
  const bullets = loaded.requests.filter(r => r.createParagraphBullets);
  expect(bullets).toHaveLength(1);
  const id = bullets[0]!.createParagraphBullets.objectId;
  const styles = loaded.requests.filter(r => r.updateParagraphStyle?.objectId === id);
  expect(styles.some(r => r.updateParagraphStyle.style.lineSpacing === 150)).toBeTrue();
  expect(styles.some(r => r.updateParagraphStyle.style.spaceAbove?.magnitude === 9)).toBeTrue();
  expect(loaded.requests.slice(loaded.requests.indexOf(bullets[0]!) + 1)).toContainEqual({
    updateParagraphStyle: { objectId: id, textRange: { type: "ALL" }, style: { spacingMode: "NEVER_COLLAPSE" }, fields: "spacingMode" },
  });
  expect(loaded.requests.some(r => r.insertText?.text === "要点は「速く・正しく・伝わる」の 3 つ\n次回までに試作を 1 本作る")).toBeTrue();

  for (const style of ["padding-left:20px", "background:red", "text-align:center"]) {
    const separate = await html(`<ul><li>甲</li><li style="${style}">乙</li></ul>`);
    expect(encodePreparedDeck(separate).loaded.requests.filter(r => r.createParagraphBullets)).toHaveLength(2);
  }
});

test("項目内の大きな文字に合わせて丸と本文の間を空ける", async () => {
  const d = await html('<ul style="width:500px"><li><span style="font-size:128px">重要</span>です</li><li>次</li></ul>');
  const [first, next] = encodePreparedDeck(d).resolved.pages[0]!.nodes;
  if (first?.kind !== "text" || next?.kind !== "text") throw Error("項目がない");
  expect(first.lines[0]!.indentFirstLine).toBe(72);
  expect(first.lines[0]!.indent).toBe(144);
  expect(next.lines[0]!.indent).toBe(36);
  expect(d.htmlPages![0]!.root.children[0]).toMatchObject({
    children: [{ children: [{ style: { "padding-left": "192px" } }] }, { children: [{ style: { "padding-left": "48px" } }] }],
  });
});

test("単独の項目と結合したリストで丸との重なりを検出し、字下げの空白は除く", async () => {
  const overlaps = async (items: string, left: number, top: number) => {
    const d = await html(`<ul style="line-height:1.2">${items}</ul><p style="position:absolute;left:${left}px;top:${top}px;width:24px;font-size:12px">字</p>`);
    const { loaded, metrics } = await encodeWithFonts(d, fontsCacheDir());
    const { diagnostics } = await lintDeck(loaded, { copyright: options.copyright, metrics });
    return diagnostics.filter(d => d.rule === "html/text-overlap");
  };
  const pair = '<li style="margin-bottom:0">甲</li><li>乙</li>';
  expect(await overlaps(pair, 13, 28.8)).toHaveLength(1);
  expect(await overlaps("<li>甲</li>", 13, 0)).toHaveLength(1);
  expect(await overlaps(pair, 26, 28.8)).toHaveLength(0);
});

test("CSS のフッターは HTML、画像、Google の本文・マスターと重なり検査に反映される", async () => {
  const css = `:root {
    --copyright-left: 80px; --copyright-top: 620px; --copyright-width: 640px;
    --copyright-font-size: 20px; --copyright-color: #005522; --copyright-dark-color: #EEFFBB;
    --page-number-left: 900px; --page-number-top: 596px; --page-number-width: 120px;
    --page-number-height: 32px; --page-number-font-size: 24px; --page-number-dark-color: #FF8855;
  }`;
  const body = '<p style="position:absolute;left:920px;top:596px;width:90px;height:42px;font-size:20px">Test</p>';
  const source = `<link rel="stylesheet" href="theme.css">${page(body)}<section data-slide id="two" style="background:var(--inverse)">${body}</section>`;
  const input = await prepareInput("/deck.html", { ...options, files: { "/deck.html": source, "/theme.css": css } });
  expect(input.scene.diagnostics.filter(d => d.rule === "html/footer-overlap").map(d => d.page)).toEqual([2]);
  expect(input.scene.diagnostics.some(d => d.message.includes("Theme layout"))).toBeFalse();
  expect(input.htmlPages![0]!.root.children.slice(1)).toMatchObject([
    { tag: "footer", style: { color: "#005522" }, children: ["© Example"] },
  ]);
  expect(input.htmlPages![1]!.root.children.slice(-2)).toMatchObject([
    { tag: "footer", style: { top: "620px", color: "#EEFFBB", "font-size": "20px" } },
    { tag: "footer", style: { left: "900px", top: "596px", color: "#FF8855", "font-size": "24px" }, children: ["2"] },
  ]);
  const svg = renderScenePageToSvg(input.scene, 1);
  expect(svg).toMatch(/x="60"[^>]*><tspan [^>]*font-size="15"[^>]*fill="#eeffbb"/);
  expect(svg).toMatch(/x="765"[^>]*><tspan [^>]*font-size="18"[^>]*fill="#ff8855"/);
  const { loaded } = encodePreparedDeck(input);
  const styles = loaded.requests.flatMap(r => r.updateTextStyle ? [r.updateTextStyle] : []).reverse();
  expect(styles.find(s => s.objectId.endsWith("_n")).style.fontSize.magnitude).toBe(18);
  expect(styles.find(s => !s.objectId.endsWith("_n")).style.fontSize.magnitude).toBe(15);
  const master = structuredClone(input.pages);
  for (const p of [...master.masters, ...master.layouts])
    p.pageElements[0].size = { width: { magnitude: 914400 }, height: { magnitude: 914400 } };
  const moves = numberReqs(themeFrom(input.pages), master);
  expect(moves).toHaveLength(2);
  const reset = numberReqs({}, master);
  expect(reset).toHaveLength(2);
  expect(reset).toEqual(numberReqs({}, master, true));
  for (const [i, p] of [...master.masters, ...master.layouts].entries())
    p.pageElements[0].transform = reset[i]!.updatePageElementTransform.transform;
  expect(numberReqs({}, master)).toEqual([]);
  for (const move of moves) expect(move.updatePageElementTransform.transform).toMatchObject({
    translateX: 900 * 9525, translateY: 596 * 9525, scaleX: 120 / 96, scaleY: 32 / 96,
  });
});

test("ページ番号の枠は上端から配置できる", async () => {
  for (const top of [0, 8]) {
    const html = `<style>:root{--page-number-top: ${top}px}</style>` + page("") + '<section data-slide id="two"></section>';
    const input = await prepareInput("/deck.html", { ...options, files: { "/deck.html": html } });
    const number = input.htmlPages![1]!.root.children.at(-1)!;
    expect(typeof number !== "string" && parseFloat(number.style.top!)).toBeCloseTo(top);
  }
});

test("フッターの不正な文字サイズ、枠の高さ、範囲外、色を拒む", async () => {
  for (const [rule, message] of [
    ["--copyright-font-size: 0", "positive"],
    ["--page-number-height: 2px", "at least"],
    ["--page-number-top: -1px", "invalid value"],
    ["--copyright-top: 719px", "extends beyond"],
    ["--page-number-color: transparent", "opaque"],
  ] as const) {
    await expect(prepareInput("/deck.html", { ...options, files: { "/deck.html": `<style>:root{${rule}}</style>` + page("") } })).rejects.toThrow(message);
  }
});

const panel = (id: string, x: number, y = 100, h = 80, body = "") =>
  `<div id="${id}" style="position:absolute;left:${x}px;top:${y}px;width:160px;height:${h}px;background:var(--panel)">${body}</div>`;

test("同じ列の箱とアイコンの外れ値、出典の横まで伸びた箱を指摘する", async () => {
  const icon = '<img data-icon="tabler:database" style="width:24px;height:24px">';
  const card = (id: string, x: number, odd = false) => panel(id, x, 100, odd ? 80 : 100,
    (odd ? icon : icon.replace("width:", "margin-left:16px;width:")) + "<p>Text</p>");
  const d = await html(card("a", 50, true) + card("b", 300) + card("c", 550) +
    panel("note", 900, 200, 470) + '<p class="src">Source</p>');
  expect(d.scene.diagnostics.map(d => d.rule)).toEqual(["html/source-overlap", "html/row-height", "html/row-icon"]);
});

test("SVG の中央ずれと別の箱への接近は、表示倍率と折れ線を考慮して指摘する", async () => {
  const boxes = panel("a", 100) + panel("b", 500);
  const svg = (y: number) => `<svg style="position:absolute;left:260px;top:100px;width:240px;height:80px" viewBox="0 0 120 40">
    <path d="M5 ${y} H115" stroke="red"/></svg>`;
  const d = await html(boxes + svg(26) + panel("wall", 300, 156));
  const { loaded, metrics } = await encodeWithFonts(d, fontsCacheDir());
  const { diagnostics } = await lintDeck(loaded, { copyright: options.copyright, metrics });
  expect(diagnostics.filter(d => d.rule.startsWith("html/arrow")).map(d => d.rule).sort()).toEqual(["html/arrow-clearance", "html/arrow-mid"]);
  expect((await html(boxes + svg(20))).scene.diagnostics.map(d => d.rule)).toEqual(["html/raster"]);
});

test("接続先の指定で箱の中央に矢印を引き、第三の箱を迂回する", async () => {
  const body = '<div data-arrow="a b"></div>' + panel("a", 100) + panel("b", 600);
  const direct = await html(body);
  expect(direct.htmlPages![0]!.root.children[2]).toMatchObject({ tag: "img", style: { left: "262px", top: "134px", height: "12px" } });
  expect(direct.scene.diagnostics).toHaveLength(0);
  const around = await html(body + panel("c", 350));
  expect(around.scene.diagnostics).toHaveLength(0);
  const image = around.scene.pages[0]!.nodes.at(-1)!;
  if (image.kind !== "image") throw Error("矢印がない");
  // 中心から箱の端まで40px、迂回の余白24px、画像の上下に各6px。
  expect(image.rect.h).toBe((40 + 24 + 12) * 0.75);
  await expect(html(body.replace("a b", "a unknown"))).rejects.toThrow(/two distinct/);
});

test("縦矢印の中央ずれと、迂回できない自動矢印の接触も見逃さない", async () => {
  const boxes = panel("a", 100) + panel("b", 100, 400);
  const svg = '<svg style="position:absolute;left:180px;top:190px;width:20px;height:200px"><line x1="10" x2="10" y2="200" stroke="red"/></svg>';
  expect((await html(boxes + svg)).scene.diagnostics.map(d => d.rule)).toContain("html/arrow-mid");
  const blocked = await html(boxes + panel("wall", 60, 60, 180).replace("160px", "240px") + '<div data-arrow="a b"></div>');
  expect(blocked.scene.diagnostics.map(d => d.rule)).toContain("html/arrow-clearance");
});

test("ラベルの縦中央を HTML・Google・重なり検査で揃え、既定の上揃えを保つ", async () => {
  const label = (css: string, body = "<strong>中央</strong>") =>
    `<div style="position:absolute;left:60px;top:100px;width:240px;padding:10px;border:2px solid var(--rule);line-height:32px;${css}">${body}</div>`;
  for (const height of ["height", "min-height"]) {
    const d = await html(label(`${height}:112px;align-content:center`) +
      '<p style="position:absolute;left:72px;top:100px;width:180px;height:32px;line-height:32px">上</p>');
    expect(d.htmlPages![0]!.root.children[0]).toMatchObject({ style: { "padding-top": "38px" } });
    expect(d.scene.diagnostics.map(d => d.rule)).not.toContain("html/text-overlap");
    const { loaded } = await encodeWithFonts(d, fontsCacheDir());
    expect(loaded.requests.some(r => r.updateShapeProperties?.shapeProperties.contentAlignment === "MIDDLE")).toBeTrue();
  }
  const top = await html(label("height:112px"));
  expect(top.htmlPages![0]!.root.children[0]).toMatchObject({ style: { "padding-top": "10px" } });
  expect(top.scene.pages[0]!.nodes[0]).toMatchObject({ children: [{ kind: "shape" }, { valign: "TOP" }] });
  const two = await html(label("height:112px;align-content:center", "上<br>下"));
  expect(two.htmlPages![0]!.root.children[0]).toMatchObject({ style: { "padding-top": "22px" } });
  await expect(html(label("align-content:middle"))).rejects.toThrow(/align-content/);
  await expect(html(label("align-content:center", "<p>本文</p>"))).rejects.toThrow(/align-content/);
});

const iconCard = (style: string, body: string) =>
  `<div style="position:absolute;left:40px;top:60px;width:320px;height:160px;padding:20px;background:var(--panel);display:flex;gap:16px;line-height:32px;${style}">
    <img data-icon="tabler:database" width="40" height="40" alt="">${body}</div>`;

test("アイコンと本文は行数で切り替えず、カードの指定で中央か先頭行に揃える", async () => {
  for (const rows of [1, 2, 3]) {
    for (const start of [false, true]) {
      const d = await html(iconCard(start ? "align-items:flex-start" : "", "<p>" + Array(rows).fill("本文").join("<br>") + "</p>"));
      const group = d.scene.pages[0]!.nodes[0];
      if (group?.kind !== "group") throw Error("グループがない");
      const [, icon, text] = group.children;
      if (icon?.kind !== "icon" || text?.kind !== "text") throw Error("アイコンか本文がない");
      const frame = shapeTextFrame(text.shapeType, text.rect);
      const mid = start ? 100 : 140;
      expect(icon.rect.y + icon.rect.h / 2).toBeCloseTo(mid * 0.75);
      expect(frame.y + (start ? 16 : 16 * rows) * 0.75).toBeCloseTo(mid * 0.75);
      expect(frame.x).toBeCloseTo((60 + 40 + 16) * 0.75);
      expect(frame.w).toBeCloseTo(224 * 0.75);
      expect(d.htmlPages![0]!.root.children[0]).toMatchObject({ style: { display: "flex" }, children: [
        { style: { "margin-top": start ? "0px" : "40px" } },
        { style: { "margin-left": "16px", "margin-top": (start ? 4 : 60 - 16 * rows) + "px" } },
      ] });
    }
  }
});

test("見出しの行高でアイコンを揃え、Google でも本文と一緒にグループにする", async () => {
  const d = await html(iconCard("align-items:flex-start", '<div><h2 style="line-height:48px">見出し</h2><p>説明</p></div>'));
  const group = d.scene.pages[0]!.nodes[0];
  if (group?.kind !== "group") throw Error("グループがない");
  expect(group.children[1]).toMatchObject({ kind: "icon", rect: { y: 63 } });
  const { loaded } = await encodeWithFonts(d, fontsCacheDir());
  expect(loaded.requests.find(r => r.groupObjects)?.groupObjects.childrenObjectIds).toEqual(
    group.children.map(c => loaded.deck.encoded.idMap.get(c.id)),
  );
  await expect(html(iconCard("align-items:end", "<p>本文</p>"))).rejects.toThrow(/align-items/);
  await expect(html(iconCard("gap:-2px", "<p>本文</p>"))).rejects.toThrow(/gap/);
  await expect(html(iconCard("", '<p style="align-content:center">本文</p>'))).rejects.toThrow(/align-items/);
  await expect(html(iconCard("", "<p>本文</p><p>説明</p>"))).rejects.toThrow(/display:flex/);
});

test("アイコンの幅と間隔を引いて折り返し、移動後の本文だけを重なり検査に使う", async () => {
  const card = iconCard("align-items:center", "<p>あいうえおかきくけこ</p>");
  const label = (top: number) => `<p style="position:absolute;left:116px;top:${top}px;width:90px;height:26px;font-size:16px">注記</p>`;
  const d = await html(card + label(80));
  expect(d.htmlPages![0]!.root.children[0]).toMatchObject({ children: [{}, { style: { "margin-top": "28px" } }] });
  expect(d.scene.diagnostics.map(d => d.rule)).not.toContain("html/text-overlap");
  expect((await html(card + label(144))).scene.diagnostics.map(d => d.rule)).toContain("html/text-overlap");
});

test("アイコンカードは明暗どちらも本文色を継承し、明示した色だけを上書きする", async () => {
  const card = iconCard("", "<p>本文</p>");
  for (const [style, hex] of [["", "303F47"], ["dark", "FFFFFF"]] as const) {
    const source = page(card).replace("<section", `<section class="${style}"`);
    const d = await prepareInput("/deck.html", { ...options, files: { "/deck.html": source } });
    const group = d.scene.pages[0]!.nodes[0];
    if (group?.kind !== "group") throw Error("グループがない");
    const [, icon, text] = group.children;
    if (icon?.kind !== "icon" || text?.kind !== "text") throw Error("アイコンか本文がない");
    expect(icon.color).toEqual(text.paragraphs[0]!.runs[0]!.color);
    expect(icon.color.hex).toBe(hex);
  }
  const d = await html(card.replace("<img", '<img style="color:var(--accent)"'));
  expect(d.htmlPages![0]!.root.children[0]).toMatchObject({ children: [{ icon: { color: "FF3621" } }, {}] });
});

test("アイコンだけを先頭行に寄せても3〜4行の本文は中央から動かない", async () => {
  for (const rows of [3, 4]) {
    const card = iconCard("height:200px", "<p>" + Array(rows).fill("本文").join("<br>") + "</p>");
    const normal = await html(card);
    const d = await html(card.replace("<img", '<img style="align-self:flex-start"'));
    const before = normal.scene.pages[0]!.nodes[0], after = d.scene.pages[0]!.nodes[0];
    if (before?.kind !== "group" || after?.kind !== "group") throw Error("グループがない");
    const [, icon, text] = after.children;
    if (icon?.kind !== "icon" || text?.kind !== "text") throw Error("アイコンか本文がない");
    expect(before.children[2]).toMatchObject({ kind: "text", rect: text.rect });
    const frame = shapeTextFrame(text.shapeType, text.rect);
    expect(frame.y + frame.h / 2).toBeCloseTo(160 * 0.75);
    expect(icon.rect.y + icon.rect.h / 2).toBeCloseTo(frame.y + 16 * 0.75);
    const top = 80 - rows * 16;
    expect(d.htmlPages![0]!.root.children[0]).toMatchObject({ children: [
      { style: { "margin-top": top - 4 + "px" } }, { style: { "margin-top": top + "px" } },
    ] });
  }
});

test("上揃えのカードでアイコンだけ本文の中央に戻せる。本文や単独の画像への指定は拒む", async () => {
  const card = iconCard("align-items:flex-start", "<p>上<br>下</p>");
  const d = await html(card.replace("<img", '<img style="align-self:center"'));
  expect(d.htmlPages![0]!.root.children[0]).toMatchObject({ children: [
    { style: { "margin-top": "16px" } }, { style: { "margin-top": "4px" } },
  ] });
  await expect(html(card.replace("<img", '<img style="align-self:end"'))).rejects.toThrow(/align-self/);
  await expect(html(card.replace("<p>", '<p style="align-self:center">'))).rejects.toThrow(/align-self/);
  await expect(html('<img style="align-self:center" data-icon="tabler:database" width="40" height="40">')).rejects.toThrow(/align-self/);
});

test("先頭行に合わせたアイコンの高さが本文量で変わっても行の不揃いに数えない", async () => {
  const cards = [1, 1, 3].map((rows, i) =>
    iconCard(`left:${40 + i * 360}px`, "<p>" + Array(rows).fill("本文").join("<br>") + "</p>")
      .replace("<img", '<img style="align-self:flex-start"'));
  expect((await html(cards.join(""))).scene.diagnostics.map(d => d.rule)).not.toContain("html/row-icon");
});

test("標準カードの32pxの隙間は縦横どちらも直線で結ぶ", async () => {
  for (const ids of ["a b", "b a"]) {
    const arrow = `<div data-arrow="${ids}"></div>`;
    const across = await html(arrow + '<div id="a" class="card">左</div><div id="b" class="card right">右</div>');
    expect(across.htmlPages![0]!.root.children[2]).toMatchObject({ tag: "img", style: { width: "28px", height: "12px" } });
    const down = await html(arrow + panel("a", 100) + panel("b", 100, 212));
    expect(down.htmlPages![0]!.root.children[2]).toMatchObject({ tag: "img", style: { width: "12px", height: "28px" } });
  }
});

test("端に近い箱の迂回路をスライド内に収める", async () => {
  for (const [dx, dy, x, y] of [[200, 0, 100, 10], [200, 0, 100, 630], [0, 140, 10, 100], [0, 140, 1110, 100]] as const) {
    const d = await html('<div data-arrow="a b"></div>' + panel("a", x, y) + panel("wall", x + dx, y + dy) + panel("b", x + 2 * dx, y + 2 * dy));
    expect(d.scene.diagnostics).toHaveLength(0);
  }
});

test("グラデーションの背景も本文とまとめ、矢印の接続と出典の検査に使う", async () => {
  const d = await html(panel("a", 100, 600, 70, "本文").replace("var(--panel)", "linear-gradient(red,blue)") +
    panel("b", 500, 600, 40) + '<div data-arrow="a b"></div><p class="src">Source</p>');
  expect(d.scene.pages[0]!.nodes[0]).toMatchObject({ kind: "group", children: [{ kind: "image" }, { kind: "text" }] });
  expect(d.scene.diagnostics.map(d => d.rule)).toContain("html/source-overlap");
});

test("塗りのある見出しとカードを分けて高さと接続先を判定する", async () => {
  const header = (width: number) => `<div style="width:${width}px;height:60px;background:var(--panel)"></div>`;
  const a = panel("a", 100, 100, 80, header(160));
  const b = panel("b", 292, 100, 80, header(144));
  const d = await html('<div data-arrow="a b"></div>' + a + b);
  expect(d.htmlPages![0]!.root.children[2]).toMatchObject({ tag: "img", style: { width: "28px", height: "12px" } });
  expect(d.scene.diagnostics.map(d => d.rule)).toEqual([]);
  const svg = '<svg style="position:absolute;left:260px;top:100px;width:32px;height:80px"><line x1="8" y1="40" x2="24" y2="40" stroke="red"/></svg>';
  expect((await html(a + b + svg)).scene.diagnostics.map(d => d.rule)).toEqual(["html/raster"]);
  const row = await html(a + panel("b", 292, 100, 100, header(160)) + panel("c", 484, 100, 100, header(160)));
  expect(row.scene.diagnostics.map(d => d.rule)).toEqual(["html/row-height"]);
});

test("共通の親の中でも小数の中心を揃え、直線でつなぐ", async () => {
  const arrow = '<div data-arrow="a b"></div>';
  const nested = await html(arrow + '<div style="position:absolute;left:80px;top:80px;width:200px;height:232px;padding:20px;background:var(--panel)">' +
    '<div id="a" style="height:80px;background:var(--accent)"></div><div id="b" style="margin-top:32px;height:80px;background:var(--accent)"></div></div>');
  expect(nested.htmlPages![0]!.root.children[1]).toMatchObject({ tag: "img", style: { width: "12px", height: "28px" } });
  expect(nested.scene.diagnostics).toHaveLength(0);
  const decimal = await html(arrow + panel("a", 100, 100.1) + panel("b", 292, 100.4, 79.4));
  expect(decimal.htmlPages![0]!.root.children[2]).toMatchObject({ tag: "img", style: { width: "28px", height: "12px" } });
  expect(decimal.scene.diagnostics).toHaveLength(0);
});

test("同じ本文量で一つだけ先頭行に寄ったアイコンを指摘する", async () => {
  const cards = [0, 1, 2].map(i => {
    const card = iconCard(`left:${40 + i * 360}px`, "<p>一<br>二<br>三</p>");
    return i ? card : card.replace("<img", '<img style="align-self:flex-start"');
  });
  expect((await html(cards.join(""))).scene.diagnostics.map(d => d.rule)).toEqual(["html/row-icon"]);
});

test("行数が異なるときも多数派の揃え方で一つだけずれたアイコンを検出する", async () => {
  for (const first of [true, false]) {
    const cards = [1, 3, 3].map((rows, i) => {
      const card = iconCard(`left:${40 + i * 360}px`, "<p>" + Array(rows).fill("本文").join("<br>") + "</p>");
      return (i < 2) === first ? card.replace("<img", '<img style="align-self:flex-start"') : card;
    });
    expect((await html(cards.join(""))).scene.diagnostics.map(d => d.rule)).toEqual(["html/row-icon"]);
  }
});

test("途中に点がある SVG 直線も両端の箱の中央と比べる", async () => {
  for (const line of ['<path d="M8 50 H112 H232"/>', '<polyline points="8,50 112,50 232,50"/>']) {
    const svg = `<svg style="position:absolute;left:260px;top:100px;width:240px;height:80px" stroke="red">${line}</svg>`;
    expect((await html(panel("a", 100) + panel("b", 500) + svg)).scene.diagnostics.map(d => d.rule)).toContain("html/arrow-mid");
  }
});

test("上端で止まった先頭行アイコンを外れ値にせず、中央指定のずれは検出する", async () => {
  const cards = [1, 1, 4].map((rows, i) =>
    iconCard(`left:${40 + i * 360}px;height:152px;line-height:28px`, "<p>" + Array(rows).fill("本文").join("<br>") + "</p>")
      .replaceAll('"40"', '"48"').replace("<img", '<img style="align-self:flex-start"'));
  expect((await html(cards.join(""))).scene.diagnostics).toHaveLength(0);
  cards[2] = cards[2]!.replace("flex-start", "center");
  expect((await html(cards.join(""))).scene.diagnostics.map(d => d.rule)).toEqual(["html/row-icon"]);
});

test("SVG の既定の縦横比を明記しても中央ずれと接近を検査する", async () => {
  for (const ratio of ["xMidYMid", "xMidYMid meet"]) {
    const svg = `<svg style="position:absolute;left:260px;top:100px;width:240px;height:80px" viewBox="0 0 240 80" preserveAspectRatio="${ratio}"><path d="M8 50 H232" stroke="red"/></svg>`;
    const d = await html(panel("a", 100) + panel("b", 500) + panel("wall", 300, 154) + svg);
    expect(d.scene.diagnostics.map(d => d.rule)).toEqual(expect.arrayContaining(["html/arrow-mid", "html/arrow-clearance"]));
  }
});

test("インラインや表の中でも data-arrow の置き場所を検証する", async () => {
  for (const body of ['<p class="lead">Label<span data-arrow="a b"></span></p>', '<table><tr><td data-arrow="a b">セル</td></tr></table>', '<div data-arrow="a b">本文</div>'])
    await expect(html(body)).rejects.toThrow(/empty <div data-arrow=.*directly inside the slide/);
});

test("同じ行数でもカードの余白や本文位置でアイコンがずれたら指摘する", async () => {
  for (const style of ["padding-top:60px", "align-items:flex-start"]) {
    const cards = [0, 1, 2].map(i => iconCard(`left:${40 + i * 360}px;${i ? "" : style}`, "<p>本文</p>"));
    expect((await html(cards.join(""))).scene.diagnostics.map(d => d.rule)).toEqual(["html/row-icon"]);
  }
});

test("中心のずれた箱は重なる区間の直線より中央を結ぶ折れ線を優先する", async () => {
  for (const [x, y] of [[500, 170], [220, 400]] as const) {
    const d = await html(panel("a", 100) + panel("b", x, y) + '<div data-arrow="a b"></div>');
    expect(d.scene.diagnostics).toHaveLength(0);
  }
});

test("手描きの折れ線では両端を囲む親を除き、途中の障害物は検査する", async () => {
  const boxes = '<div style="position:absolute;left:100px;top:100px;width:300px;height:320px;padding:20px;background:var(--panel)">' +
    '<div style="width:120px;height:80px;background:var(--accent)"></div><div style="width:120px;margin-top:120px;height:80px;background:var(--accent)"></div></div>';
  const svg = '<svg style="position:absolute;left:240px;top:100px;width:100px;height:320px"><path d="M8 60 H60 V260 H8" stroke="red" fill="none"/></svg>';
  expect((await html(boxes + svg)).scene.diagnostics.map(d => d.rule)).toEqual(["html/raster"]);
  expect((await html(boxes + svg + panel("wall", 280, 220))).scene.diagnostics.map(d => d.rule)).toContain("html/arrow-clearance");
});

test("解決済みの SVG 座標で px や変数を含む直線を検査する", async () => {
  for (const axis of ["50px", "var(--axis)"]) {
    const svg = `<svg style="position:absolute;left:260px;top:100px;width:240px;height:80px;--axis:50"><line x1="8px" y1="${axis}" x2="232px" y2="${axis}" stroke="red"/></svg>`;
    expect((await html(panel("a", 100) + panel("b", 500) + svg)).scene.diagnostics.map(d => d.rule)).toContain("html/arrow-mid");
  }
});

test("余白を狭めれば中央を結べる場合は端に寄せず、小さい箱でも矢尻をページ内に収める", async () => {
  const arrow = '<div data-arrow="a b"></div>';
  const tight = await html(arrow + panel("a", 0, 0) + panel("b", 500, 0) + panel("c", 0, 96) +
    panel("wall", 190, 32, 16).replace("width:160px", "width:110px"));
  expect(tight.scene.diagnostics.map(d => d.rule)).not.toContain("html/arrow-mid");
  for (const y of [0, 716]) {
    const edge = await html(arrow + panel("a", 100, y, 4) + panel("b", 500, y, 4));
    expect(edge.scene.diagnostics.map(d => d.rule)).not.toContain("html/off-page");
  }
});

test("上揃えの本文に対してアイコンだけ中央揃えにしても行数で警告しない", async () => {
  const cards = [1, 1, 3].map((rows, i) =>
    iconCard(`left:${40 + i * 360}px;align-items:flex-start`, "<p>" + Array(rows).fill("本文").join("<br>") + "</p>")
      .replace("<img", '<img style="align-self:center"'));
  expect((await html(cards.join(""))).scene.diagnostics).toHaveLength(0);
});

test("パーセント座標の線も SVG の幅と高さに合わせて検査する", async () => {
  const svg = '<svg style="position:absolute;left:260px;top:100px;width:240px;height:80px" viewBox="0 0 120 40"><line x1="5%" y1="60%" x2="95%" y2="60%" stroke="red"/></svg>';
  const d = await html(panel("a", 100) + panel("b", 500) + panel("wall", 300, 153) + svg);
  expect(d.scene.diagnostics.map(d => d.rule)).toEqual(expect.arrayContaining(["html/arrow-mid", "html/arrow-clearance"]));
});

test("SVG の負数の前に空白がなくても指数の符号と区別して直線を検査する", async () => {
  for (const path of ["M8-30H232", "M8-3e1L2.32e+2-30"]) {
    const svg = `<svg style="position:absolute;left:260px;top:100px;width:240px;height:80px" viewBox="0 -80 240 80"><path d="${path}" stroke="red"/></svg>`;
    const d = await html(panel("a", 100) + panel("b", 500) + panel("wall", 300, 154) + svg);
    expect(d.scene.diagnostics.map(d => d.rule)).toEqual(expect.arrayContaining(["html/arrow-mid", "html/arrow-clearance"]));
  }
});

test("矢尻を別のサブパスにしても軸線の中央ずれと接近を検査する", async () => {
  for (const path of ["M8 50 H232 m-10 -5 l10 5 -10 5 z", "M8 50 H232 M222 45 L232 50 L222 55", "M222 45 L232 50 L222 55 Z M8 50 H232"]) {
    const svg = `<svg style="position:absolute;left:260px;top:100px;width:240px;height:80px"><path d="${path}" stroke="red"/></svg>`;
    const d = await html(panel("a", 100) + panel("b", 500) + panel("wall", 300, 154) + svg);
    expect(d.scene.diagnostics.map(d => d.rule)).toEqual(expect.arrayContaining(["html/arrow-mid", "html/arrow-clearance"]));
  }
});

test("出典行の内側の塗りは除き、外から出典にかかる箱だけ指摘する", async () => {
  const src = '<div class="src"><p style="background:var(--panel)">Source</p></div>';
  const d = await html(src + panel("external", 100, 620, 50));
  expect(d.scene.diagnostics.filter(d => d.rule === "html/source-overlap")).toHaveLength(1);
  expect((await html(src)).scene.diagnostics.map(d => d.rule)).not.toContain("html/source-overlap");
});

test("SVG の表示範囲を横切る線は見える両端で判定し、範囲外や再入時に線を補わない", async () => {
  const boxes = panel("a", 100) + panel("b", 500);
  const rules = async (line: string) => {
    const svg = `<svg style="position:absolute;left:268px;top:100px;width:224px;height:80px" fill="none" stroke="red">${line}</svg>`;
    return (await html(boxes + svg)).scene.diagnostics.map(d => d.rule).filter(r => r.startsWith("html/arrow"));
  };
  expect(await rules('<line x1="-20" x2="244" y1="50" y2="50"/>')).toEqual(["html/arrow-mid"]);
  expect(await rules('<path d="M-20 -10 H244 M-20 40 H0"/>')).toEqual([]);
  expect(await rules('<polyline points="-20,40 244,40 244,50 -20,50"/>')).toEqual(["html/arrow-mid"]);
});

test("別の表示領域を持つ入れ子の SVG は外側の座標で検査せず、同じ領域の線は残す", async () => {
  const boxes = panel("a", 100) + panel("b", 500);
  const line = '<line x1="8" y1="50" x2="232" y2="50" stroke="red"/>';
  const svg = `<svg style="position:absolute;left:260px;top:100px;width:240px;height:80px"><svg y="-10" width="240" height="80">${line}</svg><g>${line}</g></svg>`;
  const d = await html(boxes + svg);
  expect(d.scene.diagnostics.filter(d => d.rule === "html/arrow-mid")).toHaveLength(1);
});

test("箱の手前の短い区間に細い障害物があれば別の辺から接続する", async () => {
  const boxes = panel("a", 700, 0) + panel("b", 1110, 0) + panel("c", 1110, 120) +
    panel("divider", 1100, 15, 50).replace("width:160px", "width:2px");
  for (const ids of ["a b", "b a"]) {
    const d = await html(boxes + `<div data-arrow="${ids}"></div>`);
    expect(d.scene.diagnostics.map(d => d.rule)).not.toContain("html/arrow-clearance");
  }
});

test("見えない SVG の補助線は除き、親の線色を継承した線だけを検査する", async () => {
  const line = '<line x1="8" y1="50" x2="232" y2="50"/>';
  const svg = `<svg style="position:absolute;left:260px;top:100px;width:240px;height:80px">${line}
    <g stroke="red"><g opacity="0">${line}</g><g stroke-opacity="0%">${line}</g>
    <g stroke="hsla(0,100%,50%,0)">${line}</g>
    <g stroke-opacity="0">${line.replace("<line", '<line stroke-opacity="inherit"')}</g>
    <g stroke-width="0">${line}</g><g stroke="rgba(0,0,0,0)">${line}</g><g stroke="none">${line}</g>${line}</g></svg>`;
  const d = await html(panel("a", 100) + panel("b", 500) + svg);
  expect(d.scene.diagnostics.filter(d => d.rule === "html/arrow-mid")).toHaveLength(1);
});

test("SVG の点列の負号と単位変換の端数で水平・垂直の判定を変えない", async () => {
  const boxes = panel("a", 100, 0) + panel("b", 500, 0) + panel("wall", 300, 25);
  for (const line of ['<polyline points="8-30 232-30"/>', '<line x1="8" x2="232" y1="29%" y2="29px"/>']) {
    const view = line.startsWith("<polyline") ? 'viewBox="0 -80 240 100"' : "";
    const svg = `<svg style="position:absolute;left:260px;top:0;width:240px;height:100px" ${view} stroke="red">${line}</svg>`;
    expect((await html(boxes + svg)).scene.diagnostics.map(d => d.rule)).toEqual(expect.arrayContaining(["html/arrow-mid", "html/arrow-clearance"]));
  }
  const diagonal = '<svg style="position:absolute;left:260px;top:0;width:240px;height:100px"><line x1="8" x2="232" y1="29%" y2="30px" stroke="red"/></svg>';
  expect((await html(boxes + diagonal)).scene.diagnostics.some(d => d.rule.startsWith("html/arrow"))).toBe(false);
});

test("手描き矢印はバッジの描画順にかかわらず最も近い箱の辺を選ぶ", async () => {
  const card = panel("a", 100), badge = panel("badge", 210, 110, 40).replace("width:160px", "width:40px");
  const svg = '<svg style="position:absolute;left:260px;top:100px;width:240px;height:80px"><line x1="8" y1="40" x2="232" y2="40" stroke="red"/></svg>';
  for (const left of [card + badge, badge + card]) {
    const d = await html(left + panel("b", 500) + svg);
    expect(d.scene.diagnostics.map(d => d.rule)).not.toContain("html/arrow-mid");
  }
});

test("手描き矢印の接続距離・中心ずれ・余白の境界で単位による誤差を許容する", async () => {
  for (const [end, axis] of [["57%", "29%"], ["684px", "29px"]]) {
    const svg = `<svg style="position:absolute;left:0;top:0;width:1200px;height:100px"><line x1="268" y1="${axis}" x2="${end}" y2="${axis}" stroke="red"/></svg>`;
    for (const center of [31, 39]) {
      const d = await html(panel("a", 100, 0, 2 * center) + panel("b", 716, 0, 2 * center) + panel("wall", 350, 3, 20) + svg);
      expect(d.scene.diagnostics.map(d => d.rule).filter(r => r.startsWith("html/arrow"))).toEqual(center === 31 ? [] : ["html/arrow-mid"]);
    }
  }
});

test("32px の隙間で両端の中心から 2px 以内なら共通の軸を直線で結ぶ", async () => {
  for (const ids of ["a b", "b a"]) {
    const arrow = `<div data-arrow="${ids}"></div>`;
    const across = await html(panel("a", 100) + panel("b", 292, 100, 82) + arrow);
    expect(across.htmlPages![0]!.root.children[2]).toMatchObject({ style: { top: "134.5px", width: "28px", height: "12px" } });
    expect(across.scene.diagnostics).toHaveLength(0);
    const down = await html(panel("a", 100) + panel("b", 104, 212) + arrow);
    expect(down.htmlPages![0]!.root.children[2]).toMatchObject({ style: { left: "176px", width: "12px", height: "28px" } });
    expect(down.scene.diagnostics).toHaveLength(0);
  }
  const arrow = '<div data-arrow="a b"></div>';
  const offset = await html(panel("a", 100) + panel("b", 292, 105) + arrow);
  expect(offset.htmlPages![0]!.root.children[2]).not.toMatchObject({ style: { height: "12px" } });
  const blocked = await html(panel("a", 100) + panel("b", 600, 100, 82) + panel("wall", 350) + arrow);
  expect(blocked.htmlPages![0]!.root.children[3]).not.toMatchObject({ style: { height: "12px" } });
  expect(blocked.scene.diagnostics).toHaveLength(0);
});

test("細い箱の辺を外れる直線は避け、両方の辺に収まる軸があれば使う", async () => {
  for (const ids of ["a b", "b a"]) {
    const arrow = `<div data-arrow="${ids}"></div>`;
    const thin = panel("a", 100, 139, 2);
    const across = await html(thin + panel("b", 500, 104) + arrow);
    expect(across.htmlPages![0]!.root.children[2]).not.toMatchObject({ style: { height: "12px" } });
    const down = await html(panel("a", 139).replace("width:160px", "width:2px") + panel("b", 64, 400) + arrow);
    expect(down.htmlPages![0]!.root.children[2]).not.toMatchObject({ style: { width: "12px" } });
    const fits = await html(thin + panel("b", 292, 103) + arrow);
    expect(fits.htmlPages![0]!.root.children[2]).toMatchObject({ style: { top: "135px", height: "12px" } });
    for (const d of [across, down, fits]) expect(d.scene.diagnostics).toHaveLength(0);
  }
});
