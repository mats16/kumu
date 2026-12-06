// 利用者向けのスキル（skills/kumu-docs）の見本とリンクが、今の kumu-docs からずれていないかを見る。
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDoc } from "../src/cli.ts";
import { fromMd } from "../src/md.ts";

const SKILL = join(import.meta.dir, "../../../skills/kumu-docs");

test("見本の doc.md は kumu が文書として扱い、警告なしに読める", () => {
  const f = join(SKILL, "examples/doc.md");
  expect(isDoc(f)).toBe(true);
  expect(fromMd(f).warnings).toEqual([]);
});

test("スキルの中のリンクの先がある", () => {
  for (const md of ["SKILL.md", "references/doc-md.md", "references/themes.md", "references/install.md"]) {
    const f = join(SKILL, md);
    for (const [, path] of readFileSync(f, "utf8").matchAll(/\]\(([^)#:]+\.md)\)/gu)) expect(existsSync(join(dirname(f), path!)), `${md}: ${path}`).toBe(true);
  }
});
