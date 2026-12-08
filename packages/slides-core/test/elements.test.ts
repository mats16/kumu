// 部品のモジュール（spec/elements）は page.ts を型だけで読む（実行時の循環を作らず、部品を単独で読める）。
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

test("spec/elements は page.ts を import type でだけ読む", () => {
  const dir = join(import.meta.dir, "../src/spec/elements");
  const bad = readdirSync(dir).filter((f) => /^import (?!type )[^;]*from "\.\.\/page\.ts"/m.test(readFileSync(join(dir, f), "utf8")));
  expect(bad).toEqual([]);
});
