import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryFs } from "@kumu/core/fs";
import { compileDocument } from "@kumu/docs-core/compile-document";
import { lintDocument } from "@kumu/docs-core/lint";
import { main } from "@kumu/cli/docs";
import { diagramPath } from "../src/mermaid.ts";
import { defaultTheme } from "@kumu/docs-core/theme";
import { writeDocument } from "./source.ts";

test("オフライン lint は Google 形式を経由せず、本文のファイルと行を返す", () => {
  const fs = memoryFs({ "doc.json": JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["chapter.md"] }), "chapter.md": "<!-- 注記\n続き -->\n# 要旨。\n\nTODO を書く。\n" });
  const r = lintDocument(compileDocument("doc.json", { fs }));
  expect(r.diagnostics.find((x) => x.rule === "structure/head-period")?.origin).toEqual({ file: "chapter.md", pointer: "", line: 3 });
  expect(r.diagnostics.find((x) => x.rule === "text/leftover" && x.severity === "error")?.origin?.line).toBe(5);
});

test("lint は Mermaid を起動せず、キャッシュなしは warn、ありなら文字寸法を点検する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-lint-source-")), file = join(dir, "doc.json"), code = "flowchart LR; A --> B";
  const output: string[] = [], write = process.stdout.write, path = process.env.PATH;
  process.stdout.write = ((s: string) => { output.push(s); return true; }) as typeof write;
  process.env.PATH = "";
  try {
    writeDocument(file, { name: "題" }, `# 要旨\n\n本文です。\n\n\x60\x60\x60mermaid\n${code}\n\x60\x60\x60\n`);
    expect(await main(["lint", file])).toBe(0);
    let r = JSON.parse(output.join(""));
    expect(r.diagnostics.some((x: any) => x.rule === "build/diagram-unrendered" && x.severity === "warn")).toBe(true);
    expect(r.diagnostics.some((x: any) => x.rule === "structure/no-figure-title")).toBe(true);
    expect(r.diagnostics.some((x: any) => x.rule === "layout/min-size")).toBe(false);
    const png = Buffer.alloc(24); png.set([137, 80, 78, 71, 13, 10, 26, 10]); png.writeUInt32BE(6000, 16); png.writeUInt32BE(100, 20);
    mkdirSync(join(dir, "mermaid"));
    writeFileSync(join(dir, diagramPath(code, defaultTheme())), png);
    output.length = 0;
    expect(await main(["lint", file])).toBe(0);
    r = JSON.parse(output.join(""));
    expect(r.diagnostics.some((x: any) => x.rule === "build/diagram-unrendered")).toBe(false);
    expect(r.diagnostics.some((x: any) => x.rule === "layout/min-size")).toBe(true);
    writeDocument(file, { name: "題" }, "# 要旨\n\nTODO を書く。\n");
    expect(await main(["lint", file, "--brief"])).toBe(1);
  } finally { process.stdout.write = write; process.env.PATH = path; rmSync(dir, { recursive: true, force: true }); }
});
