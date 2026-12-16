// kumu pages: lint・render と同じ番号で、ページのファイルと見出しを並べる。
import { afterEach, expect, test } from "bun:test";
import { linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/slides.ts";

const print = console.log;
afterEach(() => { console.log = print; });

async function run(argv: string[]): Promise<string> {
  const out: string[] = [];
  console.log = (s: string) => out.push(s);
  await main(argv);
  return out.join("\n");
}

test("HTML のページ一覧はブラウザーなしで単独ファイルだけから読める", async () => {
  const pages = JSON.parse(await run(["pages", "fixtures/html/example.html"]));
  expect(pages.map((p: { title: string }) => p.title)).toEqual(["観測データの集計方法", "再測定までの期間"]);
  await expect(run(["pages", "fixtures/html/deck.json"])).rejects.toThrow(".html");
});

test("ビューアの出力先がハードリンクでも原稿は残す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-viewer-link-"));
  try {
    const file = join(dir, "slides.html"), output = join(dir, "index.html");
    const source = '<section data-slide id="one"><p>Original</p></section>';
    writeFileSync(file, source);
    linkSync(file, output);
    await run(["html", file, "--out", dir, "--copyright", "© Example"]);
    expect(readFileSync(file, "utf8")).toBe(source);
    expect(readFileSync(output, "utf8")).not.toBe(source);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20000);
