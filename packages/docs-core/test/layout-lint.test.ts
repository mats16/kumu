import { expect, test } from "bun:test";
import type { SceneDeck } from "@kumu/core/scene";
import { Doc } from "../src/doc.ts";
import { defaultTheme } from "../src/theme.ts";
import { paginateDocument } from "../src/paginate.ts";
import { lintDocumentLayout } from "../src/layout-lint.ts";
import { compileDocument } from "../src/compile-document.ts";
import { memoryFs } from "@kumu/core/fs";
import { conform } from "../src/conform.ts";

test("配置 lint は警告のみで、孤立見出し・はみ出し・大空きを原稿位置付きで返す", () => {
  const d = new Doc("題", { theme: defaultTheme() }); d.origin = { file: "body.md", pointer: "", line: 3 }; d.h1("孤立見出し"); d.pagebreak(); d.p("本文。");
  const base = paginateDocument(d), first = base.pages[0]!, heading = first.nodes[0]!;
  const scene: SceneDeck<"resolved"> = { ...base, pages: [{ ...first, pageLayout: "document", nodes: [heading, { kind: "shape", id: "overflow", rect: { x: 0, y: 20, w: 40, h: 40 }, shapeType: "RECTANGLE", origin: heading.origin }] }, base.pages[1]!] };
  const ds = lintDocumentLayout(scene, { tb: 70, lr: 85 });
  expect(ds.some((d) => d.rule === "doc/layout-overflow")).toBe(true);
  expect(ds.some((d) => d.rule === "doc/layout-gap")).toBe(true);
  expect(ds.every((d) => d.severity === "warn" && d.origin?.file === "body.md" && d.page === 1)).toBe(true);
  expect(lintDocumentLayout(base, { tb: 70, lr: 85 }).map((d) => d.rule)).toContain("doc/layout-heading");
  expect(lintDocumentLayout(base, { tb: 70, lr: 85 }).map((d) => d.rule)).not.toContain("doc/layout-gap");
});

test("テンプレート照合は環境非依存の原稿だけで動く", () => {
  const source = (body: string) => compileDocument("doc.json", { fs: memoryFs({ "doc.json": JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["body.md"] }), "body.md": body }) });
  const tpl = source("# 要旨\n\n# 対応\n\n本文\n");
  expect(conform(source("# 要旨\n\n本文\n"), tpl)[0]).toContain("テンプレートの節「対応」がない。外すなら doc.json の omit に書く");
});
