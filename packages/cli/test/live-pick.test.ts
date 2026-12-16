import { documentSource, frontmatter } from "@kumu/docs-core/frontmatter";
// kumu live をファイルなしで呼んだときの入力の選び方。
import { afterEach, expect, spyOn, test } from "bun:test";
import { Hono } from "hono";
import { execFileSync } from "node:child_process";
import * as home from "@kumu/core/home";
import { existsSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compileDeck } from "../src/index.ts";
import { main } from "../src/cli.ts";
import { pollLiveFeedback } from "../src/live-feedback.ts";
import { createInput } from "../src/create-input.ts";
import { metadata, saveMetadata } from "../src/live/server/metadata.ts";
import { ConflictError } from "../src/source-file.ts";
import { servePreview } from "../src/live/server/preview.ts";
import { listen } from "../src/live/server/listen.ts";
import { liveInputs, newInputs, pickInPage, type LiveCandidate, type PickData } from "../src/live/server/pick.ts";
import { CHROME, firstSession, japaneseHome, liveEvents, openChrome, startLive as start } from "./live-server.ts";

const dirs: string[] = [], error = console.error;
let liveHome: string | undefined;
afterEach(() => { liveHome = undefined; console.error = error; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function folder(files: Record<string, unknown>): string {
  const d = mkdtempSync(join(tmpdir(), "kumu-live-pick-"));
  dirs.push(d);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(d, name), typeof body === "string" ? body : name.endsWith(".md") ? documentSource(body as object, "# はじめに\n\n本文。") : JSON.stringify(body));
  return d;
}
const deck = { apiVersion: "slides/v1", kind: "deck", name: "見直し", pages: ["a.json", "b.json"] }, canvas = { apiVersion: "canvas/v1", kind: "canvas", name: "構成図", nodes: [{}] };
const doc = { apiVersion: "docs/v1", kind: "document", name: "20261204_x", title: "報告", subtitle: "12 月 4 日" };

test("deck・canvas・doc を名前順に、題と件数つきで数える（page・壊れた JSON は数えない）", () => {
  const d = folder({ "deck.json": deck, "canvas.json": canvas, "doc.md": doc, "p1.json": { apiVersion: "slides/v1", kind: "page" }, "bad.json": "{", "null.json": "null", "package.json": {} });
  expect(liveInputs(d)).toEqual([
    { file: "canvas.json", kind: "canvas", title: "構成図", nodeCount: 1 },
    { file: "deck.json", kind: "slides", title: "見直し", pageCount: 2 },
    { file: "doc.md", kind: "docs", title: "報告", subtitle: "12 月 4 日" },
  ]);
});

test("文書だけでも一覧に残す", () => {
  expect(liveInputs(folder({ "doc.md": doc }))).toMatchObject([{ kind: "docs" }]);
});

test("選択画面は同じデッキの全出現を数え、本文検索ではその最初のページを示す", () => {
  const dir = folder({
    "deck.json": { ...deck, pages: ["a.json", "part.json", "part.json"] },
    "part.json": { ...deck, pages: ["b.json", "b.json"] },
    "a.json": { apiVersion: "slides/v1", kind: "page", title: "表紙" },
    "b.json": { apiVersion: "slides/v1", kind: "page", title: "売上" },
  });
  expect(liveInputs(dir)).toMatchObject([{ file: "deck.json", pageCount: 5 }, { file: "part.json", pageCount: 2 }]);
  expect(liveInputs(dir, "売上")).toMatchObject([{ pageCount: 5, page: 2 }, { pageCount: 2, page: 1 }]);
});

test("live に文書を直接渡すと /docs のチャットを使え、外部 Agent の指示と案の適用は受け付けない", async () => {
  const dir = folder({ "doc.md": doc });
  const file = join(dir, "doc.md");
  await expect(main(["live", file, "--feedback"])).rejects.toThrow("--feedback supports slides and canvas");
  const { url, waitLines, stop } = await startLive(dir, file, "--claude");
  try {
    expect(url).toEndWith("/docs");
    expect(await waitLines(1)).toEqual([{ url }]);
    const session = await firstSession(url);
    expect(session).toMatchObject({ kind: "docs", error: "", title: doc.name });
    expect(session.pickerUrl).toBeUndefined();
    expect(session.mode).toBe("claude");
    for (const path of ["feedback", "apply"]) {
      expect((await fetch(new URL("/api/docs/" + path, url), { method: "POST" })).status).toBe(404);
    }
  } finally { await stop(); }
}, 30_000);

test("候補は殻の JSON に逃がして埋め込み、文書のカードも選べる", async () => {
  const server = await listen();
  try {
    pickInPage(server, () => [{ file: "a.json", kind: "slides", title: "</script><b>&", pageCount: 0 }, { file: "doc.md", kind: "docs", title: "報告", subtitle: "" }], "/tmp", false, async () => {});
    const html = await (await fetch(server.url)).text();
    expect(html).not.toContain("</script><b>");
    const data = JSON.parse(/id="kumu-boot">([^<]*)<\/script>/.exec(html)![1]!);
    expect(data.pick.candidates[1].incompatible).toBeUndefined();
    expect(data.pick.candidates[0].title).toBe("</script><b>&");
  } finally { await server.close(); }
});

test("外部 Agent と Claude の同時指定はファイルを選ぶ前に止まる", async () => {
  await expect(main(["live", "--feedback", "--claude"])).rejects.toThrow("--claude or --feedback");
});

test("ページで選ぶと選んだファイルを返し、よそのオリジンからは選べず、フォルダも開かせない", async () => {
  const said: string[] = [];
  console.error = (s: string) => said.push(s);
  const list: LiveCandidate[] = [{ file: "canvas.json", kind: "canvas", title: "", nodeCount: 0 }, { file: "deck.json", kind: "slides", title: "", pageCount: 0 }, { file: "doc.md", kind: "docs", title: "", subtitle: "" }];
  const server = await listen();
  try {
    let picked: LiveCandidate | undefined;
    pickInPage(server, () => list, "/tmp", false, async (c) => { picked = c; });
    const url = said[0]!.split(" ")[0]!;
    expect(url).toBe(server.url);
    expect(await (await fetch(url)).text()).toContain("deck.json");
    expect((await fetch(url, { headers: { host: "example.com" } })).status).toBe(403);
    const id = (await pickPage(url)).candidates[1]!.id;
    const post = (headers: Record<string, string>) => fetch(url + "pick", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams({ id }) });
    expect((await post({ origin: "https://example.com" })).status).toBe(403);
    expect((await post({ host: "example.com" })).status).toBe(403);
    expect((await fetch(url + "reveal", { method: "POST", headers: { origin: "https://example.com" } })).status).toBe(403);
    expect((await fetch(url + "pick", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "id=../doc.md" })).status).toBe(400);
    expect(await (await post({ origin: url.slice(0, -1) })).json()).toEqual({ path: "/slides/deck.json" });
    expect(picked).toMatchObject(list[1]!);
    expect((await fetch(url)).status).toBe(200);
  } finally { await server.close(); }
});

test("ファイルなしの live も使えないオプションは選択前に止まる", async () => {
  await expect(main(["live", "--out", "/tmp"])).rejects.toThrow("live does not accept --out");
});

const startLive = (dir: string, ...flags: string[]) => start(["live", ...flags, "--no-open"], { cwd: dir, home: liveHome ??= japaneseHome(folder({})) });

test("live は同じフォルダの選択画面を共有し、--port で同じポートも指定できる", async () => {
  const dir = folder({});
  const first = await startLive(dir);
  try {
    expect(first.stderr).toContain(`${first.url} (open or create a file)`);
    const second = await startLive(dir);
    try {
      expect(second.url).toBe(first.url);
      expect((await fetch(second.url)).ok).toBe(true);
    } finally { await second.stop(); }
  } finally { await first.stop(); }
  const fixed = await startLive(dir, "--port", new URL(first.url).port);
  try {
    expect(fixed.origin).toBe(first.origin);
    expect(fixed.url).not.toBe(first.url);
    expect((await fetch(first.url)).status).toBe(404);
  } finally { await fixed.stop(); }
});

const pickPage = async (url: string) => JSON.parse(/id="kumu-boot">([^<]*)<\/script>/.exec(await (await fetch(url)).text())![1]!).pick as PickData["pick"];
const pick = (url: string, id: string) => fetch(url + "pick", { method: "POST", body: new URLSearchParams({ id }) });

test("選んだスライドと Canvas の起動に失敗しても、同じ URL でエラーを表示して選び直せる", async () => {
  const dir = folder({ "deck.json": deck, "canvas.json": canvas });
  const { url, stop } = await startLive(dir, "--composer", "./missing.ts");
  try {
    const page = await pickPage(url);
    for (const candidate of page.candidates.slice(0, 2)) {
      const response = await pick(url, candidate.id);
      expect(response.ok).toBe(false);
      expect((await response.json()).error).toContain("missing.ts");
      expect((await pickPage(url)).candidates.length).toBe(5);
    }
  } finally { await stop(); }
}, 10_000);

test("Windows でシェルを介さず、macOS でアプリを起動せずフォルダを表示する", () => {
  const source = `
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    childProcess.spawn = (command, args, options) => {
      console.log(JSON.stringify({ command, args, options }));
      return { on() { return this; }, unref() {} };
    };
    syncBuiltinESMExports();
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    const { openInOs } = await import(${JSON.stringify(new URL("../src/live/server/listen.ts", import.meta.url).href)});
    openInOs("C:" + String.fromCharCode(92) + "work" + String.fromCharCode(92) + "R&D");
    openInOs("http://127.0.0.1:8080/");
    Object.defineProperty(process, "platform", { value: "darwin" });
    openInOs("/Applications/Example.app");
    openInOs("/Users/test/Documents");
    openInOs("http://127.0.0.1:8080/");
  `;
  const calls = execFileSync("node", ["--input-type=module", "--eval", source], { encoding: "utf8" }).trim().split("\n").map((line) => JSON.parse(line));
  expect(calls.map((call) => call.command)).toEqual(["explorer.exe", "explorer.exe", "open", "open", "open"]);
  expect(calls.map((call) => call.args)).toEqual([["C:\\work\\R&D"], ["http://127.0.0.1:8080/"],
    ["-R", "/Applications/Example.app"], ["-R", "/Users/test/Documents"], ["http://127.0.0.1:8080/"]]);
  expect(calls.every((call) => !call.options.shell)).toBe(true);
});

const validCanvas = { apiVersion: "canvas/v1", kind: "canvas", name: "正常な図", layout: "mindmap", nodes: [{ id: "a", type: "card", title: "表示できた" }], edges: [] };

test("ファイルシステムが同名と判定する原稿・本文の名前を使わない", () => {
  const dir = folder({ "Canvas.json": canvas, "Slides.html": "既存", "Doc.json": doc, "BODY.md": "本文" });
  for (const item of newInputs(dir)) {
    for (const name of [item.file, ...Object.values(item.create)]) expect(existsSync(join(dir, name))).toBe(false);
  }
});

test("新規スライドは単独の HTML で、既存ファイルを上書きせず本文から検索できる", () => {
  const dir = folder({ "slides.html": "既存", "index.html": "<title>Viewer</title>" });
  const input = newInputs(dir)[0]!;
  expect(input.file).toBe("slides-2.html");
  createInput(dir, input, true);
  expect(() => createInput(dir, input, true)).toThrow("Could not create slides-2.html");
  expect(liveInputs(dir)).toEqual([{ file: input.file, kind: "slides", title: "New presentation", pageCount: 1 }]);
  writeFileSync(join(dir, input.file), '<title>予算計画</title><section data-slide id="one">見出し</section><section data-slide id="two">予算<aside data-notes>発表者専用</aside></section>');
  expect(liveInputs(dir, "発表者専用")).toEqual([]);
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ ...deck, pages: [input.file] }));
  expect(liveInputs(dir, "計画").map(item => item.page)).toEqual([undefined, undefined]);
  expect(liveInputs(dir, "予算")).toMatchObject(["deck.json", input.file].map(file => ({ file, page: 2, pageCount: 2, snippet: "予算" })));
  expect(liveInputs(dir).map(m => m.file)).toEqual(["deck.json", input.file]);
});

test("別階層の HTML は一覧でも全ページを数え、検索は装飾をまたぎセルと段落を区切る", () => {
  const dir = folder({ "deck.json": { ...deck, pages: ["sub/slides.html"] } });
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "sub/slides.html"), '<section data-slide id="one"><p>表紙</p></section><section data-slide id="two"><table><tr><td>東<strong>京</strong></td><td>本社</td></tr></table><p>支店</p><p>営業</p></section>');
  expect(liveInputs(dir)).toMatchObject([{ file: "deck.json", pageCount: 2 }]);
  expect(liveInputs(dir, "東京本社")).toEqual([]);
  expect(liveInputs(dir, "支店営業")).toEqual([]);
  expect(liveInputs(dir, "東京 本社")).toMatchObject([{ file: "deck.json", page: 2 }, { file: join("sub", "slides.html"), page: 2 }]);
});

test("composer を指定した選択画面は HTML だけを作成・表示の前に止める", async () => {
  const dir = folder({ "a.html": '<section data-slide id="one">表紙</section>', "outer.json": { ...deck, pages: ["a.html"] }, "deck.json": deck });
  for (const flags of [["--composer", "sharp"], []]) {
    liveHome = japaneseHome(folder({}));
    if (!flags.length) writeFileSync(join(liveHome, "config.json"), JSON.stringify({ composer: "sharp" }));
    const { url, stop } = await startLive(dir, ...flags);
    try {
      const { candidates } = await pickPage(url);
      expect(candidates.find(c => c.file === "deck.json")!.incompatible).toBeUndefined();
      for (const file of ["slides.html", "a.html", "outer.json"]) {
        const item = candidates.find(c => c.file === file)!;
        expect(item.incompatible).toEqual([flags.length ? "--composer" : "config.json: composer"]);
        expect((await pick(url, item.id)).status).toBe(400);
      }
      expect(existsSync(join(dir, "slides.html"))).toBeFalse();
    } finally { await stop(); }
  }
}, 10000);

test("新規原稿の起動に失敗した場合も、作成済みのファイルをそのまま開き直せる", async () => {
  const dir = folder({}), server = await listen();
  let first = true;
  try {
    pickInPage(server, () => [...liveInputs(dir), ...newInputs(dir)], dir, false, async () => {
      if (first) { first = false; throw Error("初回の組み立てに失敗"); }
    });
    const id = (await pickPage(server.url)).candidates[0]!.id;
    const result = await (await pick(server.url, id)).json();
    expect(result.error).toContain("slides.html を作成しました");
    const current = result.pick.candidates[0];
    expect(current.file).toBe("slides.html");
    expect(current.create).toBeUndefined();
    expect((await (await pick(server.url, id)).json()).pick.candidates[0].id).toBe(current.id);
    expect(await (await pick(server.url, current.id)).json()).toEqual({ path: "/slides/slides.html" });
    expect(readdirSync(dir).sort()).toEqual(["slides.html"]);
  } finally { await server.close(); }
});

test("新規作成の直前に同名ファイルができても、既存ファイルが起動中に移動しても、最新の候補を返す", async () => {
  const dir = folder({}), server = await listen(), file = join(dir, "canvas.json");
  try {
    pickInPage({ ...server, checkSwitch() {
      if (!existsSync(file)) writeFileSync(file, JSON.stringify(validCanvas));
    } }, () => [...liveInputs(dir), ...newInputs(dir)], dir, false, async () => {
      renameSync(file, join(dir, "moved.json"));
      throw Error("移動しました");
    });
    const id = (await pickPage(server.url)).candidates.find((c) => c.kind === "canvas")!.id;
    const collision = await (await pick(server.url, id)).json();
    expect(collision.error).toContain("作成できません");
    expect(collision.pick.candidates[0]).toMatchObject({ file: "canvas.json", title: validCanvas.name });
    const moved = await (await pick(server.url, collision.pick.candidates[0].id)).json();
    expect(moved.error).toBe("移動しました");
    expect(moved.pick.candidates[0].file).toBe("moved.json");
  } finally { await server.close(); }
});

test("文書の作成時に同名の原稿ができたら上書きしない", async () => {
  const dir = folder({ "body.md": "既存" }), server = await listen();
  try {
    pickInPage({ ...server, checkSwitch() { writeFileSync(join(dir, "doc.md"), "別の原稿"); } },
      newInputs, dir, false, async () => {});
    const candidate = (await pickPage(server.url)).candidates.find(c => c.kind === "docs")!;
    expect(candidate.create).toEqual({});
    expect((await pick(server.url, candidate.id)).status).toBe(400);
    expect(readFileSync(join(dir, "doc.md"), "utf8")).toBe("別の原稿");
    expect(readFileSync(join(dir, "body.md"), "utf8")).toBe("既存");
    expect(existsSync(join(dir, "body-2.md"))).toBe(false);
  } finally { await server.close(); }
});

test("--feedback の一覧では新しい文書を表示でき、Claude を起動する経路はない", async () => {
  const dir = folder({ "doc.md": "既存", "body.md": "既存" });
  const { url, stop } = await startLive(dir, "--feedback");
  try {
    const { id } = (await pickPage(url)).candidates.find(c => c.kind === "docs")!;
    const body = new URLSearchParams({ id, language: "en" });
    expect(await (await fetch(url + "pick", { method: "POST", body })).json()).toEqual({ path: "/docs/doc-2.md" });
    const session = await firstSession(url + "docs/doc-2.md");
    expect(session.title).toBe("New document");
    expect(session.mode).toBeUndefined();
    expect(session.file).toEndWith("doc-2.md");
    expect(readFileSync(join(dir, "doc-2.md"), "utf8")).toEndWith("---\nNew document\n");
    expect(session.input.diagnostics ?? []).toEqual([]);
    for (const path of ["chat", "models"]) expect((await fetch(url + "api/docs/doc-2.md/" + path, { method: "POST" })).status).toBe(404);
  } finally { await stop(); }
}, 30_000);

test.each(["slides", "docs"] as const)("%s の初回描画中に別タブで会社名を変えると登録前に再描画する", async (kind) => {
  const server = await listen(), file = join(folder({ "input.json": {} }), "input.json");
  const page = { apiVersion: "slides/v1", kind: "page", title: "題" };
  try {
    const preview = await servePreview({ server, file, kind, build: async () => {
      const company = server.brandRevision ? "Acme" : "";
      if (!company) server.refreshBrand();
      const { scene } = await compileDeck(page, { company });
      return { title: "題", input: { deck: scene! } };
    } });
    expect((await firstSession(preview.url)).input.deck.copyright).toBe("© 2026 Acme All rights reserved.");
  } finally { await server.close(); }
});

test("モデル一覧の読み込み中も原稿を切り替えられる", async () => {
  const server = await listen();
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  try {
    const app = new Hono().post("/api/canvas/models", async (c) => {
      started.resolve();
      await finish.promise;
      return c.json({ models: [] });
    });
    server.mount("canvas", app, () => false, () => {});
    const request = fetch(server.url + "api/canvas/models", { method: "POST" });
    await started.promise;
    expect(() => server.checkSwitch("canvas")).not.toThrow();
    finish.resolve();
    expect((await request).ok).toBe(true);
  } finally { finish.resolve(); await server.close(); }
});

test("選択前の直リンクは一覧にある原稿だけを開き、同時に開いても監視を共有する", async () => {
  const dir = folder({ "案 #1%?.json": validCanvas, "data.json": {} });
  symlinkSync(join(dir, "案 #1%?.json"), join(dir, "link.json"));
  const { url, stop, waitLines } = await startLive(dir);
  try {
    const path = "canvas/" + encodeURIComponent("案 #1%?.json");
    expect((await pickPage(url)).candidates[0]!.href).toBe("/" + path);
    for (const bad of ["canvas/canvas.json", "canvas/link.json", "canvas/data.json", "canvas/%2e%2e%2fdata.json", path.replace("canvas", "slides")])
      expect((await fetch(url + bad)).status).toBe(404);
    expect(existsSync(join(dir, "canvas.json"))).toBe(false);
    const pages = await Promise.all([fetch(url + path), fetch(url + path)]);
    for (const page of pages) expect(page.status).toBe(200);
    const session = await firstSession(url + path);
    expect(session.file).toEndWith("案 #1%?.json");
    expect((await fetch(url + path + "/workflows")).ok).toBe(true);
    expect((await fetch(url + "api/" + path + "/workflows")).ok).toBe(true);
    expect((await fetch(url + path)).ok).toBe(true);
    expect((await firstSession(url + path)).previewId).toBe(session.previewId);
    expect((await waitLines(1)).map(line => line.url)).toEqual([url + path]);
  } finally { await stop(); }
}, 30_000);

test("別の Canvas を作成しても元の指示を受信し、完了できる", async () => {
  const dir = folder({ "canvas.json": validCanvas });
  const { url, stop } = await startLive(dir, "--feedback");
  try {
    const { candidates } = await pickPage(url);
    const create = candidates.find((c) => c.create && c.kind === "canvas")!.id;
    expect((await pick(url, candidates[0]!.id)).status).toBe(200);
    const { input } = await firstSession(url + "canvas/canvas.json");
    const endpoint = url + "api/canvas/canvas.json/feedback", headers = { "content-type": "application/json" };
    const sent = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ prompt: "修正", revision: input.revision }) });
    expect(sent.status).toBe(200);
    const { id } = await sent.json();
    expect((await pick(url, create)).status).toBe(200);
    expect(await pollLiveFeedback(url + "canvas/canvas.json", dir)).toMatchObject({ id });
    for (const status of ["received", "completed"]) {
      expect((await (await fetch(endpoint + "/next")).json()).feedback.id).toBe(id);
      expect((await fetch(endpoint + "/" + id, { method: "PATCH", headers, body: JSON.stringify({ status }) })).status).toBe(200);
    }

    expect((await firstSession(url + "canvas/canvas-2.json")).file).toEndWith("canvas-2.json");
  } finally { await stop(); }
}, 30_000);

test("最初の描画に失敗した deck と Canvas から同じ URL の選択画面に戻り、正常なファイルを開ける", async () => {
  const dir = folder({ "a-deck.json": deck, "b-broken.json": canvas, "c-good.json": validCanvas });
  const { url, waitLines, lines, stop } = await startLive(dir, "--feedback");
  try {
    const { candidates } = await pickPage(url);
    for (const index of [0, 1]) {
      const response = await pick(url, candidates[index]!.id);
      expect(response.ok).toBe(false);
      expect((await response.json()).error).toBeTruthy();
    }
    expect(await (await pick(url, candidates[2]!.id)).json()).toEqual({ path: "/canvas/c-good.json" });
    expect(JSON.stringify(await firstSession(url + "canvas/c-good.json"))).toContain("表示できた");
    expect((await waitLines(1)).map((l) => l.url)).toEqual([url + "canvas/c-good.json"]);
    expect(lines()[0].next).toContain(`kumu live-poll ${url}canvas/c-good.json --out `);
  } finally { await stop(); }
}, 30_000);

test("明示したファイルは最初の描画に失敗しても監視を続け、保存すると表示を回復する", async () => {
  const dir = folder({ "canvas.json": canvas });
  const { urls, stop } = await startLive(dir, "canvas.json");
  try {
    const url = urls()[0]!;
    const failed = await firstSession(url);
    expect(failed.input).toBeNull();
    expect(failed.error).not.toBe("");
    const events = await liveEvents(url);
    writeFileSync(join(dir, "canvas.json"), JSON.stringify(validCanvas));
    expect(JSON.stringify(await events.next("session", (s) => s.input !== null))).toContain("表示できた");
    await events.close();
  } finally { await stop(); }
}, 30_000);

test("形式に使えないオプションを渡したカードは押せず、直接の POST でも選べない", async () => {
  const dir = folder({ "a-deck.json": deck, "b-canvas.json": validCanvas });
  // --copyright は Canvas では使えない。
  const { urls, stop } = await startLive(dir, "--copyright", "© Example");
  try {
    const url = urls()[0]!;
    const page = await pickPage(url);
    expect(page.candidates[1]!.incompatible).toEqual(["--copyright"]);
    expect(page.candidates.map((c) => !c.incompatible)).toEqual([true, false, true, false, true]);
    expect((await pick(url, page.candidates[1]!.id)).status).toBe(400);
  } finally { await stop(); }
}, 30_000);

test("候補が 1 つでも選択画面から新規作成でき、-- で始まる名前もファイルとして開く", async () => {
  const dir = folder({ "--draft.json": validCanvas });
  const { url, stop } = await startLive(dir);
  try {
    const { candidates } = await pickPage(url);
    expect(candidates.map((c) => c.file)).toEqual(["--draft.json", "slides.html", "canvas.json", "doc.md"]);
    expect(await (await pick(url, candidates[0]!.id)).json()).toEqual({ path: "/canvas/--draft.json" });
    expect(JSON.stringify(await firstSession(url + "canvas/--draft.json"))).toContain("表示できた");
  } finally { await stop(); }
}, 30_000);

test("別のデッキを開いても提案を維持し、他のタブの操作を拒否する", async () => {
  const dir = folder({
    "deck.json": { ...deck, pages: ["a.json"] },
    "other.json": { ...deck, name: "共有ページ", pages: ["a.json"] },
    "a.json": { apiVersion: "slides/v1", kind: "page", title: "見直し", body: [{ type: "text", text: "元" }] },
  });
  const { url, stop } = await startLive(dir, "--feedback");
  try {
    const { candidates } = await pickPage(url);
    expect((await pick(url, candidates[0]!.id)).ok).toBe(true);
    const first = url + "api/slides/deck.json/", base = url + "api/slides/other.json/";
    const old = (await firstSession(url + "slides/deck.json")).previewId;
    const proposal = await (await fetch(first + "proposals", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: "a.json#/body/0", variants: [{ id: "alt", label: "別案", value: { type: "text", text: "別案" } }] }),
    })).json();
    expect(proposal.status).toBe("pending");
    expect((await pick(url, candidates.find((c) => c.file === "other.json")!.id)).ok).toBe(true);

    expect((await (await fetch(first + "proposals/" + proposal.id)).json()).status).toBe("pending");
    expect(JSON.parse(readFileSync(join(dir, "a.json"), "utf8")).body[0].text).toBe("元");
    const fresh = (await firstSession(url + "slides/other.json")).previewId;
    expect(fresh).not.toBe(old);
    const send = (id: string, path: string, method: string) => fetch(base + path, {
      method, headers: { "content-type": "application/json", "X-Kumu-Preview": id, origin: new URL(url).origin },
      body: method === "DELETE" ? undefined : JSON.stringify({ target: "a.json#/body/0" }),
    });
    const current = await (await send(fresh, "proposals", "POST")).json();
    expect(current.status).toBe("pending");
    expect((await send(old, "selection", "DELETE")).status).toBe(409);
    expect((await send(old, "selection", "PUT")).status).toBe(409);
    expect((await send(old, "proposals", "POST")).status).toBe(409);
    expect((await (await fetch(base + "proposals/" + current.id)).json()).status).toBe("pending");
    expect((await send(fresh, "selection", "DELETE")).status).toBe(200);
  } finally { await stop(); }
}, 30_000);

test("同じポートで Canvas・スライド・文書を作成し、それぞれの URL と監視を保つ", async () => {
  const dir = folder({});
  const { url, stop } = await startLive(dir, "--claude");
  try {
    const page = await pickPage(url);
    expect(readdirSync(dir)).toEqual([]);
    expect(page.candidates.map((c) => c.file)).toEqual(["slides.html", "canvas.json", "doc.md"]);
    for (const index of [1, 0, 2]) {
      const c = page.candidates[index]!;
      expect(await (await pick(url, c.id)).json()).toEqual({ path: "/" + c.kind + "/" + c.file });
      expect((await pick(url, c.id)).status).toBe(400);
    }
    expect(liveInputs(dir).map((c) => c.kind)).toEqual(["canvas", "docs", "slides"]);
    expect(frontmatter(readFileSync(join(dir, "doc.md"), "utf8"), "doc.md").data).toEqual({ apiVersion: "docs/v1", kind: "document", name: "新しい文書" });
    const { candidates } = await pickPage(url);
    const document = candidates.find((c) => c.kind === "docs")!;
    expect(await (await pick(url, document.id)).json()).toEqual({ path: "/docs/doc.md" });
    expect((await firstSession(url + "docs/doc.md")).input.diagnostics ?? []).toEqual([]);
    for (const { kind, file } of page.candidates) {
      const target = url + kind + "/" + file;
      expect((await fetch(target)).url).toBe(target);
      const session = await firstSession(target);
      expect(session).toMatchObject({ kind, error: "" });
      expect(session.input).toBeTruthy();
      expect(session.mode).toBe("claude");
    }
    const original = await firstSession(url + "canvas/canvas.json");
    const stream = await liveEvents(url + "canvas/canvas.json");
    writeFileSync(join(dir, "canvas.json"), JSON.stringify(validCanvas));
    await stream.next("session", (s) => s.title === validCanvas.name);
    await stream.close();
    const second = candidates.find((c) => c.file === "canvas-2.json")!;
    const chat = (await fetch(url + "api/canvas/canvas.json/chat/test/events", { signal: AbortSignal.timeout(5000) })).body!.getReader();
    expect((await chat.read()).done).toBe(false);
    expect(await (await pick(url, second.id)).json()).toEqual({ path: "/canvas/canvas-2.json" });
    await chat.cancel();
    expect((await firstSession(url + "canvas/canvas.json")).previewId).toBe(original.previewId);
    const reopened = await firstSession(url + "canvas/canvas-2.json");
    expect(reopened.file).toEndWith("canvas-2.json");
    expect(reopened.input.revision).not.toBe(original.input.revision);
    const slides = await firstSession(url + "slides/slides.html");
    expect(slides.kind).toBe("slides");
    expect(slides.input.diagnostics ?? []).toEqual([]);
  } finally { await stop(); }
}, 30_000);

test("文書だけのフォルダで既存名を避け、選択中に同名ファイルができても上書きしない", async () => {
  const dir = folder({ "doc.md": doc, "slides.html": "既存" });
  const { url, stop } = await startLive(dir, "--copyright", "例");
  try {
    const page = await pickPage(url);
    expect(page.candidates.map((c) => c.file)).toEqual(["doc.md", "slides-2.html", "canvas.json", "doc-2.md"]);
    expect(page.candidates.map((c) => !c.incompatible)).toEqual([true, true, false, true]);
    writeFileSync(join(dir, "slides-2.html"), "先に作った原稿");
    const post = (i: number) => pick(url, page.candidates[i]!.id);
    expect((await post(2)).status).toBe(400);
    expect((await post(1)).status).toBe(400);
    expect(readFileSync(join(dir, "slides-2.html"), "utf8")).toBe("先に作った原稿");
    expect(readdirSync(dir).sort()).toEqual(["doc.md", "slides-2.html", "slides.html"]);
  } finally { await stop(); }
});

test("起点配下で同名の原稿を区別し、選んだ階層にだけ作成する", async () => {
  const cwd = folder({}), root = folder({ "canvas.json": validCanvas });
  const sub = "資料 & #1", nested = join(root, sub);
  mkdirSync(nested);
  mkdirSync(join(root, ".hidden"));
  symlinkSync(cwd, join(root, "outside"), "dir");
  symlinkSync(join(root, "canvas.json"), join(nested, "link.json"));
  writeFileSync(join(nested, "canvas.json"), JSON.stringify({ ...validCanvas, name: "別の図" }));
  const { url, stop } = await startLive(cwd, "--root-dir", root);
  try {
    const top = await pickPage(url);
    expect(top.folders).toEqual([sub]);
    const query = "?dir=" + encodeURIComponent(sub);
    const page = await pickPage(url + query);
    expect(top.candidates.filter((c) => !c.create).map((c) => c.file)).toEqual(["canvas.json"]);
    const search = async (dir: string, q: string) => (await (await fetch(url + "search?" + new URLSearchParams({ dir, q }))).json() as PickData["pick"]).candidates.filter((c) => !c.create);
    expect((await search("", "別の図")).map((c) => c.file)).toEqual([join(sub, "canvas.json")]);
    expect((await search(sub, "CANVAS.JSON")).map((c) => c.file)).toEqual(["canvas.json"]);
    expect((await fetch(url + "search?dir=outside&q=x")).status).toBe(400);
    expect(page.candidates.map((c) => c.file)).toEqual(["canvas.json", "slides.html", "canvas-2.json", "doc.md"]);
    const open = (id: string) => fetch(url + "pick" + query, { method: "POST", body: new URLSearchParams({ id }) });
    expect((await pick(url, top.candidates[0]!.id)).ok).toBe(true);
    expect((await open(top.candidates[0]!.id)).status).toBe(400);
    expect((await open(page.candidates[0]!.id)).ok).toBe(true);
    const nestedUrl = url + "canvas/" + encodeURIComponent(page.dir) + "/canvas.json";
    const opened = await firstSession(nestedUrl);
    expect((await firstSession(url + "canvas/canvas.json")).previewId).not.toBe(opened.previewId);
    expect(opened).toMatchObject({ title: "別の図", pickerUrl: "/" + query });
    const again = (await search("", "別の図"))[0]!;
    expect((await fetch(url + "pick", { method: "POST", body: new URLSearchParams({ id: again.id, q: "別の図" }) })).ok).toBe(true);
    expect(await firstSession(nestedUrl)).toMatchObject({ previewId: opened.previewId, pickerUrl: "/" });
    expect((await open(page.candidates[2]!.id)).ok).toBe(true);
    expect(existsSync(join(nested, "canvas-2.json"))).toBe(true);
    expect(existsSync(join(root, "canvas-2.json"))).toBe(false);
    renameSync(nested, join(root, "moved"));
    expect((await fetch(url + query)).url).toBe(url);
    for (const path of [sub, "..", sub + "/..", ".hidden", "outside", cwd]) {
      const response = await fetch(url + "?dir=" + encodeURIComponent(path), { redirect: "manual" });
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/");
      for (const route of ["pick", "reveal"]) {
        expect((await fetch(url + route + "?dir=" + encodeURIComponent(path), { method: route ? "POST" : "GET" })).status).toBe(400);
      }
    }
  } finally { await stop(); }
}, 30_000);

test("live だけが --root-dir で指定した起点を親から作る", async () => {
  const cwd = folder({ "file.json": deck }), root = join(cwd, "new", "work");
  for (const args of [["search", "A"], ["index"]]) {
    await expect(main([...args, "--root-dir", root])).rejects.toThrow("not a directory");
  }
  expect(() => execFileSync(process.execPath, [join(import.meta.dir, "../src/cli.ts"), "live", "--no-open", "--port", "0"], {
    cwd, env: { ...process.env, KUMU_ROOT_DIR: root }, stdio: "pipe", timeout: 5000,
  })).toThrow("not a directory");
  expect(existsSync(root)).toBe(false);
  expect(() => execFileSync(process.execPath, [join(import.meta.dir, "../src/cli.ts"), "live", "--root-dir", root, "--out", "tmp"], {
    cwd, env: { ...process.env, KUMU_HOME: japaneseHome(cwd) }, stdio: "pipe", timeout: 5000,
  })).toThrow("live does not accept --out");
  expect(existsSync(root)).toBe(false);
  await expect(main(["live", "--root-dir", join(cwd, "file.json")])).rejects.toThrow("not a directory");
  const { url, stop } = await start(["live", "--no-open", "--port", "0", "--root-dir", "new/work"], { cwd });
  try {
    expect(readdirSync(root)).toEqual([]);
    expect((await pickPage(url)).candidates.some((c) => c.create)).toBe(true);
  } finally { await stop(); }
}, 30_000);

test("live の起点は環境変数より引数を優先する", async () => {
  const cwd = folder({}), root = folder({ "canvas.json": validCanvas });
  for (const flags of [[], ["--root-dir", "."]]) {
    const { url, stop } = await start(["live", "--no-open", "--port", "0", ...flags], { cwd, rootDir: root });
    try {
      const page = await pickPage(url);
      expect(page.candidates.filter((c) => !c.create).map((c) => c.file)).toEqual(flags.length ? [] : ["canvas.json"]);
    } finally { await stop(); }
  }
}, 30_000);

test("索引が壊れても一覧に戻り、既存の原稿を開いて新規作成できる", async () => {
  const dir = folder({ "canvas.json": validCanvas }), home = japaneseHome(dir);
  const index = join(home, "search-index.sqlite");
  writeFileSync(index, "invalid index");
  const { url, stop } = await start(["live", "--no-open", "--port", "0"], { cwd: dir, home });
  try {
    expect((await fetch(url)).status).toBe(200);
    expect((await fetch(url + "search?q=canvas")).status).toBe(400);
    const { candidates } = await (await fetch(url + "search?q=%20")).json() as PickData["pick"];
    expect(await (await pick(url, candidates[0]!.id)).json()).toEqual({ path: "/canvas/canvas.json" });
    expect(await (await pick(url, candidates[1]!.id)).json()).toEqual({ path: "/slides/slides.html" });
    expect(existsSync(join(dir, "slides.html"))).toBe(true);
    expect(readFileSync(index, "utf8")).toBe("invalid index");
  } finally { await stop(); }
}, 30000);

test("選択画面は --root-dir 以下の本文から該当ページを探し、編集後の再検索に反映する", async () => {
  const dir = folder({ "outside.json": deck });
  const sub = mkdtempSync(join(dir, "sub-"));
  const file = join(sub, "b.json");
  writeFileSync(join(sub, "deck.json"), JSON.stringify({ ...deck, pages: ["../a.json", "b.json"] }));
  writeFileSync(join(dir, "a.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "冒頭" }));
  const edit = (title: string) => writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title }));
  edit("顧客の検索");
  const home = japaneseHome(dir), index = join(home, "search-index.sqlite");
  const { url, stop } = await start(["live", "--no-open", "--port", "0", "--root-dir", sub], { cwd: dir, home });
  try {
    const find = async () => (await (await fetch(url + "search?" + new URLSearchParams({ q: "顧客" }))).json()).candidates.filter((c: LiveCandidate) => !c.create);
    expect((await pickPage(url)).candidates).toHaveLength(4);
    expect(existsSync(index)).toBe(false);
    expect(await find()).toMatchObject([{ file: "deck.json", page: 2, snippet: "顧客の検索" }]);
    expect(existsSync(index)).toBe(true);
    edit("修正後");
    expect(await find()).toEqual([]);
  } finally { await stop(); }
}, 10000);

test.skipIf(!existsSync(CHROME))("選択画面の検索結果から該当スライドを開く", async () => {
  const dir = folder({ "canvas.json": canvas });
  const sub = mkdtempSync(join(dir, "sub-"));
  writeFileSync(join(sub, "deck.json"), JSON.stringify(deck));
  writeFileSync(join(sub, "a.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "cover", title: "表紙" }));
  writeFileSync(join(sub, "b.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "検索対象", body: [{ type: "text", text: "部門別の売上" }] }));
  const server = await start(["live", "--no-open", "--port", "0", "--root-dir", dir], { home: japaneseHome(dir) });
  const chrome = await openChrome(join(dir, ".profile"));
  try {
    const findPage = async (edit = false) => {
      await chrome.open(server.url);
      await chrome.until('!!document.querySelector(".pick-search input")', "検索欄が出ない");
      await chrome.click(".pick-search input");
      await chrome.send("Input.insertText", { text: "部門別" });
      await chrome.until('document.querySelector(".pick-snippet")?.textContent.includes("部門別の売上")', "該当ページが出ない");
      expect(await chrome.evaluate('document.querySelectorAll(".pick-list .pick-card").length')).toBe(1);
      if (edit) {
        await chrome.evaluate(`const input = document.querySelector(".pick-search input");
          input.value = "表紙";
          input.dispatchEvent(new Event("input", { bubbles: true }));
          new Promise(resolve => requestAnimationFrame(() => { document.querySelector(".pick-list .pick-slides").click(); resolve(true); }))`);
      } else await chrome.click(".pick-list .pick-slides");
      await chrome.until('location.hash === "#p2" && document.querySelector(".live-stage svg")?.textContent.includes("部門別")', "該当スライドが開かない");
    };
    await findPage(true);
    const proposal = await fetch(server.url + "api" + await chrome.evaluate<string>("location.pathname") + "/proposals", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: "a.json", variants: [{ id: "cover", label: "別案", value: { apiVersion: "slides/v1", kind: "page", type: "cover", title: "表紙の別案" } }] }),
    });
    expect(proposal.ok, await proposal.text()).toBe(true);
    await chrome.until('location.hash === "#p1" && document.body.innerText.includes("別案")', "新しい案のページへ移動しない");
    await findPage();
    await chrome.key("ArrowLeft");
    await chrome.until('location.hash === "#p1" && document.body.innerText.includes("別案")', "比較案が失われた");
  } finally { await chrome.close(); await server.stop(); }
}, 30000);

test("デッキ名やファイル名順より、最初に一致するページを優先する", () => {
  const page = (title: string) => ({ apiVersion: "slides/v1", kind: "page", title });
  const dir = folder({ "deck.json": { ...deck, name: "予算", pages: ["z.json", "p.json"] },
    "p.json": page("予算・下期"), "z.json": page("予算・上期") });
  expect(liveInputs(dir, "予算")).toMatchObject([{ page: 1, snippet: "予算・上期" }]);
});

test("検索後の失敗時は絞り込みを保ち、再選択では最新のページに移動する", async () => {
  const dir = folder({ "other.json": canvas });
  const server = await listen();
  let page = 2, fail = true;
  try {
    pickInPage(server, (_, q) => q === "売上"
      ? [{ file: "sub/deck.json", title: "提案", kind: "slides", pageCount: 4, page }] : liveInputs(dir),
    dir, false, async () => { if (fail) throw new Error("組めない"); });
    const result = await (await fetch(server.url + "search?q=売上")).json() as PickData["pick"];
    const id = result.candidates[0]!.id;
    const open = async () => (await fetch(server.url + "pick", { method: "POST", body: new URLSearchParams({ id, q: "売上" }) })).json();
    expect(await open()).toMatchObject({ pick: { candidates: [{ id, page: 2 }] } });
    fail = false;
    page = 3;
    expect(await open()).toEqual({ path: "/slides/sub/deck.json#p3" });
    page = 4;
    expect(await open()).toEqual({ path: "/slides/sub/deck.json#p4" });
  } finally { await server.close(); }
});

test.skipIf(!existsSync(CHROME))("検索の応答が後から届いても選択失敗の理由を残す", async () => {
  const dir = folder({ "deck.json": deck });
  const server = await start(["live", "--no-open", "--port", "0"], { cwd: dir, home: japaneseHome(dir) });
  const chrome = await openChrome(join(dir, ".profile"));
  try {
    await chrome.open(server.url);
    await chrome.until('!!document.querySelector(".pick-list .pick-slides")', "選択画面が出ない");
    await chrome.evaluate(`const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (String(args[0]).startsWith("/search?")) await new Promise(resolve => { window.finishSearch = resolve; });
        return response;
      };
      const input = document.querySelector(".pick-search input");
      input.value = "見直し";
      input.dispatchEvent(new Event("input", { bubbles: true }))`);
    await chrome.until('!!window.finishSearch', "検索が始まらない");
    await chrome.click(".pick-list .pick-slides");
    await chrome.until('!!document.querySelector(".pick-error")', "選択失敗が出ない");
    expect(await chrome.evaluate('document.querySelector(".pick-search input").value')).toBe("");
    await chrome.evaluate('window.finishSearch(); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    expect(await chrome.evaluate('!!document.querySelector(".pick-error")')).toBe(true);
  } finally { await chrome.close(); await server.stop(); }
}, 30000);

test("Live の本文検索は除外した spotlight の元ページと装飾付きの題名を見つける", () => {
  const slide = { apiVersion: "slides/v1", kind: "page" };
  const dir = folder({
    "deck.json": { ...deck, pages: [".spot.json"] },
    ".spot.json": { ...slide, type: "spotlight", base: "base.json", focus: ["x"] },
    "base.json": { ...slide, title: "元ページ", body: [{ type: "tag", id: "x", text: "結果" }] },
    "doc.md": { ...doc, title: "月次**売上**報告" },
    "canvas.json": { ...canvas, groups: [{ id: "g", title: "月次**売上**報告" }] },
  });
  expect(liveInputs(dir, "元ページ")).toMatchObject([{ file: "deck.json", page: 1, pageCount: 1 }]);
  expect(liveInputs(dir, "月次売上報告").map((m) => m.file)).toEqual(["canvas.json", "doc.md"]);
});

test.skipIf(!existsSync(CHROME))("3 形式の名前と説明だけを変更し、同じファイルの監視を続ける", async () => {
  const dir = folder({
    "deck.json": { ...deck, name: "", pages: ["cover.json"] },
    "cover.json": { apiVersion: "slides/v1", kind: "page", type: "cover", title: "表紙" },
    "canvas.json": { ...validCanvas, name: "" }, "doc.md": doc,
  });
  const chrome = await openChrome(join(dir, ".profile"));
  const picker = await startLive(dir);
  try {
    for (const file of ["deck.json", "canvas.json", "doc.md"]) {
      const server = await startLive(dir, file);
      try {
        expect(server.origin).toBe(picker.origin);
        expect(server.url).toContain("/s/");
        const source = join(dir, file);
        const readSettings = () => file === "doc.md" ? frontmatter(readFileSync(source, "utf8"), file).data : JSON.parse(readFileSync(source, "utf8"));
        const before = readSettings();
        await chrome.open(server.url);
        const title = file === "canvas.json" ? "button.kumu-canvas-title" : ".live-title";
        await chrome.until(`!!document.querySelector('${title}')`, "名前が出ない");
        if (file === "deck.json") {
          const gap = await chrome.evaluate<number>(`(() => {
            const button = document.querySelector(".live-title"), range = document.createRange();
            range.selectNodeContents(button);
            return button.getBoundingClientRect().width - range.getBoundingClientRect().width;
          })()`);
          expect(gap).toBeLessThan(22);
        }
        await chrome.click(title);
        await chrome.until('!!document.querySelector("dialog[open]")', "編集画面が開かない");
        await chrome.send("Input.insertText", { text: "破棄" });
        expect(await chrome.evaluate('document.querySelector("dialog input").value')).toContain("破棄");
        await chrome.click("dialog h2");
        for (const type of ["mousePressed", "mouseReleased"]) await chrome.send("Input.dispatchMouseEvent", { type, x: 5, y: 5, button: "left", clickCount: 1 });
        await chrome.until('!document.querySelector("dialog")', "外側を押しても閉じない");
        await chrome.click(title);
        await chrome.until('!!document.querySelector("dialog[open]")', "再度開けない");
        expect(await chrome.evaluate('document.querySelector("dialog input").value')).toBe(before.name);
        expect(readSettings()).toEqual(before);
        if (before.name === "") {
          await chrome.click("dialog textarea");
          await chrome.send("Input.insertText", { text: "説明だけ" });
          await chrome.click("dialog [type=submit]");
          await chrome.until('!document.querySelector("dialog")', "無題の説明を保存できない");
          expect(readSettings()).toEqual({ ...before, description: "説明だけ" });
          await chrome.click(title);
          await chrome.until('document.querySelector("dialog textarea")?.value === "説明だけ"', "説明が反映されない");
        }
        await chrome.evaluate(`document.querySelectorAll("dialog input, dialog textarea").forEach((el,i)=>{
          el.value = ["新しい名前", "説明"][i]; el.dispatchEvent(new Event("input"));
        })`);
        expect(await chrome.evaluate('document.querySelectorAll("dialog input, dialog textarea").length')).toBe(2);
        await chrome.click("dialog [type=submit]");
        await chrome.until('document.title === "新しい名前" && !document.querySelector("dialog[open]")', "保存されない");
        expect(readSettings()).toEqual({ ...before, name: "新しい名前", description: "説明" });
        const changed = { ...before, name: "外部変更" };
        writeFileSync(source, file === "doc.md" ? documentSource(changed) : JSON.stringify(changed));
        await chrome.until('document.title === "外部変更"', "変更後のファイルを監視していない");
      } finally { await server.stop(); }
    }
  } finally { await picker.stop(); await chrome.close(); }
}, 60_000);

test("ファイル情報の一時ファイルを書いた後の本文変更も上書きしない", () => {
  const dir = folder({ "doc.md": doc }), file = join(dir, "doc.md");
  const original = metadata(file)!;
  const external = documentSource(doc, "別のエディターで保存した本文");
  const write = home.writeFileAtomic;
  const saving = spyOn(home, "writeFileAtomic").mockImplementation((path, data, beforeRename) => {
    write(path, data, () => {
      writeFileSync(file, external);
      beforeRename?.();
    });
  });
  try {
    expect(() => saveMetadata(file, { ...original, name: "更新" })).toThrow(ConflictError);
  } finally { saving.mockRestore(); }
  expect(readFileSync(file, "utf8")).toBe(external);
  expect(readdirSync(dir)).toEqual(["doc.md"]);
  saveMetadata(file, { ...metadata(file), name: "再試行" });
  expect(frontmatter(readFileSync(file, "utf8"), file)).toMatchObject({ data: { name: "再試行" }, body: "別のエディターで保存した本文" });
});

test("ファイル情報の保存では改名を受け付けず、外部変更を上書きしない", async () => {
  const dir = folder({ "canvas.json": validCanvas });
  const server = await startLive(dir, "canvas.json");
  try {
    const { metadata, previewId } = await firstSession(server.url);
    const save = (extra = {}) => fetch(server.origin + "/api/canvas/metadata", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Kumu-Preview": previewId },
      body: JSON.stringify({ ...metadata, name: "更新", ...extra }),
    });
    expect((await save({ name: "" })).status).toBe(400);
    expect((await save({ filename: "other.json" })).status).toBe(400);
    expect(existsSync(join(dir, "other.json"))).toBe(false);
    const file = join(dir, "canvas.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(validCanvas);
    const external = JSON.stringify({ ...validCanvas, name: "外部変更" });
    writeFileSync(file, external);
    expect((await save()).status).toBe(409);
    expect(readFileSync(file, "utf8")).toBe(external);
  } finally { await server.stop(); }
});

test("名前の読み取りでスライドの JSON 構文エラーの位置を隠さない", async () => {
  const dir = folder({ "deck.json": { ...deck, pages: ["a.json"] }, "a.json": { apiVersion: "slides/v1", kind: "page", title: "表紙" } });
  const server = await startLive(dir, "deck.json", "--copyright", "test");
  try {
    const events = await liveEvents(server.url);
    await events.next("session");
    writeFileSync(join(dir, "deck.json"), '{\n"apiVersion":"slides/v1",\n}');
    expect((await events.next("session", (s) => !!s.error)).error).toContain("Line 3, column 1");
    await events.close();
  } finally { await server.stop(); }
}, 30_000);
