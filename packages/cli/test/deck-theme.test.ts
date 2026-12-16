import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GoogleClient } from "@kumu/google";
import { main } from "../src/cli.ts";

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
const deck = (selection: Record<string, unknown> = {}) => ({ apiVersion: "slides/v1", kind: "deck", name: "配色", ...selection, pages: ["p.json"], remote: { google: { fileId: "pid" } } });
const noGoogle = () => new GoogleClient({ token: "t", fetch: async (url) => { throw new Error(`Google を呼んだ: ${url}`); }, sleep: async () => {} });
async function cli(argv: string[], client = noGoogle()): Promise<any> {
  const lines: string[] = [];
  console.log = (s) => { lines.push(s); };
  try { await main([...argv, "--copyright", "© Example"], client); }
  finally { console.log = print; }
  return JSON.parse(lines.join("\n"));
}

test("--theme-dir の入口検査は CLI の値だけに行い、廃止した --theme-file は直し方を案内する", async () => {
  await expect(main(["requests", "missing.html", "--theme-file", "acme.json"], noGoogle())).rejects.toThrow("--theme-file is a kumu-docs option");
  await expect(main(["requests", "missing.html", "--theme-dir", join(dir, "missing")], noGoogle())).rejects.toThrow("Missing or unreadable directory");
  const file = join(dir, "theme.json");
  write(file, {});
  await expect(main(["requests", "missing.html", "--theme-dir", file], noGoogle())).rejects.toThrow("Expected a directory, received a file");
});

test("HTML のオンライン比較は Google のテーマを読まずに原稿を検証する", async () => {
  const source = join(dir, "compare.html"), manifest = join(dir, "compare.json");
  writeFileSync(source, '<section data-slide id="p"><p style="display:grid">Test</p></section>');
  write(manifest, { ...deck(), pages: ["compare.html"] });
  await expect(cli(["compare", source, "--presentation", "pid", "--out", join(dir, "compare")])).rejects.toThrow(/display/);
  await expect(cli(["compare", manifest, "--presentation", "pid", "--out", join(dir, "compare")])).rejects.toThrow(".html");
});
