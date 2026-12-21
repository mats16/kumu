// 公開する tarball（dist/npm を npm pack したもの）を空のフォルダに入れ、Node のライブラリ・npx・bunx の CLI を通す。
// node tools/smoke_node.mjs [フォルダ]。フォルダを渡すと、tarball をそこに残す（リリースで上げるもの）。SDK を含む tarball だけでレジストリに繋がずに入る。
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
process.env.KUMU_HOME = join(root, "tmp/kumu-home");
const cover = join(root, "fixtures/samples/cover.json");
const d = mkdtempSync(join(tmpdir(), "kumu-npm-smoke-"));
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { cwd: d, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...o });
try {
  const dest = process.argv[2] ? resolve(process.argv[2]) : d;
  mkdirSync(dest, { recursive: true });
  const [packed] = JSON.parse(run("npm", ["pack", join(root, "dist/npm"), "--json", "--pack-destination", dest]));
  const files = packed.files.map((f) => f.path);
  for (const want of ["cli.js", "index.js", "compile-deck.js", "compile-canvas.js", "viewer.js", "viewer.css", "types/elements/src/options.d.ts", "types/canvas-core/src/compile-canvas.d.ts", "sources/elkjs/elk-worker.js", "types/cli/src/index.d.ts", "types/slides-core/src/compile-deck.d.ts", "types/viewer/src/viewer.d.ts", "README.md", "README.ja.md", "LICENSE", "THIRD_PARTY_LICENSES.md", "skills/kumu-slides/SKILL.md", "skills/kumu-docs/SKILL.md", "skills/kumu-slides-composers/SKILL.md", "skills/kumu-canvas/SKILL.md", "skills/kumu-core/SKILL.md", "skills/kumu-core/references/shared-images.md"]) assert.ok(files.includes(want), `${want} が tarball にない`);
  assert.ok(!files.some((f) => /ipadic/i.test(f)), "辞書を tarball に含めない");
  for (const ext of [/^lindera_wasm_bg-.*\.wasm$/, /^index_bg-.*\.wasm$/, /^webp_enc_simd-.*\.wasm$/, /^webp_dec-.*\.wasm$/, /^blank-.*\.pptx$/, /^skills-.*\.bundle$/]) assert.ok(files.some((f) => ext.test(f)), `${ext} が tarball にない`);
  console.log(`${packed.filename}: ${files.length} ファイル、${(packed.size / 1e6).toFixed(1)} MB（展開 ${(packed.unpackedSize / 1e6).toFixed(1)} MB）`);
  const tgz = join(dest, packed.filename);
  // npm は rel/名前.tgz を GitHub の略記と解釈するので、Actions と同じ ./rel/ で通す。
  mkdirSync(join(d, "rel"));
  copyFileSync(tgz, join(d, "rel", packed.filename));
  run("npm", ["publish", `./rel/${packed.filename}`, "--dry-run", "--offline", "--ignore-scripts", "--access", "public", "--provenance", "--tag", "next"]);
  writeFileSync(join(d, "package.json"), JSON.stringify({ name: "smoke", private: true, type: "module" }));
  run("npm", ["install", tgz, "--offline", "--no-audit", "--no-fund", "--ignore-scripts"]);
  const notices = readFileSync(join(d, "node_modules/@mats16/kumu/THIRD_PARTY_LICENSES.md"), "utf8");
  for (const want of ["Copyright (c) 2010, Google Inc.", "Mozilla Public License Version 2.0", "Copyright 2021 Google LLC", "Copyright (c) 2013 Julian Gruber", "tiny-skia 0.10.0", "daachorse 5.1.0", "icu_normalizer 2.2.0", "rkyv 0.8.18", "musl as a whole is licensed"]) assert.ok(notices.includes(want), `${want} が許諾の表示にない`);
  const { license, dependencies, optionalDependencies } = JSON.parse(readFileSync(join(d, "node_modules/@mats16/kumu/package.json"), "utf8"));
  assert.ok(!dependencies?.["@anthropic-ai/claude-agent-sdk"] && !optionalDependencies?.["@anthropic-ai/claude-agent-sdk"]);
  const sdk = files.find((f) => /^sdk-.*\.js$/.test(f));
  assert.ok(sdk, "Claude Agent SDK が tarball にない");
  assert.equal(typeof (await import(pathToFileURL(join(d, "node_modules/@mats16/kumu", sdk)))).query, "function");
  assert.ok(license.includes("LicenseRef-Anthropic-Claude-Agent-SDK") && notices.includes("© Anthropic PBC") && notices.includes("Colin McDonnell"));
  assert.ok(license.startsWith("MIT AND ") && notices.includes(`SPDX-License-Expression: ${license}\n`), "package.json の license が許諾の表示の式と違う");

  // アプリにコピーした表示モジュールを、npm の共有チャンクがない場所で読み込める。
  const standalone = join(d, "viewer.mjs");
  copyFileSync(join(d, "node_modules/@mats16/kumu/viewer.js"), standalone);
  const display = await import(pathToFileURL(standalone));
  for (const name of ["mountViewer", "mountDocumentViewer", "mountCanvasViewer"]) assert.equal(typeof display[name], "function");

  // ライブラリ（Node の入口、ブラウザの入口、型）
  writeFileSync(join(d, "lib.mjs"), `
import assert from "node:assert/strict";
import * as api from "@mats16/kumu";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compileDeck, defineComposer } from "@mats16/kumu/compile";
import { createRenderer, renderCanvasToSvg, mountCanvasViewer, mountDocumentViewer } from "@mats16/kumu/viewer";
import { compileCanvas } from "@mats16/kumu/canvas";
const canvasInput = { apiVersion: "canvas/v1", kind: "canvas", name: "Canvas smoke", layout: "mindmap", nodes: [{ id: "a", type: "card", title: "root" }, { id: "b", type: "card", title: "branch" }], edges: [{ id: "ab", from: "a", to: "b" }] };
const canvas = await compileCanvas(canvasInput);
assert.ok(canvas.canvas, JSON.stringify(canvas.diagnostics));
assert.deepEqual(canvas, await api.compileCanvas(canvasInput));
assert.ok(renderCanvasToSvg(canvas.canvas).includes('data-canvas-item="a"'));
assert.equal(typeof mountCanvasViewer, "function");
assert.equal(typeof mountDocumentViewer, "function");
// viewer の見た目は exports の ./viewer.css で読め、@import を残さず 1 つのファイルにまとめてある
const viewerCss = readFileSync(fileURLToPath(import.meta.resolve("@mats16/kumu/viewer.css")), "utf8");
assert.ok(viewerCss.includes(".kumu-viewer-ui") && viewerCss.includes(".kumu-canvas-zoom") && viewerCss.includes(".kumu-icon-btn") && viewerCss.includes(".kumu-docs-tools") && !viewerCss.includes(".kumu-prompt") && !viewerCss.includes("@import"));
assert.equal(typeof api.htmlCanvas, "function");
assert.equal(typeof api.renderCanvasImage, "function");
const canvasImage = await api.renderCanvasImage(canvas.canvas, { fonts: [] });
assert.equal(Buffer.from(canvasImage.data).subarray(8, 12).toString(), "WEBP");
const deck = await api.compileDeck(${JSON.stringify(cover)}, { copyright: "Node smoke" }); // Node の入口は、パスを nodeFs で読む
assert.ok(deck.scene && JSON.stringify(deck.scene).includes("Node smoke"));
const { resolved } = await api.resolveDeckFonts(${JSON.stringify(join(root, "tmp/fonts"))}, deck.scene);
assert.equal(resolved.textLayout, "resolved");
const encoded = api.encodeGoogleSlides(resolved);
assert.ok(encoded.requests.some((r) => r.createSlide) && encoded.requests.some((r) => r.insertText?.text.includes("Node smoke")));
const imported = api.fromGooglePresentation({ slides: [{ objectId: "imported", pageElements: [] }] });
assert.equal(imported.format, api.SCENE_FORMAT);
assert.ok(api.createRenderer().renderPage(imported, 0).svg.startsWith("<svg"));
assert.equal(typeof api.htmlSlides, "function");
// Google の操作と点検は CLI だけ。Node の入口に出ていないことを確かめる
for (const name of ["loadDeck", "presentationOf", "createDeck", "lint", "build", "compare", "breakLines", "toSvg"]) assert.equal(name in api, false, name + " は Node の入口にない");
assert.ok(createRenderer().renderPage(deck.scene, 0).svg.startsWith("<svg"));
// kumu/compile は、渡したファイルだけを読む。kumu/viewer の createRenderer は DOM がなくても描く
const files = { ${JSON.stringify(cover)}: readFileSync(${JSON.stringify(cover)}) };
const c = await compileDeck(${JSON.stringify(cover)}, { copyright: "Node smoke", files });
const styled = await compileDeck({ title: "CSS", body: [{ type: "text", class: "test", text: "Node smoke" }] }, {
  themeFile: "test.css", files: { "test.css": ".test { color: #123456; }" }, copyright: "Node smoke",
});
assert.ok(JSON.stringify(styled.scene).includes("123456"));
assert.ok(createRenderer().renderPage(c.scene, 0).svg.includes('data-kumu-id="p1"'));
const missing = await compileDeck(${JSON.stringify(cover)}, { copyright: "Node smoke" });
assert.equal(missing.scene, null);
assert.equal(missing.diagnostics[0].rule, "build/spec-error");
// composer は呼ぶ側でその場で渡す（組み込みの sharp も名前で選べる）
const composer = defineComposer({ name: "smoke", extends: "sharp", components: { callout: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", text: e.text, backgroundColor: "PANEL" }) } } });
const d = await compileDeck({ title: "composer", body: [{ type: "callout", text: "Node smoke composer" }] }, { copyright: "Node smoke", composer });
assert.ok(JSON.stringify(d.scene).includes("Node smoke composer"));
const sharpDeck = await compileDeck({ title: "sharp", body: [{ type: "card", title: "角張り", text: "本文" }] }, { copyright: "Node smoke", composer: "sharp" });
assert.ok(sharpDeck.scene && !JSON.stringify(sharpDeck.scene).includes('"shapeType":"ROUND_RECTANGLE"'));
`);
  run("node", ["lib.mjs"]);
  writeFileSync(join(d, "types.ts"), `import { compileCanvas as compileCanvasNode, htmlCanvas, renderCanvasImage, type CanvasScene } from "@mats16/kumu";\nimport { compileCanvas as compileCanvasBrowser } from "@mats16/kumu/canvas";\nimport { mountCanvasViewer, renderCanvasToSvg } from "@mats16/kumu/viewer";\nexport const canvasFunctions = [compileCanvasNode, compileCanvasBrowser, htmlCanvas, renderCanvasImage, mountCanvasViewer, renderCanvasToSvg];\nimport { htmlSlides, resolveDeckFonts, encodeGoogleSlides, type DeckInput } from "@mats16/kumu";\nimport { compileDeck, defineComposer, type Composer, type PageChrome, type PageExpandContext } from "@mats16/kumu/compile";\nimport { createRenderer, mountViewer, mountDocumentViewer, type SceneDeck } from "@mats16/kumu/viewer";\nexport const composer: Composer = defineComposer({ name: "typed", extends: "sharp", components: { box: { expand: (e) => ({ shape: "rectangle", ...e }) } }, page: { expand: (p: PageChrome, _ctx: PageExpandContext) => p } });\nexport const f: [typeof compileDeck, typeof createRenderer, typeof mountViewer] = [compileDeck, createRenderer, mountViewer];\nexport const show = async (root: HTMLElement) => { const p: SceneDeck | null = (await compileDeck({ title: \"型\" }, { copyright: \"\" })).scene; if (p) mountViewer(root, { deck: p }, { renderer: createRenderer(), syncHash: false, autoFocus: false }); };\nexport const showDocument = (root: HTMLElement, deck: SceneDeck) => mountDocumentViewer(root, { deck }, { syncHash: false }).destroy();\nconst input: DeckInput = [${JSON.stringify(cover)}, { title: "値のページ", body: [] }];\nexport const encode = async (scene: SceneDeck<"estimated">) => encodeGoogleSlides((await resolveDeckFonts("./fonts", scene)).resolved);\nexport const mixed = () => Promise.all([compileDeck(input, { copyright: "" }), htmlSlides(input)]);\nexport const paths = () => Promise.all([compileDeck([${JSON.stringify(cover)}], { copyright: "" }), htmlSlides([${JSON.stringify(cover)}])]);\n`);
  // 型付きの composer.ts を、型を確かめてから、Node の CLI にそのまま渡す（Node は .ts の型を消して読む）
  writeFileSync(join(d, "composer.ts"), `import { defineComposer, type ElementJson } from "@mats16/kumu/compile";\nconst square = (e: ElementJson): ElementJson => ({ shape: "rectangle", ...e });\nexport default defineComposer({ name: "smoke-ts", quiet: ["square-box"], components: { box: { expand: square }, tag: { expand: (e) => ({ ...e, shape: "rectangle" }) } } });\n`);
  // 配布する宣言でも、組み込みの選択肢が任意の文字列に広がらない。
  for (const entry of ["@mats16/kumu", "@mats16/kumu/compile"]) {
    writeFileSync(join(d, "builtin-types.ts"), `
import type { BuiltinElementJson } from "${entry}";
({ type: "text", text: "a", align: "center", valign: "middle", shape: "round-rectangle", backgroundColor: "ACCENT" }) satisfies BuiltinElementJson;
({ type: "num", num: 1, size: "medium", shape: "round-rectangle" }) satisfies BuiltinElementJson;
({ type: "tag", text: "a", w: "fit" }) satisfies BuiltinElementJson;
// @ts-expect-error 横の寄せの書き間違い
({ type: "text", text: "a", align: "centre" }) satisfies BuiltinElementJson;
// @ts-expect-error 縦の寄せの書き間違い
({ type: "text", text: "a", valign: "center" }) satisfies BuiltinElementJson;
// @ts-expect-error 番号にない大きさ
({ type: "num", num: 1, size: "huge" }) satisfies BuiltinElementJson;
// @ts-expect-error 輪郭は JSON の名前で書く
({ type: "box", shape: "round_rectangle" }) satisfies BuiltinElementJson;
// @ts-expect-error 番号の輪郭は JSON の名前で書く
({ type: "num", num: 1, shape: "round_rectangle" }) satisfies BuiltinElementJson;
// @ts-expect-error 色の役割の書き間違い
({ type: "text", text: "a", backgroundColor: "ACENT" }) satisfies BuiltinElementJson;
// @ts-expect-error fit は tag の幅だけ
({ type: "box", w: "fit" }) satisfies BuiltinElementJson;
`);
    run(join(root, "node_modules/.bin/tsc"), ["--noEmit", "--strict", "--module", "nodenext", "--moduleResolution", "nodenext", "--target", "es2022", "--lib", "es2022,dom", "--skipLibCheck", "false", "--types", "node", "--typeRoots", join(root, "node_modules/@types"), "types.ts", "composer.ts", "builtin-types.ts"]);
  }

  // CLI（npx と bunx。wasm を読む render と、書体を埋め込む html も通す）
  const version = run("npx", ["--no-install", "kumu", "--version"]).trim();
  assert.equal(version, JSON.parse(run("npm", ["pkg", "get", "version"], { cwd: join(d, "node_modules/@mats16/kumu") })));
  const searchEnv = { ...process.env, KUMU_HOME: join(d, "search-home"), KUMU_ROOT_DIR: join(d, "library") };
  mkdirSync(searchEnv.KUMU_ROOT_DIR);
  writeFileSync(join(searchEnv.KUMU_ROOT_DIR, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "原稿検索" }));
  const search = (...args) => JSON.parse(run("node", ["node_modules/@mats16/kumu/cli.js", ...args], { env: searchEnv }));
  assert.equal(search("search", "原稿検").matches[0].snippet, "原稿検索");
  assert.equal(search("index", "--status").files, 1);
  const skillsRes = JSON.parse(run("npx", ["--no-install", "kumu", "skills", "--out", join(d, "skills-out")]));
  const examples = join(d, "skills-out/kumu-flow-builder/examples");
  const recipe = join(searchEnv.KUMU_HOME, "recipes", "brief");
  mkdirSync(recipe, { recursive: true });
  writeFileSync(join(recipe, "RECIPE.md"), "---\ndescription: Present results\n---\nCheck denominators.");
  const menu = JSON.parse(run("npx", ["--no-install", "kumu", "recipes", "list"], { env: searchEnv }));
  assert.equal(menu.items[0].id, "user/brief");
  assert.ok(!("body" in menu.items[0]));
  assert.equal(JSON.parse(run("npx", ["--no-install", "kumu", "recipes", "read", "user/brief"], { env: searchEnv })).body, "Check denominators.");
  const workflows = join(searchEnv.KUMU_HOME, "workflows");
  mkdirSync(workflows, { recursive: true });
  for (const name of ["slides", "autonomous-deck", "release-notes"]) {
    const file = name + ".workflow.json";
    copyFileSync(join(examples, file), join(workflows, file));
  }
  const mcp = new Client({ name: "node-smoke", version: "1" });
  try {
    await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ["node_modules/@mats16/kumu/cli.js", "mcp"],
      cwd: d, env: { KUMU_HOME: searchEnv.KUMU_HOME, KUMU_COPYRIGHT: "Node smoke" } }));
    const call = async (name, args) => {
      const res = await mcp.callTool({ name, arguments: args });
      assert.ok(!res.isError, res.content[0].text);
      return JSON.parse(res.content[0].text);
    };
    assert.ok(!existsSync(join(searchEnv.KUMU_HOME, "state/live.json")));
    for (const name of ["kumu-core", "kumu-slides"]) {
      const uri = `skill://kumu/${name}/SKILL.md`;
      assert.ok(mcp.getInstructions().includes(uri));
      assert.ok((await mcp.listResources()).resources.some(r => r.uri === uri));
      assert.equal((await mcp.readResource({ uri })).contents[0].text,
        readFileSync(join(d, "skills-out", name, "SKILL.md"), "utf8"));
    }
    assert.equal((await mcp.readResource({ uri: "skill://kumu/kumu-slides/references/visual-review.md" })).contents[0].text,
      readFileSync(join(d, "skills-out/kumu-slides/references/visual-review.md"), "utf8"));
    assert.deepEqual(await call("live_list", {}), []);
    assert.deepEqual(await call("recipes_list", {}), menu);
    assert.deepEqual(await call("feedback_stats", {}), { runs: 0, groups: [] });
    assert.deepEqual(JSON.parse(run("npx", ["--no-install", "kumu", "feedback", "list"], { env: searchEnv })),
      { observations: [], notes: [], proposals: [] });
    assert.equal((await call("recipes_read", { id: "user/brief" })).body, "Check denominators.");
    assert.equal((await call("workflow_schema", {})).type, "object");
    assert.deepEqual((await call("workflow_validate", { name: "slides" })).steps.find(s => s.id === "review").depends_on, ["render", "sources"]);
    assert.deepEqual((await call("workflow_start", { runId: crypto.randomUUID(), name: "autonomous-deck" })).ready, ["prepare"]);
    const args = { runId: crypto.randomUUID(), name: "release-notes" };
    const { runId, ready } = await call("workflow_start", args);
    assert.deepEqual(ready, ["draft", "issues"]);
    assert.equal((await call("workflow_start", args)).reused, true);
    const finish = async (step, status = "done") => {
      const { attempt } = await call("journal_write_status", { status: "started", runId, step });
      const receipt = await call("journal_write_status", { runId, step, attempt, status, text: status === "done" ? "Verified" : "Review?" });
      assert.deepEqual(Object.keys(receipt).sort(), ["id", "next", "position"]);
      return call("workflow_status", { runId });
    };
    const memo = await call("journal_write_note", { runId, body: "Context" });
    const journal = await call("journal_read", { runId, kind: "note" });
    assert.equal(journal.entries[0].id, memo.id);
    await finish("draft");
    await finish("issues");
    await finish("check");
    const waiting = await finish("review", "needs_input");
    assert.equal(waiting.status, "needs_input");
    await call("workflow_decide", { runId, step: "review", revision: waiting.revision, action: "answer", text: "Yes" });
    const final = await finish("review");
    assert.equal(final.status, "completed");
    const reopened = await call("journal_write_status", { status: "started", runId, step: "draft", revision: final.revision, text: "Revise" });
    const scope = { runId, step: "draft", attempt: reopened.attempt };
    const { id } = await call("journal_write_dispatch", { ...scope, name: "Review", task: "Check the draft" });
    await call("journal_write_dispatch_result", { ...scope, dispatchId: id, status: "done", text: "Checked" });
    assert.equal((await call("journal_read", { runId, kind: "dispatch_result" })).entries[0].content.dispatchId, id);
    await call("journal_write_status", { ...scope, status: "done", text: "Edited" });
    const revised = await call("workflow_status", { runId });
    assert.deepEqual(revised.ready, ["check"]);
    assert.equal(revised.states.issues.status, "done");
    assert.ok(!existsSync(join(searchEnv.KUMU_HOME, "state/live.json")));
    writeFileSync(join(d, "preview.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "Preview" }));
    const preview = await call("live_open", { file: "preview.json" });
    assert.ok((await fetch(preview.url)).ok);
    await call("live_close", { sessionId: preview.sessionId });
  } finally {
    await mcp.close();
    const state = join(searchEnv.KUMU_HOME, "state/live.json");
    if (existsSync(state)) process.kill(JSON.parse(readFileSync(state, "utf8")).pid);
  }
  assert.deepEqual(skillsRes.skills, ["kumu-canvas", "kumu-core", "kumu-docs", "kumu-flow-builder", "kumu-recipes", "kumu-slides", "kumu-slides-composers"]);
  assert.ok(files.includes("skills/kumu-flow-builder/SKILL.md"));
  assert.ok(files.includes("skills/kumu-flow-builder/examples/deck-workflow.md"));
  assert.ok(files.includes("skills/kumu-flow-builder/examples/research-to-delivery.md"));
  for (const path of ["SKILL.md", "references/recipes.md", "references/feedback.md", "references/dreaming.md", "examples/dreaming.workflow.json"])
    assert.ok(files.includes("skills/kumu-recipes/" + path));
  assert.ok(files.includes("skills/kumu-flow-builder/references/comparing-workflows.md"));
  assert.ok(readdirSync(join(d, "skills-out/kumu-slides")).includes("SKILL.md"));
  // プラグインの定義通りに、同梱スクリプトからインストールした CLI を実行する。
  const plugin = join(d, "node_modules/@mats16/kumu/skills");
  const [post] = JSON.parse(readFileSync(join(plugin, ".claude-plugin/plugin.json"), "utf8")).hooks.PostToolUse;
  const [hook] = post.hooks;
  const edited = (tool_name, file_path) => {
    assert.match(tool_name, new RegExp(post.matcher));
    return run(hook.command, hook.args.map(arg => arg.replace("${CLAUDE_PLUGIN_ROOT}", plugin)), {
      env: { ...process.env, PATH: join(d, "node_modules/.bin") + delimiter + process.env.PATH },
      stdio: "pipe", input: JSON.stringify({ hook_event_name: "PostToolUse", tool_name, tool_input: { file_path } }),
    });
  };
  assert.equal(edited("Write", join(d, "package.json")), "");
  const notes = join(d, "notes.md");
  writeFileSync(notes, "# Notes\n");
  assert.equal(edited("Edit", notes), "");
  writeFileSync(notes, "---\napiVersion: docs/v1\nkind: document\nname: Test\n---\n# 要旨。\n");
  assert.match(JSON.parse(edited("Edit", notes)).hookSpecificOutput.additionalContext, /structure\/head-period/);
  const board = join(d, "a board.json");
  writeFileSync(board, '{"apiVersion":"canvas/v1"}');
  const feedback = JSON.parse(edited("Edit", board)).hookSpecificOutput;
  assert.equal(feedback.hookEventName, "PostToolUse");
  assert.match(feedback.additionalContext, /build\/spec-error/);
  // npm のグローバル・ローカル両方の配置で、.cmd を実行せず同じ CLI に届く。
  if (process.platform !== "win32") for (const bin of [d, join(d, "node_modules/.bin")]) {
    writeFileSync(join(bin, "kumu.cmd"), "");
    const script = pathToFileURL(join(plugin, "scripts/lint.mjs")).href;
    const output = run(process.execPath, ["--input-type=module", "-e", `Object.defineProperty(process, "platform", {value:"win32"}); await import(${JSON.stringify(script)})`], {
      env: { ...process.env, PATH: bin }, stdio: "pipe", input: JSON.stringify({ tool_input: { file_path: board } }),
    });
    assert.deepEqual(JSON.parse(output).hookSpecificOutput, feedback);
  }
  const doctorRes = JSON.parse(run("npx", ["--no-install", "kumu", "doctor"]));
  assert.equal(doctorRes.ok, true);
  assert.equal(doctorRes.version, version);
  const configHome = join(d, "config-home");
  mkdirSync(configHome);
  cpSync(join(root, "tmp/fonts"), join(configHome, "cache/fonts"), { recursive: true });
  writeFileSync(join(configHome, "config.json"), JSON.stringify({ composer: "sharp" }));
  const configEnv = { ...process.env, KUMU_HOME: configHome, KUMU_COMPOSER: "", KUMU_AUTHOR_NAME: "", KUMU_AUTHOR_ROLE: "", KUMU_COMPANY: "" };
  const config = run("node", ["node_modules/@mats16/kumu/cli.js", "configure"], { env: configEnv, input: "Aki\nEngineer\nAcme\n\nen\n", stdio: "pipe" }).trim();
  assert.equal(config, join(configHome, "config.json"));
  const texts = JSON.parse(run("node", ["node_modules/@mats16/kumu/cli.js", "requests", cover], { env: configEnv })).map(r => r.insertText?.text);
  assert.ok(texts.some(text => /Aki\s+Engineer/.test(text)) && texts.includes("Acme"));
  const configured = JSON.parse(run("npx", ["--no-install", "kumu", "doctor"], { env: configEnv }));
  assert.deepEqual(configured.checks.find((c) => c.id === "config").detail.settings["--composer"], { value: ["sharp"], source: "config" });
  writeFileSync(join(configHome, "config.json"), '{"composer": null}');
  assert.throws(() => run("npx", ["--no-install", "kumu", "schema"], { env: configEnv, stdio: "pipe" }), (e) => e.status === 2 && String(e.stderr).includes("/composer"));
  run("npx", ["--no-install", "kumu", "lint", cover, "--copyright", "Node smoke"]);
  run("npx", ["--no-install", "kumu", "render", cover, "--copyright", "Node smoke", "--size", "small", "--out", join(d, "render")]);
  assert.deepEqual(readdirSync(join(d, "render")).sort(), [".kumu-render.json", "p-01.webp"]);
  const again = JSON.parse(run("npx", ["--no-install", "kumu", "render", cover, "--copyright", "Node smoke", "--size", "small", "--out", join(d, "render"), "--changed"]));
  assert.deepEqual([again.rendered, again.unchanged.length], [[], 1]);
  run("npx", ["--no-install", "kumu", "html", cover, "--copyright", "Node smoke", "--out", join(d, "html")]);
  assert.ok(readdirSync(join(d, "html")).includes("index.html"));
  // スキルの見本の composer は、型を確かめてから、見本のデッキを lint の error なしに組む
  cpSync(join(root, "skills/kumu-slides-composers/examples/acme"), join(d, "acme"), { recursive: true });
  run(join(root, "node_modules/.bin/tsc"), ["-p", "acme/tsconfig.json"]);
  run("npx", ["--no-install", "kumu", "lint", "acme/deck.json", "--copyright", "Node smoke", "--composer", "./acme/composer.ts"]);
  // sharp が受け取れる番号だけのキッカーを、子の composer が空の text に変えない。
  const kickerTexts = (composer) => JSON.parse(run("npx", ["--no-install", "kumu", "requests", "acme/kicker.json", "--copyright", "Node smoke", "--composer", composer])).flatMap((r) => r.insertText ? [r.insertText.text] : []);
  for (const kicker of ["", " \t\n　", { num: "09", placement: "corner" }]) {
    writeFileSync(join(d, "acme/kicker.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "番号だけのキッカー", kicker }));
    assert.deepEqual(kickerTexts("./acme/composer.ts"), kickerTexts("sharp"));
  }
  writeFileSync(join(d, "box.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "composer", body: [{ type: "box", backgroundColor: "PANEL", h: 1 }] }));
  const shapes = (...a) => JSON.parse(run("npx", ["--no-install", "kumu", "requests", "box.json", "--copyright", "Node smoke", ...a])).filter((r) => r.createShape).map((r) => r.createShape.shapeType);
  assert.ok(shapes().includes("ELLIPSE") && !shapes("--composer", "./composer.ts").includes("ELLIPSE"), "--composer composer.ts で角丸が四角にならない");
  assert.ok(!shapes("--composer", "sharp").includes("ELLIPSE"), "--composer sharp で角丸が四角にならない");
  writeFileSync(join(d, "enum.ts"), "enum Tone { Info }\nexport default { name: \"enum\", components: {} };\n");
  assert.throws(() => run("npx", ["--no-install", "kumu", "requests", "box.json", "--copyright", "Node smoke", "--composer", "./enum.ts"], { stdio: "pipe" }), (e) => String(e.stderr).includes("enums, namespaces"));
  // 古い --design や --components は、黙って default で組まずに、知らないオプションとして止まる
  assert.throws(() => run("npx", ["--no-install", "kumu", "requests", "box.json", "--copyright", "Node smoke", "--design", "./composer.ts"], { stdio: "pipe" }), (e) => String(e.stderr).includes("Unknown option: --design"));
  assert.throws(() => run("npx", ["--no-install", "kumu", "requests", "box.json", "--copyright", "Node smoke", "--components", "./composer.ts"], { stdio: "pipe" }), (e) => String(e.stderr).includes("Unknown option: --components"));
  writeFileSync(join(d, "doc.md"), "---\napiVersion: docs/v1\nkind: document\nname: Node document\n---\n# 要旨\n\n本文です。\n");
  assert.equal(JSON.parse(run("npx", ["--no-install", "kumu-docs", "schema"])).properties.body, undefined);
  run("npx", ["--no-install", "kumu", "lint", "doc.md", "--brief"]);
  run("npx", ["--no-install", "kumu", "copy-template", "doc.md", "--out", join(d, "doc-copy")]);
  assert.ok(readFileSync(join(d, "doc-copy/doc.md"), "utf8").includes("本文です。"));
  const docRender = JSON.parse(run("npx", ["--no-install", "kumu", "render", "doc.md", "--size", "small", "--out", join(d, "docs-render")]));
  assert.equal(docRender.rendered.length, 1);
  run("npx", ["--no-install", "kumu-docs", "html", "doc.md", "--out", join(d, "docs-html")]);
  assert.ok(readFileSync(join(d, "docs-html/index.html"), "utf8").includes('"pageNumbers":false'));
  writeFileSync(join(d, "canvas.json"), JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "Canvas CLI", nodes: [{ id: "a", type: "card", title: "root" }] }));
  assert.equal(JSON.parse(run("npx", ["--no-install", "kumu", "schema", "canvas"])).properties.apiVersion.const, "canvas/v1");
  run("npx", ["--no-install", "kumu", "render", "canvas.json", "--format", "svg", "--out", join(d, "canvas-svg")]);
  run("npx", ["--no-install", "kumu", "html", "canvas.json", "--out", join(d, "canvas-html")]);
  run("bunx", ["--bun", "kumu", "render", "canvas.json", "--format", "png", "--out", join(d, "canvas-png")]);
  // --bun がないと、bunx は cli.js の #!/usr/bin/env node に従い PATH の node で動かすので、Bun では確かめられない
  assert.equal(run("bunx", ["--bun", "kumu", "--version"]).trim(), version);
  run("bunx", ["--bun", "kumu", "render", cover, "--copyright", "Bun smoke", "--size", "small", "--out", join(d, "render-bun")]);
  assert.deepEqual(readdirSync(join(d, "render-bun")).sort(), [".kumu-render.json", "p-01.webp"]);
  console.log(`kumu@${version}: Node のライブラリ・型、npx・bunx の CLI が動いた`);
} finally {
  rmSync(d, { recursive: true, force: true });
}
