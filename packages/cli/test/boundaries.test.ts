// ワークスペース境界の静的インポート検査（相対参照による越境と、許可依存マトリクス違反を防ぐ）。
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const PACKAGES = join(import.meta.dir, "../..");

/** 各パッケージが許可する内部ワークスペース依存（DAG）。 */
const ALLOWED: Record<string, readonly string[]> = {
  core: [],
  google: ["@kumu/core"],
  "slides-core": ["@kumu/core"],
  "slides-render": ["@kumu/core"],
  "slides-google": ["@kumu/core", "@kumu/google", "@kumu/slides-core", "@kumu/slides-render"],
  "docs-core": ["@kumu/core"],
  "docs-google": ["@kumu/core", "@kumu/google", "@kumu/docs-core"],
  cli: ["@kumu/core", "@kumu/google", "@kumu/slides-core", "@kumu/slides-render", "@kumu/slides-google", "@kumu/docs-core", "@kumu/docs-google"],
};

/** src から型だけを読む依存（描く段は組む段のコードを持たない。/viewer に組む部品が入らない） */
const TYPE_ONLY: Record<string, readonly string[]> = {};

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return e.name.endsWith(".ts") && e.name !== "viewer.gen.ts" ? [p] : [];
  });

const SPEC = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

test("パッケージ間の相対参照越境がなく、src・test・tools の内部依存が許可 DAG に収まり、型だけの依存は import type で読む", () => {
  const violations: string[] = [];
  for (const [pkg, allowed] of Object.entries(ALLOWED)) {
    const pkgDir = join(PACKAGES, pkg);
    // テストと tools も同じ向きにする（下のパッケージのテストが上のパッケージを読まない）
    for (const file of ["src", "test", "tools"].filter((d) => existsSync(join(pkgDir, d))).flatMap((d) => walk(join(pkgDir, d)))) {
      const code = readFileSync(file, "utf8");
      for (const m of code.matchAll(SPEC)) {
        const spec = m[1] ?? m[2]!;
        if (spec.startsWith("node:") && pkg === "docs-core" && relative(pkgDir, file).startsWith("src/")) violations.push(`${relative(PACKAGES, file)}: docs-core は node: を読めない`);
        if (spec.startsWith(".")) {
          const target = resolve(dirname(file), spec);
          const rel = relative(pkgDir, target), top = relative(join(PACKAGES, ".."), target);
          // リポジトリの fixtures（期待値）と tools（開発の補助）はパッケージの外の共有物
          if ((rel.startsWith("..") || rel.startsWith("/")) && !/^(fixtures|tools)\//.test(top)) {
            violations.push(`${relative(PACKAGES, file)}: 境界越えの相対参照 "${spec}"`);
          }
        } else if (spec.startsWith("@kumu/")) {
          const dep = spec.split("/").slice(0, 2).join("/");
          // テストと tools は、入口（@kumu/cli）から最後まで通す試験のために CLI も読める
          const e2e = dep === "@kumu/cli" && !relative(pkgDir, file).startsWith("src/");
          if (dep !== `@kumu/${pkg}` && !e2e && !allowed.includes(dep)) {
            violations.push(`${relative(PACKAGES, file)}: 許可されない依存 "${dep}"（許可: ${allowed.join(", ") || "なし"}）`);
          }
          if (TYPE_ONLY[pkg]?.includes(dep) && relative(pkgDir, file).startsWith("src/") && !/^(?:import|export)\s+type\s/.test(m[0]))
            violations.push(`${relative(PACKAGES, file)}: "${spec}" は import type で読む`);
        } else if (spec === "kumu" || spec.startsWith("kumu-") || spec.startsWith("kumu/")) {
          violations.push(`${relative(PACKAGES, file)}: 旧パッケージ名 "${spec}" が残っている`);
        }
      }
    }
  }
  expect(violations).toEqual([]);
});
