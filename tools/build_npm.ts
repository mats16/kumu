// 公開する npm パッケージを dist/npm に組む（bun tools/build_npm.ts）。npm publish はこのフォルダか、npm pack の tarball から行う。
// 内部ワークスペース（@kumu/*）と依存はまとめて JS に入れ、wasm・白紙の pptx は隣のファイルにする（組み込みのテーマは JS に入る）。入れたものの許諾は THIRD_PARTY_LICENSES.md に書く。
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { writeLicenses } from "./licenses.ts";

const root = join(import.meta.dir, ".."), out = join(root, "dist/npm");
const cliSrc = join(root, "packages/cli/src"), coreSrc = join(root, "packages/slides-core/src"), viewerSrc = join(root, "packages/viewer/src");
const pkg = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8"));
rmSync(out, { recursive: true, force: true });
mkdirSync(join(root, "tmp"), { recursive: true });

async function bundle(entrypoints: string[], target: "node" | "browser"): Promise<void> {
  const r = await Bun.build({ entrypoints, outdir: out, target, splitting: entrypoints.length > 1, naming: { entry: "[name].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" } });
  if (!r.success) throw new Error(r.logs.map(String).join("\n"));
}
await bundle([join(cliSrc, "index.ts"), join(cliSrc, "workflow.ts"), join(cliSrc, "cli.ts"), join(cliSrc, "docs-bin.ts")], "node");
await bundle([join(coreSrc, "compile-deck.ts"), join(root, "packages/canvas-core/src/compile-canvas.ts")], "browser");
// WebView に表示だけを持ち込めるように、コンパイラと共用のチャンクを作らず viewer.js で完結させる。
await bundle([join(viewerSrc, "viewer.ts")], "browser");
// viewer の見た目（@mats16/kumu/viewer.css）。使う側が JS と一緒に読む（CSS を差し込まないので、使う側の CSP に 'unsafe-inline' を求めない）
await bundle([join(viewerSrc, "viewer.css")], "browser");

// 型は tsc で書き、@kumu/* と .ts の import を、パッケージの中の .js に向け直す
const tsconfig = join(root, "tmp/tsconfig.npm.json");
writeFileSync(tsconfig, JSON.stringify({
  extends: "../tsconfig.json",
  compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, rootDir: "../packages", outDir: "../dist/npm/types" },
  include: ["../packages/elements/src", "../packages/canvas-core/src", "../packages/core/src", "../packages/google/src", "../packages/slides-core/src", "../packages/render/src", "../packages/slides-google/src"],
  files: [join(cliSrc, "index.ts"), join(cliSrc, "workflow.ts"), join(coreSrc, "compile-deck.ts"), join(viewerSrc, "viewer.ts"), join(root, "packages/render/src/files.d.ts")].map((f) => `../${relative(root, f)}`),
}));
const tsc = Bun.spawnSync([join(root, "node_modules/.bin/tsc"), "-p", tsconfig], { stdout: "inherit", stderr: "inherit" });
if (tsc.exitCode !== 0) throw new Error("型の宣言を書けない");
const types = join(out, "types");
const unresolved: string[] = [];
for (const f of readdirSync(types, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".d.ts"))) {
  const p = join(types, f), up = "../".repeat(f.split("/").length - 1);
  const declaration = readFileSync(p, "utf8")
    .replace(/(["'])@kumu\/([a-z-]+)\/([\w/-]+)\1/g, `$1${up}$2/src/$3.js$1`)
    .replace(/(["'])@kumu\/([a-z-]+)\1/g, `$1${up}$2/src/index.js$1`)
    .replace(/(["'])(\.\.?\/[^"']+)\.tsx?\1/g, "$1$2.js$1");
  writeFileSync(p, declaration);
  if (/(from |import\()["'](@kumu\/|[^"']*\.tsx?["'])/.test(declaration)) unresolved.push(p);
}
if (unresolved.length) throw new Error(`向け直していない import がある:\n${unresolved.join("\n")}`);

// license は本体の MIT ではなく、tarball にまとめたもの全部の式にする（docs/licenses.md）
const license = writeLicenses(join(out, "THIRD_PARTY_LICENSES.md")).get("")!;

mkdirSync(join(out, "sources/elkjs"), { recursive: true });
for (const file of ["elk-worker.js", "elk-api.js"]) cpSync(join(root, "node_modules/elkjs/lib", file), join(out, "sources/elkjs", file));
cpSync(join(root, "patches/elkjs@0.11.0.patch"), join(out, "sources/elkjs/kumu.patch"));
cpSync(join(root, "README.md"), join(out, "README.md"));
cpSync(join(root, "README.ja.md"), join(out, "README.ja.md"));
cpSync(join(root, "LICENSE"), join(out, "LICENSE"));
// pi は npm のパッケージからスキルを読む（pi install npm:@mats16/kumu）。git のままでは pi が workspace: の依存を npm で入れられない
cpSync(join(root, "skills"), join(out, "skills"), { recursive: true });
const entry = (n: string, types: string) => ({ types: `./types/${types}`, default: `./${n}.js` });
const { private: _, dependencies: __, bin: ___, exports: ____, imports: _____, ...meta } = pkg;
writeFileSync(join(out, "package.json"), JSON.stringify({
  ...meta,
  name: "@mats16/kumu", // npm が kumu を既存のパッケージと似すぎるとして拒んだ（v0.2.0）。CLI のコマンド名は kumu のまま
  license,
  engines: { node: ">=24" },
  keywords: ["pi-package"],
  pi: { skills: ["./skills"] },
  bin: { "kumu": "./cli.js", "kumu-docs": "./docs-bin.js" },
  types: "./types/cli/src/index.d.ts",
  exports: { ".": entry("index", "cli/src/index.d.ts"), "./workflow": entry("workflow", "cli/src/workflow.d.ts"), "./compile": entry("compile-deck", "slides-core/src/compile-deck.d.ts"), "./canvas": entry("compile-canvas", "canvas-core/src/compile-canvas.d.ts"), "./viewer": entry("viewer", "viewer/src/viewer.d.ts"), "./viewer.css": "./viewer.css", "./package.json": "./package.json" },
}, null, 2) + "\n");
console.log(`${out} に @mats16/kumu@${pkg.version} を組んだ`);
