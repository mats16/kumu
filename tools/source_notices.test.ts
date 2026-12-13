import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOT_SHIPPED, NoticeBook, noticeReferences, sourceNotices } from "./source_notices.ts";

test("文字コードの試験データは表記によらず除き、実装のデータと許諾ファイルは残す", () => {
  for (const name of ["test_data", "test-data", "testdata"]) expect(NOT_SHIPPED.test(`src/${name}/shift_jis_in.txt`)).toBe(true);
  expect(NOT_SHIPPED.test("src/data.rs")).toBe(false);
  expect(NOT_SHIPPED.test("LICENSE-WHATWG")).toBe(false);
});

test("上流の表と本文の移植元を、npm と GitHub の参照として重複なく拾う", () => {
  expect(noticeReferences("| [port](https://github.com/a/b) | MIT |\n[author](https://github.com/a) [npm](https://npmjs.com/package/x) [again](https://github.com/a/b)\n[credit](https://github.com/c/d/blob/abc/LICENSE)"))
    .toEqual(["https://github.com/a/b", "https://github.com/c/d/blob/abc/LICENSE", "https://npmjs.com/package/x"]);
});

const bsd = (holders: string) => `/*-
${holders}
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 */`;

test("原文を完全に残し、完全一致する塊と表示が同じ部品だけをまとめる", () => {
  const book = new NoticeBook("T");
  const a = bsd(" * Copyright (c) 2001 A"), b = bsd(" * Copyright (c) 2002 B");
  const out = book.entries("##", [{ title: "a", texts: [a, a] }, { title: "b", texts: [b] }, { title: "c", texts: [a] }]);
  expect(out).toBe("## a, c\n\nLicense texts: [T1]\n\n## b\n\nLicense texts: [T2]\n");
  expect(book.appendix("##")).toBe(`## [T1]\n\n${a}\n\n## [T2]\n\n${b}\n`);
  expect(() => book.entries("##", [{ title: "空", texts: [" "] }])).toThrow("空");
});

test("拡張子に依らずハッシュコメント・README の許諾・コメントの外の著作権の行を拾い、バイナリを除く", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-source-data-"));
  try {
    writeFileSync(join(dir, "certdata.txt"), "# This Source Code Form is subject to the terms\n# of the Mozilla Public License\n\nDATA\n");
    writeFileSync(join(dir, "README.md"), "# 説明\n\n## License\n\nCopyright readme owner 2020\nPermission is hereby granted\n");
    writeFileSync(join(dir, "about.c"), 'puts("Copyright 2019 Banner Owner");\n');
    writeFileSync(join(dir, "image.bin"), "\0/* Copyright 2001 binary */");
    const blocks = sourceNotices(dir, ["certdata.txt", "README.md", "about.c", "image.bin"]);
    expect(blocks.some((b) => b.includes("Mozilla Public License"))).toBe(true);
    expect(blocks.some((b) => b.includes("Copyright readme owner"))).toBe(true);
    expect(blocks.some((b) => b.includes("Banner Owner"))).toBe(true);
    expect(blocks.some((b) => b.includes("binary"))).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("zlib の後続の全条件と、BSD の第3条・複数行の著作権表示を切らずに残す", () => {
  const zlib = `Copyright (C) 1995-2017 Jean-loup Gailly and Mark Adler

This software is provided 'as-is', without any express or implied warranty.
Permission is granted to anyone to use this software for any purpose,
subject to the following restrictions:

1. The origin of this software must not be misrepresented.

2. Altered source versions must be plainly marked as such.

3. This notice may not be removed or altered from any source distribution.`;
  const bsd3 = bsd(" * Copyright (c) 2003-2023 Tim Kientzle\n * Copyright (c) 2011-2012 Michihiro NAKAJIMA\n * Copyright (c) 2016 Martin Matuska") + "\nNeither the name nor contributors may be used.";
  const holders = "# Copyright (C) 2000, 2001,\n# 2002 Free Software Foundation, Inc.\n";
  const long = `Copyright 2020 ${"Long holder ".repeat(60)}`;
  const book = new NoticeBook("T"), texts = [zlib, bsd3, holders, long];
  book.entries("##", [{ title: "全条件", texts }]);
  for (const text of texts) expect(book.appendix("##")).toContain(text.trim());
});

test("URL・住所・記号・雛形が異なる原文を同一視しない", () => {
  const texts = ["License http://example.com", "License https://example.com", "Copyright 2001 A-B", "Copyright 2001 AB", "51 Franklin Street", "59 Temple Place", "END OF TERMS AND CONDITIONS", "END OF TERMS AND CONDITIONS\nAPPENDIX: How to apply"];
  const book = new NoticeBook("T");
  book.entries("##", [{ title: "違い", texts }]);
  expect(book.appendix("##").match(/^## \[T/gm)!.length).toBe(texts.length);
  for (const text of texts) expect(book.appendix("##")).toContain(text);
});

test("長い許諾コメントとコメント外の複数行の表示を、拡張子や行数によらず全部残す", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-source-whole-"));
  try {
    const comment = `/* Copyright 2020 A\n${"condition\n".repeat(301)}Last condition. */`;
    const data = "DATA\n\nCopyright (C) 2000, 2001,\n 2002 Free Software Foundation, Inc.\nThis notice must remain.\n";
    writeFileSync(join(dir, "long.data"), `DATA\n${comment}\n`);
    writeFileSync(join(dir, "holders.data"), data);
    expect(sourceNotices(dir, ["long.data", "holders.data"])).toEqual([comment, data.split("\n\n")[1]!.trim()]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
