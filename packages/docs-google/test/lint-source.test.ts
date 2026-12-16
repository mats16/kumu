import { documentSource } from "@kumu/docs-core/frontmatter";
import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryFs } from "@kumu/core/fs";
import { compileDocument } from "@kumu/docs-core/compile-document";
import { lintDocument } from "@kumu/docs-core/lint";
import { main as kumu } from "@kumu/cli";
import { main } from "@kumu/cli/docs";
import { diagramPath } from "../src/mermaid.ts";
import { defaultTheme } from "@kumu/docs-core/theme";
import { writeDocument } from "./source.ts";

test("オフライン lint は Google 形式を経由せず、本文のファイルと行を返す", () => {
  const fs = memoryFs({ "doc.md": documentSource({ apiVersion: "docs/v1", kind: "document", name: "題" }, "<!-- 注記\n続き -->\n# 要旨。\n\nTODO を書く。\n") });
  const r = lintDocument(compileDocument("doc.md", { fs }));
  expect(r.diagnostics.find((x) => x.rule === "structure/head-period")?.origin).toEqual({ file: "doc.md", pointer: "", line: 8 });
  expect(r.diagnostics.find((x) => x.rule === "text/leftover" && x.severity === "error")?.origin?.line).toBe(10);
});

test("lint は Mermaid を起動せず、キャッシュなしは warn、ありなら文字寸法を点検する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-lint-source-")), file = join(dir, "doc.md"), code = "flowchart LR; A --> B";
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

test("lint は doc.md の refs で節の事実を点検し、--external で公開でない出典へのリンクを止める。refs-dump は節の原稿を並べる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-refs-")), file = join(dir, "doc.md");
  const output: string[] = [], write = process.stdout.write;
  process.stdout.write = ((s: string) => { output.push(s); return true; }) as typeof write;
  const run = async (...args: string[]) => { output.length = 0; const code = await main(args); return { code, out: output.join("") }; };
  try {
    writeFileSync(join(dir, "refs.json"), JSON.stringify({ apiVersion: "refs/v1", kind: "refs",
      sources: { S1: { title: "社内の測定", location: "https://intra.example.com/m", public: false } },
      facts: { F1: { claim: "集計の待ち時間が 52% 減った", category: "number", basis: { refs: ["S1"], quotes: { S1: "52% shorter" } }, verifiedAt: "2026-12-01" } } }));
    writeDocument(file, { name: "題", refs: "refs.json" }, "# 要旨\n<!-- facts: F1 -->\n\n待ち時間が 52% 減った（[測定](https://intra.example.com/m)）。\n\n# 次の手\n\n費用は 30% 減る見込み。\n");
    const internal = await run("lint", file, "--brief");
    expect(internal.code).toBe(0);
    expect(internal.out).toContain("ref/no-facts\t次の手: Numbers found without the section's <!-- facts: … -->. \"30%\" (missing from ledger)");
    expect(internal.out).not.toContain("ref/nonpublic-source");
    const external = await run("lint", file, "--brief", "--external");
    expect(external.code).toBe(1);
    expect(external.out).toContain("error\tref/nonpublic-source\t要旨: Link to S1 (not public)");
    const dump = await run("refs-dump", file);
    expect(dump.code).toBe(0);
    expect(dump.out).toContain("- F1 \"集計の待ち時間が 52% 減った\" — category: number, verifiedAt: 2026-12-01, basis: S1, sections: §1\n  - Quote from S1: \"52% shorter\"");
    expect(dump.out).toContain("```markdown\n# 要旨\n<!-- facts: F1 -->\n\n待ち時間が 52% 減った");
    expect(dump.out).toContain("### §2 (次の手, ");
    // 照合に読むだけなので、独自テーマのファイルがなくても出せる
    writeDocument(file, { name: "題", refs: "refs.json", theme: "custom" }, "# 要旨\n<!-- facts: F1 -->\n\n待ち時間が 52% 減った。\n");
    expect((await run("refs-dump", file)).code).toBe(0);
    // 描画は省いても、図だけの冒頭の節とその事実の紐付けは残す
    writeDocument(file, { name: "題", refs: "refs.json", theme: "custom" }, "<!-- facts: F1 -->\n\n```mermaid\nflowchart LR; A --> B\n```\n");
    const diagram = await run("refs-dump", file);
    expect(diagram.code).toBe(0);
    expect(diagram.out).not.toContain("apiVersion: docs/v1");
    expect(diagram.out).toContain("<!-- facts: F1 -->");
    expect(diagram.out).toContain(", sections: §1");
    expect(diagram.out).toContain("flowchart LR; A --> B");
    writeDocument(file, { name: "題", refs: "refs.json", theme: "custom" }, "```mermaid\nflowchart LR; C --> D\n```\n");
    expect((await run("refs-dump", file)).out).toContain("flowchart LR; C --> D");
    writeDocument(file, { name: "題", refs: "refs.json", theme: "custom" }, "<!-- facts: F1 -->\n\n```mermaid\nflowchart LR; A --> B\n```\n");
    const copied = join(dir, "copy");
    await kumu(["copy-template", file, "--out", copied]);
    expect((await run("refs-dump", join(copied, "doc.md"))).out).toContain("flowchart LR; A --> B");
  } finally { process.stdout.write = write; rmSync(dir, { recursive: true, force: true }); }
});
