import { expect, test } from "bun:test";
import { memoryFs } from "@kumu/core/fs";
import { formatOrigin } from "@kumu/core/origin";
import { Doc } from "../src/doc.ts";
import { defaultTheme, readDocTheme } from "../src/theme.ts";
import { win32 } from "node:path";

test("Doc とテーマはホスト FS を読まず、型付きブロックと Markdown 行位置を保持する", () => {
  const fs = memoryFs({ "img.png": new Uint8Array(), "letter.json": JSON.stringify({ apiVersion: "docs/v1", kind: "theme", font: "BIZ UDPGothic" }) });
  expect(readDocTheme("letter.json", fs).font).toBe("BIZ UDPGothic");
  const d = new Doc("題", { theme: defaultTheme(), fs, base: "/" });
  d.origin = { file: "chapter.md", pointer: "", line: 18 };
  d.h1("見出し");
  d.bullets(["本文", "\t次の段"]);
  d.image("img.png");
  expect(d.blocks[0]).toMatchObject({ kind: "heading", level: 1, origin: { line: 18 } });
  expect(d.blocks[1]).toMatchObject({ kind: "list", items: [{ level: 1 }, { level: 2, runs: [["次の段", {}]] }] });
  expect(formatOrigin(d.blocks[0]!.origin!)).toBe("chapter.md:18");
  expect(formatOrigin({ file: "page.json", pointer: "/body/0" })).toBe("page.json#/body/0");
});

test("Windows の画像パスも原稿配下は相対、原稿外と assets は絶対で保持する", () => {
  const files = new Set(["C:\\draft\\sub\\a.png", "C:\\draft\\logo.png", "D:\\assets\\b.png"]);
  const fs = { ...memoryFs(), ...win32, exists: (p: string) => files.has(p) };
  const d = new Doc("題", { theme: defaultTheme(), fs, base: "C:\\draft", assetsDirs: ["D:\\assets"] });
  d.imageBase = "C:\\draft\\sub"; d.image("a.png"); d.imageBase = undefined;
  d.cover(["表紙"], null, "C:\\draft\\logo.png"); d.image("b.png");
  expect(d.blocks[0]).toMatchObject({ src: "sub/a.png" });
  expect(d.blocks[1]).toMatchObject({ logo: "logo.png" });
  expect(d.blocks[3]).toMatchObject({ src: "D:\\assets\\b.png" });
  const root = new Doc("題", { theme: defaultTheme(), fs, base: "C:\\" });
  root.image("C:\\draft\\logo.png"); root.image("D:\\assets\\b.png");
  expect(root.blocks).toMatchObject([{ src: "draft/logo.png" }, { src: "D:\\assets\\b.png" }]);
});
