// 公開する tarball（dist/npm を npm pack したもの）を空のフォルダに入れ、Node のライブラリ・npx・bunx の CLI を通す。
// node tools/smoke_node.mjs [フォルダ]。フォルダを渡すと、tarball をそこに残す（リリースで上げるもの）。依存を持たないので、レジストリに繋がなくても入る。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const cover = join(root, "fixtures/samples/cover.json");
const d = mkdtempSync(join(tmpdir(), "kumu-npm-smoke-"));
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { cwd: d, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...o });
try {
  const dest = process.argv[2] ? resolve(process.argv[2]) : d;
  mkdirSync(dest, { recursive: true });
  const [packed] = JSON.parse(run("npm", ["pack", join(root, "dist/npm"), "--json", "--pack-destination", dest]));
  const files = packed.files.map((f) => f.path);
  for (const want of ["cli.js", "index.js", "compile-deck.js", "viewer.js", "types/slides/src/index.d.ts", "types/slides/src/compile-deck.d.ts", "types/slides/src/viewer.d.ts", "README.md", "README.ja.md", "LICENSE", "THIRD_PARTY_LICENSES.md"]) assert.ok(files.includes(want), `${want} が tarball にない`);
  for (const ext of [/^index_bg-.*\.wasm$/, /^webp_enc_simd-.*\.wasm$/, /^webp_dec-.*\.wasm$/, /^blank-.*\.pptx$/]) assert.ok(files.some((f) => ext.test(f)), `${ext} が tarball にない`);
  console.log(`${packed.filename}: ${files.length} ファイル、${(packed.size / 1e6).toFixed(1)} MB（展開 ${(packed.unpackedSize / 1e6).toFixed(1)} MB）`);
  const tgz = join(dest, packed.filename);
  // npm は rel/名前.tgz を GitHub の略記と解釈するので、Actions と同じ ./rel/ で通す。
  mkdirSync(join(d, "rel"));
  copyFileSync(tgz, join(d, "rel", packed.filename));
  run("npm", ["publish", `./rel/${packed.filename}`, "--dry-run", "--offline", "--ignore-scripts", "--access", "public", "--provenance", "--tag", "next"]);
  writeFileSync(join(d, "package.json"), JSON.stringify({ name: "smoke", private: true, type: "module" }));
  run("npm", ["install", tgz, "--offline", "--no-audit", "--no-fund", "--ignore-scripts"]);
  const notices = readFileSync(join(d, "node_modules/@mats16/kumu/THIRD_PARTY_LICENSES.md"), "utf8");
  for (const want of ["Copyright (c) 2010, Google Inc.", "Mozilla Public License Version 2.0", "Copyright 2021 Google LLC", "Copyright (c) 2013 Julian Gruber", "tiny-skia 0.10.0", "musl as a whole is licensed"]) assert.ok(notices.includes(want), `${want} が許諾の表示にない`);
  const { license } = JSON.parse(readFileSync(join(d, "node_modules/@mats16/kumu/package.json"), "utf8"));
  assert.ok(license.startsWith("MIT AND ") && notices.includes(`SPDX-License-Expression: ${license}\n`), "package.json の license が許諾の表示の式と違う");

  // ライブラリ（Node の入口、ブラウザの入口、型）
  writeFileSync(join(d, "lib.mjs"), `
import assert from "node:assert/strict";
import { lint, loadDeck, presentationOf } from "@mats16/kumu";
import { readFileSync } from "node:fs";
import { compileDeck } from "@mats16/kumu/compile";
import { createRenderer } from "@mats16/kumu/viewer";
const deck = await loadDeck(${JSON.stringify(cover)}, { copyright: "Node smoke", run: "node" });
assert.ok(JSON.stringify(deck.requests).includes("Node smoke"));
const p = presentationOf(deck);
assert.ok((await lint(p, { copyright: "Node smoke" })).every((d) => d.rule && d.layer));
assert.ok(createRenderer().renderPage(p, 0).svg.startsWith("<svg"));
// kumu/compile は、渡したファイルだけを読む。kumu/viewer の createRenderer は DOM がなくても描く
const files = { ${JSON.stringify(cover)}: readFileSync(${JSON.stringify(cover)}) };
const c = await compileDeck(${JSON.stringify(cover)}, { copyright: "Node smoke", files });
assert.ok(createRenderer().renderPage(c.presentation, 0).svg.includes('data-kumu-id="p1"'));
const missing = await compileDeck(${JSON.stringify(cover)}, { copyright: "Node smoke" });
assert.equal(missing.presentation, null);
assert.equal(missing.diagnostics[0].rule, "json/spec");
`);
  run("node", ["lib.mjs"]);
  writeFileSync(join(d, "types.ts"), `import { loadDeck, htmlSlides, type DeckInput } from "@mats16/kumu";\nimport { compileDeck } from "@mats16/kumu/compile";\nimport { createRenderer, mountViewer, type Presentation } from "@mats16/kumu/viewer";\nexport const f: [typeof loadDeck, typeof createRenderer, typeof mountViewer] = [loadDeck, createRenderer, mountViewer];\nexport const show = async (root: HTMLElement) => { const p: Presentation | null = (await compileDeck({ title: \"型\" }, { copyright: \"\" })).presentation; if (p) mountViewer(root, p, { renderer: createRenderer() }); };\nconst input: DeckInput = [${JSON.stringify(cover)}, { title: "値のページ", body: [] }];\nexport const mixed = () => Promise.all([loadDeck(input, { copyright: "" }), htmlSlides(input)]);\nexport const paths = () => Promise.all([loadDeck([${JSON.stringify(cover)}], { copyright: "" }), htmlSlides([${JSON.stringify(cover)}])]);\n`);
  run(join(root, "node_modules/.bin/tsc"), ["--noEmit", "--strict", "--module", "nodenext", "--moduleResolution", "nodenext", "--target", "es2022", "--lib", "es2022,dom", "--skipLibCheck", "false", "--types", "node", "--typeRoots", join(root, "node_modules/@types"), "types.ts"]);

  // CLI（npx と bunx。wasm を読む render と、書体を埋め込む html も通す）
  const version = run("npx", ["--no-install", "kumu", "--version"]).trim();
  assert.equal(version, JSON.parse(run("npm", ["pkg", "get", "version"], { cwd: join(d, "node_modules/@mats16/kumu") })));
  run("npx", ["--no-install", "kumu", "lint", cover, "--copyright", "Node smoke"]);
  run("npx", ["--no-install", "kumu", "render", cover, "--copyright", "Node smoke", "--size", "small", "--out", join(d, "render")]);
  assert.deepEqual(readdirSync(join(d, "render")), ["p-01.webp"]);
  run("npx", ["--no-install", "kumu", "html", cover, "--copyright", "Node smoke", "--out", join(d, "html")]);
  assert.ok(readdirSync(join(d, "html")).includes("index.html"));
  // --bun がないと、bunx は cli.js の #!/usr/bin/env node に従い PATH の node で動かすので、Bun では確かめられない
  assert.equal(run("bunx", ["--bun", "kumu", "--version"]).trim(), version);
  run("bunx", ["--bun", "kumu", "render", cover, "--copyright", "Bun smoke", "--size", "small", "--out", join(d, "render-bun")]);
  assert.deepEqual(readdirSync(join(d, "render-bun")), ["p-01.webp"]);
  console.log(`kumu@${version}: Node のライブラリ・型、npx・bunx の CLI が動いた`);
} finally {
  rmSync(d, { recursive: true, force: true });
}
