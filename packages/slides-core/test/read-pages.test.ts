import { expect, test } from "bun:test";
import { memoryFs } from "@kumu/core/fs";
import { readPageSources } from "../src/spec/read-pages.ts";

test("内側のデッキの spotlight は元のページと覆いのファイル、台帳の範囲を区別する", () => {
  const json = (kind: string, value: object) => JSON.stringify({ apiVersion: "slides/v1", kind, ...value });
  const fs = memoryFs({
    "/deck.json": json("deck", { name: "例", pages: ["sub/deck.json", "last.json"] }),
    "/sub/deck.json": json("deck", { name: "例", pages: ["spot.json", "base.json"] }),
    "/sub/spot.json": json("page", { type: "spotlight", base: "base.json", focus: ["title"] }),
    "/sub/base.json": json("page", { title: "元のページ", body: [] }),
    "/last.json": json("page", { title: "最後", body: [] }),
  });
  const { pages, referenceScopes } = readPageSources("/deck.json", fs);
  expect(pages.map((p) => p.name)).toEqual(["spot", "base", "last"]);
  expect(pages.map((p) => p.file)).toEqual(["/sub/base.json", "/sub/base.json", "/last.json"]);
  expect(pages[0]!.spot?.source.file).toBe("/sub/spot.json");
  expect(referenceScopes).toHaveLength(2);
  expect(pages[0]!.references).toBe(referenceScopes[1]);
  expect(pages[1]!.references).toBe(referenceScopes[1]);
  expect(pages[2]!.references).toBe(referenceScopes[0]);
});
