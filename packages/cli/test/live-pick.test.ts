// kumu live をファイルなしで呼んだときの入力の選び方。
import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { main } from "../src/cli.ts";
import { listen } from "../src/live/server/listen.ts";
import { liveInputs, pickInPage, type LiveCandidate } from "../src/live/server/pick.ts";
import { firstSession, liveEvents, startLive as start } from "./live-server.ts";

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

test("候補は殻の JSON に逃がして埋め込み、文書のカードは押せない", async () => {
  const server = await listen(0);
  try {
    void pickInPage(server, [{ file: "a.json", kind: "slides", title: "</script><b>&", detail: "" }, { file: "doc.json", kind: "docs", title: "報告", detail: "" }], "/tmp", false, "<起動失敗>");
    const html = await (await fetch(server.url)).text();
    expect(html).not.toContain("</script><b>");
    const data = JSON.parse(/id="kumu-boot">([^<]*)<\/script>/.exec(html)![1]!);
    expect(data.pick.candidates.map((c: { openable: boolean }) => c.openable)).toEqual([true, false]);
    expect(data.pick.candidates[0].title).toBe("</script><b>&");
    expect(data.pick.error).toBe("<起動失敗>");
  } finally { await server.close(); }
});

test("開けるものがなければ、ファイルの渡し方を言って止まる", () => {
  expect(() => liveInputs(folder({ "package.json": {} }))).toThrow("kumu live <deck.json|canvas.json> でファイルを渡す");
});

test("ページで選ぶと選んだファイルを返し、よそのオリジンからは選べず、フォルダも開かせない", async () => {
  const said: string[] = [];
  console.error = (s: string) => said.push(s);
  const list: LiveCandidate[] = [{ file: "canvas.json", kind: "canvas", title: "", detail: "" }, { file: "deck.json", kind: "slides", title: "", detail: "" }, { file: "doc.json", kind: "docs", title: "", detail: "" }];
  const server = await listen(0);
  try {
    const picking = pickInPage(server, list, "/tmp", false);
    const url = said[0]!.split(" ")[0]!;
    expect(url).toBe(server.url);
    expect(await (await fetch(url)).text()).toContain("deck.json");
    expect((await fetch(url, { headers: { host: "example.com" } })).status).toBe(403);
    const post = (headers: Record<string, string>) => fetch(url + "pick", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: "i=1" });
    expect((await post({ origin: "https://example.com" })).status).toBe(403);
    expect((await post({ host: "example.com" })).status).toBe(403);
    expect((await fetch(url + "reveal", { method: "POST", headers: { origin: "https://example.com" } })).status).toBe(403);
    expect((await fetch(url + "pick", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "i=2" })).status).toBe(400);
    expect((await post({ origin: url.slice(0, -1) })).status).toBe(204);
    expect(await picking).toEqual(list[1]!);
    // 次のアプリに替わるまでは 503 で答え、画面はそれを待って読み直す
    expect((await fetch(url)).status).toBe(503);
  } finally { await server.close(); }
});

test("ファイルなしの live も使えないオプションは選択前に止まる", async () => {
  await expect(main(["live", "--out", "/tmp"])).rejects.toThrow("live に --out は使えない");
});

const startLive = (dir: string, ...flags: string[]) => start(["live", ...flags, "--no-open", "--port", "0"], { cwd: dir });
const pickPage = async (url: string) => JSON.parse(/id="kumu-boot">([^<]*)<\/script>/.exec(await (await fetch(url)).text())![1]!).pick as { error: string; candidates: { file: string; openable: boolean }[] };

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
      const page = await pickPage(url);
      expect(page.error).toContain("missing.ts");
      expect(page.candidates.length).toBe(2);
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
    const { openInOs } = await import(${JSON.stringify(new URL("../src/live/server/listen.ts", import.meta.url).href)});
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
  const { urls, waitFor, waitLines, lines, stop } = await startLive(dir, "--feedback");
  try {
    const url = urls()[0]!;
    for (const index of [0, 1]) {
      expect((await fetch(url + "pick", { method: "POST", body: `i=${index}` })).status).toBe(204);
      await waitFor(index + 2);
      expect((await pickPage(url)).error).not.toBe("");
      expect(urls().at(-1)).toBe(url);
    }
    expect((await fetch(url + "pick", { method: "POST", body: "i=2" })).status).toBe(204);
    await waitFor(4);
    expect(urls().at(-1)).toBe(url);
    expect(JSON.stringify(await firstSession(url))).toContain("表示できた");
    // 選択画面から開いても、起動の 1 行で次に打つ live-poll を示す（失敗した 2 回は出さない）
    expect((await waitLines(1)).map((l) => l.url)).toEqual([url]);
    expect(lines()[0].next).toContain(`kumu live-poll ${url} --out `);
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
  // --copyright はスライドの live だけのオプション
  const { urls, stop, stderr } = await startLive(dir, "--copyright", "© Example");
  try {
    expect(stderr).toContain("live で開けるものが 1 つある");
    expect(stderr).not.toContain("b-canvas.json");
    const url = urls()[0]!;
    const page = await pickPage(url);
    expect(JSON.stringify(page)).toContain("--copyright はこの形式では使えません");
    expect(page.candidates.map((c) => c.openable)).toEqual([true, false]);
    expect((await fetch(url + "pick", { method: "POST", body: "i=1" })).status).toBe(400);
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
    expect(JSON.stringify(await firstSession(url))).toContain("表示できた");
  } finally { await stop(); }
}, 30_000);
