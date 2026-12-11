// kumu live をファイルなしで呼んだときの入力の選び方。
import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { main } from "../src/cli.ts";
import { liveInputs, pickInPage, pickPage, type LiveCandidate } from "../src/live-pick.ts";

const dirs: string[] = [], error = console.error;
afterEach(() => { console.error = error; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function folder(files: Record<string, unknown>): string {
  const d = mkdtempSync(join(tmpdir(), "kumu-live-pick-"));
  dirs.push(d);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(d, name), typeof body === "string" ? body : JSON.stringify(body));
  return d;
}
const deck = { apiVersion: "slides/v1", kind: "deck", name: "見直し", pages: ["a.json", "b.json"] }, canvas = { apiVersion: "canvas/v1", kind: "canvas", name: "構成図", nodes: [{}] };
const doc = { apiVersion: "docs/v1", kind: "document", name: "20261204_x", title: "報告", subtitle: "12 月 4 日", body: ["b.md"] };

test("deck・canvas・doc を名前順に、題と件数つきで数える（page・壊れた JSON は数えない）", () => {
  const d = folder({ "deck.json": deck, "canvas.json": canvas, "doc.json": doc, "p1.json": { apiVersion: "slides/v1", kind: "page" }, "bad.json": "{", "null.json": "null", "package.json": {} });
  expect(liveInputs(d)).toEqual([
    { file: "canvas.json", kind: "canvas", title: "構成図", detail: "1 ノード" },
    { file: "deck.json", kind: "slides", title: "見直し", detail: "2 ページ" },
    { file: "doc.json", kind: "docs", title: "報告", detail: "12 月 4 日" },
  ]);
});

test("文書だけなら live で開けるものがないとして止まる", () => {
  expect(() => liveInputs(folder({ "doc.json": doc }))).toThrow("live で開けるもの");
});

test("ページは題を見出しにして逃がし、文書のカードは押せない", () => {
  const html = pickPage([{ file: "a.json", kind: "slides", title: "<b>&", detail: "" }, { file: "doc.json", kind: "docs", title: "報告", detail: "" }], "/tmp");
  expect(html).toContain("&lt;b&gt;&amp;");
  expect(html).toMatch(/value="1" disabled/);
  expect(pickPage([], "/tmp", "<起動失敗>")).toContain("&lt;起動失敗&gt;");
});

test("開けるものがなければ、ファイルの渡し方を言って止まる", () => {
  expect(() => liveInputs(folder({ "package.json": {} }))).toThrow("kumu live <deck.json|canvas.json> でファイルを渡す");
});

test("ページで選ぶと、選んだファイルと空いたポートを返す（よそのオリジンからは選べず、フォルダも開かせない）", async () => {
  const said: string[] = [];
  console.error = (s: string) => said.push(s);
  const list: LiveCandidate[] = [{ file: "canvas.json", kind: "canvas", title: "", detail: "" }, { file: "deck.json", kind: "slides", title: "", detail: "" }, { file: "doc.json", kind: "docs", title: "", detail: "" }];
  const picking = pickInPage(list, "/tmp", 0, false);
  while (!said.length) await Bun.sleep(10);
  const url = said[0]!.split(" ")[0]!;
  expect(await (await fetch(url)).text()).toContain("deck.json");
  expect((await fetch(url, { headers: { host: "example.com" } })).status).toBe(403);
  const post = (headers: Record<string, string>) => fetch(url + "pick", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: "i=1" });
  expect((await post({ origin: "https://example.com" })).status).toBe(403);
  expect((await post({ host: "example.com" })).status).toBe(403);
  expect((await fetch(url + "reveal", { method: "POST", headers: { origin: "https://example.com" } })).status).toBe(403);
  expect((await fetch(url + "pick", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "i=2" })).status).toBe(400);
  expect((await post({ origin: url.slice(0, -1) })).status).toBe(204);
  const picked = await picking;
  expect(picked).toEqual({ ...list[1]!, port: Number(new URL(url).port) });
  // 本来の live が同じポートで待ち受けられる
  const again = createServer();
  await new Promise<void>((r) => again.listen(picked.port, "127.0.0.1", r));
  again.close();
});


test("ファイルなしの live も使えないオプションは選択前に止まる", async () => {
  await expect(main(["live", "--out", "/tmp"])).rejects.toThrow("live に --out は使えない");
});

async function startLive(dir: string, ...flags: string[]) {
  const child = Bun.spawn([process.execPath, resolve("packages/cli/src/cli.ts"), "live", ...flags, "--no-open", "--port", "0"], { cwd: dir, stdout: "ignore", stderr: "pipe" });
  let stderr = "";
  const log = (async () => { const reader = child.stderr.getReader(); for (;;) { const { value, done } = await reader.read(); if (done) break; stderr += new TextDecoder().decode(value); } })();
  const urls = () => [...stderr.matchAll(/http:\/\/127\.0\.0\.1:\d+\//g)].map((m) => m[0]);
  const waitFor = async (count: number) => {
    for (let i = 0; i < 600; i++) { if (urls().length >= count) return; await Bun.sleep(10); }
    throw new Error("選択ページが再開しない: " + stderr);
  };
  const stop = async () => { child.kill(); await child.exited; await log; };
  try { await waitFor(1); } catch (e) { await stop(); throw e; }
  return { urls, waitFor, stop, get stderr() { return stderr; } };
}

test("選んだスライドと Canvas の起動に失敗しても、同じ URL でエラーを表示して選び直せる", async () => {
  const dir = folder({ "deck.json": deck, "canvas.json": canvas });
  const { urls, waitFor, stop } = await startLive(dir, "--composer", "./missing.ts");
  try {
    await waitFor(1);
    const url = urls()[0]!;
    for (const [attempt, index] of [1, 0].entries()) {
      const response = await fetch(url + "pick", { method: "POST", body: `i=${index}` });
      expect(response.status).toBe(204);
      await waitFor(attempt + 2);
      expect(urls().at(-1)).toBe(url);
      const html = await (await fetch(url)).text();
      expect(html).toContain('role="alert"');
      expect(html).toContain("missing.ts");
      expect(html).toContain('value="0"');
      expect(html).toContain('value="1"');
    }
  } finally { await stop(); }
}, 10_000);


test("Windows でもフォルダ名の記号をシェルで解釈せず、そのまま OS に渡す", () => {
  const source = `
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    childProcess.spawn = (command, args, options) => {
      console.log(JSON.stringify({ command, args, options }));
      return { on() { return this; }, unref() {} };
    };
    syncBuiltinESMExports();
    Object.defineProperty(process, "platform", { value: "win32" });
    const { openInOs } = await import(${JSON.stringify(new URL("../src/serve.ts", import.meta.url).href)});
    openInOs("C:" + String.fromCharCode(92) + "work" + String.fromCharCode(92) + "R&D");
    openInOs("http://127.0.0.1:8080/");
  `;
  const calls = execFileSync("node", ["--input-type=module", "--eval", source], { encoding: "utf8" }).trim().split("\n").map((line) => JSON.parse(line));
  expect(calls.map((call) => call.command)).toEqual(["explorer.exe", "explorer.exe"]);
  expect(calls.map((call) => call.args)).toEqual([["C:\\work\\R&D"], ["http://127.0.0.1:8080/"]]);
  expect(calls.every((call) => !call.options.shell)).toBe(true);
});


const validCanvas = { apiVersion: "canvas/v1", kind: "canvas", name: "正常な図", layout: "mindmap", nodes: [{ id: "a", type: "card", title: "表示できた" }], edges: [] };

test("最初の描画に失敗した deck と Canvas から同じ URL の選択画面に戻り、正常なファイルを開ける", async () => {
  const dir = folder({ "a-deck.json": deck, "b-broken.json": canvas, "c-good.json": validCanvas });
  const { urls, waitFor, stop } = await startLive(dir);
  try {
    const url = urls()[0]!;
    for (const index of [0, 1]) {
      expect((await fetch(url + "pick", { method: "POST", body: `i=${index}` })).status).toBe(204);
      await waitFor(index + 2);
      const response = await fetch(url);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('role="alert"');
      expect(urls().at(-1)).toBe(url);
    }
    expect((await fetch(url + "pick", { method: "POST", body: "i=2" })).status).toBe(204);
    await waitFor(4);
    expect(urls().at(-1)).toBe(url);
    expect(await (await fetch(url)).text()).toContain("表示できた");
  } finally { await stop(); }
}, 30_000);

test("明示したファイルは最初の描画に失敗しても監視を続け、保存すると表示を回復する", async () => {
  const dir = folder({ "canvas.json": canvas });
  const { urls, stop } = await startLive(dir, "canvas.json");
  try {
    const url = urls()[0]!;
    expect((await fetch(url)).status).toBe(500);
    writeFileSync(join(dir, "canvas.json"), JSON.stringify(validCanvas));
    let html = "";
    for (let i = 0; i < 300; i++) {
      const response = await fetch(url); html = await response.text();
      if (response.ok && html.includes("表示できた")) break;
      await Bun.sleep(25);
    }
    expect(html).toContain("表示できた");
  } finally { await stop(); }
}, 30_000);

test("形式に使えないオプションを渡したカードは押せず、直接の POST でも選べない", async () => {
  const dir = folder({ "a-deck.json": deck, "b-canvas.json": validCanvas });
  const { urls, waitFor, stop, stderr } = await startLive(dir, "--no-chat");
  try {
    expect(stderr).toContain("live で開けるものが 1 つある");
    expect(stderr).not.toContain("a-deck.json");
    const url = urls()[0]!;
    const html = await (await fetch(url)).text();
    expect(html).toContain("--no-chat はこの形式では使えません");
    expect(html).toMatch(/value="0" disabled/);
    expect((await fetch(url + "pick", { method: "POST", body: "i=0" })).status).toBe(400);
    expect((await fetch(url + "pick", { method: "POST", body: "i=1" })).status).toBe(204);
    await waitFor(2);
    expect(await (await fetch(url)).text()).toContain("表示できた");
  } finally { await stop(); }
}, 30_000);

test.each([false, true])("-- で始まる発見ファイルも引数と取り違えずに開く（選択画面 %s）", async (picker) => {
  const dir = folder({ "--draft.json": validCanvas, ...(picker ? { "deck.json": deck } : {}) });
  const { urls, waitFor, stop } = await startLive(dir);
  try {
    const url = urls()[0]!;
    if (picker) {
      expect((await fetch(url + "pick", { method: "POST", body: "i=0" })).status).toBe(204);
      await waitFor(2);
    }
    expect(await (await fetch(url)).text()).toContain("表示できた");
  } finally { await stop(); }
}, 30_000);
