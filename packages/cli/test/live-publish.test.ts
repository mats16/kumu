import { afterEach, expect, spyOn, test } from "bun:test";
import fs, { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fontsCacheDir } from "@kumu/core/home";
import { DRIVE, GoogleClient, SLIDES, UPLOAD } from "@kumu/google";
import { NOTES_FIELDS } from "@kumu/slides-google/google/plan";
import { loadDeckWithFonts, prepareDeck } from "@kumu/slides-google/prepare-deck";
import { indexPageRequests } from "@kumu/slides-google/presentation/page-identity";
import { main } from "../src/cli.ts";
import { createSlides } from "../src/slide-publish.ts";
import { sha256, snapshotFs } from "../src/source-file.ts";
import { slideRevision } from "../src/live/server/slide-source.ts";
import { listen, type LocalServer } from "../src/live/server/listen.ts";
import { CHROME, firstSession, liveEvents, openChrome } from "./live-server.ts";

let server: LocalServer, dir: string;
afterEach(async () => {
  await server?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function start(client: GoogleClient, { feedback = false, deck = {}, content = {}, image = false, imageMode = 0o600, second = false } = {}) {
  dir = mkdtempSync(join(tmpdir(), "kumu-live-publish-"));
  const file = join(dir, "deck.json"), page = join(dir, "p.json");
  if (image) writeFileSync(join(dir, "logo.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=", "base64"), { mode: imageMode });
  if (second) writeFileSync(join(dir, "q.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "次" }));
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "発表", pages: second ? ["p.json", "q.json"] : ["p.json"], ...deck }));
  writeFileSync(page, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "内容", ...content }));
  server = await listen();
  await main(["live", file, "--no-open", "--company", "Acme", ...feedback ? ["--feedback"] : []], client, { server, pickerUrl: () => server.url });
  const url = server.url + "slides";
  const { previewId, revision } = await firstSession(url);
  const headers = { "Content-Type": "application/json", "X-Kumu-Preview": previewId, Origin: new URL(url).origin };
  const post = (body: object, path = "", extra = {}) => fetch(server.url + "api/slides/publish" + path, {
    method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify({ revision, ...body }),
  });
  return { file, page, url, post };
}

const create = { action: "new", name: "20261214_発表", folder: "root" };

test("公開はプレビューの版と保存先を検証し、認証エラーの本文を返さない", async () => {
  let calls = 0;
  const client = new GoogleClient({ fetch: async () => { calls++; return new Response("secret", { status: 403 }); }, token: "fake" });
  const { post, page } = await start(client, { feedback: true });
  expect((await post({}, "/plan")).status).toBe(200);
  expect((await post(create, "", { Origin: "https://example.com" })).status).toBe(403);
  expect((await post(create, "", { "X-Kumu-Preview": "old" })).status).toBe(409);
  expect((await post({ ...create, fileId: "other" })).status).toBe(400);
  expect((await post({ ...create, force: true })).status).toBe(400);
  expect((await post({ ...create, name: "発表" })).status).toBe(400);
  expect((await post({ ...create, folder: "https://example.com/" })).status).toBe(400);
  expect((await post({ ...create, folder: "https://example.com/folders/root" })).status).toBe(400);
  expect((await post({ ...create, folder: "https://drive.google.com/drive/folders/root/other" })).status).toBe(400);
  expect((await post({ action: "apply" })).status).toBe(409);
  expect(calls).toBe(0);
  const fail = await post(create, "", { "X-Kumu-Language": "en" });
  expect(fail.status).toBe(400);
  const msg = await fail.text();
  expect(msg).toContain("Google denied access");
  expect(msg).not.toContain("secret");
  expect(calls).toBe(1);
  client.token = async () => { throw Error("secret"); };
  const login = await (await post(create)).text();
  expect(login).toContain("gcloud auth application-default login");
  expect(login).not.toContain("secret");
  writeFileSync(page, readFileSync(page, "utf8").replace("内容", "変更"));
  expect((await post(create)).status).toBe(409);
});

test("作成の応答待ちに別タブからの二重作成を拒む", async () => {
  const uploaded = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const client = new GoogleClient({ token: "fake", fetch: async url => {
    if (!url.startsWith(UPLOAD)) throw Error(url);
    uploaded.resolve();
    await resume.promise;
    return new Response("error", { status: 400 });
  } });
  const { post } = await start(client);
  const first = post(create, "/../%70ublish");
  await uploaded.promise;
  try { expect((await post(create, "/../%70ublish")).status).toBe(409); }
  finally { resume.resolve(); }
  expect((await first).status).toBe(400);
});

test("存在しないアイコンは名前を伝え、応答本文を見せずにアップロード前に止める", async () => {
  const methods: string[] = [];
  const client = new GoogleClient({ token: "fake", fetch: async (_, init) => {
    methods.push(String(init.method));
    return new Response("secret", { status: 404 });
  } });
  const fetch = globalThis.fetch;
  globalThis.fetch = Object.assign((...args: Parameters<typeof fetch>) =>
    String(args[0]).startsWith("https://wsrv.nl/") ? Promise.resolve(new Response(null, { status: 404 })) : fetch(...args),
    { preconnect: fetch.preconnect });
  let post: Awaited<ReturnType<typeof start>>["post"];
  try {
    ({ post } = await start(client, { content: { body: [{ type: "list", icon: "nope:missing", items: ["本文"] }] } }));
  } finally { globalThis.fetch = fetch; }
  const res = await post(create, "", { "X-Kumu-Language": "en" });
  expect(res.status).toBe(400);
  const error = await res.text();
  expect(error).toContain("Icon not found: nope:missing");
  expect(error).not.toContain("secret");
  expect(methods).toEqual(["HEAD"]);
});

test("更新先の読み込み中にページが変わったら Google に書き込まない", async () => {
  const requests: string[] = [];
  const client = new GoogleClient({ token: "fake", fetch: async (url, init) => {
    requests.push(String(init.method));
    writeFileSync(page, readFileSync(page, "utf8").replace("内容", "変更"));
    return Response.json({ ...prepareDeck({ title: "内容" }, {}).pages, slides: [], revisionId: "1" });
  } });
  const { file, page, url, post } = await start(client);
  const events = await liveEvents(url);
  try {
    const { revision } = await events.next("session");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...manifest, remote: { google: { fileId: "existing" } } }));
    const next = await events.next("session", s => s.revision !== revision);
    expect((await post({ revision: next.revision, action: "apply", googleRevision: "1" })).status).toBe(409);
    expect(requests).toEqual(["GET"]);
  } finally { await events.close(); }
});

function google(themeName = "navy") {
  const pages = prepareDeck({ title: "内容" }, { themeName }).pages;
  const box = { magnitude: 3000000, unit: "EMU" };
  for (const pg of [...pages.masters, ...pages.layouts]) for (const e of pg.pageElements) {
    e.size = { width: box, height: box };
    e.transform = { translateX: Math.round(11.73 * 914400), translateY: Math.round(7.18 * 914400), scaleX: 0.3048, scaleY: 0.0853, unit: "EMU" };
  }
  const uploads: string[] = [], writes: string[] = [];
  const state = { rev: 1, comments: false, failMetadata: false, slides: [] as { objectId: string }[], onGuard() {}, onCreate() {} };
  const client = new GoogleClient({ token: "fake", fetch: async (url, init) => {
    if (url.startsWith(UPLOAD)) {
      state.onCreate();
      uploads.push(new TextDecoder().decode((init.body as Uint8Array).slice(0, 500)));
      return Response.json({ id: uploads.at(-1)!.includes("tmp_images") ? "carrier" : "created" });
    }
    if (url.startsWith(SLIDES + "/carrier?")) return Response.json({ slides: [{ pageElements: [{ image: { contentUrl: "https://example.org/logo.png" } }] }] });
    if (url.startsWith(DRIVE + "/files/carrier?")) return Response.json({});
    if (url === SLIDES + "/created:batchUpdate") {
      writes.push(String(init.body));
      return Response.json({ writeControl: { requiredRevisionId: String(++state.rev) } });
    }
    if (url.startsWith(SLIDES + "/created")) return Response.json({ ...pages, title: "Drive の発表", revisionId: String(state.rev),
      slides: url.includes("placeholder.type") ? [{ objectId: "keep_slide", pageElements: [{ shape: { placeholder: { type: "SLIDE_NUMBER" } } }] }] : state.slides });
    if (url.includes("/comments?")) {
      state.onGuard();
      return Response.json({ comments: state.comments ? [{ id: "unresolved" }] : [] });
    }
    if (url.includes("/revisions?")) return Response.json({ revisions: [{ id: "rev" }] });
    if (state.failMetadata && init.method === "PATCH" && String(init.body).includes("kumu_api_version"))
      return new Response("secret", { status: 403 });
    if (url.startsWith(DRIVE + "/files/created?")) return Response.json({});
    throw new Error(url);
  } });
  return { client, uploads, writes, state, pages };
}

const existing = { remote: { google: { fileId: "created" } } };
const apply = { action: "apply", googleRevision: "1" };

test("Google の応答待ちに JSON が読めなくなれば原稿の確認を促す", async () => {
  const { client } = google();
  const { page, post } = await start(client, { deck: existing });
  const send = client.fetch, requests: string[] = [];
  client.fetch = (url, init) => {
    requests.push(String(init.method));
    writeFileSync(page, '{"secret":');
    return send(url, init);
  };
  const res = await post(apply, "", { "X-Kumu-Language": "en" });
  expect(res.status).toBe(409);
  const message = await res.text();
  expect(message).toContain("local deck");
  expect(message).not.toContain("secret");
  expect(requests).toEqual(["GET"]);
});

const logo = { image: true, content: { body: [{ type: "image", src: "logo.png", w: 2, h: 1 }] } };

test.skipIf(process.getuid?.() === 0 || process.platform === "win32")("読めない手元の画像はファイル名を示してアップロード前に止める", async () => {
  const { client, uploads } = google();
  const { post } = await start(client, { ...logo, imageMode: 0 });
  const res = await post(create);
  expect(res.status).toBe(400);
  expect(await res.text()).toContain("手元の画像「logo.png」");
  expect(uploads).toEqual([]);
});

for (const conflict of [false, true]) {
  test(`一時画像の削除に失敗しても${conflict ? "更新の競合を伝える" : "作成した ID を保存する"}`, async () => {
    const { client, state } = google();
    const { file, post } = await start(client, { ...logo, deck: conflict ? existing : {} });
    const send = client.fetch, logs: string[] = [];
    client.err = line => logs.push(line);
    client.fetch = (url, init) => {
      if (init.method === "DELETE") return Promise.resolve(new Response("secret", { status: 403 }));
      if (conflict && url.endsWith(":batchUpdate")) {
        state.rev++;
        return Promise.resolve(new Response("secret", { status: 400 }));
      }
      return send(url, init);
    };
    const remove = fs.rmSync, leftovers: string[] = [];
    const cleanup = spyOn(fs, "rmSync").mockImplementation((path, options) => {
      if (typeof path !== "string" || !basename(path).startsWith("kumu-publish-")) return remove(path, options);
      leftovers.push(path);
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    });
    try {
      const res = await post(conflict ? apply : create, "", { "X-Kumu-Language": "en" });
      if (conflict) {
        expect(res.status).toBe(409);
        expect(await res.text()).toContain("reopen the publish dialog");
      } else {
        expect(await res.json()).toMatchObject({ linked: true, fileId: "created" });
        expect(JSON.parse(readFileSync(file, "utf8")).remote.google.fileId).toBe("created");
      }
      expect(leftovers).toHaveLength(1);
      expect(logs.join("\n")).toContain(leftovers[0]!);
      expect(logs.join("\n")).toContain("tmp_images");
      expect(logs.join("\n")).not.toContain("secret");
    } finally {
      cleanup.mockRestore();
      for (const path of leftovers) remove(path, { recursive: true, force: true });
    }
  });
}

test("ノートと説明の反映を知らせ、並べ替えでは移動前の位置で数えない", async () => {
  const { client, state } = google();
  const { file, post } = await start(client, { deck: { ...existing, description: "" }, content: { speakerNotes: "話すこと" }, second: true });
  const { loaded } = await loadDeckWithFonts(file, { company: "Acme" }, fontsCacheDir());
  const { hashes } = indexPageRequests(loaded.deck, loaded.requests);
  state.slides = loaded.deck.slides.map(id => ({ objectId: id + "h" + hashes[id] }));
  expect(await (await post({}, "/plan")).json()).toMatchObject({ rebuild: 0, notes: 1, description: true, moves: 0 });
  state.slides.reverse();
  expect(await (await post({}, "/plan")).json()).toMatchObject({ rebuild: 0, moves: 1, notes: null });
});

test("ノートの取得中に共同編集でページが増えたら、差分の確認と更新をやり直す", async () => {
  const { client, state, writes } = google();
  const { file, post } = await start(client, { deck: existing, content: { speakerNotes: "話すこと" } });
  const { loaded } = await loadDeckWithFonts(file, { company: "Acme" }, fontsCacheDir());
  const { hashes } = indexPageRequests(loaded.deck, loaded.requests);
  state.slides = loaded.deck.slides.map(id => ({ objectId: id + "h" + hashes[id] }));
  const send = client.fetch;
  client.fetch = async (url, init) => url.endsWith(NOTES_FIELDS)
    ? Response.json({ revisionId: "2", slides: [...state.slides, { objectId: "another" }] }) : send(url, init);
  expect((await post({}, "/plan")).status).toBe(409);
  expect((await post(apply)).status).toBe(409);
  expect(writes).toEqual([]);
});

test("Google の応答待ちに保存先が変われば、原稿変更として更新を止める", async () => {
  const { client, writes } = google();
  const { file, post } = await start(client, { deck: existing });
  const send = client.fetch;
  client.fetch = async (url, init) => {
    writeFileSync(file, readFileSync(file, "utf8").replace("created", "other"));
    return send(url, init);
  };
  const res = await post(apply, "", { "X-Kumu-Language": "en" });
  expect(res.status).toBe(409);
  expect(await res.text()).toContain("The deck changed");
  expect(writes).toEqual([]);
});

test("テーマを省略した原稿でも保存先の別テーマで組み直さない", async () => {
  const { client, pages, writes } = google("white");
  for (const pg of [...pages.masters, ...pages.layouts]) {
    const number = pg.pageElements[0];
    number.transform = { translateX: 914400, translateY: 914400, unit: "EMU" };
    number.description = 'kumu theme=white {"footer":{"pageNumber":{"x":1,"y":1}}}';
  }
  const { post } = await start(client, { deck: existing });
  expect(await (await post({}, "/plan")).json()).toMatchObject({ theme: "navy" });
  expect((await post(apply)).status).toBe(200);
  const changes = JSON.parse(writes[0]!).requests.flatMap((r: any) => r.updatePageElementTransform ?? []);
  expect(changes).toHaveLength(2);
  for (const change of changes)
    expect(change.transform).toMatchObject({ translateX: Math.round(11.73 * 914400), translateY: Math.round(7.18 * 914400) });
});

test("組版中の保存で、表示したページや保存先に後から読んだ原稿の版を付けない", async () => {
  const { client } = google();
  const { file, page } = await start(client, { deck: existing });
  const prepare = () => prepareDeck(file, { fs: snapshotFs(), company: "Acme" });
  const before = prepare(), root = JSON.parse(readFileSync(file, "utf8")), body = readFileSync(page, "utf8");
  writeFileSync(page, body.replace("内容", "次の内容"));
  const after = prepare();
  expect(slideRevision(before).revision).not.toBe(slideRevision(after).revision);
  expect(slideRevision(before).pageSources[0]![page]).toBe(sha256(body));
  expect(before.meta.fs.textSource(page).read()).toBe(body);
  const oldRevision = slideRevision(after).revision;
  for (const change of [{ description: "新しい説明" }, { theme_name: "white" }, { remote: { google: { fileId: "changed" } } }]) {
    writeFileSync(file, JSON.stringify({ ...root, ...change }));
    expect(slideRevision(prepare()).revision).not.toBe(oldRevision);
    expect(slideRevision(after).revision).toBe(oldRevision);
    expect(JSON.parse(after.meta.fs.readText(file))).toEqual(root);
  }
});

test("認証待ちに変更されて検証前に戻ったページも、確認した原稿から組む", async () => {
  const { client, writes } = google();
  const { file, page } = await start(client);
  const input = prepareDeck(file, { company: "Acme", fs: snapshotFs() }), saved = readFileSync(page, "utf8");
  writeFileSync(page, saved.replace("内容", "未確認の変更"));
  await createSlides(file, create.folder, create.name, { client, preview: { input, checkSource: () => writeFileSync(page, saved) } });
  expect(writes.join("")).toContain("内容");
  expect(writes.join("")).not.toContain("未確認の変更");
});

test("Google の応答待ちに元画像がなくなっても、確認した画像を運ぶ", async () => {
  const { client, state, uploads } = google();
  const { post } = await start(client, { deck: existing, ...logo });
  state.onGuard = () => rmSync(join(dir, "logo.png"), { force: true });
  expect((await post(apply)).status).toBe(200);
  expect(uploads[0]).toContain("tmp_images");
});

test("一時ファイル作成中だけ画像が差し替わっても、確認した画像でページを組む", async () => {
  const { client, writes } = google();
  const { file } = await start(client, logo);
  const input = prepareDeck(file, { company: "Acme", fs: snapshotFs() });
  slideRevision(input);
  const path = join(dir, "logo.png"), original = readFileSync(path);
  writeFileSync(path, "差し替え");
  await createSlides(file, create.folder, create.name, { client, preview: { input, checkSource: () => writeFileSync(path, original) } });
  expect(writes.join("")).toContain("i" + sha256(original).slice(7, 19));
});

test("確認した版が更新中に変わったら再確認を求め、Drive の記録エラーの本文は返さない", async () => {
  const { client, state, writes } = google();
  const { post } = await start(client, { deck: existing });
  expect(await (await post({}, "/plan")).json()).toMatchObject({ googleRevision: "1" });
  expect((await post({ action: "apply" })).status).toBe(409);
  state.onGuard = () => { state.rev = 2; };
  expect((await post(apply)).status).toBe(409);
  expect(writes).toHaveLength(0);
  state.comments = true;
  const conflict = await post({ ...apply, googleRevision: "2" }, "", { "X-Kumu-Language": "en" });
  expect(conflict.status).toBe(409);
  expect(await conflict.text()).toContain("reopen the publish dialog");
  state.comments = false;
  state.failMetadata = true;
  state.onGuard = () => {};
  const retry = await post({ ...apply, googleRevision: "2" });
  expect(writes.length).toBeGreaterThan(0);
  expect(retry.status).toBe(400);
  expect(await retry.text()).not.toContain("secret");
});

test("書き込みの直前と直後の共同編集は通信エラーと区別し、再確認を求める", async () => {
  const { client, state } = google();
  const { post } = await start(client, { deck: existing });
  const send = client.fetch;
  for (const when of ["変更なし", "直前", "直後"]) {
    client.fetch = async (url, init) => {
      if (!url.endsWith(":batchUpdate")) return send(url, init);
      if (when === "直前") state.rev++;
      if (when !== "直後") return new Response("secret", { status: 400 });
      const result = await send(url, init);
      state.rev++;
      return result;
    };
    const res = await post({ ...apply, googleRevision: String(state.rev) }, "", { "X-Kumu-Language": "en" });
    expect(res.status).toBe(when === "変更なし" ? 400 : 409);
    const message = await res.text();
    expect(message).not.toContain("secret");
    expect(message).toContain(when === "変更なし" ? "Google request failed" : "reopen the publish dialog");
  }
});

test("作成中に別の原稿に替わったら ID を書き込まず作成先を返す", async () => {
  const { client, state } = google();
  const { file, post } = await start(client);
  state.onCreate = () => writeFileSync(file, readFileSync(file, "utf8").replace("発表", "別の発表"));
  expect(await (await post(create)).json()).toMatchObject({ linked: false, fileId: "created" });
  expect(JSON.parse(readFileSync(file, "utf8")).remote).toBeUndefined();
});

test("ID の書き戻し直前に原稿か同じ内容のリンク先が替わっても上書きしない", async () => {
  const { client, state } = google();
  const { file } = await start(client);
  const original = readFileSync(file, "utf8"), other = join(dir, "other.json");
  writeFileSync(other, original);
  for (const relink of [false, true]) {
    writeFileSync(file, original);
    const input = prepareDeck(file, { company: "Acme", fs: snapshotFs() });
    let uploaded = false;
    state.onCreate = () => { uploaded = true; };
    const replacement = original.replace("発表", "別の発表");
    const result = await createSlides(file, create.folder, create.name, { client, preview: { input, checkSource() {
      if (!uploaded) return;
      if (relink) {
        rmSync(file);
        symlinkSync(other, file);
      } else writeFileSync(file, replacement);
    } } });
    expect(result).toMatchObject({ linked: false, made: { presentationId: "created" } });
    expect(readFileSync(file, "utf8")).toBe(relink ? original : replacement);
    expect(readFileSync(other, "utf8")).toBe(original);
    expect(readdirSync(dir).filter(name => name.endsWith(".tmp"))).toEqual([]);
  }
});

test.skipIf(!existsSync(CHROME))("公開中にデッキを単独ページに替えても共同編集の警告を残す", async () => {
  const { client, state } = google();
  const { url, file, page } = await start(client, { deck: existing });
  const chrome = await openChrome(join(dir, "profile"));
  const send = client.fetch, resume = Promise.withResolvers<void>();
  client.fetch = async (url, init) => {
    if (!url.endsWith(":batchUpdate")) return send(url, init);
    writeFileSync(file, readFileSync(page));
    await resume.promise;
    state.rev++;
    return new Response("secret", { status: 400 });
  };
  try {
    await chrome.open(url);
    await chrome.until('!!document.querySelector(".live-publish-button")', "公開ボタンが出ない");
    await chrome.click(".live-publish-button");
    await chrome.until('!!document.querySelector(".live-publish [type=submit]")', "更新確認が出ない");
    await chrome.click(".live-publish [type=submit]");
    await chrome.until('!document.querySelector(".live-publish-button")', "単独ページに替わらない");
    resume.resolve();
    await chrome.until('!!document.querySelector(".live-publish [role=alert]")', "公開結果が消えた");
    expect(await chrome.evaluate<string>('document.querySelector(".live-publish [role=alert]").textContent')).toMatch(/already be applied|反映済み/);
    expect(await chrome.evaluate('!!document.querySelector(".live-publish [type=submit]")')).toBe(false);
  } finally { resume.resolve(); await chrome.close(); }
}, 30000);

test.skipIf(!existsSync(CHROME))("公開ボタンで保存先と名前を確認し、作成後は同じファイルの差分を確認して更新する", async () => {
  const { client, uploads, writes, state } = google();
  const { url, file, post } = await start(client);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(url);
    const button = ".live-show + .live-publish-button", submit = ".live-publish [type=submit]";
    await chrome.until('!!document.querySelector(".live-show + .live-publish-button")', "スライドショーの右に公開ボタンが出ない");
    const width = await chrome.evaluate<number>("innerWidth");
    await chrome.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 680, deviceScaleFactor: 1, mobile: false });
    await chrome.until("innerWidth === 320", "画面幅が 320px にならない");
    expect(await chrome.evaluate(`(() => {
      const undo = document.querySelector(".live-publish-button").cloneNode(true);
      undo.className = "kumu-btn live-undo";
      document.querySelector(".live-show").before(undo);
      const fits = document.querySelector(".live-chat-toggle").getBoundingClientRect().right <= innerWidth;
      undo.remove();
      return fits;
    })()`)).toBe(true);
    await chrome.send("Emulation.clearDeviceMetricsOverride");
    await chrome.until(`innerWidth === ${width}`, "画面幅が元に戻らない");
    await chrome.click(button);
    await chrome.until('!!document.querySelector(".live-publish input")', "作成画面が出ない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-publish [name=name]").value')).toMatch(/^\d{8}_発表$/);
    await chrome.click(".live-publish [name=folder]");
    await chrome.send("Input.insertText", { text: "https://drive.google.com/drive/folders/target?usp=sharing" });
    expect(uploads).toHaveLength(0);
    const confirm = async () => {
      await chrome.click(submit);
      await chrome.until('!!document.querySelector(".live-publish :is([role=status], [role=alert])")', "公開結果が出ない");
      expect(await chrome.evaluate('document.querySelector(".live-publish [role=alert]")?.innerText')).toBeUndefined();
      expect(await chrome.evaluate('document.querySelector(".live-publish a").href')).toBe("https://docs.google.com/presentation/d/created/edit");
      await chrome.click(".live-publish footer button");
      await chrome.until('!document.querySelector(".live-publish")', "結果を閉じられない");
    };
    await confirm();
    expect(uploads[0]).toContain('"parents":["target"]');
    expect(uploads[0]).toContain("_発表");
    expect(JSON.parse(readFileSync(file, "utf8")).remote.google.fileId).toBe("created");
    expect((await post(create)).status).toBe(409);
    const created = writes.length;
    expect(created).toBeGreaterThan(0);
    await chrome.click(button);
    await chrome.until('document.querySelector(".live-publish a")?.textContent.includes("Drive の発表")', "更新対象が出ない");
    expect(writes).toHaveLength(created);
    await confirm();
    expect(writes.length).toBeGreaterThan(created);
    expect(writes.at(-1)).toContain("requiredRevisionId");
    expect(uploads).toHaveLength(1);
    await chrome.click(button);
    await chrome.until('!!document.querySelector(".live-publish [type=submit]")', "更新確認が出ない");
    state.rev++;
    await chrome.click(submit);
    await chrome.until('!!document.querySelector(".live-publish [role=alert]")', "共同編集で止まらない");
    expect(await chrome.evaluate('!!document.querySelector(".live-publish [type=submit]")')).toBe(false);
    await chrome.click(".live-publish footer button");
    await chrome.until('!document.querySelector(".live-publish")', "競合の表示を閉じられない");
    state.comments = true;
    await chrome.click(button);
    await chrome.until('!!document.querySelector(".live-publish [role=alert]")', "未解決コメントで止まらない");
    expect(await chrome.evaluate('!!document.querySelector(".live-publish [type=submit]")')).toBe(false);
  } finally { await chrome.close(); }
}, 30000);

test("HTML 単体の new が head に ID を足し、plan・apply が同じ ID を使う", async () => {
  dir = mkdtempSync(join(tmpdir(), "kumu-html-publish-"));
  const file = join(dir, "one.html");
  const raw = '\uFEFF<!doctype html>\r\n<html><head><title>運行</title></head><body><section data-slide id="one"><p>運行状況</p></section></body></html>';
  writeFileSync(file, raw);
  const { client, uploads, writes } = google();
  const command = (...args: string[]) => main([...args, file, "--copyright", "© Example"], client);
  await command("new","folder","20261216_Test");
  const saved = readFileSync(file,"utf8");
  expect(saved).toBe(raw.replace("</head>", '<meta name="kumu-google-file-id" content="created">\r\n</head>'));
  await expect(command("new","folder","20261216_Test")).rejects.toThrow("already has kumu-google-file-id");
  expect(uploads).toHaveLength(1);
  const before = writes.length;
  await command("plan");
  expect(writes).toHaveLength(before);
  await command("apply");
  expect(writes.length).toBeGreaterThan(before);
  expect(readFileSync(file,"utf8")).toBe(saved);
},30000);

test("HTML を公開中に編集した場合は原稿を上書きしない", async () => {
  dir = mkdtempSync(join(tmpdir(), "kumu-html-publish-"));
  const file = join(dir, "one.html");
  const raw = '<section data-slide id="one"><p>Original</p></section>';
  writeFileSync(file, raw);
  const { client, state } = google();
  const changed = raw.replace("Original", "Edited");
  state.onCreate = () => writeFileSync(file, changed);
  await main(["new", "folder", "20261216_Test", file, "--copyright", "© Example"], client);
  expect(readFileSync(file, "utf8")).toBe(changed);
}, 15000);

test("HTML の公開時は元のバイト列を検査し、文字化けしたノートを送信しない", async () => {
  dir = mkdtempSync(join(tmpdir(), "kumu-invalid-notes-"));
  const file = join(dir, "one.html");
  const { client, uploads, writes } = google();
  const raw = Buffer.concat([Buffer.from('<section data-slide id="one"><p>A</p><aside data-notes>'), Buffer.from([0x93, 0xfa]), Buffer.from("</aside></section>")]);
  writeFileSync(file, raw);
  for (const args of [["new", "folder", "20261216_Test"], ["plan"], ["apply"]])
    await expect(main([...args, file, "--copyright", "© Example"], client)).rejects.toThrow(/UTF-8/);
  expect(uploads).toHaveLength(0);
  expect(writes).toHaveLength(0);
  expect(readFileSync(file)).toEqual(raw);
});
