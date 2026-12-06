// code の中身の渡し方（code・src と lines・json）。src は image の src と同じく、ページの JSON のフォルダから解く。
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileDeck } from "../src/compile-deck.ts";
import { loadDeck } from "../src/engine.ts";
import { pagesOf } from "../src/google/build.ts";
import { FileInputError } from "../src/read.ts";

const O = { copyright: "© Example", run: "r0" };
const page = (el: Record<string, unknown>) => ({ apiVersion: "slides/v1", kind: "page", title: "コード", body: [el] });
/** 組んだ code の行と強調の行（0 から） */
const shown = (l: Awaited<ReturnType<typeof loadDeck>>) => {
  const c = (l.deck.resolved[0]!.els as Record<string, any>[]).find((e) => e.call === "code")!;
  return { lines: c.lines, hot: c.hot };
};

async function withDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "kumu-code-src-"));
  try {
    return await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("src はページの JSON のフォルダから読み、lines の行だけを見せる。highlightLines は見せる行から数える", () => withDir(async (dir) => {
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "pages", "a.ts"), "l1\r\nl2\r\nl3\r\nl4\r\n");
  writeFileSync(join(dir, "pages", "p.json"), JSON.stringify(page({ type: "code", src: "a.ts", lines: [2, 3], highlightLines: [1] })));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "d", pages: ["pages/p.json"] }));
  const l = await loadDeck(join(dir, "deck.json"), O);
  expect(shown(l)).toEqual({ lines: ["l2", "l3"], hot: [0] });
  expect(l.deck.readFiles).toContain(join(dir, "pages", "a.ts"));
  // 末尾の改行は 1 つだけ落とす
  const all = await loadDeck([page({ type: "code", src: join(dir, "pages", "a.ts") })], O);
  expect(shown(all).lines).toEqual(["l1", "l2", "l3", "l4"]);
}));

test("入れ子のデッキのページの src も、そのページのファイルから解く", () => withDir(async (dir) => {
  mkdirSync(join(dir, "part", "pages"), { recursive: true });
  mkdirSync(join(dir, "part", "code"));
  writeFileSync(join(dir, "part", "code", "x.sql"), "SELECT 1\n");
  writeFileSync(join(dir, "part", "pages", "p.json"), JSON.stringify(page({ type: "code", src: "../code/x.sql" })));
  writeFileSync(join(dir, "part", "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "part", pages: ["pages/p.json"] }));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "d", pages: ["part/deck.json"] }));
  expect(shown(await loadDeck(join(dir, "deck.json"), O)).lines).toEqual(["SELECT 1"]);
}));

test("json の値は 2 字下げの JSON にして見せる", async () => {
  const l = await loadDeck([page({ type: "code", json: { type: "row", items: [1] } })], O);
  expect(shown(l).lines).toEqual(["{", '  "type": "row",', '  "items": [', "    1", "  ]", "}"]);
});

test("中身は code・src・json のどれか 1 つ。lines は src と書き、範囲はファイルの中", () => withDir(async (dir) => {
  const f = join(dir, "a.txt");
  writeFileSync(f, "1\n2\n");
  const err = (el: Record<string, unknown>) => loadDeck([page(el)], O).then(() => "", (e: Error) => e.message);
  expect(await err({ type: "code", code: "a", src: f })).toContain("code・src は 1 つだけ書く");
  expect(await err({ type: "code", json: {}, code: "a" })).toContain("1 つだけ書く");
  expect(await err({ type: "code" })).toContain("code（コード）・src（コードのファイルのパス）・json（JSON の値）のどれかを書く");
  expect(await err({ type: "code", code: "a", lines: [1, 1] })).toContain("lines: src のファイルから見せる行");
  expect(await err({ type: "code", src: f, lines: [2, 3] })).toContain("lines: [2, 3] はファイルの外（");
  expect(await err({ type: "code", src: f, lines: [2, 1] })).toContain("lines: [2,1] は書けない");
  expect(await err({ type: "code", text: "a" })).toContain("text: code に変わった");
}));

test("読めない src は、ファイルの場所と理由を付けて止める", () => withDir(async (dir) => {
  writeFileSync(join(dir, "bad.txt"), new Uint8Array([0x61, 0xff, 0x62]));
  const fail = (src: string) => loadDeck([page({ type: "code", src })], O).then(() => null, (e: unknown) => e);
  const missing = await fail(join(dir, "none.ts")) as FileInputError;
  expect(missing).toBeInstanceOf(FileInputError);
  expect(missing.message).toContain(`読めない（ファイルがない: ${join(dir, "none.ts")}）`);
  expect(((await fail(join(dir, "bad.txt"))) as Error).message).toContain("UTF-8 で読めない");
}));

test("ブラウザーでは files に渡したファイルを読む", async () => {
  const c = await compileDeck("/deck/p.json", { copyright: "© Example", files: { "/deck/p.json": JSON.stringify(page({ type: "code", src: "code/a.ts" })), "/deck/code/a.ts": "const a = 1;\n" } });
  expect(c.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(JSON.stringify(c.presentation)).toContain("const a = 1;");
  const missing = await compileDeck("/deck/p.json", { copyright: "© Example", files: { "/deck/p.json": JSON.stringify(page({ type: "code", src: "code/b.ts" })) } });
  expect(missing.diagnostics[0]!.message).toContain("読めない（ファイルがない");
});

test("src のファイルを直すと、そのページのハッシュが変わる", () => withDir(async (dir) => {
  writeFileSync(join(dir, "p.json"), JSON.stringify(page({ type: "code", src: "a.ts" })));
  const hash = async () => {
    const l = await loadDeck(join(dir, "p.json"), O);
    return Object.values(pagesOf(l.deck, l.requests)[1])[0];
  };
  writeFileSync(join(dir, "a.ts"), "a\n");
  const before = await hash();
  expect(await hash()).toBe(before);
  writeFileSync(join(dir, "a.ts"), "b\n");
  expect(await hash()).not.toBe(before);
}));
