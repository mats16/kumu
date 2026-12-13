// kumu live をファイルなしで呼んだときの入力の選び方。
import { afterEach, expect, test } from "bun:test";
import { Hono } from "hono";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { main } from "../src/cli.ts";
import { listen } from "../src/live/server/listen.ts";
import { liveInputs, newInputs, pickInPage, type LiveCandidate, type PickData } from "../src/live/server/pick.ts";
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
    { file: "canvas.json", kind: "canvas", title: "構成図", detail: 1 },
    { file: "deck.json", kind: "slides", title: "見直し", detail: 2 },
    { file: "doc.json", kind: "docs", title: "報告", detail: "12 月 4 日" },
  ]);
});

test("文書だけでも一覧に残す", () => {
  expect(liveInputs(folder({ "doc.json": doc }))).toMatchObject([{ kind: "docs" }]);
});

test("live に文書を直接渡すと /docs を開き、編集用のオプションや API は受け付けない", async () => {
  const dir = folder({ "doc.json": doc, "b.md": "# はじめに\n\n本文。" });
  const file = join(dir, "doc.json");
  for (const flag of ["--claude", "--feedback"]) await expect(main(["live", file, flag])).rejects.toThrow("閲覧のみ");
  const { url, waitLines, stop } = await startLive(dir, file);
  try {
    expect(url).toEndWith("/docs");
    expect(await waitLines(1)).toEqual([{ url }]);
    const session = await firstSession(url);
    expect(session).toMatchObject({ kind: "docs", error: "", title: doc.name });
    expect(session.pickerUrl).toBeUndefined();
    expect(session.mode).toBeUndefined();
    for (const path of ["chat", "feedback", "apply"]) {
      expect((await fetch(new URL("/api/docs/" + path, url), { method: "POST" })).status).toBe(404);
    }
  } finally { await stop(); }
}, 30_000);

test("候補は殻の JSON に逃がして埋め込み、文書のカードも選べる", async () => {
  const server = await listen(0);
  try {
    pickInPage(server, () => [{ file: "a.json", kind: "slides", title: "</script><b>&", detail: "" }, { file: "doc.json", kind: "docs", title: "報告", detail: "" }], "/tmp", false, async () => {});
    const html = await (await fetch(server.url)).text();
    expect(html).not.toContain("</script><b>");
    const data = JSON.parse(/id="kumu-boot">([^<]*)<\/script>/.exec(html)![1]!);
    expect(data.pick.candidates[1].incompatible).toBeUndefined();
    expect(data.pick.candidates[0].title).toBe("</script><b>&");
  } finally { await server.close(); }
});

test("外部 Agent と Claude の同時指定はファイルを選ぶ前に止まる", async () => {
  await expect(main(["live", "--feedback", "--claude"])).rejects.toThrow("--claude と --feedback");
});

test("ページで選ぶと選んだファイルを返し、よそのオリジンからは選べず、フォルダも開かせない", async () => {
  const said: string[] = [];
  console.error = (s: string) => said.push(s);
  const list: LiveCandidate[] = [{ file: "canvas.json", kind: "canvas", title: "", detail: "" }, { file: "deck.json", kind: "slides", title: "", detail: "" }, { file: "doc.json", kind: "docs", title: "", detail: "" }];
  const server = await listen(0);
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
    expect((await fetch(url + "pick", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "id=../doc.json" })).status).toBe(400);
    expect(await (await post({ origin: url.slice(0, -1) })).json()).toEqual({ path: "/slides" });
    expect(picked).toMatchObject(list[1]!);
    expect((await fetch(url)).status).toBe(200);
  } finally { await server.close(); }
});

test("ファイルなしの live も使えないオプションは選択前に止まる", async () => {
  await expect(main(["live", "--out", "/tmp"])).rejects.toThrow("live に --out は使えない");
});

const startLive = (dir: string, ...flags: string[]) => start(["live", ...flags, "--no-open", "--port", "0"], { cwd: dir });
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
      expect((await pickPage(url)).candidates.length).toBe(4);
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

test("ファイルシステムが同名と判定する表紙・原稿の名前を使わない", () => {
  const dir = folder({ "Canvas.json": canvas, "Deck.json": deck, "01-COVER.json": "既存" });
  const [slides, board] = newInputs(dir);
  for (const name of [slides!.file, slides!.create!.cover!, board!.file]) expect(existsSync(join(dir, name))).toBe(false);
});

test("新規原稿の起動に失敗した場合も、作成済みのファイルをそのまま開き直せる", async () => {
  const dir = folder({}), server = await listen(0);
  let first = true;
  try {
    pickInPage(server, () => [...liveInputs(dir), ...newInputs(dir)], dir, false, async () => {
      if (first) { first = false; throw Error("初回の組み立てに失敗"); }
    });
    const id = (await pickPage(server.url)).candidates[0]!.id;
    const result = await (await pick(server.url, id)).json();
    expect(result.error).toContain("deck.json を作成しました");
    const current = result.pick.candidates[0];
    expect(current.file).toBe("deck.json");
    expect(current.create).toBeUndefined();
    expect((await (await pick(server.url, id)).json()).pick.candidates[0].id).toBe(current.id);
    expect(await (await pick(server.url, current.id)).json()).toEqual({ path: "/slides" });
    expect(readdirSync(dir).sort()).toEqual(["01-cover.json", "deck.json"]);
  } finally { await server.close(); }
});

test("新規作成の直前に同名ファイルができても、既存ファイルが起動中に移動しても、最新の候補を返す", async () => {
  const dir = folder({}), server = await listen(0), file = join(dir, "canvas.json");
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

test("モデル一覧の読み込み中も原稿を切り替えられる", async () => {
  const server = await listen(0);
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

test("未完了の指示を持つ Canvas は新規作成でも切り替えず、受信と完了の後で切り替える", async () => {
  const dir = folder({ "canvas.json": validCanvas });
  const { url, stop } = await startLive(dir, "--feedback");
  try {
    const { candidates } = await pickPage(url);
    const create = candidates.find((c) => c.create && c.kind === "canvas")!.id;
    expect((await pick(url, candidates[0]!.id)).status).toBe(200);
    const { input } = await firstSession(url + "canvas");
    const endpoint = url + "api/canvas/feedback", headers = { "content-type": "application/json" };
    const sent = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ prompt: "修正", revision: input.revision }) });
    expect(sent.status).toBe(200);
    const { id } = await sent.json();
    for (const status of ["received", "completed"]) {
      expect((await pick(url, create)).status).toBe(409);
      expect(existsSync(join(dir, "canvas-2.json"))).toBe(false);
      expect((await (await fetch(endpoint + "/next")).json()).feedback.id).toBe(id);
      expect((await fetch(endpoint + "/" + id, { method: "PATCH", headers, body: JSON.stringify({ status }) })).status).toBe(200);
    }
    expect((await pick(url, create)).status).toBe(200);
    expect((await firstSession(url + "canvas")).file).toEndWith("canvas-2.json");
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
    expect(await (await pick(url, candidates[2]!.id)).json()).toEqual({ path: "/canvas" });
    expect(JSON.stringify(await firstSession(url + "canvas"))).toContain("表示できた");
    expect((await waitLines(1)).map((l) => l.url)).toEqual([url + "canvas"]);
    expect(lines()[0].next).toContain(`kumu live-poll ${url}canvas --out `);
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
  const { urls, stop } = await startLive(dir, "--copyright", "© Example");
  try {
    const url = urls()[0]!;
    const page = await pickPage(url);
    expect(page.candidates[1]!.incompatible).toEqual(["--copyright"]);
    expect(page.candidates.map((c) => !c.incompatible)).toEqual([true, false, true, false]);
    expect((await pick(url, page.candidates[1]!.id)).status).toBe(400);
  } finally { await stop(); }
}, 30_000);

test("候補が 1 つでも選択画面から新規作成でき、-- で始まる名前もファイルとして開く", async () => {
  const dir = folder({ "--draft.json": validCanvas });
  const { url, stop } = await startLive(dir);
  try {
    const { candidates } = await pickPage(url);
    expect(candidates.map((c) => c.file)).toEqual(["--draft.json", "deck.json", "canvas.json"]);
    expect(await (await pick(url, candidates[0]!.id)).json()).toEqual({ path: "/canvas" });
    expect(JSON.stringify(await firstSession(url + "canvas"))).toContain("表示できた");
  } finally { await stop(); }
}, 30_000);

test("別のデッキに切り替えると旧デッキの提案を破棄し、指示の待ち受けも終了する", async () => {
  const dir = folder({
    "deck.json": { ...deck, pages: ["a.json"] },
    "other.json": { ...deck, name: "共有ページ", pages: ["a.json"] },
    "a.json": { apiVersion: "slides/v1", kind: "page", title: "見直し", body: [{ type: "text", text: "元" }] },
  });
  const { url, stop } = await startLive(dir, "--feedback");
  try {
    const { candidates } = await pickPage(url);
    expect((await pick(url, candidates[0]!.id)).ok).toBe(true);
    const base = url + "api/slides/";
    const old = (await firstSession(url + "slides")).previewId;
    const proposal = await (await fetch(base + "proposals", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: "a.json#/body/0", variants: [{ id: "alt", label: "別案", value: { type: "text", text: "別案" } }] }),
    })).json();
    expect(proposal.status).toBe("pending");
    const signal = AbortSignal.timeout(5000);
    const decision = fetch(base + "proposals/" + proposal.id + "?wait=1", { signal }).then((r) => r.json());
    const next = fetch(base + "feedback/next?wait=1", { signal }).then((r) => r.json());
    await Bun.sleep(50);
    expect((await pick(url, candidates.find((c) => c.file === "other.json")!.id)).ok).toBe(true);
    expect(await decision).toMatchObject({ id: proposal.id, status: "discarded" });
    expect(await next).toEqual({ feedback: null });
    const oldTab = await fetch(base + "apply", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ file: proposal.file, pointer: proposal.pointer, baseHash: proposal.baseHash,
        value: { type: "text", text: "別案" }, proposalId: proposal.id, variantId: "alt" }),
    });
    expect(oldTab.status).toBe(409);
    expect(JSON.parse(readFileSync(join(dir, "a.json"), "utf8")).body[0].text).toBe("元");
    const fresh = (await firstSession(url + "slides")).previewId;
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

test("同じポートで Canvas とスライドを作成し、文書を開いても両方の URL と監視を保つ", async () => {
  const dir = folder({});
  const { url, stop } = await startLive(dir, "--claude");
  try {
    const page = await pickPage(url);
    expect(readdirSync(dir)).toEqual([]);
    expect(page.candidates.map((c) => c.file)).toEqual(["deck.json", "canvas.json"]);
    for (const index of [1, 0]) {
      const c = page.candidates[index]!;
      expect(await (await pick(url, c.id)).json()).toEqual({ path: "/" + c.kind });
      expect((await pick(url, c.id)).status).toBe(400);
    }
    expect(liveInputs(dir).map((c) => c.kind)).toEqual(["canvas", "slides"]);
    writeFileSync(join(dir, "doc.json"), JSON.stringify(doc));
    writeFileSync(join(dir, "b.md"), "文書の本文。");
    const { candidates } = await pickPage(url);
    const document = candidates.find((c) => c.kind === "docs")!;
    expect(await (await pick(url, document.id)).json()).toEqual({ path: "/docs" });
    for (const kind of ["slides", "canvas", "docs"]) {
      expect((await fetch(url + kind)).url).toBe(url + kind);
      const session = await firstSession(url + kind);
      expect(session).toMatchObject({ kind, error: "" });
      expect(session.input).toBeTruthy();
      if (kind !== "docs") expect(session.mode).toBe("claude");
    }
    const original = await firstSession(url + "canvas");
    const stream = await liveEvents(url + "canvas");
    writeFileSync(join(dir, "canvas.json"), JSON.stringify(validCanvas));
    await stream.next("session", (s) => s.title === validCanvas.name);
    await stream.close();
    const second = candidates.find((c) => c.file === "canvas-2.json")!;
    const permissions = (await fetch(url + "api/canvas/permissions/test", { signal: AbortSignal.timeout(5000) })).body!.getReader();
    expect((await permissions.read()).done).toBe(false);
    expect(await (await pick(url, second.id)).json()).toEqual({ path: "/canvas" });
    expect((await permissions.read()).done).toBe(true);
    const reopened = await firstSession(url + "canvas");
    expect(reopened.file).toEndWith("canvas-2.json");
    expect(reopened.input.revision).not.toBe(original.input.revision);
    expect((await firstSession(url + "slides")).kind).toBe("slides");
  } finally { await stop(); }
}, 30_000);

test("文書だけのフォルダで既存名を避け、選択中に同名ファイルができても上書きしない", async () => {
  const dir = folder({ "doc.json": doc, "deck.json": "{", "01-cover.json": "元の表紙" });
  const { url, stop } = await startLive(dir, "--copyright", "例");
  try {
    const page = await pickPage(url);
    expect(page.candidates.map((c) => c.file)).toEqual(["doc.json", "deck-2.json", "canvas.json"]);
    expect(page.candidates.map((c) => !c.incompatible)).toEqual([true, true, false]);
    writeFileSync(join(dir, "deck-2.json"), "先に作った原稿");
    const post = (i: number) => pick(url, page.candidates[i]!.id);
    expect((await post(2)).status).toBe(400);
    expect((await post(1)).status).toBe(400);
    expect(readFileSync(join(dir, "deck-2.json"), "utf8")).toBe("先に作った原稿");
    expect(readdirSync(dir).sort()).toEqual(["01-cover.json", "deck-2.json", "deck.json", "doc.json"]);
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
  const { url, stop } = await startLive(cwd, "--live-root", root);
  try {
    const top = await pickPage(url);
    expect(top.folders).toEqual([sub]);
    const query = "?dir=" + encodeURIComponent(sub);
    const page = await pickPage(url + query);
    expect(page.candidates.map((c) => c.file)).toEqual(["canvas.json", "deck.json", "canvas-2.json"]);
    const open = (id: string) => fetch(url + "pick" + query, { method: "POST", body: new URLSearchParams({ id }) });
    expect((await pick(url, top.candidates[0]!.id)).ok).toBe(true);
    expect((await open(top.candidates[0]!.id)).status).toBe(400);
    expect((await open(page.candidates[0]!.id)).ok).toBe(true);
    expect(await firstSession(url + "canvas")).toMatchObject({ title: "別の図", pickerUrl: "/" + query });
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

test("live の起点は環境変数より引数を優先する", async () => {
  const cwd = folder({}), root = folder({ "canvas.json": validCanvas });
  for (const flags of [[], ["--live-root", "."]]) {
    const { url, stop } = await start(["live", "--no-open", "--port", "0", ...flags], { cwd, liveRoot: root });
    try {
      const page = await pickPage(url);
      expect(page.candidates.filter((c) => !c.create).map((c) => c.file)).toEqual(flags.length ? [] : ["canvas.json"]);
    } finally { await stop(); }
  }
}, 30_000);
