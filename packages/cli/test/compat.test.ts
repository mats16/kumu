import { readCss } from "../../../tools/css-fixture.ts";
// 既存のデッキとの互換（#11）: テーマのファイルがないデッキ、アイコンの名前、テーマのファイルの確かめ。
import { afterEach, expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { checkIcons } from "@kumu/slides-google/google/icons";
import { indexPageRequests, pageKey } from "@kumu/slides-google/presentation/page-identity";
import { pickPages } from "@kumu/slides-google/presentation/page-selection";
import { DRIVE, GoogleClient, SLIDES, UPLOAD } from "@kumu/google";
import { readDeckPages } from "../src/slide-pages.ts";
import { main as kumu } from "../src/cli.ts";
import { main as slidesMain } from "../src/slides.ts";
import { rejectReactIcon } from "@kumu/elements/icons";
import { loadDeck } from "@kumu/slides-google/prepare-deck";
import { themePages } from "@kumu/slides-core/theme";
const BUILTIN_THEMES = join(import.meta.dir, "../../slides-core/themes"); // 組み込みのテーマの CSS（まとめた JS にはない）

const ROOT = join(import.meta.dir, "..", "..", "..");
const PAGE = join(ROOT, "fixtures/samples/list.json"); // Iconify のアイコンを使うページ
const ASSETS = join(ROOT, "fixtures/assets");
const print = console.log;
let iconsCacheFile: string;
const main = (argv: string[], client: GoogleClient) => slidesMain(argv, client, { iconsCacheFile });
const dir = mkdtempSync(join(tmpdir(), "kumu-compat-"));

afterEach(() => {
  console.log = print;
});

/** navy の値で、テーマの名前だけ acme のファイル（ほかの人のテーマの代わり） */
function acme(): [string, Record<string, any>] {
  const f = join(dir, "acme.css");
  writeFileSync(f, readFileSync(join(BUILTIN_THEMES, "navy.css")));
  return [f, readCss(f, nodeFs())];
}

function mockPlan(file: string, snapshot: object) {
  const client = new GoogleClient({
    token: "test",
    fetch: async (url, init) => {
      if (init.method === "GET" && url.startsWith(`${SLIDES}/pid?`)) return Response.json({ ...snapshot, revisionId: "1" });
      if (url.includes("/revisions?")) return Response.json({ revisions: [{ id: "rev" }] });
      if (url.includes("/comments?")) return Response.json({ comments: [] });
      if (url.includes("fields=appProperties")) return Response.json({ appProperties: {} });
      throw new Error(`知らない呼び出し: ${init.method} ${url}`);
    },
  });
  return Object.assign(async (pages: string) => {
    const logs: string[] = [];
    console.log = (s: string) => void logs.push(s);
    await main(["plan", file, "--pages", pages, "--copyright", "© Example"], client);
    return JSON.parse(logs.join("\n"));
  }, { client });
}

const remote = { google: { fileId: "pid" } };

test.each(["plan", "apply"])("%s は Google の応答待ちに書き出し先が変わったら更新前に止める", async (command) => {
  const file = join(dir, "retarget.json");
  const deck = { apiVersion: "slides/v1", kind: "deck", name: "書き出し先の変更", pages: [PAGE], remote };
  writeFileSync(file, JSON.stringify(deck));
  const api = mockPlan(file, { get slides() {
    writeFileSync(file, JSON.stringify({ ...deck, remote: { google: { fileId: "other" } } }));
    return [];
  } });
  await expect(main([command, file, "--copyright", "© Example"], api.client)).rejects.toThrow("changed while waiting for Google");
});

test("plan は Google の応答待ちにページが入れ替わっても組んだページのファイルと題を出す", async () => {
  const file = join(dir, "swap.json");
  const swap = (name: string) => writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "差替え", pages: [name], remote }));
  for (const name of ["before.json", "after.json"]) {
    writeFileSync(join(dir, name), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: name }));
  }
  swap("before.json");
  const old = await loadDeck(file, { copyright: "© Example" });
  const plan = mockPlan(file, { ...old.pages, get slides() { swap("after.json"); return []; } });
  expect((await plan("1")).selected).toEqual([{ page: 1, file: "after.json", title: "after.json" }]);
});

test("plan・apply は symlink/.. を含む入力でも組むファイルと同じ remote とページを読む", async () => {
  const folder = join(dir, "root-identity"), elsewhere = join(folder, "elsewhere");
  mkdirSync(join(elsewhere, "child"), { recursive: true });
  symlinkSync(join(elsewhere, "child"), join(folder, "alias"));
  const arg = `${folder}/alias/../deck.JSON`, file = resolve(arg);
  writeFileSync(join(elsewhere, "deck.JSON"), JSON.stringify({ apiVersion: "docs/v1", body: "missing.md", remote: { google: { fileId: "wrong" } } }));
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "正しいデッキ", pages: ["p.json"], remote }));
  writeFileSync(join(folder, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "正しい本文" }));
  const loaded = await loadDeck(file, { copyright: "© Example", run: "r0" }), plan = await mockPlan(arg, { ...loaded.pages, slides: [] })("1");
  expect(plan.presentationId).toBe("pid");
  expect(plan.selected).toEqual([{ page: 1, file: "p.json", title: "正しい本文" }]);
  for (const command of ["plan", "apply"]) {
    const calls: string[] = [];
    const client = new GoogleClient({ token: "test", fetch: async (url) => { calls.push(url); return new Response("通信の境界", { status: 400 }); } });
    await expect(kumu([command, arg, "--copyright", "© Example"], client)).rejects.toThrow("通信の境界");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toStartWith(`${SLIDES}/pid?`);
  }
});

test("plan・apply はページ指定を Google に通信する前に検証し、new は拡張子のない入力を拒む", async () => {
  const folder = join(dir, "pages-before-google"), file = join(folder, "deck.json");
  mkdirSync(folder);
  writeFileSync(join(folder, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "本文" }));
  writeFileSync(join(folder, "sub.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "内側", pages: ["p.json"] }));
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "外側", pages: ["sub.json"], remote }));
  const calls: string[] = [];
  const client = new GoogleClient({ token: "test", fetch: async (url) => { calls.push(url); throw new Error("通信してはいけない"); } });
  for (const command of ["plan", "apply"]) {
    for (const selection of ["0", "1.5", "1,", "nope"]) {
      await expect(main([command, file, "--pages", selection], client)).rejects.toThrow("--pages");
    }
    await expect(main([command, file, "--pages", "2"], client)).rejects.toThrow("the deck has 1 page");
  }
  await expect(main(["new", "folder", "20261212_題", join(folder, "deck")], client)).rejects.toThrow("requires a .json input file");
  expect(calls).toEqual([]);
});

test("plan・apply は一番外の deck.json の remote だけを読み、ない・URL・知らない種類・ページのファイルは Google を呼ぶ前に止める", async () => {
  const folder = join(dir, "remote"), file = join(folder, "deck.json"), inner = join(folder, "sub.json"), page = join(folder, "p.json");
  mkdirSync(folder);
  const write = (f: string, o: object) => writeFileSync(f, JSON.stringify({ apiVersion: "slides/v1", ...o }));
  write(page, { kind: "page", title: "本文" });
  write(inner, { kind: "deck", name: "内側", pages: ["p.json"], remote: { google: { fileId: "inner" } } }); // 内側のデッキを単独で組むときのもの
  const calls: string[] = [];
  const none = new GoogleClient({ token: "t", fetch: async (url) => { calls.push(url); throw new Error(`Google を呼んだ: ${url}`); } });
  const run = (cmd: string, f: string, client = none) => main([cmd, f, "--copyright", "© Example"], client);
  write(file, { kind: "deck", name: "外側", pages: ["sub.json"], publish: remote });
  await expect(main(["new", "folder", "20261208_題", file], none)).rejects.toThrow(/publish.*remote/);
  await expect(run("apply", file)).rejects.toThrow(/publish.*remote/);
  for (const cmd of ["plan", "apply"]) {
    write(file, { kind: "deck", name: "外側", pages: ["sub.json"] });
    await expect(run(cmd, file)).rejects.toThrow(`${file} is missing remote.google.fileId. Create a deck with kumu new <Drive-folder> <YYYYMMDD_name> ${file}`);
    write(file, { kind: "deck", name: "外側", pages: ["sub.json"], remote: { google: { fileId: "https://docs.google.com/presentation/d/1AbC-_x/edit#slide=id.p" } } });
    await expect(run(cmd, file)).rejects.toThrow('remote: Use the ID from the URL for google.fileId: "fileId": "1AbC-_x"');
    write(file, { kind: "deck", name: "外側", pages: ["sub.json"], remote: { gogle: { fileId: "1AbC" } } });
    await expect(run(cmd, file)).rejects.toThrow("Unknown destination gogle (Did you mean google? Allowed destinations: google)");
    await expect(run(cmd, page)).rejects.toThrow(`${cmd} requires deck.json (kind: deck)`);
  }
  expect(calls).toEqual([]);
  write(file, { kind: "deck", name: "外側", pages: ["sub.json"], remote: { google: { fileId: "pid" } } });
  const old = await loadDeck(file, { copyright: "© Example", run: "r0" });
  const logs: string[] = [];
  console.log = (s: string) => void logs.push(s);
  await run("plan", file, mockPlan(file, { ...old.pages, slides: [] }).client); // 内側の inner を読めば、知らない呼び出しで止まる
  console.log = print;
  expect(JSON.parse(logs.join("\n"))).toMatchObject({ presentationId: "pid", url: "https://docs.google.com/presentation/d/pid/edit", rebuild: [1] });
});

test("元のページを番号で選ぶ plan は、それを base にした spotlight も選んで理由を出し、spotlight だけの選択と無関係なページの凍結は保つ", async () => {
  const file = join(dir, "spot-deck.json"), base = join(dir, "base.json"), spot = join(dir, "spot.json"), other = join(dir, "other.json");
  const write = (f: string, o: object) => writeFileSync(f, JSON.stringify({ apiVersion: "slides/v1", kind: "page", ...o }));
  const writeDeck = (pages: string[]) => write(file, { kind: "deck", name: "強調", pages, remote });
  const writeBase = (text: string) => write(base, { title: "ベース", body: [{ type: "tag", id: "b", text }] });
  writeDeck([base, spot, other]);
  writeBase("前の本文");
  write(spot, { type: "spotlight", base, focus: ["b"] });
  write(other, { title: "無関係なページ" });
  expect(readDeckPages(file).rows.map((r) => r.json.file)).toEqual(["base.json", "spot.json", "other.json"]);
  const old = await loadDeck(file, { copyright: "© Example", run: "r0" });
  const { hashes } = indexPageRequests(old.deck, old.requests);
  const names = Object.fromEntries(Object.entries(old.deck.pageNames).map(([name, sid]) => [sid, name]));
  const snapshot = { ...old.pages, slides: old.deck.slides.map((sid) => ({ objectId: `${sid}k${pageKey(names[sid]!)}h${hashes[sid]}`, pageElements: [] })) };
  const plan = mockPlan(file, snapshot);
  writeBase("直した本文");
  expect(await plan("1")).toMatchObject({ url: "https://docs.google.com/presentation/d/pid/edit", rebuild: [1, 2], frozen: [],
    selected: [{ page: 1, file: "base.json", title: "ベース" }, { page: 2, file: "spot.json", spotlightOf: 1 }] }); // file と title は kumu pages と同じ
  write(other, { title: "選んでいない変更" });
  expect(await plan("1")).toMatchObject({ rebuild: [1, 2], frozen: [3] });
  expect(await plan("2")).toMatchObject({ rebuild: [2], frozen: [1, 3], selected: [{ page: 2, file: "spot.json" }] });
  expect((await plan("2")).selected[0].spotlightOf).toBeUndefined();
  expect(pickPages([2, 1, 1], old.deck).selected).toEqual([{ page: 1 }, { page: 2 }]);
  await expect(plan("4")).rejects.toThrow("--pages 4: the deck has 3 pages. Use page numbers from 1 to 3");
  writeDeck([spot, other]);
  expect(await plan("1")).toMatchObject({ rebuild: [1], frozen: [2] }); // 元のページを並べないなら、spotlight のページを番号で選ぶ
});

test.each(["page", "element"])("%s のベースと同じ名前の別のファイルのページを選んでも、spotlight は足さない", async (kind) => {
  const folder = join(dir, kind), shared = join(folder, "shared");
  mkdirSync(shared, { recursive: true });
  const file = join(folder, "deck.json"), base = join(shared, "base.json"), other = join(folder, "base.json"), spot = join(folder, "spot.json"), sibling = join(folder, "sibling.json");
  const write = (f: string, o: object) => writeFileSync(f, JSON.stringify({ apiVersion: "slides/v1", kind: "page", ...o }));
  const writeBase = (text: string) => write(base, kind === "page" ? { title: "元のページ", body: [{ type: "tag", id: "b", text }] } : { kind, type: "tag", id: "b", text });
  write(file, { kind: "deck", name: "パスで選ぶ", pages: [other, spot, sibling], remote });
  writeBase("前の本文");
  write(other, { title: "無関係な base.json" });
  for (const f of [spot, sibling]) write(f, { type: "spotlight", base, focus: ["b"] });
  const old = await loadDeck(file, { copyright: "© Example", run: "r0" });
  const { hashes } = indexPageRequests(old.deck, old.requests);
  const names = Object.fromEntries(Object.entries(old.deck.pageNames).map(([name, sid]) => [sid, name]));
  const snapshot = { ...old.pages, slides: old.deck.slides.map((sid) => ({ objectId: `${sid}k${pageKey(names[sid]!)}h${hashes[sid]}`, pageElements: [] })) };
  const plan = mockPlan(file, snapshot);
  writeBase("直した本文");
  write(other, { title: "選んでいない変更" });
  expect(await plan("2,3")).toMatchObject({ rebuild: [2, 3], frozen: [1] }); // base がデッキに並んでいないので、spotlight を番号で選ぶ
  expect(await plan("2")).toMatchObject({ rebuild: [2], frozen: [1, 3] });
  expect(await plan("1")).toMatchObject({ rebuild: [1], frozen: [2, 3] });
});

test.each(["page", "element"])("%s の symlink/.. のベースは、OS が読んだ実体で選ぶ", async (kind) => {
  const folder = join(dir, `symlink-${kind}`), real = join(folder, "real"), file = join(folder, "deck.json");
  mkdirSync(join(real, "sub"), { recursive: true });
  symlinkSync(join(real, "sub"), join(folder, "link"), "dir");
  const raw = `${folder}/link/../base.json`, base = join(real, "base.json"), root = join(folder, "base.json"), spot = join(folder, "spot.json");
  const write = (f: string, o: object) => writeFileSync(f, JSON.stringify({ apiVersion: "slides/v1", kind: "page", ...o }));
  const writeBase = (text: string) => write(base, kind === "page" ? { title: "元のページ", body: [{ type: "tag", id: "b", text }] } : { kind, type: "tag", id: "b", text });
  write(file, { kind: "deck", name: "実体で選ぶ", pages: [root, spot], remote });
  writeBase("前の本文");
  write(root, { title: "無関係なページ" });
  write(spot, { type: "spotlight", base: raw, focus: ["b"] });
  const old = await loadDeck(file, { copyright: "© Example", run: "r0" });
  expect(old.deck.pageBases[old.deck.slides[1]!]).toBe(raw);
  const { hashes } = indexPageRequests(old.deck, old.requests);
  const names = Object.fromEntries(Object.entries(old.deck.pageNames).map(([name, sid]) => [sid, name]));
  const snapshot = { ...old.pages, slides: old.deck.slides.map((sid) => ({ objectId: `${sid}k${pageKey(names[sid]!)}h${hashes[sid]}`, pageElements: [] })) };
  const plan = mockPlan(file, snapshot);
  writeBase("直した本文");
  write(root, { title: "選んでいない変更" });
  expect(await plan("1")).toMatchObject({ rebuild: [1], frozen: [2] }); // 字面で .. を縮めると、root と同じパスに見える
  expect(await plan("2")).toMatchObject({ rebuild: [2], frozen: [1] });
  rmSync(base);
  expect(() => pickPages([1], old.deck)).toThrow("cannot resolve the file");
});

test("テーマのファイルがないデッキ: デッキが持つ値で組み、ファイルで組んだときと同じ要求（ページのハッシュ）になる", async () => {
  const [file, t] = acme();
  const o = { copyright: "© Example", company: "Example", themeName: "acme", run: "r0", assetsDirs: [ASSETS] };
  const byFile = await loadDeck(PAGE, { ...o, themeDirs: [dirname(file)] });
  const byDeck = await loadDeck(PAGE, { ...o, themeFromDeck: themePages("acme", t) });
  expect(byDeck.requests).toEqual(byFile.requests);
});

test("plan: テーマのファイルがなければデッキの値で組み、マスターは書き換えない。ファイルがあれば違いを出す", async () => {
  const [file, t] = acme();
  const deck = themePages("acme", { ...t, INVERSE: "112233" }); // 画面のテーマビルダーで色を替えたデッキ
  const heads: string[] = [];
  const client = new GoogleClient({
    token: "test",
    fetch: async (url, init) => {
      if (init.method === "HEAD") return heads.push(url), new Response("", { status: 200 });
      if (url.startsWith(`${DRIVE}/files/`) && url.includes("/revisions?")) return Response.json({ revisions: [{ id: "rev" }] });
      if (url.startsWith(`${DRIVE}/files/`) && url.includes("/comments?")) return Response.json({ comments: [] });
      if (url.includes("fields=appProperties")) return Response.json({ appProperties: {} });
      if (init.method === "GET" && url.startsWith(`${SLIDES}/pid?`)) return Response.json({ ...deck, revisionId: "1", slides: [] });
      throw new Error(`知らない呼び出し: ${init.method} ${url}`);
    },
  });
  iconsCacheFile = join(dir, "icons_ok");
  const deckFile = join(dir, "list-deck.json");
  writeFileSync(deckFile, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "一覧", pages: [PAGE], remote }));
  const plan = async (...more: string[]) => {
    const logs: string[] = [];
    console.log = (s: string) => void logs.push(s);
    await main(["plan", deckFile, "--copyright", "© Example", "--assets", ASSETS, ...more], client);
    console.log = print;
    return JSON.parse(logs.join("\n"));
  };
  expect(await plan()).toMatchObject({ theme: [], rebuild: [1] });
  expect(heads.map((u) => u.replace("https://api.iconify.design/", "")).sort()).toEqual(["tabler/circle-check.svg", "tabler/database.svg"]);
  expect((await plan("--theme-dir", dirname(file))).theme).toEqual(["INVERSE"]);
  expect(heads.length).toBe(2); // 確かめた名前は、もう問い合わせない
});

test("plan・apply は残すページのアイコンを確かめず、new は作る前に全ページを確かめる", async () => {
  const file = join(dir, "partial.json");
  const first = join(dir, "first.json"), second = join(dir, "second.json");
  const page = (path: string, title: string, icon: string) => writeFileSync(path, JSON.stringify({
    apiVersion: "slides/v1", kind: "page", title, body: [{ type: "list", icon, items: ["本文"] }],
  }));
  const partial = { apiVersion: "slides/v1", kind: "deck", name: "部分更新", theme_name: "navy", pages: [first, second] };
  writeFileSync(file, JSON.stringify({ ...partial, remote }));
  page(first, "前", "tabler:database");
  page(second, "残すページ", "tabler:circle-check");
  const old = await loadDeck(file, { copyright: "© Example", run: "r0" });
  const { hashes } = indexPageRequests(old.deck, old.requests);
  const names = Object.fromEntries(Object.entries(old.deck.pageNames).map(([name, sid]) => [sid, name]));
  const snapshot = { ...old.pages, slides: old.deck.slides.map((sid) => ({ objectId: `${sid}k${pageKey(names[sid]!)}h${hashes[sid]}`, pageElements: [] as Record<string, any>[] })) };
  page(first, "直したページ", "tabler:database");
  page(second, "保存しない変更", "nope:missing");
  let rev = 1;
  const heads: string[] = [], writes: string[] = [];
  const client = new GoogleClient({
    token: "test",
    err: () => {},
    fetch: async (url, init) => {
      if (init.method === "HEAD") {
        heads.push(url);
        return new Response(null, { status: url.includes("/nope/") ? 404 : 200 });
      }
      if (init.method === "GET" && url.startsWith(`${SLIDES}/pid?`)) return Response.json({ ...snapshot, revisionId: String(rev) });
      if (url.includes("/revisions?")) return Response.json({ revisions: [{ id: "rev" }] });
      if (url.includes("/comments?")) return Response.json({ comments: [] });
      if (url.includes("fields=appProperties")) return Response.json({ appProperties: {} });
      if (init.method === "POST" && url.endsWith(":batchUpdate")) {
        writes.push(url);
        return Response.json({ writeControl: { requiredRevisionId: String(++rev) } });
      }
      if (init.method === "PATCH" && url.startsWith(DRIVE)) return Response.json({});
      throw new Error(`知らない呼び出し: ${init.method} ${url}`);
    },
  });
  iconsCacheFile = join(dir, "icons_partial");
  const command = async (...args: string[]) => {
    const logs: string[] = [];
    console.log = (s: string) => void logs.push(s);
    await main([...args, "--copyright", "© Example"], client);
    return JSON.parse(logs.join("\n"));
  };
  expect(await command("plan", file, "--pages", "1")).toMatchObject({ rebuild: [1], frozen: [2] });
  expect(writes).toEqual([]);
  expect(await command("apply", file, "--pages", "1")).toMatchObject({ rebuilt: [1], frozen: [2] });
  expect(heads).toEqual(["https://api.iconify.design/tabler/database.svg"]);
  expect(writes.length).toBeGreaterThan(0);
  writes.length = 0;
  await expect(command("plan", file, "--pages", "2")).rejects.toThrow("Icon not found: nope:missing");
  await expect(command("apply", file, "--pages", "2")).rejects.toThrow("Icon not found: nope:missing");
  expect(writes).toEqual([]);
  const absent = snapshot.slides.pop()!;
  await expect(command("plan", file, "--pages", "1")).rejects.toThrow("Icon not found: nope:missing"); // 未作成のページは選んでいなくても作る
  snapshot.slides.push(absent);
  absent.pageElements = [{ shape: { text: { textElements: [{ textRun: { style: { link: { pageObjectId: snapshot.slides[0]!.objectId } } } }] } } }];
  await expect(command("apply", file, "--pages", "1")).rejects.toThrow("Icon not found: nope:missing"); // 作り直す先へのリンクを持つページも確かめる
  absent.pageElements = [];
  expect(writes).toEqual([]);
  const fresh = join(dir, "partial-new.json");
  writeFileSync(fresh, JSON.stringify(partial)); // remote があると、new はアイコンを確かめる前に止まる
  await expect(command("new", "folder", "20261203_test", fresh)).rejects.toThrow("Icon not found: nope:missing");
  expect(writes).toEqual([]); // 上げる呼び出しは上の fetch が断るので、404 より先ならテストが失敗する
});

test("checkIcons: ない名前は止め、確かめられない名前は警告して組む", async () => {
  iconsCacheFile = join(dir, "icons_check");
  const errs: string[] = [];
  const client = new GoogleClient({
    err: (s) => void errs.push(s),
    fetch: async (url) => {
      if (url.includes("/nope/")) return new Response("", { status: 404 });
      if (url.includes("/flaky/")) throw new TypeError("fetch failed");
      return new Response("", { status: 503 });
    },
  });
  await expect(checkIcons(["nope:x"], undefined, client, iconsCacheFile)).rejects.toThrow("Icon not found: nope:x. Look up its name at https://icon-sets.iconify.design/");
  await checkIcons(["flaky:x", "busy:x"], undefined, client, iconsCacheFile);
  expect(errs).toEqual([
    "Warning: could not verify icon name busy:x (503). The build will stop if the Slides API cannot fetch it",
    "Warning: could not verify icon name flaky:x (fetch failed). The build will stop if the Slides API cannot fetch it",
  ]);
  expect(() => readFileSync(iconsCacheFile)).toThrow(); // 確かめられなかった名前は覚えない
});

test("new: 作る前に確認できなかったアイコンは同じ実行では取り直さず、次の実行で取り直す。作ったデッキの ID を deck.json に書き戻し、あれば作らずに止める", async () => {
  const elsewhere = join(dir, "new-elsewhere"), alias = join(dir, "new-alias"), pageFile = join(dir, "new-once-page.json");
  mkdirSync(join(elsewhere, "child"), { recursive: true });
  symlinkSync(join(elsewhere, "child"), alias);
  const arg = `${alias}/../new-once.JSON`, file = resolve(arg);
  writeFileSync(pageFile, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "一度だけ確かめる", body: [{ type: "list", icon: "tabler:database", items: ["本文"] }] }));
  const source = { apiVersion: "slides/v1", kind: "deck", name: "一度だけ", pages: [pageFile], remote: {} };
  writeFileSync(file, JSON.stringify(source, null, "\t") + "\n");
  const decoy = JSON.stringify({ ...source, name: "別のデッキ" });
  writeFileSync(join(elsewhere, "new-once.JSON"), decoy);
  const deck = themePages("navy", readCss(join(BUILTIN_THEMES, "navy.css"), nodeFs()));
  const box = { magnitude: 3000000, unit: "EMU" }; // 白紙のデッキのページ番号の枠（styles が置き直す）
  for (const pg of [...deck.masters, ...deck.layouts]) for (const e of pg.pageElements) e.size = { width: box, height: box };
  let heads = 0, uploads = 0, batches = 0, trashed = 0;
  const warnings: string[] = [];
  const client = new GoogleClient({
    token: "test",
    err: (s) => void warnings.push(s),
    fetch: async (url, init) => {
      if (init.method === "HEAD") return new Response(null, { status: ++heads === 1 ? 503 : 404 });
      if (init.method === "GET" && url.startsWith(SLIDES)) // strip は、足したページにページ番号の枠ができたかを読み直す
        return Response.json({ ...deck, slides: url.includes("placeholder.type") ? [{ objectId: "keep_slide", pageElements: [{ shape: { placeholder: { type: "SLIDE_NUMBER" } } }] }] : [] });
      if (url.startsWith(`${UPLOAD}?uploadType=multipart`)) { uploads++; return Response.json({ id: "created" }); }
      if (url.endsWith(":batchUpdate")) { batches++; return Response.json({}); }
      if (url.includes("/revisions?")) return Response.json({ revisions: [{ id: "rev" }] });
      if (url.includes("fields=appProperties")) return Response.json({ appProperties: {} }); // 前に組んだ custom components（複製したばかりなのでない）
      if (init.method === "PATCH") {
        if (JSON.parse(String(init.body)).trashed) trashed++;
        return Response.json({});
      }
      if (url.startsWith("https://wsrv.nl/")) return new Response(null, { status: 200 });
      throw new Error(`知らない呼び出し: ${init.method} ${url}`);
    },
  });
  iconsCacheFile = join(dir, "icons_once");
  console.log = () => {};
  const command = () => main(["new", "folder", "20261203_test", arg, "--copyright", "© Example", "--company", "Example"], client);
  await command();
  expect({ heads, uploads, trashed }).toEqual({ heads: 1, uploads: 1, trashed: 0 });
  expect(batches).toBeGreaterThan(0);
  expect(warnings.filter((s) => s.includes("could not verify icon name")).length).toBe(1);
  expect(() => readFileSync(iconsCacheFile)).toThrow(); // 回線の失敗を成功のキャッシュに残さない
  const written = { ...source, remote: { google: { fileId: "created" } } };
  expect(readFileSync(file, "utf8")).toBe(JSON.stringify(written, null, "\t") + "\n"); // ほかのキー・字下げ・末尾の改行を保つ
  expect(readFileSync(join(elsewhere, "new-once.JSON"), "utf8")).toBe(decoy);
  await expect(command()).rejects.toThrow(`${file} already has remote.google.fileId (created). Run kumu apply ${file} to rebuild that file`);
  expect({ heads, uploads }).toEqual({ heads: 1, uploads: 1 }); // 作る前に止まる
  writeFileSync(file, JSON.stringify({ ...source, remote: undefined }));
  await expect(command()).rejects.toThrow("Icon not found: tabler:database");
  expect({ heads, uploads, trashed }).toEqual({ heads: 2, uploads: 1, trashed: 0 });
  await expect(main(["new", "folder", "20261203_test", pageFile, "--copyright", "© Example"], client)).rejects.toThrow("new requires deck.json (kind: deck)");
});

test("react-icons の名前: 理由と Iconify の名前の候補を返して止める", () => {
  expect(() => rejectReactIcon("TbDatabase")).toThrow('Unsupported react-icons icon (TbDatabase). Use an Iconify name ("tabler:database") and verify the icon at https://icon-sets.iconify.design/');
  expect(() => rejectReactIcon("TbSquareNumber1")).toThrow('"tabler:square-number-1"');
  expect(() => rejectReactIcon("SiGooglecloud")).toThrow('"simple-icons:googlecloud"');
  expect(() => rejectReactIcon("FaBeer")).toThrow('Iconify name (e.g. "tabler:database")');
});

test("CSS テーマのプロパティ・パターン・色の誤りを止める", () => {
  const bad = (declarations: string) => {
    const f = join(dir, "bad.css");
    writeFileSync(f, `:root { ${declarations} }`);
    return () => readCss(f, nodeFs());
  };
  expect(bad("font-famly: x")).toThrow("Use font-family");
  expect(bad('--cover: [{"tone":"dim"}]')).toThrow(" (theme).cover: ");
  expect(bad('--cover: [{"layout":"Title"}]')).toThrow(" (theme).cover: ");
  expect(bad("--inverse: #12345")).toThrow("#RRGGBB");
});

process.on("exit", () => rmSync(dir, { recursive: true, force: true }));

test("comments は全スレッドを読み、Google の順と原稿の順、引用候補と位置不明を区別する", async () => {
  mkdirSync(join(dir, "d"));
  const file = join(dir, "d", "comments.json");
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "レビュー", pages: [PAGE], remote: { google: { fileId: "pid" } } }));
  const slideId = `slide_k${pageKey("list")}h0123456789abcdef`;
  const text = { textElements: [{ textRun: { content: "  対" } }, { textRun: { content: "象です \n" } }] };
  const plainTextQuote = "対象です";
  const headPost = { content: "変更", author: { displayName: "著者" } };
  const ranges = [{ startIndex: 2, endIndex: 4 }];
  const client = new GoogleClient({ token: "test", fetch: async (url, init) => {
    expect(init.method).toBe("GET");
    expect(url).toStartWith(`${SLIDES}/pid?commentsViewMode=COMMENTS_VIEW_MODE_INCLUDED&fields=title,comments,slides(objectId,commentAnchors,`);
    expect(url).toContain("notesPage(objectId,commentAnchors,notesProperties(speakerNotesObjectId),pageElements(objectId,shape(text)))");
    return Response.json({ slides: [
      { objectId: "p", pageElements: [{ objectId: "table1", shape: { text } }],
        commentAnchors: [{ anchorId: "shape", objectAnchors: [{ objectId: "table1", shapeTextAnchors: { ranges } }] }] },
      { objectId: slideId, pageElements: [{ objectId: "table1:00001", table: { tableRows: [{ tableCells: [{ text }, { text }] }, {}] } }],
        slideProperties: { notesPage: {
          objectId: "notes-page", notesProperties: { speakerNotesObjectId: "speaker" },
          pageElements: [{ objectId: "header", shape: { text } }, { objectId: "speaker", shape: { text } }],
          commentAnchors: [{ anchorId: "note", objectAnchors: [{ objectId: "speaker", shapeTextAnchors: { ranges } }] }],
        } },
        commentAnchors: [
          { anchorId: "cell", objectAnchors: [{ objectId: "table1:00001", tableCellAnchors: { cellRanges: [{ cellLocation: { columnIndex: 1 }, ranges }] } }] },
          { anchorId: "page", objectAnchors: [{ objectId: slideId }] },
        ] },
    ], comments: [
      { commentId: "1", anchorId: "cell", plainTextQuote, headPost, replies: [{ content: "確認" }, { deleted: true }] },
      { commentId: "2", status: "RESOLVED", plainTextQuote, headPost },
      { commentId: "3", anchorId: "removed", headPost }, { headPost: { deleted: true } },
      { commentId: "4", anchorId: "page", headPost }, { commentId: "5", anchorId: "shape", headPost },
      { commentId: "6", anchorId: "note", plainTextQuote, headPost },
    ] });
  } });
  let result: any;
  console.log = s => { result = JSON.parse(s); };
  await kumu(["comments", file], client);
  const [a, b, c, page, shape, note] = result.comments;
  expect(result.comments).toHaveLength(6);
  expect(a).toMatchObject({ id: "1", author: "著者", resolved: false, content: "変更", replies: [{ content: "確認" }] });
  expect(a.location).toEqual({ match: "anchor", candidates: [{ page: 2, slideId, firstText: "対象です", source: { page: 1, file: expect.stringMatching(/list\.json$/) },
    elements: [{ elementId: "table1:00001", row: 1, column: 2, ranges, text: "  対象です \n" }] }] });
  expect(b.resolved).toBe(true);
  expect(b.location.match).toBe("quote");
  expect(note.location).toEqual({ match: "anchor", candidates: [{ ...a.location.candidates[0], notesPageId: "notes-page",
    elements: [{ elementId: "speaker", ranges, text: "  対象です \n" }] }] });
  expect(b.location.candidates).toHaveLength(3);
  expect(b.location.candidates[2].elements).toEqual([{ elementId: "speaker", text: "  対象です \n" }]);
  expect(c.location).toEqual({ match: "unknown", candidates: [] });
  expect(page.location).toEqual({ match: "anchor", candidates: [{ ...a.location.candidates[0], elements: [] }] });
  expect(shape.location.candidates[0].elements).toEqual([{ elementId: "table1", text: "  対象です \n", ranges }]);
  for (const thread of [a, shape]) {
    const { text, ranges: [range] } = thread.location.candidates[0].elements[0];
    expect(text.slice(range.startIndex, range.endIndex)).toBe("対象");
  }
  await kumu(["comments", "https://docs.google.com/presentation/d/pid/edit"], client);
  expect(result.comments[0].location.candidates[0].source).toBeUndefined();
});

test("comments は空白だけの図形にタイトルか説明を使い、文字範囲には元の空白を残す", async () => {
  const shape = { text: { textElements: [{ textRun: { content: " \n" } }] } };
  const ranges = [{ startIndex: 0, endIndex: 1 }];
  const client = new GoogleClient({ token: "test", fetch: async () => Response.json({
    slides: [{ objectId: "slide", pageElements: [
      { objectId: "first", shape, title: "凡例", description: "補足" },
      { objectId: "second", shape, title: " ", description: "注釈" },
    ], commentAnchors: [
      { anchorId: "objects", objectAnchors: [{ objectId: "first" }, { objectId: "second" }] },
      { anchorId: "range", objectAnchors: [{ objectId: "first", shapeTextAnchors: { ranges } }] },
    ] }],
    comments: [
      { anchorId: "objects", headPost: {} }, { anchorId: "range", headPost: {} },
      { plainTextQuote: "注釈", headPost: {} },
    ],
  }) });
  let result: any;
  console.log = s => { result = JSON.parse(s); };
  await kumu(["comments", "pid"], client);
  const [objects, range, quote] = result.comments.map((c: any) => c.location.candidates[0]);
  expect(objects.firstText).toBe("凡例");
  expect(objects.elements).toEqual([{ elementId: "first", text: "凡例" }, { elementId: "second", text: "注釈" }]);
  expect(range.elements).toEqual([{ elementId: "first", text: " \n", ranges }]);
  expect(quote.elements).toEqual([{ elementId: "second", text: "注釈" }]);
});
