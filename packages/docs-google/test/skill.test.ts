// 利用者向けのスキル（skills/kumu-docs）の見本とリンクが、今の kumu-docs からずれていないかを見る。
import { nodeFs } from "@kumu/core/fs-node";
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDoc } from "@kumu/cli/docs";
import { compileDocument } from "@kumu/docs-core/compile-document";

const SKILL = join(import.meta.dir, "../../../skills/kumu-docs");

test("見本の doc.json は kumu が文書として扱い、警告なしに読める", () => {
  const f = join(SKILL, "examples/doc.json");
  expect(isDoc(f)).toBe(true);
  expect(compileDocument(f, { fs: nodeFs() }).warnings).toEqual([]);
});

test("スキルの中のリンクの先がある", () => {
  for (const md of ["SKILL.md", "references/doc-json.md", "references/themes.md", "references/install.md"]) {
    const f = join(SKILL, md);
    for (const [, path] of readFileSync(f, "utf8").matchAll(/\]\(([^)#:]+\.md)\)/gu)) expect(existsSync(join(dirname(f), path!)), `${md}: ${path}`).toBe(true);
  }
});
