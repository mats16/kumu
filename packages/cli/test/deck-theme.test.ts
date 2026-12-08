import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { GoogleClient, SLIDES } from "@kumu/google";
import { loadDeck, presentationOf } from "@kumu/slides-google/engine";
import { fixLines } from "@kumu/slides-google/html-deck";
import { pagesOf } from "@kumu/slides-google/google/build";
import { pageKey } from "@kumu/slides-google/google/notes";
import { main } from "../src/cli.ts";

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
const write = (f: string, o: object) => writeFileSync(f, JSON.stringify(o));
const page = { apiVersion: "slides/v1", kind: "page", title: "本文", body: [{ type: "text", text: "元の本文" }] };
const deck = (selection: Record<string, unknown> = {}) => ({ apiVersion: "slides/v1", kind: "deck", name: "配色", ...selection, pages: ["p.json"] });
const raw = { colors: { INVERSE: "112233" }, cornerRadius: 0.25 };
const noGoogle = () => new GoogleClient({ token: "t", fetch: async (url) => { throw new Error(`Google を呼んだ: ${url}`); }, sleep: async () => {} });
async function cli(argv: string[], client = noGoogle()): Promise<any> {
  const lines: string[] = [];
  console.log = (s) => { lines.push(s); };
  try { await main([...argv, "--copyright", "© Example", "--fonts", fonts], client); }
  finally { console.log = print; }
  return JSON.parse(lines.join("\n"));
}

for (const source of ["path", "parent", "inline"] as const) test(`CLI の render・lint・requests は ${source} テーマを追加オプションなしで読める`, async () => {
  const folder = join(dir, source), shared = join(dir, "themes");
  mkdirSync(folder); mkdirSync(shared, { recursive: true });
  write(join(shared, "acme.json"), { apiVersion: "slides/v1", kind: "theme", ...raw });
  write(join(folder, "acme.json"), { apiVersion: "slides/v1", kind: "theme", ...raw });
  const file = join(folder, "deck.json");
  write(join(folder, "p.json"), page);
  write(file, deck(source === "inline" ? { theme: raw } : { theme_file: source === "parent" ? "../themes/acme.json" : "acme.json" }));
  expect((await loadDeck(file, { copyright: "© Example" })).theme).toBe(source === "inline" ? "inline" : "acme");
  expect(Array.isArray(await cli(["requests", file]))).toBe(true);
  expect((await cli(["lint", file])).slides).toBe(1);
  const out = await cli(["render", file, "--out", join(folder, "render"), "--size", "small"]);
  expect(out.rendered).toHaveLength(1);
});

test("--theme-dir の入口検査は CLI の値だけに行い、廃止した --theme-file は直し方を案内する", async () => {
  await expect(main(["requests", "missing.json", "--theme-file", "acme.json"], noGoogle())).rejects.toThrow("--theme-file は文書 kumu-docs のオプション");
  await expect(main(["requests", "missing.json", "--theme-dir", join(dir, "missing")], noGoogle())).rejects.toThrow("フォルダがない");
  const file = join(dir, "theme.json");
  write(file, {});
  await expect(main(["requests", "missing.json", "--theme-dir", file], noGoogle())).rejects.toThrow("フォルダでなくファイル");
});

test("KUMU_THEME_DIR は区切り文字で並べ、CLI 引数と先頭のフォルダが勝つ。相対パスは cwd 基準", async () => {
  const folder = join(dir, "environment"), first = join(folder, "first"), second = join(folder, "second"), file = join(folder, "deck.json");
  mkdirSync(first, { recursive: true }); mkdirSync(second);
  write(join(folder, "p.json"), page);
  for (const [where, copyright] of [[first, "first-theme"], [second, "second-theme"]])
    write(join(where!, "navy.json"), { apiVersion: "slides/v1", kind: "theme", copyright });
  write(file, deck());
  process.env.KUMU_THEME_DIR = [relative(process.cwd(), second), join(dir, "missing")].join(delimiter);
  expect(JSON.stringify(await cli(["requests", file]))).toContain("second-theme");
  expect(JSON.stringify(await cli(["requests", file, "--theme-dir", relative(process.cwd(), first)]))).toContain("first-theme");
  expect(JSON.stringify(await cli(["requests", file, "--theme-dir", second, "--theme-dir", first]))).toContain("second-theme");
  process.env.KUMU_THEME_DIR = join(dir, "missing");
  expect(Array.isArray(await cli(["requests", file]))).toBe(true);
  write(file, deck({ theme_name: "unknown" }));
  await expect(cli(["requests", file])).rejects.toThrow(`${join(dir, "missing", "unknown.json")}（なし）`);
  process.env.KUMU_THEME_DIR = join(dir, "missing.json");
  write(file, deck());
  await expect(cli(["requests", file])).rejects.toThrow("--theme-dir にはフォルダ");
  for (const selection of [{ theme: raw }, { theme_file: "./first/navy.json" }]) {
    write(file, deck(selection));
    expect(Array.isArray(await cli(["requests", file]))).toBe(true);
  }
});

for (const source of ["path", "inline", "directory"] as const) test(`Google の lint は ${source} のハッシュを照合し、compare も同じテーマで組む`, async () => {
  const folder = join(dir, `remote-${source}`), file = join(folder, "deck.json");
  mkdirSync(folder);
  write(join(folder, "p.json"), page);
  write(join(folder, "acme.json"), { apiVersion: "slides/v1", kind: "theme", ...raw });
  write(file, deck(source === "inline" ? { theme: raw } : source === "path" ? { theme_file: "./acme.json" } : { theme_name: "acme" }));
  const args = source === "directory" ? ["--theme-dir", folder] : [];
  const loaded = await loadDeck(file, { copyright: "© Example", themeDirs: source === "directory" ? [folder] : [] });
  await fixLines(fonts, loaded);
  const [, hashes] = pagesOf(loaded.deck, loaded.requests), google = presentationOf(loaded);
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

for (const source of ["path", "directory"] as const) test(`serve は ${source} のテーマと画像の編集を監視する`, async () => {
  const folder = join(dir, `serve-${source}`), shared = join(dir, `shared-${source}`), file = join(folder, "deck.json");
  mkdirSync(folder); mkdirSync(shared);
  write(join(folder, "p.json"), page);
  const themeFile = join(shared, "acme.json"), imageFile = join(shared, "logo.png");
  const theme = (text: string) => ({ apiVersion: "slides/v1", kind: "theme", copyright: text, pageLayouts: { page: { areas: {
    logo: { x: 1, y: 5, w: 2, h: 1, content: [{ type: "image", src: "logo.png" }] },
  } } } });
  write(themeFile, theme("initial-theme"));
  writeFileSync(imageFile, readFileSync(join(ROOT, "fixtures/parity/img/wide.png")));
  write(file, deck(source === "path" ? { theme_file: `../shared-${source}/acme.json` } : { theme_name: "acme" }));
  const child = Bun.spawn([process.execPath, join(ROOT, "packages/cli/src/cli.ts"), "serve", file, "--no-open", "--port", "0", "--fonts", fonts,
    ...(source === "directory" ? ["--theme-dir", shared] : [])], { stdout: "pipe", stderr: "pipe" });
  try {
    const reader = child.stderr.getReader();
    let log = "", url = "";
    try {
      while (!url) {
        const { value, done } = await reader.read();
        if (done) throw new Error(log);
        log += new TextDecoder().decode(value);
        url = /http:\/\/127\.0\.0\.1:\d+\//.exec(log)?.[0] ?? "";
      }
    } finally { reader.releaseLock(); }
    const wait = async (text: string) => {
      const until = Date.now() + 10_000;
      do {
        const r = await fetch(url), html = await r.text();
        if (r.ok && html.includes(text)) return;
        await Bun.sleep(40);
      } while (Date.now() < until);
      throw new Error(`再描画されない: ${text.slice(0, 100)}`);
    };
    await wait("initial-theme");
    write(themeFile, theme("updated-theme"));
    await wait("updated-theme");
    const nextImage = readFileSync(join(ROOT, "fixtures/parity/img/tall.png"));
    writeFileSync(imageFile, nextImage);
    await wait(nextImage.toString("base64"));
  } finally { child.kill(); await child.exited; }
}, 25_000);
