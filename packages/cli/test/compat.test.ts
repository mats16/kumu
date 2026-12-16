// 既存のデッキとの互換（#11）: テーマのファイルがないデッキ、アイコンの名前、テーマのファイルの確かめ。
import { afterEach, expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkIcons } from "@kumu/slides-google/google/icons";
import { GoogleClient, SLIDES } from "@kumu/google";
import { main as slidesMain } from "../src/slides.ts";
import { rejectReactIcon } from "@kumu/elements/icons";
import { loadDeck } from "@kumu/slides-google/prepare-deck";
import { readTheme } from "@kumu/elements/theme";
import { themePages } from "@kumu/slides-core/theme";
const BUILTIN_THEMES = join(import.meta.dir, "../../elements/themes"); // 組み込みのテーマの JSON（まとめた JS にはない）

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
  return Object.assign(async (pages: string) => {
    const logs: string[] = [];
    console.log = (s: string) => void logs.push(s);
    await main(["plan", file, "--pages", pages, "--copyright", "© Example"], client);
    return JSON.parse(logs.join("\n"));
  }, { client });
}

test.each(["plan", "apply"])("%s は Google の応答待ちに書き出し先が変わったら更新前に止める", async (command) => {
  const file = join(dir, "retarget.html");
  const deck = '<meta name="kumu-google-file-id" content="pid"><section data-slide id="p"><h1>Title</h1></section>';
  writeFileSync(file, deck);
  const api = mockPlan(file, { get slides() {
    writeFileSync(file, deck.replace("pid", "other"));
    return [];
  } });
  await expect(main([command, file, "--copyright", "© Example"], api.client)).rejects.toThrow("changed while waiting for Google");
});

test("plan・apply はページ指定を Google に通信する前に検証し、new は拡張子のない入力を拒む", async () => {
  const folder = join(dir, "pages-before-google"), file = join(folder, "slides.html");
  mkdirSync(folder);
  writeFileSync(file, '<meta name="kumu-google-file-id" content="pid"><section data-slide id="p"><h1>Title</h1></section>');
  const calls: string[] = [];
  const client = new GoogleClient({ token: "test", fetch: async (url) => { calls.push(url); throw new Error("通信してはいけない"); } });
  for (const command of ["plan", "apply"]) {
    for (const selection of ["0", "1.5", "1,", "nope"]) {
      await expect(main([command, file, "--pages", selection], client)).rejects.toThrow("--pages");
    }
    await expect(main([command, file, "--pages", "2"], client)).rejects.toThrow("the deck has 1 page");
  }
  await expect(main(["new", "folder", "20261212_題", join(folder, "deck")], client)).rejects.toThrow("Expected a .html slide deck");
  expect(calls).toEqual([]);
});

test("テーマのファイルがないデッキ: デッキが持つ値で組み、ファイルで組んだときと同じ要求（ページのハッシュ）になる", async () => {
  const [file, t] = acme();
  const o = { copyright: "© Example", company: "Example", themeName: "acme", run: "r0", assetsDirs: [ASSETS] };
  const byFile = await loadDeck(PAGE, { ...o, themeDirs: [dirname(file)] });
  const byDeck = await loadDeck(PAGE, { ...o, themeFromDeck: themePages("acme", t) });
  expect(byDeck.requests).toEqual(byFile.requests);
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

test("react-icons の名前: 理由と Iconify の名前の候補を返して止める", () => {
  expect(() => rejectReactIcon("TbDatabase")).toThrow('Unsupported react-icons icon (TbDatabase). Use an Iconify name ("tabler:database") and verify the icon at https://icon-sets.iconify.design/');
  expect(() => rejectReactIcon("TbSquareNumber1")).toThrow('"tabler:square-number-1"');
  expect(() => rejectReactIcon("SiGooglecloud")).toThrow('"simple-icons:googlecloud"');
  expect(() => rejectReactIcon("FaBeer")).toThrow('Iconify name (e.g. "tabler:database")');
});

test("テーマのファイル: spec と同じ形の確かめ（v2 の色の名前を読んだあと）で止める", () => {
  const bad = (o: object) => {
    const f = join(dir, "bad.json");
    writeFileSync(f, JSON.stringify({ apiVersion: "slides/v1", kind: "theme", ...o }));
    return () => readTheme(f, nodeFs());
  };
  expect(bad({ fonts: "x" })).toThrow(" (theme): Unknown key fonts (Did you mean font? Allowed keys: description, font, mono, copyright, company, cornerRadius, colors, footer, badgeSlot, pageLayouts, cover, divider");
  expect(bad({ cover: [{ tone: "dim" }] })).toThrow(" (theme).cover: ");
  expect(bad({ cover: [{ layout: "Title" }] })).toThrow(" (theme).cover: "); // 会社のテンプレートのレイアウトの名前は書けない
  expect(bad({ colors: { INVERSE: "12345" } })).toThrow(" (theme).colors: ");
});

process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
