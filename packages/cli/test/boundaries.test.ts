// ワークスペース境界の静的インポート検査（相対参照による越境と、許可依存マトリクス違反を防ぐ）。
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const PACKAGES = join(import.meta.dir, "../..");

/** 各パッケージが許可する内部ワークスペース依存（DAG）。 */
const ALLOWED: Record<string, readonly string[]> = {
  core: [],
  google: ["@kumu/core"],
  "slides-core": ["@kumu/core"],
  "slides-render": ["@kumu/core", "@kumu/slides-core"],
  "slides-google": ["@kumu/core", "@kumu/google", "@kumu/slides-core", "@kumu/slides-render"],
  docs: ["@kumu/core", "@kumu/google"],
  cli: ["@kumu/core", "@kumu/google", "@kumu/slides-core", "@kumu/slides-render", "@kumu/slides-google", "@kumu/docs"],
};

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return e.name.endsWith(".ts") && e.name !== "viewer.gen.ts" ? [p] : [];
  });

const SPEC = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

test("パッケージ間の相対参照越境がなく、すべての内部依存が許可 DAG に収まる", () => {
  const violations: string[] = [];
  for (const [pkg, allowed] of Object.entries(ALLOWED)) {
    const pkgDir = join(PACKAGES, pkg);
    const srcDir = join(pkgDir, "src");
    for (const file of walk(srcDir)) {
      const code = readFileSync(file, "utf8");
      for (const m of code.matchAll(SPEC)) {
        const spec = m[1] ?? m[2]!;
        if (spec.startsWith(".")) {
          const target = resolve(dirname(file), spec);
          const rel = relative(pkgDir, target);
          if (rel.startsWith("..") || rel.startsWith("/")) {
            violations.push(`${relative(PACKAGES, file)}: 境界越えの相対参照 "${spec}"`);
          }
        } else if (spec.startsWith("@kumu/")) {
          const dep = spec.split("/").slice(0, 2).join("/");
          if (!allowed.includes(dep)) {
            violations.push(`${relative(PACKAGES, file)}: 許可されない依存 "${dep}"（許可: ${allowed.join(", ") || "なし"}）`);
          }
        } else if (spec === "kumu" || spec.startsWith("kumu-") || spec.startsWith("kumu/")) {
          violations.push(`${relative(PACKAGES, file)}: 旧パッケージ名 "${spec}" が残っている`);
        }
      }
    }
  }
  expect(violations).toEqual([]);
});
