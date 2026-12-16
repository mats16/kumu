// ワークスペース境界の静的インポート検査（相対参照による越境と、許可依存マトリクス違反を防ぐ）。
import ts from "typescript";
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const PACKAGES = join(import.meta.dir, "../..");

/** 各パッケージが許可する内部ワークスペース依存（DAG）。 */
const ALLOWED: Record<string, readonly string[]> = {
  core: [],
  ui: ["@kumu/core"],
  google: ["@kumu/core"],
  elements: ["@kumu/core"],
  "canvas-core": ["@kumu/core", "@kumu/elements"],
  "slides-core": ["@kumu/core", "@kumu/elements"],
  render: ["@kumu/core", "@kumu/ui"],
  viewer: ["@kumu/core", "@kumu/render", "@kumu/ui"],
  "slides-html": ["@kumu/core", "@kumu/elements", "@kumu/slides-core", "@kumu/render"],
  "slides-google": ["@kumu/slides-html", "@kumu/core", "@kumu/google", "@kumu/elements", "@kumu/slides-core", "@kumu/render"],
  "docs-core": ["@kumu/core"],
  "docs-google": ["@kumu/core", "@kumu/google", "@kumu/docs-core"],
  cli: ["@kumu/viewer", "@kumu/ui", "@kumu/canvas-core", "@kumu/core", "@kumu/google", "@kumu/elements", "@kumu/slides-core", "@kumu/render", "@kumu/slides-google", "@kumu/slides-html", "@kumu/docs-core", "@kumu/docs-google"],
};

const browserSource = (pkg: string, file: string): boolean =>
  pkg === "elements" || pkg === "canvas-core" || pkg === "slides-core" || pkg === "docs-core" || pkg === "ui"
  || pkg === "viewer"
  || pkg === "cli" && (/^(live|variants)\/web\//.test(file) || file === "live/chat-images.ts")
  || pkg === "core" && !["fs-node.ts", "subset.ts", "home.ts"].includes(file)
  || pkg === "render" && ["viewer-input.ts", "renderer.ts", "page-fonts.ts", "page-svg.ts", "node-svg.ts", "canvas-svg.ts", "svg.ts", "canvas-graphics.ts", "webfonts.ts"].includes(file);

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.tsx?$/.test(e.name) && !e.name.endsWith(".gen.ts") ? [p] : [];
  });

/** コメントやテスト入力の文字列を参照に数えず、複数行の宣言・再エクスポート・動的 import も調べる。 */
function imports(file: string) {
  const result: { spec: string; typeOnly: boolean }[] = [];
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const name = node.moduleSpecifier;
      if (!name || !ts.isStringLiteral(name)) return;
      const clause = ts.isImportDeclaration(node) ? node.importClause : node;
      const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      const namedTypes = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
        && bindings.elements.length > 0 && bindings.elements.every((b) => b.isTypeOnly);
      const hasDefault = ts.isImportDeclaration(node) && !!node.importClause?.name;
      result.push({ spec: name.text, typeOnly: !!clause?.isTypeOnly || !!namedTypes && !hasDefault });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      result.push({ spec: node.argument.literal.text, typeOnly: true });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const name = node.arguments[0];
      if (name && ts.isStringLiteralLike(name)) result.push({ spec: name.text, typeOnly: false });
    } else ts.forEachChild(node, visit);
  }
  visit(source);
  return result;
}

test("src・test・tools の内部依存が許可 DAG に収まり、ブラウザー層は node: を読まない", () => {
  const violations: string[] = [];
  for (const [pkg, allowed] of Object.entries(ALLOWED)) {
    const pkgDir = join(PACKAGES, pkg);
    const manifest = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
    for (const dep of Object.keys(manifest.dependencies ?? {}))
      if (dep.startsWith("@kumu/") && !allowed.includes(dep)) violations.push(pkg + "/package.json → " + dep);
    // テストと tools も同じ向きにする（下のパッケージのテストが上のパッケージを読まない）
    for (const file of ["src", "test", "tools"].filter((d) => existsSync(join(pkgDir, d))).flatMap((d) => walk(join(pkgDir, d)))) {
      const source = relative(join(pkgDir, "src"), file);
      for (const { spec } of imports(file)) {
        if (pkg === "render" && !source.startsWith("..") && (spec.startsWith("preact") || spec.startsWith("@kumu/ui") && spec !== "@kumu/ui/i18n"))
          violations.push(`${relative(PACKAGES, file)}: 描画は UI 部品を読めない（${spec}）`);
        if (pkg === "render" && source.startsWith("canvas-") && /\/(?:node-svg|page-svg|page-fonts|renderer|viewer)(?:\.ts)?$/.test(spec))
          violations.push(`${relative(PACKAGES, file)}: Canvas はページの描画を読めない（${spec}）`);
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

test("Live と単独の比較画面はサーバーを型だけで読み、サーバーから画面を参照しない", () => {
  const src = join(PACKAGES, "cli/src"), violations: string[] = [];
  for (const file of walk(src)) {
    const from = relative(src, file);
    const screen = /^(live|variants)\/web\//.exec(from)?.[1];
    for (const { spec, typeOnly } of imports(file)) {
      if (typeOnly || !spec.startsWith(".")) continue;
      const to = relative(src, resolve(dirname(file), spec));
      if (screen && !to.startsWith(screen + "/web/") && !(screen === "live" && to === "live/chat-images.ts")
        || !screen && /^(live|variants)\/web\//.test(to)) violations.push(from + " → " + to);
    }
  }
  expect(violations).toEqual([]);
});

test("@kumu/ui は preact と @kumu/core の型だけを読み、viewer はブラウザー用の描画だけを使う", () => {
  const violations: string[] = [];
  for (const pkg of ["ui", "viewer"]) for (const file of walk(join(PACKAGES, pkg, "src"))) {
    for (const { spec, typeOnly } of imports(file)) {
      if (spec.startsWith(".") || /^preact(\/|$)/.test(spec)) continue;
      if (pkg === "ui" && typeOnly && spec.startsWith("@kumu/core/")) continue;
      if (pkg === "viewer" && (spec === "@kumu/ui" || spec.startsWith("@kumu/core/")
        || spec.startsWith("@kumu/render/") && browserSource("render", spec.slice("@kumu/render/".length) + ".ts"))) continue;
      violations.push(relative(PACKAGES, file) + " → " + spec);
    }
  }
  expect(violations).toEqual([]);
});

test("Google 通信は google/ に閉じ、Canvas と共通処理はスライドのコマンドや候補処理を読まない", () => {
  const violations: string[] = [];
  for (const pkg of ["slides-google", "cli"]) {
    const src = join(PACKAGES, pkg, "src");
    for (const file of walk(src)) {
      const from = relative(src, file);
      if (pkg === "slides-google" && from.startsWith("google/")) continue;
      if (pkg === "cli" && !/^(?:canvas(?:-api)?|args|runtime|composer-input|source-file|commands|root-dir|reference-file|(?:dict|index|search)-command|live\/server\/(?:app|canvas|preview|pick))\.ts$/.test(from)) continue;
      for (const { spec, typeOnly } of imports(file)) {
        if (typeOnly) continue;
        const to = spec.startsWith(".") ? relative(src, resolve(dirname(file), spec)) : spec.replace("@kumu/" + pkg + "/", "");
        const forbidden = pkg === "slides-google"
          ? /^(?:@kumu\/google|google)(?:\/|$)/.test(to)
          : /^(?:slides(?:\.ts)?$|slide-|variants\/)/.test(to);
        if (forbidden) violations.push(relative(PACKAGES, file) + " → " + spec);
      }
    }
  }
  expect(violations).toEqual([]);
});

// 型の参照も含む。検索の組み立ては catalog だけが行う。
const searchImports: Record<string, readonly string[]> = {
  "search/catalog.ts": ["search/discover.ts", "search/ledgers.ts", "search/material-uses.ts", "search/query.ts", "search/snippet.ts", "search/sqlite.ts", "search/sync.ts", "japanese/tokenizer.ts"],
  "search/ledgers.ts": ["search/discover.ts", "search/extract.ts", "search/sqlite.ts", "reference-file.ts"],
  "search/material-uses.ts": ["search/discover.ts", "search/extract.ts"],
  "search/sync.ts": ["search/discover.ts", "search/extract.ts", "search/query.ts", "search/sqlite.ts"],
  "search/sqlite.ts": ["search/discover.ts", "search/extract.ts", "search/query.ts"],
  "search/snippet.ts": ["search/source-text.ts", "search/query.ts"],
  "search/discover.ts": ["search/extract.ts"],
  "search/extract.ts": ["search/source-text.ts"],
  "search/source-text.ts": [],
  "search/query.ts": [],
  "japanese/tokenizer.ts": ["japanese/dictionary.ts"],
  "japanese/dictionary.ts": [],
};

test("検索と日本語処理の依存を一方向に保ち、CLI と Live は catalog 経由で検索する", () => {
  const src = join(PACKAGES, "cli/src"), violations: string[] = [];
  for (const file of walk(src)) {
    const from = relative(src, file);
    const search = from.startsWith("search/"), japanese = from.startsWith("japanese/");
    for (const { spec, typeOnly } of imports(file)) {
      const internal = spec.startsWith(".") || spec.startsWith("@kumu/cli/");
      const to = spec.startsWith(".") ? relative(src, resolve(dirname(file), spec))
        : internal ? spec.slice("@kumu/cli/".length) + ".ts" : spec;
      const forbidden =
        (from === "search/sqlite.ts" && internal && !typeOnly) ||
        (to === "node:sqlite" && from !== "search/sqlite.ts" && from !== "live/relay.ts" && from !== "workflow/store.ts") ||
        (to.startsWith("lindera-wasm") && from !== "japanese/tokenizer.ts") ||
        ((search || japanese) && internal && !searchImports[from]?.includes(to)) ||
        (!search && to.startsWith("search/") && to !== "search/catalog.ts") ||
        ((search || japanese) && /^(?:@kumu\/(?:cli|google|.*-google|render|viewer|ui)\b|@kumu\/docs-core\/lint$)/.test(to));
      if (forbidden) violations.push(from + " → " + spec);
    }
  }
  expect(violations).toEqual([]);
});
