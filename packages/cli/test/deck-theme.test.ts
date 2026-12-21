import { cssFixture } from "../../../tools/css-fixture.ts";
import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { DRIVE, GoogleClient, SLIDES } from "@kumu/google";
import { themePages } from "@kumu/slides-core/theme";
import { loadDeck, presentationOf, fixLines } from "@kumu/slides-google/prepare-deck";
import { indexPageRequests, pageKey } from "@kumu/slides-google/presentation/page-identity";
import { main } from "../src/cli.ts";
import { liveEvents } from "./live-server.ts";

const ROOT = join(import.meta.dir, "../../.."), fonts = join(ROOT, "tmp/fonts");
const dir = mkdtempSync(join(tmpdir(), "kumu-deck-theme-"));
const print = console.log, exit = process.exitCode;
const themeEnv = process.env.KUMU_THEME_DIR;
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  console.log = print;
  process.exitCode = exit;
  if (themeEnv === undefined) delete process.env.KUMU_THEME_DIR;
  else process.env.KUMU_THEME_DIR = themeEnv;
});
const write = (f: string, o: object) => writeFileSync(f, f.endsWith(".css") ? cssFixture(o) : JSON.stringify(o));
const page = { apiVersion: "slides/v1", kind: "page", title: "本文", body: [{ type: "text", text: "元の本文" }] };
const deck = (selection: Record<string, unknown> = {}) => ({ apiVersion: "slides/v1", kind: "deck", name: "配色", ...selection, pages: ["p.json"], remote: { google: { fileId: "pid" } } });
const raw = { colors: { INVERSE: "112233" }, cornerRadius: 0.25 };
const noGoogle = () => new GoogleClient({ token: "t", fetch: async (url) => { throw new Error(`Google を呼んだ: ${url}`); }, sleep: async () => {} });
async function cli(argv: string[], client = noGoogle()): Promise<any> {
  const lines: string[] = [];
  console.log = (s) => { lines.push(s); };
  try { await main([...argv, "--copyright", "© Example"], client); }
  finally { console.log = print; }
  return JSON.parse(lines.join("\n"));
}

for (const source of ["path", "parent", "inline"] as const) test(`CLI の render・lint・requests は ${source} テーマを追加オプションなしで読める`, async () => {
  const folder = join(dir, source), shared = join(dir, "themes");
  mkdirSync(folder); mkdirSync(shared, { recursive: true });
  write(join(shared, "acme.css"), { apiVersion: "slides/v1", kind: "theme", ...raw });
  write(join(folder, "acme.css"), { apiVersion: "slides/v1", kind: "theme", ...raw });
  const file = join(folder, "deck.json");
  write(join(folder, "p.json"), page);
  write(file, deck(source === "inline" ? { theme: cssFixture(raw) } : { theme_file: source === "parent" ? "../themes/acme.css" : "acme.css" }));
  expect((await loadDeck(file, { copyright: "© Example" })).theme).toBe(source === "inline" ? "inline" : "acme");
  expect(Array.isArray(await cli(["requests", file]))).toBe(true);
  expect((await cli(["lint", file])).slides).toBe(1);
  const out = await cli(["render", file, "--out", join(folder, "render"), "--size", "small"]);
  expect(out.rendered).toHaveLength(1);
});

test("CSS の変更で Google のページハッシュが変わるのは描画が変わったページだけ", async () => {
  const folder = join(dir, "css-hash"), file = join(folder, "deck.json");
  mkdirSync(folder);
  write(file, { ...deck({ theme_file: "brand.css" }), pages: ["p.json", "q.json"] });
  write(join(folder, "p.json"), { ...page, body: [{ type: "text", class: "notice", text: "対象" }] });
  write(join(folder, "q.json"), page);
  const build = async (css: string) => {
    writeFileSync(join(folder, "brand.css"), css);
    const loaded = await loadDeck(file, { copyright: "© Example" });
    await fixLines(fonts, loaded);
    const { hashes } = indexPageRequests(loaded.deck, loaded.requests);
    return loaded.deck.slides.map(id => hashes[id]);
  };
  const before = await build(".notice { color: #113355 }");
  expect(await build("/* same */ .notice { color: #113355; } ")).toEqual(before);
  const after = await build(".notice { color: #885511 }");
  expect(after[0]).not.toBe(before[0]);
  expect(after[1]).toBe(before[1]);
});

for (const marker of ["navy", "inline", null]) test(`保存済みテーマ ${marker ?? "目印なし"} と異なる未解決の名前は Google の値で代用しない`, async () => {
  delete process.env.KUMU_THEME_DIR;
  const folder = join(dir, `missing-${marker}`), file = join(folder, "deck.json");
  mkdirSync(folder);
  write(join(folder, "p.json"), page);
  write(file, deck({ theme_name: "missing-brand" }));
  const calls: string[] = [];
  const client = new GoogleClient({ token: "t", sleep: async () => {}, fetch: async (url, init) => {
    calls.push(`${init.method ?? "GET"} ${url}`);
    return Response.json({ masters: [{ pageElements: marker ? [{ description: `kumu theme=${marker}` }] : [] }], layouts: [], slides: [] });
  } });
  for (const args of [["plan", file], ["apply", file], ["lint", file, "--presentation", "pid"],
    ["compare", file, "--presentation", "pid", "--out", join(folder, "compare")]]) {
    calls.length = 0;
    await expect(cli(args, client)).rejects.toMatchObject({ name: "KumuError",
      message: expect.stringContaining("theme missing-brand not found"), origin: { file, pointer: "/theme_name" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toStartWith(`GET ${SLIDES}/pid`);
  }
});

test("テーマ省略時は同名の組み込みより保存済みの配色を優先し、明示指定と手元の CSS は反映する", async () => {
  delete process.env.KUMU_THEME_DIR;
  const folder = join(dir, "saved-palette"), file = join(folder, "deck.json");
  mkdirSync(folder);
  write(join(folder, "p.json"), page);
  const remote = { ...themePages("navy", { ACCENT: "0A7060" }), slides: [] };
  const client = new GoogleClient({ token: "t", fetch: async (_, init) => {
    expect(init.method ?? "GET").toBe("GET");
    return Response.json(remote);
  } });
  write(file, deck({ theme_name: "navy" }));
  expect((await cli(["plan", file], client)).theme).toContain("ACCENT");
  write(file, deck());
  expect((await cli(["plan", file], client)).theme).toEqual([]);
  writeFileSync(join(folder, "navy.css"), ":root { --accent: #123456 }");
  expect((await cli(["plan", file, "--theme-dir", folder], client)).theme).toContain("ACCENT");
});

test("保存時の部品 CSS を同名の組み込みテーマで代用せず、ファイルの復元後は再試行できる", async () => {
  const folder = join(dir, "shadowed"), file = join(folder, "deck.json");
  mkdirSync(folder);
  write(join(folder, "p.json"), page);
  const remote = { ...themePages("blue", { requiresCss: true }), slides: [] };
  const client = new GoogleClient({ token: "t", fetch: async (_, init) => {
    expect(init.method ?? "GET").toBe("GET");
    return Response.json(remote);
  } });
  for (const selection of [{}, { theme_name: "blue" }]) {
    write(file, deck(selection));
    for (const args of [["plan", file], ["apply", file], ["lint", file, "--presentation", "pid"], ["compare", file, "--presentation", "pid", "--out", folder]])
      await expect(cli(args, client)).rejects.toThrow("CSS component rules");
  }
  writeFileSync(join(folder, "blue.css"), "text { color: ACCENT }");
  expect((await cli(["plan", file, "--theme-dir", folder], client)).rebuild).toEqual([1]);
});

test("保存済みと同名または指定省略なら再利用でき、別名の定義を渡すか組み込み名に直せば再試行できる", async () => {
  delete process.env.KUMU_THEME_DIR;
  const folder = join(dir, "saved-name"), file = join(folder, "deck.json");
  mkdirSync(folder);
  write(join(folder, "p.json"), page);
  write(file, deck({ theme_name: "navy" }));
  const loaded = await loadDeck(file, { copyright: "© Example" });
  await fixLines(fonts, loaded);
  const { hashes } = indexPageRequests(loaded.deck, loaded.requests), saved = presentationOf(loaded);
  saved.slides[0].objectId += `k${pageKey("p")}h${hashes[loaded.deck.slides[0]!]}`;
  const google = structuredClone(saved);
  for (const p of [...google.masters, ...google.layouts])
    for (const e of p.pageElements ?? []) if (e.description) e.description = e.description.replace("kumu theme=navy", "kumu theme=saved-brand");
  const client = new GoogleClient({ token: "t", sleep: async () => {}, fetch: async (url, init) => {
    expect(init.method ?? "GET").toBe("GET");
    if (url.startsWith(SLIDES)) return Response.json(google);
    if (url.startsWith(DRIVE)) return Response.json({});
    throw new Error(`知らない呼び出し: ${url}`);
  } });
  for (const selection of [{ theme_name: "saved-brand" }, {}]) {
    write(file, deck(selection));
    expect(await cli(["plan", file], client)).toMatchObject({ theme: [], rebuild: [], kept: 1 });
  }
  write(file, deck({ theme_name: "missing-brand" }));
  await expect(cli(["plan", file], client)).rejects.toThrow("theme missing-brand not found");
  write(join(folder, "missing-brand.css"), { apiVersion: "slides/v1", kind: "theme", ...raw });
  expect((await cli(["plan", file, "--theme-dir", folder], client)).theme).toContain("theme");
  write(file, deck({ theme_name: "navy" }));
  expect(await cli(["plan", file], client)).toMatchObject({ theme: ["theme"], rebuild: [], kept: 1 });
});

test("--theme-dir の入口検査は CLI の値だけに行い、廃止した --theme-file は直し方を案内する", async () => {
  await expect(main(["requests", "missing.json", "--theme-file", "acme.css"], noGoogle())).rejects.toThrow("--theme-file is a kumu-docs option");
  await expect(main(["requests", "missing.json", "--theme-dir", join(dir, "missing")], noGoogle())).rejects.toThrow("Missing or unreadable directory");
  const file = join(dir, "theme.json");
  write(file, {});
  await expect(main(["requests", "missing.json", "--theme-dir", file], noGoogle())).rejects.toThrow("Expected a directory, received a file");
});

test("KUMU_THEME_DIR は区切り文字で並べ、CLI 引数と先頭のフォルダが勝つ。相対パスは cwd 基準", async () => {
  const folder = join(dir, "environment"), first = join(folder, "first"), second = join(folder, "second"), file = join(folder, "deck.json");
  mkdirSync(first, { recursive: true }); mkdirSync(second);
  write(join(folder, "p.json"), page);
  for (const [where, copyright] of [[first, "first-theme"], [second, "second-theme"]])
    write(join(where!, "navy.css"), { apiVersion: "slides/v1", kind: "theme", copyright });
  write(file, deck());
  process.env.KUMU_THEME_DIR = [relative(process.cwd(), second), join(dir, "missing")].join(delimiter);
  expect(JSON.stringify(await cli(["requests", file]))).toContain("second-theme");
  expect(JSON.stringify(await cli(["requests", file, "--theme-dir", relative(process.cwd(), first)]))).toContain("first-theme");
  expect(JSON.stringify(await cli(["requests", file, "--theme-dir", folder]))).toContain("second-theme");
  expect(JSON.stringify(await cli(["requests", file, "--theme-dir", second, "--theme-dir", first]))).toContain("second-theme");
  process.env.KUMU_THEME_DIR = join(dir, "missing");
  expect(Array.isArray(await cli(["requests", file]))).toBe(true);
  write(file, deck({ theme_name: "unknown" }));
  await expect(cli(["requests", file])).rejects.toThrow(`${join(dir, "missing", "unknown.css")} (missing)`);
  process.env.KUMU_THEME_DIR = join(dir, "missing.json");
  write(file, deck());
  await expect(cli(["requests", file])).rejects.toThrow("Pass a directory to --theme-dir");
  for (const selection of [{ theme: cssFixture(raw) }, { theme_file: "./first/navy.css" }]) {
    write(file, deck(selection));
    expect(Array.isArray(await cli(["requests", file]))).toBe(true);
  }
});

for (const source of ["path", "inline", "directory"] as const) test(`Google の lint は ${source} のハッシュを照合し、compare も同じテーマで組む`, async () => {
  const folder = join(dir, `remote-${source}`), file = join(folder, "deck.json");
  mkdirSync(folder);
  write(join(folder, "p.json"), page);
  write(join(folder, "acme.css"), { apiVersion: "slides/v1", kind: "theme", ...raw });
  write(file, deck(source === "inline" ? { theme: cssFixture(raw) } : source === "path" ? { theme_file: "./acme.css" } : { theme_name: "acme" }));
  const args = source === "directory" ? ["--theme-dir", folder] : [];
  const loaded = await loadDeck(file, { copyright: "© Example", themeDirs: source === "directory" ? [folder] : [] });
  await fixLines(fonts, loaded);
  const { hashes } = indexPageRequests(loaded.deck, loaded.requests), google = presentationOf(loaded);
  google.revisionId = "r1";
  google.slides[0].objectId += `k${pageKey("p")}h${hashes[loaded.deck.slides[0]!]}`;
  const edited = google.slides[0].pageElements.find((e: any) => e.shape?.text?.textElements?.some((t: any) => t.textRun?.content.includes("元の本文")));
  edited.shape.text.textElements.find((t: any) => t.textRun).textRun.content = "画面で変えた本文\n";
  const client = new GoogleClient({ token: "t", sleep: async () => {}, thumbsLog: join(folder, "thumbs.log"), thumbsLock: 0,
    fetch: async (url) => {
      if (url === "https://test.invalid/image.png") return new Response(readFileSync(join(ROOT, "fixtures/parity/img/wide.png")));
      if (url.includes("/thumbnail?")) return Response.json({ contentUrl: "https://test.invalid/image.png" });
      if (url.startsWith(SLIDES)) return Response.json(google);
      throw new Error(`知らない呼び出し: ${url}`);
    } });
  const lint = await cli(["lint", file, "--presentation", "pid", ...args], client);
  expect(lint.diagnostics.some((d: any) => d.rule === "google/edited-text")).toBe(true);
  const result = await cli(["compare", file, "--presentation", "pid", "--out", join(folder, "compare"), ...args], client);
  expect(result).toHaveLength(1);
  expect(result[0].page).toBe(1);
});

for (const source of ["path", "directory"] as const) test(`live は ${source} のテーマと画像の編集を監視する`, async () => {
  const folder = join(dir, `live-${source}`), shared = join(dir, `shared-${source}`), file = join(folder, "deck.json");
  mkdirSync(folder); mkdirSync(shared);
  write(join(folder, "p.json"), page);
  const themeFile = join(shared, "acme.css"), imageFile = join(shared, "logo.png");
  const theme = (text: string) => ({ apiVersion: "slides/v1", kind: "theme", copyright: text, pageLayouts: { page: { areas: {
    logo: { x: 1, y: 5, w: 2, h: 1, content: [{ type: "image", src: "logo.png" }] },
  } } } });
  write(themeFile, theme("initial-theme"));
  writeFileSync(imageFile, readFileSync(join(ROOT, "fixtures/parity/img/wide.png")));
  write(file, deck(source === "path" ? { theme_file: `../shared-${source}/acme.css` } : { theme_name: "acme" }));
  const child = Bun.spawn([process.execPath, join(ROOT, "packages/cli/src/cli.ts"), "live", file, "--no-open", "--port", "0",
    ...(source === "directory" ? ["--theme-dir", shared] : [])], { env: process.env, stdout: "pipe", stderr: "pipe" });
  try {
    const reader = child.stderr.getReader();
    let log = "", url = "";
    try {
      while (!url) {
        const { value, done } = await reader.read();
        if (done) throw new Error(log);
        log += new TextDecoder().decode(value);
        url = /http:\/\/127\.0\.0\.1:\d+\/(?:s\/[a-f0-9-]{36}\/)?slides/.exec(log)?.[0] ?? "";
      }
    } finally { reader.releaseLock(); }
    // 画面が受け取る今の表示（session）に届くのを待つ。画像は同じ参照のまま中身が替わる
    const events = await liveEvents(url);
    const wait = (text: string) => events.next("session", (s) => !s.error && JSON.stringify(s.input).includes(text));
    await wait("initial-theme");
    write(themeFile, theme("updated-theme"));
    await wait("updated-theme");
    const nextImage = readFileSync(join(ROOT, "fixtures/parity/img/tall.png"));
    writeFileSync(imageFile, nextImage);
    await wait(nextImage.toString("base64"));
    await events.close();
  } finally { child.kill(); await child.exited; }
}, 25_000);
