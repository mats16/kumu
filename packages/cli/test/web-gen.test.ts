// 生成した画面（viewer.gen.ts・live/web.gen.ts・variants/web.gen.ts）が、今のコードからまとめたものと同じか。
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { bundleWeb, WEB_GEN } from "../../../tools/gen_web.ts";

test("viewer.gen.ts・live/web.gen.ts・variants/web.gen.ts が今のコードからまとめたものと同じ（違えば bun tools/gen_web.ts）", async () => {
  const out = await bundleWeb();
  expect(out.viewer).toBe(readFileSync(WEB_GEN.viewer, "utf8"));
  expect(out.live).toBe(readFileSync(WEB_GEN.live, "utf8"));
  expect(out.variants).toBe(readFileSync(WEB_GEN.variants, "utf8"));
  // 厳しい CSP（script-src に 'unsafe-eval' なし）で動く
  expect(out.viewer + out.live + out.variants).not.toMatch(/\beval\(|new Function/);
}, 30_000);
