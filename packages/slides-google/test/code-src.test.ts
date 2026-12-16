// code の中身の渡し方（code・src と lines・json）。src は image の src と同じく、ページの JSON のフォルダから解く。
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileDeck } from "@kumu/slides-core/compile-deck";
import { loadDeck } from "../src/prepare-deck.ts";
import { indexPageRequests } from "../src/presentation/page-identity.ts";
import { FileInputError, readBytes } from "@kumu/core/fs";
import { defineComposer } from "@kumu/elements/composer";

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

test("表示する json の色・id・部品は、デッキの設定として解釈しない", async () => {
  const json = { id: "sample", type: "text", color: "blue", fill: "INVERSE", fills: [[1, 1, "red"]], items: [{ type: "unknown", id: "sample" }] };
  const composer = defineComposer({ name: "code-style", components: { code: { expand: (e) => ({ ...e, fontSize: 12 }) } } });
  for (const opts of [O, { ...O, composer }]) {
    const l = await loadDeck([page({ type: "code", id: "sample", json })], opts);
    expect(shown(l).lines.join("\n")).toBe(JSON.stringify(json, null, 2));
  }
  const wrapped = defineComposer({ name: "code-wrap", components: { code: { expand: (e) => ({ type: "stack", items: [{ ...e, fontSize: 12 }] }) } } });
  expect(shown(await loadDeck([page({ type: "code", id: "sample", json })], { ...O, composer: wrapped })).lines.join("\n")).toBe(JSON.stringify(json, null, 2));
  const c = await compileDeck(page({ type: "code", json }), { copyright: O.copyright, composer });
  expect(c.scene).not.toBeNull();
});

test("中身は code・src・json のどれか 1 つ。lines は src と書き、範囲はファイルの中", () => withDir(async (dir) => {
  const f = join(dir, "a.txt");
  writeFileSync(f, "1\n2\n");
  const err = (el: Record<string, unknown>) => loadDeck([page(el)], O).then(() => "", (e: Error) => e.message);
  expect(await err({ type: "code", code: "a", src: f })).toContain("conflicting fields code, src. Choose exactly one");
  expect(await err({ type: "code", json: {}, code: "a" })).toContain("Choose exactly one");
  expect(await err({ type: "code" })).toContain("provide code (source text), src (source file path) or json (JSON value)");
  expect(await err({ type: "code", code: "a", lines: [1, 1] })).toContain("lines: specify src to select lines from a file");
  expect(await err({ type: "code", src: f, lines: [2, 3] })).toContain("lines: [2, 3] is outside the file (");
  expect(await err({ type: "code", src: f, lines: [2, 1] })).toContain("lines: Invalid value [2,1]");
}));

test("読めない src は、ファイルの場所と理由を付けて止める", () => withDir(async (dir) => {
  writeFileSync(join(dir, "bad.txt"), new Uint8Array([0x61, 0xff, 0x62]));
  const fail = (src: string) => loadDeck([page({ type: "code", src })], O).then(() => null, (e: unknown) => e);
  const missing = await fail(join(dir, "none.ts")) as FileInputError;
  expect(missing).toBeInstanceOf(FileInputError);
  expect(missing.message).toContain(`cannot read file (file not found: ${join(dir, "none.ts")})`);
  expect(((await fail(join(dir, "bad.txt"))) as Error).message).toContain("invalid UTF-8");
}));

test("ブラウザーでは files に渡したファイルを読む", async () => {
  const c = await compileDeck("/deck/p.json", { copyright: "© Example", files: { "/deck/p.json": JSON.stringify(page({ type: "code", src: "code/a.ts" })), "/deck/code/a.ts": "const a = 1;\n" } });
  expect(c.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(JSON.stringify(c.scene)).toContain("const a = 1;");
  const missing = await compileDeck("/deck/p.json", { copyright: "© Example", files: { "/deck/p.json": JSON.stringify(page({ type: "code", src: "code/b.ts" })) } });
  expect(missing.diagnostics[0]!.message).toContain("cannot read file (file not found");
});

test("src のファイルを直すと、そのページのハッシュが変わる", () => withDir(async (dir) => {
  writeFileSync(join(dir, "p.json"), JSON.stringify(page({ type: "code", src: "a.ts" })));
  const hash = async () => {
    const l = await loadDeck(join(dir, "p.json"), O);
    return Object.values(indexPageRequests(l.deck, l.requests).hashes)[0];
  };
  writeFileSync(join(dir, "a.ts"), "a\n");
  const before = await hash();
  expect(await hash()).toBe(before);
  writeFileSync(join(dir, "a.ts"), "b\n");
  expect(await hash()).not.toBe(before);
}));

test("読込先の収集は組版の失敗でも残り、並行する別のコンパイルや終了後の読込と混ざらない", () => withDir(async (dir) => {
  const attempted = new Set<string>();
  const frame = page({ type: "frame", h: 1, items: [{ type: "code", src: "/outside/long.ts", x: 0, y: 0, w: 3 }] });
  await expect(loadDeck(frame, { ...O, files: { "/outside/long.ts": "line\n".repeat(20) } }, attempted)).rejects.toThrow();
  expect(() => readBytes(join(dir, "after-failure.ts"))).toThrow();
  expect([...attempted]).toEqual(["/outside/long.ts"]);
  const other = new Set<string>();
  await Promise.all([
    loadDeck(page({ type: "code", src: "/outside/a.ts" }), { ...O, files: { "/outside/a.ts": "a" } }, attempted),
    loadDeck(page({ type: "code", src: "/outside/b.ts" }), { ...O, files: { "/outside/b.ts": "b" } }, other),
  ]);
  expect([...attempted]).toEqual(["/outside/long.ts", "/outside/a.ts"]);
  expect([...other]).toEqual(["/outside/b.ts"]);
  expect(() => readBytes(join(dir, "after-success.ts"))).toThrow();
  await loadDeck(page({ type: "code", src: "/outside/c.ts" }), { ...O, files: { "/outside/c.ts": "c" } });
  expect([...other]).toEqual(["/outside/b.ts"]);
  expect([...attempted]).toEqual(["/outside/long.ts", "/outside/a.ts"]);
}));
