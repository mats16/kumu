// ワークスペース境界の静的インポート検査（相対参照による越境と、許可依存マトリクス違反を防ぐ）。
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const PACKAGES = join(import.meta.dir, "../..");

/** 各パッケージが許可する内部ワークスペース依存（DAG）。 */
const ALLOWED: Record<string, readonly string[]> = {
  core: [],
  ui: ["@kumu/core"],
  google: ["@kumu/core"],
  "canvas-core": ["@kumu/core", "@kumu/slides-core"],
  "slides-core": ["@kumu/core"],
  // viewer の操作の部品（viewer-ui.tsx）は @kumu/ui で組む
  "slides-render": ["@kumu/core", "@kumu/ui"],
  "slides-google": ["@kumu/core", "@kumu/google", "@kumu/slides-core", "@kumu/slides-render"],
  "docs-core": ["@kumu/core"],
  "docs-google": ["@kumu/core", "@kumu/google", "@kumu/docs-core"],
  cli: ["@kumu/ui", "@kumu/canvas-core", "@kumu/core", "@kumu/google", "@kumu/slides-core", "@kumu/slides-render", "@kumu/slides-google", "@kumu/docs-core", "@kumu/docs-google"],
};

const browserSource = (pkg: string, file: string): boolean =>
  pkg === "canvas-core" || pkg === "slides-core" || pkg === "docs-core" || pkg === "ui"
  || pkg === "cli" && file.startsWith("live/web/")
  || pkg === "core" && !["fs-node.ts", "subset.ts", "home.ts"].includes(file)
  || pkg === "slides-render" && ["canvas-export.ts", "canvas-viewer.ts", "viewer.ts", "viewer-ui.tsx", "renderer.ts", "scene-svg.ts", "webfonts.ts"].includes(file);

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.tsx?$/.test(e.name) && !e.name.endsWith(".gen.ts") ? [p] : [];
  });

const SPEC = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

test("src・test・tools の内部依存が許可 DAG に収まり、ブラウザー層は node: を読まない", () => {
  const violations: string[] = [];
  for (const [pkg, allowed] of Object.entries(ALLOWED)) {
    const pkgDir = join(PACKAGES, pkg);
    // テストと tools も同じ向きにする（下のパッケージのテストが上のパッケージを読まない）
    for (const file of ["src", "test", "tools"].filter((d) => existsSync(join(pkgDir, d))).flatMap((d) => walk(join(pkgDir, d)))) {
      const code = readFileSync(file, "utf8");
      for (const m of code.matchAll(SPEC)) {
        const spec = m[1] ?? m[2]!;
        const source = relative(join(pkgDir, "src"), file);
        if (spec.startsWith("node:") && !source.startsWith("..") && browserSource(pkg, source))
          violations.push(`${relative(PACKAGES, file)}: ブラウザー層は node: を読めない`);
        if (!source.startsWith("..") && browserSource(pkg, source)
          && (spec === "@kumu/core/home" || spec.startsWith(".") && resolve(dirname(file), spec) === join(PACKAGES, "core/src/home.ts")))
          violations.push(`${relative(PACKAGES, file)}: ブラウザー層は Node 専用の home.ts を読めない`);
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
        } else if (spec === "kumu" || spec.startsWith("kumu-") || spec.startsWith("kumu/")) {
          violations.push(`${relative(PACKAGES, file)}: 旧パッケージ名 "${spec}" が残っている`);
        }
      }
    }
  }
  expect(violations).toEqual([]);
});

test("live の画面は live のサーバーの値を読まず（型だけ）、@kumu/ui は preact のほかに外の部品を読まない", () => {
  const violations: string[] = [];
  const web = join(PACKAGES, "cli/src/live/web"), ui = join(PACKAGES, "ui/src");
  for (const file of [...walk(web), ...walk(ui)]) {
    const code = readFileSync(file, "utf8");
    for (const m of code.matchAll(SPEC)) {
      const spec = m[1] ?? m[2]!, typeOnly = /^(?:import|export)\s+type\s/.test(m[0]);
      if (file.startsWith(web) && spec.startsWith(".") && !typeOnly) {
        const target = resolve(dirname(file), spec);
        if (!target.startsWith(web)) violations.push(`${relative(PACKAGES, file)}: 画面は ${spec} を型だけで読む（import type）`);
      }
      if (file.startsWith(ui) && !spec.startsWith(".") && !/^preact(\/|$)/.test(spec) && !(spec.startsWith("@kumu/core") && typeOnly))
        violations.push(`${relative(PACKAGES, file)}: @kumu/ui は preact と @kumu/core の型だけを読む（${spec}）`);
    }
  }
  expect(violations).toEqual([]);
});
