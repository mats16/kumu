// viewer.gen.ts（生成物）が今のコードと同じか。
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VIEWER_JS } from "../src/viewer.gen.ts";
import { bundleViewer } from "../tools/gen_viewer.ts";

test("viewer.gen.ts が今のコードからまとめたものと同じ（違えば bun packages/slides-render/tools/gen_viewer.ts）", async () => {
  expect(await bundleViewer()).toBe(readFileSync(join(import.meta.dir, "../src/viewer.gen.ts"), "utf8"));
  expect(VIEWER_JS).not.toMatch(/\beval\(|new Function/);
});
