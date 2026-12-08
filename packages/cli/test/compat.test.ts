// 既存のデッキとの互換（#11）: テーマのファイルがないデッキ、アイコンの名前、テーマのファイルの確かめ。
import { afterEach, expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkIcons, chosen, pagesOf } from "@kumu/slides-google/google/build";
import { pageKey } from "@kumu/slides-google/google/notes";
import { DRIVE, GoogleClient, SLIDES, UPLOAD } from "@kumu/google";
import { main as slidesMain } from "../src/slides.ts";
import { renderIcon } from "@kumu/slides-core/icons";
import { loadDeck } from "@kumu/slides-google/engine";
import { readTheme, themePages } from "@kumu/slides-core/theme";
import { themeDiff } from "@kumu/slides-google/google/theme";
const BUILTIN_THEMES = join(import.meta.dir, "../../slides-core/themes"); // 組み込みのテーマの JSON（まとめた JS にはない）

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
  const f = join(dir, "acme.json");
  writeFileSync(f, readFileSync(join(BUILTIN_THEMES, "navy.json")));
  return [f, readTheme(f, nodeFs())];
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
  return async (selected: string) => {
    const logs: string[] = [];
    console.log = (s: string) => void logs.push(s);
    await main(["plan", "pid", file, selected, "--copyright", "© Example"], client);
    return JSON.parse(logs.join("\n"));
  };
}

test("ベースを選ぶ plan は依存する spotlight も更新し、spotlight だけの選択と無関係なページの凍結は保つ", async () => {
  const file = join(dir, "spot-deck.json"), base = join(dir, "base.json"), spot = join(dir, "spot.json"), other = join(dir, "other.json");
  const write = (f: string, o: object) => writeFileSync(f, JSON.stringify({ apiVersion: "slides/v1", kind: "page", ...o }));
  const writeDeck = (pages: string[]) => write(file, { kind: "deck", name: "強調", pages });
  const writeBase = (text: string) => write(base, { title: "ベース", body: [{ type: "tag", id: "b", text }] });
  writeDeck([base, spot, other]);
  writeBase("前の本文");
  write(spot, { type: "spotlight", base, focus: ["b"] });
  write(other, { title: "無関係なページ" });
  const old = await loadDeck(file, { copyright: "© Example", run: "r0" });
  const [, hashes] = pagesOf(old.deck, old.requests);
  const names = Object.fromEntries(Object.entries(old.deck.pageNames).map(([name, sid]) => [sid, name]));
  const snapshot = { ...old.pages, slides: old.deck.slides.map((sid) => ({ objectId: `${sid}k${pageKey(names[sid]!)}h${hashes[sid]}`, pageElements: [] })) };
  const plan = mockPlan(file, snapshot);
  writeBase("直した本文");
  expect(await plan(base)).toMatchObject({ rebuild: [1, 2], frozen: [] });
  write(other, { title: "選んでいない変更" });
  expect(await plan(base)).toMatchObject({ rebuild: [1, 2], frozen: [3] });
  expect(await plan(spot)).toMatchObject({ rebuild: [2], frozen: [1, 3] });
  writeDeck([spot, other]);
  expect(await plan(base)).toMatchObject({ rebuild: [1], frozen: [2] }); // 元のページを並べなくても、依存するページを選べる
});

test.each(["page", "element"])("%s のベースはパスで選び、別の場所の同名ファイルは更新しない", async (kind) => {
  const folder = join(dir, kind), shared = join(folder, "shared"), outside = join(folder, "outside");
  mkdirSync(shared, { recursive: true });
  mkdirSync(outside);
  const file = join(folder, "deck.json"), base = join(shared, "base.json"), other = join(folder, "base.json"), spot = join(folder, "spot.json"), sibling = join(folder, "sibling.json");
  const write = (f: string, o: object) => writeFileSync(f, JSON.stringify({ apiVersion: "slides/v1", kind: "page", ...o }));
  const writeBase = (text: string) => write(base, kind === "page" ? { title: "元のページ", body: [{ type: "tag", id: "b", text }] } : { kind, type: "tag", id: "b", text });
  write(file, { kind: "deck", name: "パスで選ぶ", pages: [other, spot, sibling] });
  writeBase("前の本文");
  write(other, { title: "無関係な base.json" });
  for (const f of [spot, sibling]) write(f, { type: "spotlight", base, focus: ["b"] });
  const old = await loadDeck(file, { copyright: "© Example", run: "r0" });
  const [, hashes] = pagesOf(old.deck, old.requests);
  const names = Object.fromEntries(Object.entries(old.deck.pageNames).map(([name, sid]) => [sid, name]));
  const snapshot = { ...old.pages, slides: old.deck.slides.map((sid) => ({ objectId: `${sid}k${pageKey(names[sid]!)}h${hashes[sid]}`, pageElements: [] })) };
  const plan = mockPlan(file, snapshot);
  writeBase("直した本文");
  write(other, { title: "選んでいない変更" });
  expect(await plan(join(shared, "..", "shared", "base.json"))).toMatchObject({ rebuild: [2, 3], frozen: [1] });
  expect(await plan(spot)).toMatchObject({ rebuild: [2], frozen: [1, 3] });
  expect(await plan(other)).toMatchObject({ rebuild: [1], frozen: [2, 3] });
  const absent = join(outside, "base.json"), absentSpot = join(outside, "spot.json"), element = join(outside, "tag.json");
  write(absent, { title: "同名でも対象ではない" });
  write(absentSpot, { type: "spotlight", base, focus: ["b"] });
  write(element, { kind: "element", type: "tag", text: "無関係な要素" });
  await expect(plan(absent)).rejects.toThrow("deck.json に並んでおらず、spotlight の base でもない");
  await expect(plan(absentSpot)).rejects.toThrow("deck.json に並んでおらず、spotlight の base でもない");
  await expect(plan(element)).rejects.toThrow("spotlight の base のときだけ");
});

test.each(["page", "element"])("%s の symlink/.. のベースは、OS が読んだ実体で選ぶ", async (kind) => {
  const folder = join(dir, `symlink-${kind}`), real = join(folder, "real"), file = join(folder, "deck.json");
  mkdirSync(join(real, "sub"), { recursive: true });
  symlinkSync(join(real, "sub"), join(folder, "link"), "dir");
  const raw = `${folder}/link/../base.json`, base = join(real, "base.json"), root = join(folder, "base.json"), spot = join(folder, "spot.json"), alias = join(folder, "alias.json");
  const write = (f: string, o: object) => writeFileSync(f, JSON.stringify({ apiVersion: "slides/v1", kind: "page", ...o }));
  const writeBase = (text: string) => write(base, kind === "page" ? { title: "元のページ", body: [{ type: "tag", id: "b", text }] } : { kind, type: "tag", id: "b", text });
  write(file, { kind: "deck", name: "実体で選ぶ", pages: [root, spot] });
  writeBase("前の本文");
  write(root, { title: "無関係なページ" });
  write(spot, { type: "spotlight", base: raw, focus: ["b"] });
  symlinkSync(spot, alias);
  const old = await loadDeck(file, { copyright: "© Example", run: "r0" });
  expect(old.deck.pageBases[old.deck.slides[1]!]).toBe(raw);
  const [, hashes] = pagesOf(old.deck, old.requests);
  const names = Object.fromEntries(Object.entries(old.deck.pageNames).map(([name, sid]) => [sid, name]));
  const snapshot = { ...old.pages, slides: old.deck.slides.map((sid) => ({ objectId: `${sid}k${pageKey(names[sid]!)}h${hashes[sid]}`, pageElements: [] })) };
  const plan = mockPlan(file, snapshot);
  writeBase("直した本文");
  write(root, { title: "選んでいない変更" });
  expect(await plan(root)).toMatchObject({ rebuild: [1], frozen: [2] });
  for (const selected of [base, raw, alias]) expect(await plan(selected)).toMatchObject({ rebuild: [2], frozen: [1] });
  rmSync(base);
  expect(() => chosen([root], old.deck, null, { fileKind: () => "page", specNames: () => [], themePath: () => null })).toThrow("ファイルの実体を確認できない");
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
  const plan = async (...more: string[]) => {
    const logs: string[] = [];
    console.log = (s: string) => void logs.push(s);
    await main(["plan", "pid", PAGE, "--copyright", "© Example", "--assets", ASSETS, ...more], client);
    console.log = print;
    return JSON.parse(logs.join("\n"));
  };
  expect(await plan()).toMatchObject({ theme: [], rebuild: [1] });
  expect(heads.map((u) => u.replace("https://api.iconify.design/", "")).sort()).toEqual(["tabler/circle-check.svg", "tabler/database.svg"]);
  expect((await plan("--theme-dir", dirname(file))).theme).toEqual(["INVERSE"]);
  expect(heads.length).toBe(2); // 確かめた名前は、もう問い合わせない
});

test("plan・build は残すページのアイコンを確かめず、new は作る前に全ページを確かめる", async () => {
  const file = join(dir, "partial.json");
  const first = join(dir, "first.json"), second = join(dir, "second.json");
  const page = (path: string, title: string, icon: string) => writeFileSync(path, JSON.stringify({
    apiVersion: "slides/v1", kind: "page", title, body: [{ type: "list", icon, items: ["本文"] }],
  }));
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "部分更新", theme_name: "navy", pages: [first, second] }));
  page(first, "前", "tabler:database");
  page(second, "残すページ", "tabler:circle-check");
  const old = await loadDeck(file, { copyright: "© Example", run: "r0" });
  const [, hashes] = pagesOf(old.deck, old.requests);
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
  expect(await command("plan", "pid", file, first)).toMatchObject({ rebuild: [1], frozen: [2] });
  expect(await command("build", "pid", file, first)).toMatchObject({ rebuilt: [1], frozen: [2] });
  expect(heads).toEqual(["https://api.iconify.design/tabler/database.svg"]);
  expect(writes.length).toBeGreaterThan(0);
  writes.length = 0;
  await expect(command("plan", "pid", file, second)).rejects.toThrow("アイコンがない: nope:missing");
  await expect(command("build", "pid", file, second)).rejects.toThrow("アイコンがない: nope:missing");
  expect(writes).toEqual([]);
  const absent = snapshot.slides.pop()!;
  await expect(command("plan", "pid", file, first)).rejects.toThrow("アイコンがない: nope:missing"); // 未作成のページは選んでいなくても作る
  snapshot.slides.push(absent);
  absent.pageElements = [{ shape: { text: { textElements: [{ textRun: { style: { link: { pageObjectId: snapshot.slides[0]!.objectId } } } }] } } }];
  await expect(command("build", "pid", file, first)).rejects.toThrow("アイコンがない: nope:missing"); // 作り直す先へのリンクを持つページも確かめる
  absent.pageElements = [];
  expect(writes).toEqual([]);
  await expect(command("new", "folder", "20261203_test", file)).rejects.toThrow("アイコンがない: nope:missing");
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
  await expect(checkIcons(["nope:x"], undefined, client, iconsCacheFile)).rejects.toThrow("アイコンがない: nope:x。名前は https://icon-sets.iconify.design/ で探す");
  await checkIcons(["flaky:x", "busy:x"], undefined, client, iconsCacheFile);
  expect(errs).toEqual([
    "警告: アイコンの名前を確かめられなかった: busy:x（503）。組むときに Slides API が取れなければ止まる",
    "警告: アイコンの名前を確かめられなかった: flaky:x（fetch failed）。組むときに Slides API が取れなければ止まる",
  ]);
  expect(() => readFileSync(iconsCacheFile)).toThrow(); // 確かめられなかった名前は覚えない
});

test("new: 作る前に確認できなかったアイコンは同じ実行では取り直さず、次の実行で取り直す", async () => {
  const file = join(dir, "new-once.json");
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "一度だけ確かめる", body: [{ type: "list", icon: "tabler:database", items: ["本文"] }] }));
  const deck = themePages("navy", readTheme(join(BUILTIN_THEMES, "navy.json"), nodeFs()));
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
  const command = () => main(["new", "folder", "20261203_test", file, "--copyright", "© Example", "--company", "Example"], client);
  await command();
  expect({ heads, uploads, trashed }).toEqual({ heads: 1, uploads: 1, trashed: 0 });
  expect(batches).toBeGreaterThan(0);
  expect(warnings.filter((s) => s.includes("アイコンの名前を確かめられなかった")).length).toBe(1);
  expect(() => readFileSync(iconsCacheFile)).toThrow(); // 回線の失敗を成功のキャッシュに残さない
  await expect(command()).rejects.toThrow("アイコンがない: tabler:database");
  expect({ heads, uploads, trashed }).toEqual({ heads: 2, uploads: 1, trashed: 0 });
});

test("react-icons の名前: 理由と Iconify の名前の候補を返して止める", () => {
  expect(() => renderIcon("TbDatabase", "000000")).toThrow('react-icons のアイコン（TbDatabase）は組めない。Iconify の名前（"tabler:database"）に書き換え、https://icon-sets.iconify.design/ で同じ図柄か確かめる');
  expect(() => renderIcon("TbSquareNumber1", "000000")).toThrow('"tabler:square-number-1"');
  expect(() => renderIcon("SiGooglecloud", "000000")).toThrow('"simple-icons:googlecloud"');
  expect(() => renderIcon("FaBeer", "000000")).toThrow('Iconify の名前（"tabler:database" など）');
});

test("テーマのファイル: spec と同じ形の確かめ（v2 の色の名前を読んだあと）で止める", () => {
  const bad = (o: object) => {
    const f = join(dir, "bad.json");
    writeFileSync(f, JSON.stringify({ apiVersion: "slides/v1", kind: "theme", ...o }));
    return () => readTheme(f, nodeFs());
  };
  expect(bad({ fonts: "x" })).toThrow("（theme）: 知らないキー fonts（近いもの: font。書けるもの: description・font・mono・copyright・company・cornerRadius・colors・footer・badgeSlot・pageLayouts・cover・divider。");
  expect(bad({ cover: [{ tone: "dim" }] })).toThrow("（theme）.cover: ");
  expect(bad({ cover: [{ layout: "Title" }] })).toThrow("（theme）.cover: "); // 会社のテンプレートのレイアウトの名前は書けない
  expect(bad({ colors: { INVERSE: "12345" } })).toThrow("（theme）.colors: ");
});

process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
