// 出荷前レビューの回帰テスト。Google は呼ばない。
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as api from "../src/index.ts";
import * as core from "@kumu/core";
import { GoogleClient, guard } from "@kumu/google";
import { imagePptx } from "@kumu/google/image-urls";
import { svgToPng } from "@kumu/render/raster";
import { serializedRebuild } from "../src/rebuild.ts";

test("パッケージの root export からライブラリを読み込める", () => {
  expect(typeof api.compileDeck).toBe("function");
  expect(typeof api.createRenderer).toBe("function");
  expect(typeof api.htmlSlides).toBe("function");
  // Node 向けの入口は組む・描く・HTML・書き出しだけ。Google の操作と点検は CLI だけ
  for (const name of ["loadDeck", "build", "lint", "createDeck", "compare", "breakLines"]) expect(name in api).toBe(false);
  expect(core.roundHalfEven(2.5)).toBe(2);
});

test("画像を運ぶ PPTX は PATH に Node/npm がなくても作れる（PNG・SVG）", async () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-carrier-"));
  const path = process.env.PATH;
  try {
    const png = join(d, "a.png"), svg = join(d, "b.svg");
    writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUZkAAAAASUVORK5CYII=", "base64"));
    writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="6"><rect width="12" height="6" fill="red"/></svg>');
    process.env.PATH = d;
    const pptx = await imagePptx([png, svg], { rasterizeSvg: svgToPng });
    expect(Buffer.from(pptx.slice(0, 2)).toString()).toBe("PK");
    process.env.PATH = path;
    const f = join(d, "images.pptx");
    writeFileSync(f, pptx);
    const names = execFileSync("unzip", ["-Z1", f], { encoding: "utf8" });
    expect(names).toContain("ppt/slides/slide1.xml");
    expect(names).toContain("ppt/slides/slide2.xml");
    expect(names.match(/ppt\/media\/[^\n]+\.png/g)?.length).toBe(2);
  } finally {
    if (path === undefined) delete process.env.PATH; else process.env.PATH = path;
    rmSync(d, { recursive: true, force: true });
  }
});

test("REST の quota project は明示設定、環境変数、ADC の順で選ぶ", async () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-quota-"));
  const env = { ...process.env };
  try {
    const f = join(d, "adc.json");
    writeFileSync(f, JSON.stringify({ quota_project_id: "adc-project" }));
    process.env.GOOGLE_APPLICATION_CREDENTIALS = f;
    delete process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
    let got: string | undefined;
    const client = new GoogleClient({
      token: "test",
      fetch: async (_, init) => { got = (init.headers as Record<string, string>)["x-goog-user-project"]; return new Response("{}"); },
    });
    await client.request("GET", "https://slides.googleapis.com/test");
    expect(got).toBe("adc-project");
    process.env.GOOGLE_CLOUD_QUOTA_PROJECT = "env-project";
    await client.request("GET", "https://slides.googleapis.com/test");
    expect(got).toBe("env-project");
    client.quotaProject = "explicit-project";
    await client.request("GET", "https://slides.googleapis.com/test");
    expect(got).toBe("explicit-project");
    client.quotaProject = undefined;
    delete process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
    writeFileSync(f, "{}");
    await client.request("GET", "https://slides.googleapis.com/test");
    expect(got).toBeUndefined();
  } finally {
    process.env = env;
    rmSync(d, { recursive: true, force: true });
  }
});

test("再描画は直列に回り、実行中の変更を最新の 1 回にまとめる", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let source = "old", shown = "", active = 0, peak = 0;
  const seen: string[] = [];
  const rebuild = serializedRebuild(async () => {
    active++; peak = Math.max(peak, active);
    const value = source; seen.push(value);
    if (value === "old") await gate;
    shown = value; active--;
  });
  const first = rebuild();
  source = "middle"; const middle = rebuild();
  source = "latest"; const last = rebuild();
  release();
  await Promise.all([first, middle, last]);
  expect(peak).toBe(1);
  expect(seen).toEqual(["old", "latest"]);
  expect(shown).toBe("latest");
  source = "next"; await rebuild(); expect(shown).toBe("next");
});

test("描き直しが失敗しても、次の変更でやり直せる", async () => {
  let fail = true;
  const rebuild = serializedRebuild(async () => { if (fail) throw new Error("test"); });
  await expect(rebuild()).rejects.toThrow("test");
  fail = false;
  await rebuild();
});

test("guard は 101 件目以降の未解決コメントも止め、ignoredCommentIds で除外でき、途中の取得失敗を無視しない", async () => {
  let calls = 0, failSecond = false;
  const client = new GoogleClient({
    token: "test",
    err: () => {},
    sleep: async () => {},
    fetch: async (url) => {
      if (!url.includes("/comments?")) return new Response(JSON.stringify({ appProperties: { revision: "r1" } }));
      calls++;
      expect(url).toContain("fields=nextPageToken,");
      if (url.includes("pageToken=")) {
        expect(url).toContain("pageToken=next%2Bpage");
        if (failSecond) throw new Error("page failed");
        return new Response(JSON.stringify({ comments: [{ id: "open", content: "確認する", resolved: false }] }));
      }
      return new Response(JSON.stringify({ comments: Array.from({ length: 100 }, (_, i) => ({ id: String(i), resolved: true })), nextPageToken: "next+page" }));
    },
  });
  await expect(guard("deck", "r1", "revision", "原稿", { client })).rejects.toThrow("unresolved comments: 1");
  expect(calls).toBe(2);
  expect(await guard("deck", "r1", "revision", "原稿", { stop: false, client })).toEqual(["unresolved comments: 1"]);
  expect(await guard("deck", "r1", "revision", "原稿", { ignoredCommentIds: new Set(["open"]), client })).toBeNull();
  failSecond = true;
  // request が取り直しても、取れないページを読み飛ばさない。
  await expect(guard("deck", "r1", "revision", "原稿", { client })).rejects.toThrow("page failed");
});


test("viewer は未登録・読み込み失敗・太さ不足の書体を欠落として返す", async () => {
  const { missingFonts } = await import("@kumu/viewer");
  const required = ["Absent:400", "Broken:400", "Regular:700", "Variable:700", "Quoted:400"];
  const faces = [
    { family: "Broken", weight: "normal", status: "error" },
    { family: "Regular", weight: "400", status: "loaded" },
    { family: "Variable", weight: "100 900", status: "loaded" },
    { family: '"Quoted"', weight: "normal", status: "loaded" },
  ] as const;
  // 実際の FontFaceSet と同じく、未登録の family でも check は true を返す。
  expect(missingFonts(required, faces, () => true)).toEqual(required.slice(0, 3));
  expect(missingFonts(["Variable:700"], faces, () => false)).toEqual(["Variable:700"]);
});

test("pageFontNeeds は SceneDeck のテキスト・表の書体・太さごとに描く字を集め、改行とノートの字は入れない", async () => {
  const { pageFontNeeds } = await import("@kumu/render/page-fonts");
  const { SCENE_FORMAT } = await import("@kumu/core/scene");
  const c = { hex: "303F47" };
  const need = pageFontNeeds({
    format: SCENE_FORMAT, title: "t", pageSize: { w: 960, h: 540 }, themeName: "navy", font: "Noto Sans JP", mono: "Noto Sans Mono", cornerRadius: 7.2, copyright: "", composer: "default", textLayout: "estimated", diagnostics: [],
    pages: [{
      id: "p1", pageLayout: "page", notes: "ノート", footer: false,
      nodes: [{
        kind: "text", id: "p1_1", rect: { x: 0, y: 0, w: 200, h: 50 }, valign: "TOP", lines: undefined,
        paragraphs: [{ align: "START", lineSpacing: 100, runs: [{ text: "あい\n", fontFamily: "Noto Sans JP", fontSize: 11, color: c }, { text: "A\vB", fontFamily: "Roboto", fontSize: 11, bold: true, color: c }, { text: "12", fontFamily: "Roboto", fontSize: 11, bold: true, color: c }] }],
      }],
    }],
  });
  expect(Object.fromEntries([...need].map(([k, v]) => [k, [...v].sort().join("")]))).toEqual({ "Noto Sans JP:400": "あい", "Roboto:700": "12AB" });
});

test("全行を強調したコードとコマンドだけの端末も、行を決める太さの書体をそろえる", async () => {
  const { pageFontNeeds } = await import("@kumu/render/page-fonts");
  for (const body of [[{ type: "code", code: "hello", highlightLines: [1] }], [{ type: "code", title: "Terminal", code: "$ echo hello" }]]) {
    const c = await api.compileDeck({ apiVersion: "slides/v1", kind: "page", title: "Code", body }, { copyright: "", logWarnings: false });
    expect(c.scene).not.toBeNull();
    const need = pageFontNeeds(c.scene!);
    expect(need.has("Cascadia Mono:400")).toBe(true);
    expect(need.has("Cascadia Mono:700")).toBe(false);
  }
});

test("結合した表セルの中を罫線が横切らず、残りの区切りと外枠は描く", async () => {
  const { renderScenePageToSvg } = await import("@kumu/render/page-svg");
  for (const rows of [[["A", "B"], ["C", "D"]], [[{ text: "merged", colspan: 2 }], ["A", "B"]], [[{ text: "merged", rowspan: 2 }, "A"], ["B"]]]) {
    const c = await api.compileDeck({ apiVersion: "slides/v1", kind: "page", title: "Table", body: [{ type: "table", rows, borders: "grid" }] }, { copyright: "", logWarnings: false });
    expect(c.scene).not.toBeNull();
    const svg = renderScenePageToSvg(c.scene!, 0);
    expect([...svg.matchAll(/<line x1=/g)].length).toBe(typeof rows[0]![0] === "string" ? 12 : 11);
  }
});

test("1 ページを描く字幅測定は、ほかのページの数で増えない", async () => {
  const { renderScenePageToSvg } = await import("@kumu/render/page-svg");
  const c = await api.compileDeck({ apiVersion: "slides/v1", kind: "page", title: "Page", body: [{ type: "text", text: "Measured once" }] }, { copyright: "", logWarnings: false });
  expect(c.scene).not.toBeNull();
  const counts = [1, 10, 50].map((n) => {
    let calls = 0;
    const deck = { ...c.scene!, pages: Array.from({ length: n }, (_, i) => ({ ...c.scene!.pages[0]!, id: `p${i + 1}` })) };
    renderScenePageToSvg(deck, 0, { glyphs: { glyph: (_c, fam, w) => { calls++; return [fam, 0.5, w]; }, kern: () => 0, vertical: () => [1, 0.2] } });
    return calls;
  });
  expect(counts[0]).toBeGreaterThan(0);
  expect(counts).toEqual([counts[0], counts[0], counts[0]]);
});
