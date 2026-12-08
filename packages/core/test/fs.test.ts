import { expect, test } from "bun:test";
import { memoryFs, overlayFs } from "../src/fs.ts";

test("存在照会は、欠落・実体・オーバーレイのどれも正規化した依存に残す", () => {
  const attempted = new Set<string>();
  const fs = overlayFs(memoryFs({ "/draft/present.png": "実体" }), { "/draft/virtual.png": "仮想" }, attempted);
  expect(fs.exists("/draft/../draft/missing.png")).toBe(false);
  expect(fs.exists("/draft/present.png")).toBe(true);
  expect(fs.exists("/draft/virtual.png")).toBe(true);
  expect([...attempted]).toEqual(["/draft/missing.png", "/draft/present.png", "/draft/virtual.png"]);
});
