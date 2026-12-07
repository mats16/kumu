// 公開する npm パッケージを dist/npm に組む（bun tools/build_npm.ts）。npm publish はこのフォルダか、npm pack の tarball から行う。
// 内部ワークスペース（@kumu/*）と依存はまとめて JS に入れ、wasm・白紙の pptx は隣のファイルにする（組み込みのテーマは JS に入る）。入れたものの許諾は THIRD_PARTY_LICENSES.md に書く。
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeLicenses } from "./licenses.ts";

const root = join(import.meta.dir, ".."), out = join(root, "dist/npm");
const slidesSrc = join(root, "packages/slides/src"), cliSrc = join(root, "packages/cli/src");
const pkg = JSON.parse(readFileSync(join(root, "packages/slides/package.json"), "utf8"));
rmSync(out, { recursive: true, force: true });
mkdirSync(join(root, "tmp"), { recursive: true });

async function bundle(entrypoints: string[], target: "node" | "browser"): Promise<void> {
  const r = await Bun.build({ entrypoints, outdir: out, target, splitting: true, naming: { entry: "[name].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" } });
  if (!r.success) throw new Error(r.logs.map(String).join("\n"));
}
await bundle([join(slidesSrc, "index.ts"), join(cliSrc, "cli.ts")], "node");
await bundle([join(slidesSrc, "compile-deck.ts"), join(slidesSrc, "viewer.ts")], "browser");

// 型は tsc で書き、@kumu/* と .ts の import を、パッケージの中の .js に向け直す
const tsconfig = join(root, "tmp/tsconfig.npm.json");
writeFileSync(tsconfig, JSON.stringify({
  extends: "../tsconfig.json",
  compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, rootDir: "../packages", outDir: "../dist/npm/types" },
  include: ["../packages/core/src", "../packages/google/src"],
  files: ["index.ts", "compile-deck.ts", "viewer.ts", "files.d.ts"].map((f) => `../packages/slides/src/${f}`),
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
    .replace(/(["'])(\.\.?\/[^"']+)\.ts\1/g, "$1$2.js$1");
  writeFileSync(p, declaration);
  if (/(from |import\()["'](@kumu\/|[^"']*\.ts["'])/.test(declaration)) unresolved.push(p);
}
if (unresolved.length) throw new Error(`向け直していない import がある:\n${unresolved.join("\n")}`);

// license は本体の MIT ではなく、tarball にまとめたもの全部の式にする（docs/licenses.md）
const license = writeLicenses(join(out, "THIRD_PARTY_LICENSES.md")).get("")!;

cpSync(join(root, "README.md"), join(out, "README.md"));
cpSync(join(root, "README.ja.md"), join(out, "README.ja.md"));
cpSync(join(root, "LICENSE"), join(out, "LICENSE"));
const entry = (n: string) => ({ types: `./types/slides/src/${n}.d.ts`, default: `./${n}.js` });
const { private: _, dependencies: __, bin: ___, exports: ____, imports: _____, ...meta } = pkg; // imports（#host）はまとめるときに解いてある
writeFileSync(join(out, "package.json"), JSON.stringify({
  ...meta,
  name: "@mats16/kumu", // npm が kumu を既存のパッケージと似すぎるとして拒んだ（v0.2.0）。CLI のコマンド名は kumu のまま
  license,
  engines: { node: ">=24" },
  bin: { "kumu": "./cli.js" },
  types: "./types/slides/src/index.d.ts",
  exports: { ".": entry("index"), "./compile": entry("compile-deck"), "./viewer": entry("viewer"), "./package.json": "./package.json" },
}, null, 2) + "\n");
console.log(`${out} に @mats16/kumu@${pkg.version} を組んだ`);
