import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spdxAnd, writeLicenses } from "./licenses.ts";

test("SDK を含む成果物は承認済み版のタグまたは復旧ビルドだけでアップロードする", () => {
  type Step = { id?: string; uses?: string; if?: string; run: string; env: Record<string, string> };
  const { jobs } = Bun.YAML.parse(readFileSync(join(import.meta.dir, "../.github/workflows/release.yml"), "utf8")) as {
    jobs: Record<string, { steps: Step[] }>;
  };
  const uploads = Object.values(jobs).flatMap(({ steps }) => steps.flatMap((s, i) =>
    s.uses?.startsWith("actions/upload-artifact@") ? [{ gate: steps[i - 1]!, condition: s.if }] : []));
  expect(uploads.map((s) => s.condition)).toEqual(["matrix.artifact && steps.redistribution.outcome == 'success'", "steps.redistribution.outcome == 'success'"]);
  const gate = uploads[0]!.gate;
  expect(uploads[1]!.gate).toEqual(gate);
  expect(gate.id).toBe("redistribution");
  expect(gate.if).toBe("startsWith(github.ref, 'refs/tags/v') || github.event_name == 'workflow_dispatch'");
  const root = join(import.meta.dir, "..");
  const version = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")).dependencies["@anthropic-ai/claude-agent-sdk"];
  expect(["", version]).toContain(gate.env.APPROVED_CLAUDE_AGENT_SDK);
  for (const approved of ["", "0.0.0", version]) {
    const result = Bun.spawnSync(["bash", "-e", "-c", gate.run], {
      cwd: root, env: { ...process.env, APPROVED_CLAUDE_AGENT_SDK: approved }, stdout: "pipe", stderr: "pipe",
    });
    expect(result.exitCode).toBe(approved === version ? 0 : 1);
  }
});

test("手動復旧は v0.8.0 のコミットを組み、タグを確かめてから公開する", () => {
  type Step = { name?: string; uses?: string; if?: string; run?: string; with?: { ref?: string } };
  const workflow = Bun.YAML.parse(readFileSync(join(import.meta.dir, "../.github/workflows/release.yml"), "utf8")) as {
    on: Record<string, unknown>; jobs: Record<string, { steps: Step[] }>;
  };
  expect(workflow.on).toHaveProperty("workflow_dispatch");
  for (const job of Object.values(workflow.jobs)) {
    const checkout = job.steps.find((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkout?.with?.ref).toBe("${{ github.event_name == 'workflow_dispatch' && '8bd5fec804c8dea1f5a841a467e5d5d985cd7bf4' || github.sha }}");
  }
  for (const name of ["check", "release"]) {
    const step = workflow.jobs[name]!.steps.find((s) => s.name === "Verify recovery tag");
    expect(step?.if).toBe("github.event_name == 'workflow_dispatch'");
    expect(step?.run).toContain("refs/tags/v0.8.0");
    expect(step?.run).toContain("8bd5fec804c8dea1f5a841a467e5d5d985cd7bf4");
  }
});

test("組み込みコードの補いがない版は、npm 自体に LICENSE があっても止める", () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-missing-notices-"));
  try {
    for (const path of ["tools/licenses", ...["cli", "viewer", "ui", "elements", "canvas-core", "slides-core", "render", "slides-google", "docs-core", "docs-google", "google", "core"].map((p) => `packages/${p}`), "node_modules/@jsquash/webp"]) mkdirSync(join(d, path), { recursive: true });
    for (const f of ["licenses.ts", "source_notices.ts"]) cpSync(join(import.meta.dir, f), join(d, "tools", f));
    writeFileSync(join(d, "packages/render/package.json"), JSON.stringify({ dependencies: { "@jsquash/webp": "9.0.0" } }));
    for (const p of ["cli", "viewer", "ui", "elements", "canvas-core", "slides-core", "slides-google", "docs-core", "docs-google", "google", "core"]) writeFileSync(join(d, `packages/${p}/package.json`), "{}");
    writeFileSync(join(d, "node_modules/@jsquash/webp/package.json"), JSON.stringify({ name: "@jsquash/webp", version: "9.0.0", license: "Apache-2.0" }));
    writeFileSync(join(d, "node_modules/@jsquash/webp/LICENSE"), "Copyright codec owner");
    const run = () => Bun.spawnSync([process.execPath, join(d, "tools/licenses.ts"), join(d, "notices.md")], { stdout: "pipe", stderr: "pipe" });
    expect(run().exitCode).not.toBe(0);
    expect(run().stderr.toString()).toContain("組み込みコードの許諾");
    writeFileSync(join(d, "tools/licenses/webp-9.0.0.txt"), "SPDX-License-Expression: MIT\n\nCopyright runtime owner\n");
    expect(run().exitCode).toBe(0);
    expect(readFileSync(join(d, "notices.md"), "utf8")).toContain("Copyright runtime owner");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("SPDX の式を平らにして、同じ項と OR の並びが違うだけの項を 1 つにする", () => {
  expect(spdxAnd("MIT", "(MIT OR Apache-2.0)", "Apache-2.0 OR MIT", "BSD-2-Clause AND (CC0-1.0 OR Apache-2.0)", "(MIT AND (Zlib))"))
    .toBe("MIT AND (MIT OR Apache-2.0) AND BSD-2-Clause AND (CC0-1.0 OR Apache-2.0) AND Zlib");
  expect(spdxAnd("(BSD-2-Clause AND BSD-3-Clause AND (CC0-1.0 OR OpenSSL)) AND IJG")).toBe("BSD-2-Clause AND BSD-3-Clause AND (CC0-1.0 OR OpenSSL) AND IJG");
  expect(spdxAnd("Apache-2.0 WITH LLVM-exception OR MIT")).toBe("(Apache-2.0 WITH LLVM-exception OR MIT)");
  expect(spdxAnd("MIT OR Apache-2.0 AND BSD-3-Clause")).toBe("(MIT OR Apache-2.0 AND BSD-3-Clause)");
  expect(spdxAnd("(MIT OR Apache-2.0 AND BSD-3-Clause) AND Zlib", "Apache-2.0 AND BSD-3-Clause OR MIT"))
    .toBe("(MIT OR Apache-2.0 AND BSD-3-Clause) AND Zlib");
  expect(spdxAnd("MIT AND Apache-2.0 OR BSD-3-Clause AND Zlib", "ISC"))
    .toBe("(MIT AND Apache-2.0 OR BSD-3-Clause AND Zlib) AND ISC");
});

test("npm の式に Bun は入らず、バイナリの式は target ごとに Bun の LGPL を含む", () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-licenses-"));
  const npm = writeLicenses(join(d, "npm.md")), bin = writeLicenses(join(d, "bin.md"), true);
  expect([...npm.keys()]).toEqual([""]);
  expect(npm.get("")).toContain("MPL-2.0");
  expect(npm.get("")).not.toContain("LGPL");
  expect([...bin.keys()].sort()).toEqual(["darwin-arm64", "linux-arm64", "linux-x64"]);
  for (const e of bin.values()) expect(e).toContain("LGPL-2.1-or-later");
  expect(bin.get("linux-x64")).toContain("blessing");
  for (const target of ["linux-x64", "linux-arm64"]) expect(bin.get(target)).toContain("GPL-3.0-or-later WITH GCC-exception-3.1");
  expect(npm.get("")).not.toContain("GCC-exception");
  expect(bin.get("darwin-arm64")).not.toContain("GCC-exception");
  expect(bin.get("darwin-arm64")).not.toContain("blessing");
  // 式は表示の先頭に書き、補いのファイルの式の行は本文に残さない
  const text = readFileSync(join(d, "bin.md"), "utf8");
  for (const author of ["Devon Govett", "Stephen Gregoratto", "shulaoda", "Evan Wallace", "James Long", "Jacob Sandlund"]) expect(text).toContain(author);
  expect(text).toMatch(/^## @anthropic-ai\/claude-agent-sdk@.*Apache-2\.0/m);
  const sdk = text.split("## Components embedded in the Claude Agent SDK")[1]?.split("\n## ")[0];
  for (const notice of ["Colin McDonnell", "2024 Anthropic, PBC", "Evgeny Poberezkin", "Stefan Terdell", "The Fastify team",
    "@opentelemetry/api 1.9.0", "Copyright The OpenTelemetry Authors"]) expect(sdk).toContain(notice);
  expect(text).toContain("GCC RUNTIME LIBRARY EXCEPTION");
  expect(text).toContain("Version 3.1, 31 March 2009");
  expect(text).toContain(readFileSync(join(import.meta.dir, "licenses/gcc-13.1.0-ubuntu.txt"), "utf8").trim());
  expect(text).toContain(`SPDX-License-Expression linux-x64: ${bin.get("linux-x64")}\n`);
  expect(text.match(/^SPDX-License-Expression/gm)!.length).toBe(3);
});
