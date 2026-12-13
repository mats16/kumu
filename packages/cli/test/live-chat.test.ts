import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { chatReferences, checkChatSource } from "../src/live/server/chat.ts";
import { CHROME, firstSession, japaneseHome, openChrome, ROOT, startLive } from "./live-server.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=";

// SDK の初期化だけに答え、認証もモデルへの送信も行わない。旧版はフック対応の項目を返さない。
const stub = `
  import { existsSync } from "node:fs";
  for await (const line of console) {
    const { request_id, request } = JSON.parse(line);
    if (request?.subtype !== "initialize") process.exit(1);
    const models = [{ value: "local", displayName: "Claude Local" }];
    const response = { models, hook_on_failure_supported: existsSync("old") ? undefined : true };
    console.log(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response } }));
  }`;

test.skipIf(process.platform === "win32")("単体版は同梱 SDK から PATH の claude を起動する。未導入でもプレビューは開ける", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-bin-"));
  try {
    const binary = join(dir, "kumu"), home = japaneseHome(dir);
    const build = Bun.spawnSync([process.execPath, "build", "--compile", join(ROOT, "packages/cli/src/cli.ts"), "--outfile", binary]);
    expect(build.exitCode).toBe(0);
    writeFileSync(join(dir, "canvas.json"), JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "図", nodes: [] }));
    const srv = await startLive(["live", "--no-open", "--port", "0", "canvas.json"], { binary, cwd: dir, home, path: dir });
    try {
      const missing = await post(srv.url, {}, "models");
      expect(missing.status).toBe(400);
      expect(await missing.text()).toContain("PATH");
      writeFileSync(join(dir, "claude"), `#!${process.execPath}${stub}`, { mode: 0o755 });
      writeFileSync(join(dir, "old"), "");
      const old = await post(srv.url, {}, "models");
      expect(old.status).toBe(400);
      expect(await old.text()).toContain("2.1.317");
      const { input } = await firstSession(srv.url);
      const chat = await post(srv.url, { prompt: "質問", revision: input.revision });
      expect(chat.status).toBe(400);
      expect(await chat.text()).toContain("2.1.317");
      rmSync(join(dir, "old"));
      const response = await post(srv.url, {}, "models");
      expect(await response.json()).toEqual({ models: [{ value: "local", label: "Local", efforts: [] }] });
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("Windows の npm 版は PATH の順にランチャーを探し、SDK から直接 claude.exe を起動する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu npm-"));
  try {
    const modules = join(dir, "node_modules"), bin = join(modules, "@anthropic-ai/claude-code/bin");
    mkdirSync(bin, { recursive: true });
    const src = join(dir, "stub.ts");
    writeFileSync(src, stub);
    expect(Bun.spawnSync([process.execPath, "build", "--compile", src, "--outfile", join(bin, "claude.exe")]).exitCode).toBe(0);
    writeFileSync(join(dir, "canvas.json"), JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "図", nodes: [] }));
    const local = join(modules, ".bin"), later = join(dir, "later");
    mkdirSync(local);
    mkdirSync(later);
    const srv = await startLive([`
      const { main } = await import(${JSON.stringify(join(ROOT, "packages/cli/src/cli.ts"))});
      if (process.platform !== "win32") Object.defineProperty(process, "platform", { value: "win32" });
      await main(["live", "--no-open", "--port", "0", "canvas.json"]);
    `], { script: true, cwd: dir, home: japaneseHome(dir), path: [local, dir, later].join(delimiter) });
    try {
      expect(await (await post(srv.url, {}, "models")).text()).toContain("PATH");
      writeFileSync(join(local, "claude.cmd"), "@exit /b 1", { mode: 0o755 });
      writeFileSync(join(later, "claude.exe"), "", { mode: 0o755 });
      writeFileSync(join(dir, "old"), "");
      expect(await (await post(srv.url, {}, "models")).text()).toContain("2.1.317");
      rmSync(join(dir, "old"));
      rmSync(join(local, "claude.cmd"));
      writeFileSync(join(dir, "claude.cmd"), "@exit /b 1", { mode: 0o755 });
      writeFileSync(join(dir, "claude.ps1"), "exit 1", { mode: 0o755 });
      expect(await (await post(srv.url, {}, "models")).json()).toEqual({ models: [{ value: "local", label: "Local", efforts: [] }] });
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

// 実際の CLI と同じプロセスで SDK だけを差し替える。差し替えを確認するまでサーバーは開かない。
async function start(dir: string, args: string[]) {
  const executable = join(dir, process.platform === "win32" ? "claude.exe" : "claude");
  writeFileSync(executable, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  return startLive([`
    import { mock } from "bun:test";
    import { readFileSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    const sdk = "@anthropic-ai/claude-agent-sdk";
    function query({prompt, options}) {
      if (options.pathToClaudeCodeExecutable !== ${JSON.stringify(executable)}) throw Error("PATH の claude を使っていない");
      if (options.persistSession || options.cwd !== process.cwd() || options.settingSources.join() !== "user,local") throw Error("Claude の設定元が違う");
      if (typeof prompt === "string") return answer(prompt, options);
      if (options.outputFormat) return withImages(prompt, options);
      if (!options.strictMcpConfig) throw Error("モデル一覧で MCP に接続している");
      if (options.tools.length || options.plugins || options.skills || options.hooks) throw Error("モデル一覧に編集用の設定がある");
      return {
        async initializationResult() {
          for await (const message of prompt) throw Error("モデル一覧に原稿を送っている");
          return { hook_on_failure_supported: true, models: [
            {value:"default",displayName:"Default (recommended)",supportedEffortLevels:["low","medium","high","xhigh","max"]},
            {value:"test/sonnet",displayName:"Claude Sonnet",supportedEffortLevels:["low","medium"]},
            {value:"test/light",displayName:"Light"},
          ] };
        },
        close() {},
      };
    }
    async function* withImages(prompt, options) {
      for await (const turn of prompt) {
        const parts = turn.message.content, text = parts.at(-1);
        if (turn.type !== "user" || turn.message.role !== "user" || text.type !== "text" || parts.length < 2) throw Error("画像付きの指示が不正");
        for (const {type, source} of parts.slice(0, -1)) {
          if (type !== "image" || source.type !== "base64" || source.media_type !== "image/png" || source.data !== ${JSON.stringify(PNG)}) throw Error("添付画像が違う");
        }
        yield* answer(text.text, options, parts.length - 1);
      }
    }
    async function* answer(prompt, options, images = 0) {
      if (options.outputFormat.type !== "json_schema") throw Error("出力形式が不正");
      if (prompt.includes("@")) throw Error("CLI が添付指示として解釈できる");
      const {source, selection, prompt: text, history, correction} = JSON.parse(prompt.slice(prompt.indexOf(" ") + 1));
      const name = source.kind === "canvas" ? "kumu-canvas" : "kumu-slides";
      const path = join(options.plugins[0].path, "skills");
      if (!!correction !== !!options.strictMcpConfig ||
        options.permissionMode !== "default" || options.allowedTools) throw Error("設定済み MCP の利用範囲が不正");
      const required = correction ? ["Skill","Read"] : ["Skill","Read","WebSearch","WebFetch","ToolSearch","ListMcpResourcesTool","ReadMcpResourceTool"];
      if (!required.every(t => options.tools.includes(t)) ||
        ["Write","Edit","Bash"].some(t => options.tools.includes(t))) throw Error("ツールの指定が違う");
      if (options.skills.join() !== "kumu:" + name || !prompt.startsWith("/kumu:" + name + " ")) throw Error("スキルの指定が違う");
      if (!readFileSync(join(path, name, "SKILL.md"), "utf8").includes("name: " + name)) throw Error("スキルが見つからない");
      const hook = (event, tool, input) => options.hooks[event].find(h => new RegExp(h.matcher).test(tool)).hooks[0]({hook_event_name:event, tool_name:tool, tool_input:input});
      const read = async file_path => (await hook("PreToolUse","Read",{file_path})).hookSpecificOutput?.permissionDecision;
      if (await read(join(process.cwd(),"deck.json")) !== "deny" || await read(join(path,name,"SKILL.md")) === "deny") throw Error("読み取り範囲が違う");
      for (const ref of ["kumu-slides/references/components.md", "kumu-slides/references/themes.md", "kumu-slides/references/authoring.md", "kumu-slides-composers/SKILL.md"]) {
        if (!readFileSync(join(path,ref),"utf8") || await read(join(path,ref)) === "deny") throw Error("スキルの参照資料が読めない " + ref);
      }
      if (history?.some(h => h.images)) throw Error("履歴の画像を再送している");
      if (text === "失敗" || text === "lint確認") writeFileSync("skill-dir.txt",options.plugins[0].path);
      if (text === "調べて") {
        const ask = (name, query, signal = options.abortController.signal) => options.canUseTool(name, {query}, {signal});
        const cancel = new AbortController();
        const abandoned = ask("WebSearch", "取り消し", cancel.signal);
        cancel.abort();
        const [first, second] = await Promise.all([ask("mcp__資料__検索", "発表日"), ask("mcp__資料__検索", "発表者")]);
        if ((await abandoned).behavior !== "deny" || first.behavior !== "allow" || first.updatedInput.query !== "発表日" ||
            second.behavior !== "deny" || (await ask("Bash", "ls")).behavior !== "deny") throw Error("ツールの許可が違う");
        yield {type:"result", subtype:"success", structured_output:{reply:"調査完了",json:""}};
        return;
      }
      if (text === "失敗") throw Error("テストの認証エラー");
      if (text === "並べ替え") writeFileSync("deck.json", JSON.stringify({apiVersion:"slides/v1",kind:"deck",name:"デッキ",pages:["b.json","a.json"]}));
      let change;
      if (source.kind === "canvas") {
        change = source;
        source.nodes[0].title = text;
        if (text === "不正") change.bogus = true;
      } else {
        const files = {};
        const id = text === "別ページ" ? source.pages[1].id : selection.id;
        files[id] = {...source.files[id],title:text};
        if (text === "この要素") {
          if (selection.page !== 3 || selection.pointer !== "/body/1" || selection.element?.text !== "本文 B") throw Error("選択した要素が違う");
          files[id] = source.files[id];
          files[id].body[1].text = "ここを変更";
        }
        if (text === "不正") files[id].bogus = true;
        if (text === "参照") files[id].background = {src:"../x"};
        if (text === "全ページ" || text === "一部不正") {
          for (const {page,id} of source.pages) files[id] = {...source.files[id],title:"更新" + page};
          if (text === "一部不正") files[source.pages[1].id].bogus = true;
        }
        change = {files};
        if (text === "注釈") {
          const spot = source.pages[selection.page - 1].id;
          change = {files:{[spot]:{...source.files[spot],text:"新しい注釈"}}};
        }
        if (text.startsWith("部品")) files[id].body[0].title = text;
        if (text === "外して変更") change = {order:[1],files:{[source.pages[1].id]:{...source.files[source.pages[1].id],bogus:true}}};
        if (text === "構成") change = {order:[2,{apiVersion:"slides/v1",kind:"page",title:"追加"}]};
        if (text === "外部") change = {files:{"../other.json":files[id]}};
      }
      const lint = json => hook("PostToolUse", "StructuredOutput", {reply:"回答",json});
      if (text === "lint確認") {
        const canvas = source.kind === "canvas";
        const file = canvas ? "canvas.json" : "a.json", before = readFileSync(file, "utf8");
        const rule = canvas ? "build/warning" : "text/leftover";
        if (correction) {
          if (!correction.lint.includes(rule) || !correction.json.includes(canvas ? "pill" : "TODO")) throw Error("初回の案と診断が届かない");
        } else {
          if (canvas) Object.assign(change.nodes[0], {shape:"pill",accentBar:{side:"left",color:"ACCENT"}});
          else change.files[selection.id].title = "TODO";
          const json = JSON.stringify(change), result = await lint(json);
          if (!result.hookSpecificOutput?.additionalContext.includes(rule)) throw Error("編集案の lint 結果がない " + JSON.stringify(result));
          if (readFileSync(file, "utf8") !== before) throw Error("途中の案が書き込まれた");
          yield {type:"result", subtype:"success", structured_output:{reply:"初回", json}};
          return;
        }
      }
      const json = text === "質問" ? "" : JSON.stringify(change);
      const feedback = await lint(json);
      if (text === "テーマ競合") writeFileSync("t.json", JSON.stringify({apiVersion:"slides/v1", kind:"theme", colors:{TEXT:"2090FF"}}));
      if (text === "コード競合") writeFileSync("sample.md", "変更後");
      if ((!json || !text) && Object.keys(feedback).length) throw Error("質問だけで lint した");
      if (text === "lint確認" && !feedback.hookSpecificOutput?.additionalContext.startsWith("kumu lint")) throw Error("修正案を点検していない");
      if (text === "競合") writeFileSync("canvas.json", JSON.stringify({...source, name: "外部の変更"}));
      yield { type: "result", subtype: "success", structured_output: { reply: "回答 " + JSON.stringify(selection) + " " + (history?.length ?? 0) + (options.model ? " " + options.model : "") + (options.effort ? " " + options.effort : "") + (images ? " 画像" + images : ""), json } };
    }
    mock.module(sdk, () => ({query}));
    if ((await import(sdk)).query !== query) throw Error("SDK を差し替えられない");
    const {main} = await import(${JSON.stringify(join(ROOT, "packages/cli/src/cli.ts"))});
    process.chdir(${JSON.stringify(dir)});
    await main(["live", "--no-open", "--port", "0", ...${JSON.stringify(args)}]);
  `], { script: true, home: japaneseHome(dir), path: dir });
}

const post = (url: string, body: object, route = "chat") => fetch(new URL(`/api${new URL(url).pathname}/${route}`, url), {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

test("設定がなければブラウザーの言語を使い、同一オリジンの選択だけを保存して別ポートで復元する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-language-")), path = join(dir, ".kumu/config.json");
  const first = await start(dir, []);
  try {
    writeFileSync(path, JSON.stringify({ company: "private-company" }));
    const shell = async (lang: string) => (await fetch(first.url, { headers: { "Accept-Language": lang } })).text();
    expect(await shell("ja-JP, en;q=0.8")).toContain('<html lang="ja">');
    expect(await shell("fr")).toContain('<html lang="en">');
    expect(await shell("en")).not.toContain("private-company");
    const save = (body: object, origin = first.origin) => fetch(first.url + "api/ui/language", {
      method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    expect((await save({ language: "ja" }, "https://example.org")).status).toBe(403);
    expect((await save({ language: "fr" })).status).toBe(400);
    expect((await save({ language: "en", composer: "sharp" })).status).toBe(400);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ company: "private-company" });
    expect((await save({ language: "ja" })).status).toBe(200);
    const second = await start(dir, []);
    try {
      expect(await (await fetch(second.url, { headers: { "Accept-Language": "en" } })).text()).toContain('<html lang="ja">');
    } finally { await second.stop(); }
  } finally { await first.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("コードの見本は参照として扱わず、見本や画像のパスを外部コードに変更できない", () => {
  const page = (body: object[]) => ({ apiVersion: "slides/v1", kind: "page", body });
  const example = (src: string) => ({ type: "code", json: { type: "code", src } });
  const src = "sample.md", read = page([{ type: "code", src }]);
  checkChatSource(page([example(src)]), page([example("updated.md")]));
  checkChatSource(read, read);
  for (const item of [example(src), { type: "image", src }])
    expect(() => checkChatSource(page([item]), read)).toThrow("参照を追加できません");
  const refs = chatReferences();
  refs.record("image", "/a", src);
  refs.check("image", "/a", src);
  expect(() => refs.check("code", "/a", src)).toThrow("参照を追加できません");
  expect(() => refs.check("image", "/b", src)).toThrow("参照を追加できません");
});

test("独自部品の引数を spotlight やテーマの参照に転用できない", () => {
  const example = { type: "sample", base: "page.json", theme_file: "t.json", theme_name: "custom" };
  const page = { apiVersion: "slides/v1", kind: "page", body: [example] };
  const spot = { apiVersion: "slides/v1", kind: "page", type: "spotlight", base: "page.json", focus: ["x"] };
  const canvas = { apiVersion: "canvas/v1", kind: "canvas", nodes: [example] };
  expect(() => checkChatSource(page, spot)).toThrow("参照を追加できません");
  checkChatSource(spot, { ...spot, text: "注釈" });
  for (const source of [{ ...canvas, theme_file: "t.json" }, { ...canvas, theme_name: "custom" }]) {
    expect(() => checkChatSource(canvas, source)).toThrow("参照を追加できません");
    expect(() => checkChatSource(source, canvas)).toThrow("参照を追加できません");
    checkChatSource(source, { ...source, name: "図" });
  }
  checkChatSource(canvas, { ...canvas, theme_name: "navy" });
});

test.each(["slides", "canvas"])("%s チャットが独自部品を編集しても展開後の参照を増やせない", async (kind) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-composer-"));
  const nodes = [{ type: "sample", id: "a", title: "元" }];
  const file = kind === "slides" ? "a.json" : "canvas.json";
  const original = JSON.stringify(kind === "slides"
    ? { apiVersion: "slides/v1", kind: "page", title: "元", body: nodes }
    : { apiVersion: "canvas/v1", kind, name: "図", nodes });
  writeFileSync(join(dir, file), original);
  writeFileSync(join(dir, "sample.md"), "使ってよい見本");
  writeFileSync(join(dir, "composer.mjs"), `
    export default { name:"sample", components:{ sample:{
      schema:{required:{title:"string"}},
      expand({ title }) {
        if (title === "部品画像") return {type:"image", src:"https://example.org/example.png", h:1};
        return {type:"code", src:title === "部品コード" ? "unknown.md" : "sample.md", title};
      },
    } } };
  `);
  const srv = await start(dir, [file, "--composer", "./composer.mjs"]);
  try {
    const session = await firstSession(srv.url);
    const revision = kind === "slides" ? session.revision : session.input.revision;
    const chat = (prompt: string) => post(srv.url, { prompt, page: 1, revision });
    for (const prompt of ["部品コード", "部品画像"]) {
      expect(await (await chat(prompt)).text()).toContain("参照を追加できません");
      expect(readFileSync(join(dir, file), "utf8")).toBe(original);
    }
    expect((await chat("コード競合")).status).toBe(409);
    expect(readFileSync(join(dir, file), "utf8")).toBe(original);
    writeFileSync(join(dir, "sample.md"), "使ってよい見本");
    expect(await (await chat("部品タイトル")).json()).toMatchObject({ updated: true });
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.each(["base.json", "alias.json"])("spotlight の元ページ %s の選択を保ち、注釈をチャットで保存すると比較案を破棄する", async (base) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-spot-"));
  const page = { apiVersion: "slides/v1", kind: "page" };
  writeFileSync(join(dir, "base.json"), JSON.stringify({ ...page, title: "元", body: [{ type: "tag", id: "b", text: "本文" }] }));
  symlinkSync("base.json", join(dir, "alias.json"));
  writeFileSync(join(dir, "spot.json"), JSON.stringify({ ...page, type: "spotlight", base, focus: ["b"], text: "元の注釈" }));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "強調", pages: ["base.json", "spot.json"] }));
  const single = base === "base.json", number = single ? 1 : 2;
  const srv = await start(dir, [single ? "spot.json" : "deck.json"]);
  try {
    const { revision, input } = await firstSession(srv.url);
    const proposal = await (await post(srv.url, { target: "base.json#/body/0", page: number }, "proposals")).json();
    expect(proposal.status).toBe("pending");
    expect(proposal.file).toEndWith(base);
    expect(input.pageSources[number - 1][proposal.file]).toBe(proposal.baseHash);
    const response = await post(srv.url, { prompt: "注釈", page: number, revision, proposalId: proposal.id, variantId: "original" });
    expect(await response.json()).toMatchObject({ updated: true });
    expect(JSON.parse(readFileSync(join(dir, "spot.json"), "utf8")).text).toBe("新しい注釈");
    const current = await (await fetch(new URL("/api/slides/proposals/" + proposal.id, srv.url))).json();
    expect(current.status).toBe("discarded");
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("code.src で表示するだけのページはデッキから外すと同時に編集できない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-order-"));
  const page = { apiVersion: "slides/v1", kind: "page", title: "原稿 @example.md を表示" };
  const deck = { apiVersion: "slides/v1", kind: "deck", name: "資料", pages: ["a.json", "b.json"] };
  writeFileSync(join(dir, "deck.json"), JSON.stringify(deck));
  writeFileSync(join(dir, "a.json"), JSON.stringify({ ...page, body: [{ type: "code", src: "b.json" }] }));
  writeFileSync(join(dir, "b.json"), JSON.stringify(page));
  const srv = await start(dir, ["deck.json"]);
  try {
    const { revision } = await firstSession(srv.url);
    const res = await post(srv.url, { prompt: "外して変更", page: 1, revision });
    expect(await res.text()).toContain("デッキから外すページ");
    expect(readFileSync(join(dir, "deck.json"), "utf8")).toBe(JSON.stringify(deck));
    expect(readFileSync(join(dir, "b.json"), "utf8")).toBe(JSON.stringify(page));
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(process.getuid?.() === 0 || process.platform === "win32")("読めない画像を省いてスライドを開き、画像の復旧後は古い画面からの編集を拒否する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-image-")), image = join(dir, "logo.png"), file = join(dir, "a.json");
  const page = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "元", body: [{ type: "image", src: "logo.png", w: 2, h: 1 }] });
  writeFileSync(file, page);
  writeFileSync(image, Buffer.from(PNG, "base64"), { mode: 0 });
  const srv = await start(dir, ["a.json"]);
  try {
    const { error, input, revision } = await firstSession(srv.url);
    expect(error).toBe("");
    expect(input.images).toEqual({});
    expect(revision).toStartWith("sha256:");
    chmodSync(image, 0o600);
    expect((await post(srv.url, { prompt: "変更", page: 1, revision })).status).toBe(409);
    expect(readFileSync(file, "utf8")).toBe(page);
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.each(["slides", "canvas"])("%s チャットは lint 後に外部テーマだけが変わっても原稿を保存しない", async (kind) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-theme-"));
  const page = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "原稿" });
  writeFileSync(join(dir, "a.json"), page);
  writeFileSync(join(dir, "t.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "theme", colors: { TEXT: "102030" } }));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "資料", theme_file: "t.json", pages: ["a.json"] }));
  const canvas = JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "図", theme_file: "t.json", nodes: [{ id: "a", type: "card", title: "前" }] });
  writeFileSync(join(dir, "canvas.json"), canvas);
  const srv = await start(dir, [kind === "canvas" ? "canvas.json" : "deck.json"]);
  try {
    const session = await firstSession(srv.url), revision = session.revision ?? session.input.revision;
    for (const prompt of ["テーマ競合", "変更"]) expect((await post(srv.url, { prompt, page: 1, revision })).status).toBe(409);
    expect(readFileSync(join(dir, "t.json"), "utf8")).toContain("2090FF");
    expect(readFileSync(join(dir, "a.json"), "utf8")).toBe(page);
    expect(readFileSync(join(dir, "canvas.json"), "utf8")).toBe(canvas);
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("絶対パスの link/.. と字面が同じ別の原稿を区別して点検・保存・並べ替えする", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-link-"));
  mkdirSync(join(dir, "real/sub"), { recursive: true });
  symlinkSync(join(dir, "real/sub"), join(dir, "link"), "dir");
  const a = join(dir, "real/a.json"), shadow = join(dir, "a.json"), deck = join(dir, "deck.json");
  const page = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "元" });
  writeFileSync(a, page);
  writeFileSync(join(dir, "b.json"), page);
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "資料", pages: [dir + "/link/../a.json", "b.json"] }));
  const srv = await start(dir, ["deck.json"]);
  try {
    const { revision } = await firstSession(srv.url);
    const chat = (prompt: string) => post(srv.url, { prompt, page: 1, revision });
    expect((await chat("全ページ")).status).toBe(200);
    expect(readFileSync(a, "utf8")).toContain("更新1");
    expect(existsSync(shadow)).toBe(false);
    expect((await post(srv.url, {}, "undo")).status).toBe(200);
    writeFileSync(shadow, page);
    expect((await chat("不正")).status).toBe(400);
    expect(readFileSync(a, "utf8")).toBe(page);
    expect((await chat("構成")).status).toBe(200);
    expect(JSON.parse(readFileSync(deck, "utf8")).pages[0]).toBe("b.json");
    expect(readFileSync(shadow, "utf8")).toBe(page);
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("Claude は表示中のページを更新し、Undo できる。古い画面や処理中の並べ替えでは書き込まない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-"));
  const file = join(dir, "a.json"), page = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "変更前" });
  writeFileSync(file, page);
  writeFileSync(join(dir, "b.json"), page);
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "デッキ", pages: ["a.json", "b.json"] }));
  const srv = await start(dir, ["deck.json", "--claude"]);
  try {
    const session = await firstSession(srv.url);
    const chat = (prompt: string) => post(srv.url, { prompt, page: 1, revision: session.revision, file: "b.json" });
    const attach = (images: string[]) => post(srv.url, { prompt: "", images, page: 1, revision: session.revision });
    const png = "data:image/png;base64," + PNG;
    expect((await attach(["data:image/jpeg;base64," + PNG])).status).toBe(400);
    expect((await attach(Array(5).fill(png))).status).toBe(400);
    expect((await attach(["data:image/png;base64," + Buffer.alloc(5 * 1024 * 1024 + 1).toString("base64")])).status).toBe(400);
    const result = await (await attach([png, png])).json();
    expect(result.reply).toEndWith("画像2");
    expect(result.updated).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(page);
    expect(await (await chat("lint確認")).json()).toMatchObject({ updated: true });
    expect(JSON.parse(readFileSync(file, "utf8")).title).toBe("lint確認");
    expect(existsSync(readFileSync(join(dir, "skill-dir.txt"), "utf8"))).toBe(false);
    expect((await post(srv.url, {}, "undo")).status).toBe(200);
    expect((await chat("不正")).status).toBe(400);
    expect(await (await chat("参照")).text()).toContain("参照を追加できません");
    expect((await chat("外部")).status).toBe(400);
    expect((await post(srv.url, { prompt: "別ページ", page: 1, revision: session.revision, element: { file: join(dir, "b.json"), pointer: "" } })).status).toBe(400);
    expect((await chat("一部不正")).status).toBe(400);
    expect(readFileSync(file, "utf8")).toBe(page);
    const other = join(dir, "b.json");
    expect((await chat("別ページ")).status).toBe(200);
    expect(readFileSync(file, "utf8")).toBe(page);
    expect(JSON.parse(readFileSync(other, "utf8")).title).toBe("別ページ");
    expect((await post(srv.url, {}, "undo")).status).toBe(200);
    expect((await chat("全ページ")).status).toBe(200);
    expect(JSON.parse(readFileSync(file, "utf8")).title).toBe("更新1");
    const updated = readFileSync(other, "utf8");
    expect(JSON.parse(updated).title).toBe("更新2");
    writeFileSync(other, page);
    expect((await post(srv.url, {}, "undo")).status).toBe(409);
    expect(JSON.parse(readFileSync(file, "utf8")).title).toBe("更新1");
    writeFileSync(other, updated);
    expect((await post(srv.url, {}, "undo")).status).toBe(200);
    expect(readFileSync(file, "utf8")).toBe(page);
    expect(readFileSync(other, "utf8")).toBe(page);
    expect((await chat("構成")).status).toBe(200);
    const [first, added] = JSON.parse(readFileSync(join(dir, "deck.json"), "utf8")).pages;
    expect(first).toBe("b.json");
    expect(JSON.parse(readFileSync(join(dir, added), "utf8")).title).toBe("追加");
    expect(readFileSync(file, "utf8")).toBe(page);
    // 外したページがなくても、新規ページがほかから参照されても、履歴と原稿を保ってやり直せる。
    const currentDeck = readFileSync(join(dir, "deck.json"), "utf8");
    renameSync(file, join(dir, "moved.json"));
    expect((await post(srv.url, {}, "undo")).status).toBe(409);
    expect(readFileSync(join(dir, "deck.json"), "utf8")).toBe(currentDeck);
    expect(existsSync(join(dir, added))).toBe(true);
    renameSync(join(dir, "moved.json"), file);
    writeFileSync(other, JSON.stringify({ ...JSON.parse(page), body: [{ type: "code", src: added }] }));
    expect((await post(srv.url, {}, "undo")).status).toBe(409);
    expect(readFileSync(join(dir, "deck.json"), "utf8")).toBe(currentDeck);
    expect(existsSync(join(dir, added))).toBe(true);
    writeFileSync(other, page);
    expect((await post(srv.url, {}, "undo")).status).toBe(200);
    expect(existsSync(join(dir, added))).toBe(false);
    expect(await (await chat("修正済み")).json()).toMatchObject({ updated: true });
    expect(JSON.parse(readFileSync(file, "utf8")).title).toBe("修正済み");
    expect(readFileSync(join(dir, "b.json"), "utf8")).toBe(page);
    expect((await chat("古い画面")).status).toBe(409);
    expect((await post(srv.url, {}, "undo")).status).toBe(200);
    expect((await chat("並べ替え")).status).toBe(409);
    expect(readFileSync(file, "utf8")).toBe(page);
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("Canvas は選択を Claude に渡す。質問・不正な原稿・競合では書き込まず、失敗後も送れる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-")), file = join(dir, "canvas.json");
  const original = JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "図", nodes: [{ id: "a", type: "card", title: "変更前" }] });
  writeFileSync(file, original);
  const srv = await start(dir, ["canvas.json"]);
  try {
    const { input } = await firstSession(srv.url);
    const chat = (prompt: string, ids = ["a"]) => post(srv.url, { prompt, ids, revision: input.revision });
    const ask = (model: string, effort?: string) => post(srv.url, { prompt: "質問", model, effort, revision: input.revision });
    for (const body of [{ model: "unknown" }, { model: "test/light", effort: "high" }, { model: "default", composer: "sharp" }])
      expect((await post(srv.url, body, "preferences")).status).toBe(400);
    expect(JSON.parse(readFileSync(join(dir, ".kumu/config.json"), "utf8"))).toEqual({ ui: { language: "ja" } });
    const unavailable = await fetch(srv.origin + "/api/canvas/preferences", {
      method: "POST", headers: { "content-type": "application/json", "X-Kumu-Language": "en" }, body: JSON.stringify({ model: "unknown" }),
    });
    expect((await unavailable.json()).error).toContain("Model unavailable");
    expect((await ask("unknown")).status).toBe(400);
    expect((await ask("test/light", "low")).status).toBe(400);
    expect((await ask("test/sonnet", "high")).status).toBe(400);
    expect((await (await ask("default")).json()).reply).toBe("回答 [] 0");
    expect((await (await ask("test/sonnet", "medium")).json()).reply).toBe("回答 [] 0 test/sonnet medium");
    expect((await chat(" ")).status).toBe(400);
    expect((await chat("変更", ["b"])).status).toBe(400);
    expect((await chat("不正")).status).toBe(400);
    expect(await (await chat("失敗")).text()).toContain("テストの認証エラー");
    expect(existsSync(readFileSync(join(dir, "skill-dir.txt"), "utf8"))).toBe(false);
    expect(await (await chat("質問")).json()).toEqual({ updated: false, reply: '回答 ["a"] 0' });
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(await (await chat("lint確認")).json()).toMatchObject({ updated: true });
    expect(JSON.parse(readFileSync(file, "utf8")).nodes[0]).toEqual({ id: "a", type: "card", title: "lint確認" });
    const latest = await firstSession(srv.url);
    expect((await post(srv.url, { prompt: "競合", revision: latest.input.revision })).status).toBe(409);
    expect(JSON.parse(readFileSync(file, "utf8")).name).toBe("外部の変更");
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("チャットで MCP の検索内容を確認し、同じツールでも呼び出しごとに許可・拒否できる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-mcp-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-canvas")', "作成ボタンが出ない");
    await chrome.click(".pick-canvas");
    await chrome.until('!!document.querySelector(".live-chat textarea")', "入力欄が出ない");
    const file = join(dir, "canvas.json"), before = readFileSync(file, "utf8");
    await chrome.click("textarea");
    await chrome.send("Input.insertText", { text: "調べて" });
    await chrome.key("Enter");
    await chrome.until('document.querySelector(".live-permission pre")?.textContent.includes("発表日")', "検索語が出ない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-permission code").textContent')).toBe("mcp__資料__検索");
    const create = await chrome.evaluate<string>('fetch("/").then(r=>r.text()).then(text=>JSON.parse(new DOMParser().parseFromString(text,"text/html").querySelector("#kumu-boot").textContent).pick.candidates.find(c=>c.create && c.kind==="canvas").id)');
    expect((await fetch(srv.url + "pick", { method: "POST", body: new URLSearchParams({ id: create }) })).status).toBe(409);
    expect(existsSync(join(dir, "canvas-2.json"))).toBe(false);
    await chrome.click(".live-permission .kumu-btn-primary");
    await chrome.until('document.querySelector(".live-permission pre")?.textContent.includes("発表者")', "次の確認が出ない");
    await chrome.click(".live-permission button:first-child");
    await chrome.until('!document.querySelector(".live-permission") && document.querySelector("[role=log]").textContent.includes("調査完了")', "回答が返らない");
    expect(readFileSync(file, "utf8")).toBe(before);
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("チャットは行数に合わせて伸び、貼り付けた画像を外せる。失敗時は下書きに戻し、成功後は再送しない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-paste-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-canvas")', "作成ボタンが出ない");
    await chrome.click(".pick-canvas");
    await chrome.until('!!document.querySelector(".live-chat textarea")', "入力欄が出ない");
    await chrome.click("textarea");
    await chrome.send("Input.insertText", { text: "ww\nss" });
    expect(await chrome.evaluate<boolean>(`(() => {
      const box = document.querySelector(".kumu-prompt-row").getBoundingClientRect();
      const text = document.querySelector("textarea").getBoundingClientRect();
      return text.height >= 40 && text.height <= 46 && box.height >= 92 && box.height <= 102;
    })()`)).toBe(true);
    expect(await chrome.evaluate<boolean>(`(() => {
      const t = document.querySelector("textarea"), data = new DataTransfer();
      const paste = () => t.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}));
      data.setData("text/plain", "通常の貼り付け");
      if (!paste()) return false;
      const bytes = Uint8Array.from(atob("${PNG}"), c => c.charCodeAt(0));
      for (const name of ["a.png", "b.png"]) data.items.add(new File([bytes], name, {type: "image/png"}));
      return !paste();
    })()`)).toBe(true);
    await chrome.until('document.querySelectorAll(".live-images img").length === 2 && document.querySelector(".live-images img").naturalWidth === 1', "画像が表示されない");
    await chrome.click('[aria-label="画像 1 を外す"]');
    const send = async (text: string) => {
      await chrome.evaluate('document.querySelector("textarea").select()');
      await chrome.send("Input.insertText", { text });
      await chrome.key("Enter");
    };
    await chrome.evaluate(`window.originalFetch=window.fetch;window.fetch=async(...args)=>{
      if(String(args[0]).endsWith('/api/canvas/chat'))await new Promise(resolve=>window.releaseChat=resolve);
      return window.originalFetch(...args);
    }`);
    await send("失敗");
    await chrome.until('!!window.releaseChat && document.querySelector("textarea").readOnly', "送信中も入力できる");
    expect(await chrome.evaluate<boolean>(`(() => {
      const data = new DataTransfer();
      data.items.add(new File(["x"], "次.png", {type:"image/png"}));
      return document.querySelector("textarea").dispatchEvent(new ClipboardEvent("paste", {clipboardData:data,bubbles:true,cancelable:true}));
    })()`)).toBe(false);
    await chrome.evaluate("window.fetch=window.originalFetch;window.releaseChat()");
    await chrome.until('document.querySelector(".live-chat [role=alert]")?.textContent.includes("テストの認証エラー")', "エラーが出ない");
    expect(await chrome.evaluate<string>('document.querySelector("textarea").value')).toBe("失敗");
    expect(await chrome.evaluate<number>('document.querySelectorAll(".kumu-prompt-row img").length')).toBe(1);
    await send("画像を参考に変更");
    await chrome.until('document.querySelector("[role=log]").textContent.includes("画像1") && document.querySelector("[data-canvas-item]").textContent.includes("画像を参考に変更")', "画像と指示を送れない");
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-question img") && !document.querySelector(".kumu-prompt-row img")')).toBe(true);
    await send("質問");
    await chrome.until('document.querySelector("[role=log]").textContent.endsWith("回答 [] 1")', "画像を含めずに会話を続けられない");
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 45_000);

test.skipIf(!existsSync(CHROME))("保存した思考量が使えなくてもモデルを保って自動に戻せる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-effort-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    const config = join(dir, ".kumu/config.json");
    writeFileSync(config, JSON.stringify({ ui: { language: "en", model: "test/sonnet", reasoning_effort: "max" } }));
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-canvas")', "作成ボタンが出ない");
    await chrome.click(".pick-canvas");
    await chrome.until('document.querySelector(".live-model-toggle")?.textContent === "SonnetMax"', "保存した値が出ない");
    await chrome.click(".live-model-toggle");
    await chrome.click(".live-model-menu [role=alert] button");
    await chrome.until('document.querySelector(".live-effort input")?.getAttribute("aria-valuetext") === "Auto" && !document.querySelector(".live-language").disabled', "自動に戻せない");
    expect(JSON.parse(readFileSync(config, "utf8")).ui).toEqual({ language: "en", model: "test/sonnet" });
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("文書の言語切り替えはページ・倍率・本文を保つ", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-language-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    writeFileSync(join(dir, "doc.json"), JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["body.md"] }));
    writeFileSync(join(dir, "body.md"), "本文。\n\n\\newpage\n\n続き。");
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-docs")', "文書が出ない");
    await chrome.click(".pick-docs");
    await chrome.until('!!document.querySelector(".live-docs main svg")', "プレビューが出ない");
    await chrome.click('button[aria-label="拡大"]');
    await chrome.click('button[aria-label="次のページ"]');
    await chrome.until('location.hash === "#p2"', "次のページが出ない");
    const position = '[location.hash, document.querySelector(".docs-tools select").value, document.querySelector("main").scrollTop]';
    const before = await chrome.evaluate(position);
    await chrome.evaluate('const menu = document.querySelector(".live-language"); menu.value = "en"; menu.dispatchEvent(new Event("change"))');
    await chrome.until(`!!document.querySelector('button[aria-label="Zoom in"]')`, "表示が切り替わらない");
    expect(await chrome.evaluate(position)).toEqual(before);
    expect(await chrome.evaluate('document.querySelector("nav button:last-child").textContent')).toBe("Page 2");
    expect(await chrome.evaluate('document.querySelector("main").textContent')).toContain("続き。");
    expect(JSON.parse(readFileSync(join(dir, ".kumu/config.json"), "utf8")).ui.language).toBe("en");
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("空のフォルダで Canvas を作り、選択して Claude に送ると同じ画面で更新される", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-ui-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, ".profile"));
  try {
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-actions .pick-canvas")', "作成ボタンが出ない");
    expect(await chrome.evaluate<boolean>('!document.querySelector(".pick-list") && document.querySelector(".pick-empty").textContent.includes("原稿")')).toBe(true);
    expect(await chrome.evaluate<string[]>('[...document.querySelectorAll(".pick-actions button")].map(b => b.textContent)')).toEqual(["スライド", "Canvas"]);
    expect(await chrome.evaluate<boolean>('new Set([...document.querySelectorAll(".pick-actions button")].map(b => [b.offsetWidth, b.offsetHeight].join())).size === 1')).toBe(true);
    mkdirSync(join(dir, "profile"));
    await chrome.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
    expect(await chrome.evaluate<number>('document.querySelector(".live-language").getBoundingClientRect().left')).toBeGreaterThan(0);
    await chrome.evaluate(`const changeLanguage = value => {
      const menu = document.querySelector(".live-language");
      menu.value = value;
      menu.dispatchEvent(new Event("change"));
    };
    const request = window.fetch;
    window.fetch = (...args) => new Promise(resolve => window.saveLanguage = () => resolve(request(...args)));
    changeLanguage("en")`);
    await chrome.until('!!window.saveLanguage && document.querySelector(".pick-canvas").disabled', "言語の保存中に原稿を作成できてしまう");
    await chrome.evaluate("window.fetch = request; window.saveLanguage()");
    await chrome.until('document.documentElement.lang === "en" && !document.querySelector(".pick-canvas").disabled', "保存後に作成を再開できない");
    await chrome.evaluate('changeLanguage("ja")');
    await chrome.until('document.documentElement.lang === "ja" && !document.querySelector(".pick-canvas").disabled', "日本語に戻せない");
    await chrome.send("Emulation.clearDeviceMetricsOverride");
    const canvasIcon = await chrome.evaluate<string>('document.querySelector(".pick-actions .pick-canvas .pick-icon path").getAttribute("d")');
    await chrome.click(".pick-actions .pick-canvas");
    await chrome.until('!!document.querySelector("[data-canvas-item]")', "Canvas が開かない");
    expect(await chrome.evaluate<string>('document.querySelector(".kumu-canvas-mark path").getAttribute("d")')).toBe(canvasIcon);
    expect(await chrome.evaluate<string>("location.pathname")).toBe("/canvas");
    expect(await chrome.evaluate<boolean>(`(() => {
      const chat = document.querySelector(".live-chat").getBoundingClientRect();
      const title = document.querySelector(".kumu-canvas-heading").getBoundingClientRect();
      const card = document.querySelector("[data-canvas-item]").getBoundingClientRect();
      return chat.right < card.left && chat.left === title.left && chat.width === title.width && chat.top > title.bottom && chat.height > innerHeight / 2;
    })()`)).toBe(true);
    expect(await chrome.evaluate<string>('document.querySelector(".live-chat").innerText')).not.toContain("送信時に原稿を共有");
    expect(await chrome.evaluate<boolean>(`(() => {
      const box = document.querySelector(".kumu-prompt-row").getBoundingClientRect();
      const text = document.querySelector("textarea").getBoundingClientRect();
      const send = document.querySelector(".kumu-prompt-send").getBoundingClientRect();
      return text.height >= 20 && text.height <= 26 && box.height <= 82 && text.bottom < send.top && send.right < box.right && send.bottom < box.bottom;
    })()`)).toBe(true);
    await chrome.click("[data-canvas-item]");
    await chrome.click(".live-model-toggle");
    await chrome.until('!!document.querySelector(".live-effort input")', "思考量を選べない");
    expect(await chrome.evaluate<boolean>(`(() => {
      const menu = document.querySelector(".live-model-menu").getBoundingClientRect();
      const name = document.querySelector(".live-model-name").getBoundingClientRect();
      const slider = document.querySelector(".live-effort input").getBoundingClientRect();
      return !document.querySelector(".live-model-list") && name.bottom < slider.top && slider.width > menu.width * .8 && slider.width <= 220;
    })()`)).toBe(true);
    await chrome.evaluate('document.querySelector(".live-effort input").focus()');
    for (let i = 0; i < 3; i++) await chrome.key("ArrowRight");
    expect(await chrome.evaluate<boolean>(`(() => {
      const dots = [...document.querySelectorAll(".live-effort i")].map(dot => getComputedStyle(dot));
      return document.querySelector(".live-model-name strong").textContent === "高" &&
        dots.slice(0, 3).every(dot => dot.backgroundColor === "rgb(255, 255, 255)" && dot.opacity > 0 && dot.opacity < 1) &&
        dots[4].backgroundColor !== dots[0].backgroundColor;
    })()`)).toBe(true);
    await chrome.key("ArrowRight");
    await chrome.until('document.querySelector(".live-model-menu strong").textContent === "超高"', "思考量が表示されない");
    await chrome.key("ArrowRight");
    await chrome.until('document.querySelector(".live-model-name strong").textContent === "最大"', "最大を選べない");
    expect(await chrome.evaluate<boolean>(`(() => {
      const track = getComputedStyle(document.querySelector(".live-effort"), "::before");
      return track.backgroundImage.includes("radial-gradient") &&
        (track.animationName !== "none") === matchMedia("(prefers-reduced-motion: no-preference)").matches;
    })()`)).toBe(true);
    await chrome.click(".live-model-name strong");
    await chrome.until('document.querySelectorAll(".live-model-list button").length === 3', "モデルを選べない");
    await chrome.click(".live-model-list button:nth-child(2)");
    await chrome.until('document.querySelector(".live-effort input")?.getAttribute("aria-valuetext") === "自動"', "未対応の思考量が残っている");
    await chrome.click(".live-effort input");
    await chrome.key("ArrowRight");
    await chrome.key("Escape");
    await chrome.until('document.querySelector(".live-model-toggle").textContent === "Sonnet中"', "思考量が切り替わらない");
    const send = async (text: string) => {
      await chrome.click("textarea");
      await chrome.send("Input.insertText", { text });
      await chrome.key("Enter");
    };
    await chrome.evaluate(`window.originalFetch=window.fetch;window.fetch=async(...args)=>{
      if(String(args[0]).endsWith('/api/canvas/chat'))await new Promise(resolve=>window.releaseChat=resolve);
      return window.originalFetch(...args);
    }`);
    await send("変更後");
    await chrome.until('!!window.releaseChat && !!document.querySelector(".live-responding")', "応答待ちが出ない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-question").innerText')).toBe("変更後");
    expect(await chrome.evaluate<string>('document.querySelector(".live-chat").innerText')).not.toContain("Claude");
    await chrome.evaluate("window.fetch=window.originalFetch;window.releaseChat()");
    await chrome.until('document.querySelector("[data-canvas-item]").textContent.includes("変更後")', "編集が画面に届かない");
    await chrome.until('document.querySelector("[role=log]").textContent.includes(\'回答 ["root"] 0 test/sonnet medium\')', "モデル・思考量が SDK に渡らない");
    await chrome.click("textarea");
    await chrome.send("Input.insertText", { text: "質問" });
    await chrome.click('[aria-label="チャットを折りたたむ"]');
    await chrome.until('!!document.querySelector(".live-open-chat")', "チャットのアイコンが出ない");
    expect(await chrome.evaluate<boolean>(`(() => {
      const icon = document.querySelector(".live-open-chat").getBoundingClientRect();
      const home = document.querySelector(".live-home").getBoundingClientRect();
      const brand = document.querySelector(".kumu-canvas-brand").getBoundingClientRect();
      return icon.left < 32 && innerHeight - icon.bottom < 32 && !document.querySelector(".live-chat").offsetHeight
        && home.right <= brand.left && home.top <= brand.top && home.bottom >= brand.bottom;
    })()`)).toBe(true);
    await chrome.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 800, deviceScaleFactor: 1, mobile: false });
    expect(await chrome.evaluate<number>('document.querySelector(".kumu-canvas-title").offsetWidth')).toBeGreaterThan(40);
    expect(await chrome.evaluate<boolean>('document.querySelector(".kumu-canvas-mark").checkVisibility()')).toBe(true);
    await chrome.send("Emulation.clearDeviceMetricsOverride");
    await chrome.click(".live-open-chat");
    await chrome.until('document.querySelector("textarea").value === "質問" && !!document.querySelector(".live-chat").offsetHeight', "下書きが戻らない");
    await chrome.evaluate('const lang = document.querySelector(".live-language"); lang.value = "en"; lang.dispatchEvent(new Event("change"))');
    await chrome.until('document.querySelector(".live-model-toggle").textContent === "SonnetMedium" && document.querySelector(".kumu-canvas-menu summary").textContent.includes("Options")', "英語に切り替わらない");
    expect(await chrome.evaluate<string>('document.querySelector("textarea").value')).toBe("質問");
    expect(JSON.parse(readFileSync(join(dir, ".kumu/config.json"), "utf8"))).toEqual({ ui: { language: "en", model: "test/sonnet", reasoning_effort: "medium" } });
    await chrome.click("textarea");
    await chrome.key("Enter");
    await chrome.until('document.querySelector("[role=log]").textContent.includes(\'回答 ["root"] 1\')', "会話を続けられない");
    expect(JSON.parse(readFileSync(join(dir, "canvas.json"), "utf8")).nodes[0].title).toBe("変更後");
    // 別タブが原稿を切り替えると、このタブのチャットも再作成される。
    const id = JSON.stringify(["canvas", "canvas-2.json", {}]);
    expect((await fetch(srv.url + "pick", { method: "POST", body: new URLSearchParams({ id, language: "en" }) })).ok).toBe(true);
    await chrome.until('document.querySelector("[data-canvas-item]")?.textContent.includes("First idea") && document.querySelector(".live-model-toggle")?.textContent === "SonnetMedium"', "原稿を切り替えるとモデル・思考量が戻る");
    await chrome.click(".live-model-toggle");
    await chrome.evaluate(`window.fetch = async (...args) => {
      if (String(args[0]).endsWith("/preferences")) {
        window.fetch = window.originalFetch;
        await new Promise(resolve => window.releaseSave = resolve);
      }
      return window.originalFetch(...args);
    }`);
    await chrome.evaluate('document.querySelector(".live-effort input").focus()');
    await chrome.key("ArrowLeft");
    await chrome.until('!!window.releaseSave', "設定が送られない");
    await chrome.key("ArrowLeft");
    await chrome.key("Escape");
    await chrome.click('[aria-label="Collapse chat"]');
    await chrome.evaluate('history.replaceState(null, "", "?dir=profile")');
    await chrome.click(".live-home");
    await chrome.evaluate("window.releaseSave()");
    await chrome.until('location.pathname === "/" && !location.search', "設定の保存後に以前のフォルダに戻ってしまった");
    await chrome.until('!!document.querySelector(".pick-list .pick-canvas")', "選択画面に戻れない");
    expect(JSON.parse(readFileSync(join(dir, ".kumu/config.json"), "utf8")).ui.reasoning_effort).toBeUndefined();
    expect(await chrome.evaluate<string[]>('[...document.querySelectorAll(".pick-list .pick-file")].map(f => f.textContent)')).toEqual(["canvas-2.json", "canvas.json"]);
    await chrome.evaluate('document.querySelector(".pick-names summary").focus()');
    await chrome.key("Enter");
    expect(await chrome.evaluate<string[]>('[...document.querySelectorAll(".pick-names .pick-file")].filter(f => f.checkVisibility()).map(f => f.textContent)')).toEqual(["deck.json\n01-cover.json", "canvas-3.json"]);
    const slidesIcon = await chrome.evaluate<string>('document.querySelector(".pick-actions .pick-slides .pick-icon path").getAttribute("d")');
    await chrome.click(".pick-actions .pick-slides");
    await chrome.until('location.pathname === "/slides" && !!document.querySelector(".live-stage")', "Canvas の後にスライドを作れない");
    expect(await chrome.evaluate<string>('document.querySelector(".slides-mark path").getAttribute("d")')).toBe(slidesIcon);
    expect(await chrome.evaluate<boolean>('document.querySelector(".slides-mark").checkVisibility()')).toBe(true);
    await chrome.click(".live-chat-toggle");
    await chrome.until('document.querySelector(".live-model-toggle")?.textContent === "Sonnet"', "別の形式で言語・モデル・思考量を復元できない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-show-start span").textContent')).toBe("Slideshow");
    expect((await firstSession(srv.url + "canvas")).kind).toBe("canvas");
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 45_000);

test.skipIf(!existsSync(CHROME))("新規スライドでは要素を選ばずチャットでき、更新後も会話と Undo が残る", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-slides-chat-ui-")), srv = await start(dir, ["--claude"]);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-slides")', "作成ボタンが出ない");
    await chrome.click(".pick-slides");
    await chrome.until('!!document.querySelector(".live-top")', "スライドを開けない");
    const button = '.live-top button[aria-label="チャット"]';
    expect(await chrome.evaluate<string>('document.querySelector(".live-chat-toggle").textContent')).toBe("");
    expect(await chrome.evaluate<boolean>('!!document.querySelector("aside:not([hidden])")')).toBe(false);
    await chrome.click(button);
    await chrome.until('!!document.querySelector(".live-chat:not([hidden]) textarea")', "チャット欄が出ない");
    await chrome.click(".live-model-toggle");
    await chrome.until('!!document.querySelector(".live-model-name")', "モデル名が表示されない");
    await chrome.click(".live-model-name span");
    await chrome.until('!!document.querySelector(".live-model-list button")', "スライドでモデルを選べない");
    await chrome.key("Escape");
    await chrome.until('document.activeElement.matches(".live-model-name")', "モデル名にフォーカスが戻らない");
    await chrome.key("Enter");
    await chrome.until('!!document.querySelector(".live-model-list button")', "モデル一覧をキーボードで開けない");
    await chrome.click(".live-model-list button:last-child");
    await chrome.until('document.querySelector(".live-model-name")?.textContent === "Light"', "選んだモデルに戻らない");
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-effort")')).toBe(false);
    await chrome.key("Escape");
    expect(await chrome.evaluate<boolean>('!document.querySelector(".live-chat").hidden')).toBe(true);
    await chrome.click(".live-chat textarea");
    await chrome.send("Input.insertText", { text: "新しい表紙" });
    for (const modifier of [2, 4]) {
      await chrome.click(".live-chat textarea");
      await chrome.key("Enter", modifier);
      await chrome.until('!!document.querySelector(".live-slideshow .kumu-viewer")', "入力中にスライドショーを開始できない");
      await chrome.key("Escape");
      await chrome.until('!document.querySelector(".live-slideshow")', "スライドショーを閉じられない");
      expect(await chrome.evaluate<string>('document.querySelector(".live-chat textarea").value')).toBe("新しい表紙");
      expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-question")')).toBe(false);
    }
    await chrome.click(".kumu-prompt-send");
    await chrome.until('document.querySelector("main svg")?.textContent.includes("新しい表紙")', "スライドに変更が出ない");
    await chrome.until('document.querySelector("[role=log]").textContent.includes("保存しました")', "会話が残らない");
    expect(await chrome.evaluate<string>('document.querySelector("[role=log]").textContent')).toContain("test/light");
    await chrome.click(button);
    await chrome.until('!!document.querySelector(".live-chat[hidden]")', "チャットを閉じられない");
    await chrome.click(button);
    expect(await chrome.evaluate<string>('document.querySelector(".live-chat").innerText')).toContain("保存しました");
    await chrome.click(button);
    await chrome.click(".live-stage svg tspan");
    await chrome.until('!!document.querySelector(".live-side .live-card") && !!document.querySelector(".live-chat[hidden]")', "要素の情報に切り替わらない");
    await chrome.click(".live-chat-edit");
    await chrome.until('!document.querySelector(".live-side") && !!document.querySelector(".live-chat .live-chip") && document.activeElement.matches(".live-chat textarea")', "選択を保ったままチャットに戻れない");
    await chrome.send("Input.insertText", { text: "質問" });
    await chrome.key("Enter");
    await chrome.until('document.querySelector("[role=log]").textContent.includes(\'"variant":\')', "チャットに表示中の案が伝わらない");
    await chrome.click(".live-chip");
    await chrome.until('!document.querySelector(".live-chip")', "案の選択を解除できない");
    await chrome.click(".live-stage svg tspan");
    await chrome.until('document.querySelector(".live-chip")?.title.endsWith("#/title") && !!document.querySelector("main .kumu-highlight")', "タイトルだけを選べない");
    await chrome.send("Input.insertText", { text: "質問" });
    await chrome.key("Enter");
    await chrome.until('document.querySelector("[role=log]").textContent.includes(\'"element":"新しい表紙"\')', "表紙のタイトルが伝わらない");
    await chrome.click(".live-top > .kumu-btn");
    await chrome.until('document.querySelector("main svg")?.textContent.includes("新しいプレゼンテーション")', "表紙が元に戻らない");
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 45_000);

test.skipIf(!existsSync(CHROME))("ピンチで中央のスライドだけが伸縮し、拡大後も要素をチャットに指定できる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-zoom-"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "拡大", pages: ["a.json"] }));
  writeFileSync(join(dir, "a.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "見出し", speakerNotes: "ノート", body: [{ type: "text", text: "選択する本文" }] }));
  const srv = await start(dir, ["deck.json"]), chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false });
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".live-area svg")', "スライドが出ない");
    await chrome.click(".live-chat-toggle");
    const layout = () => chrome.evaluate<number[][]>(`[".live-top", ".live-thumb svg", ".live-chat", ".live-notes", ".live-pager"].map(selector => {
      const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect();
      return [x,y,width,height];
    })`);
    const width = () => chrome.evaluate<number>('document.querySelector(".live-area svg").getBoundingClientRect().width');
    const initial = await width(), fixed = await layout();
    const body = '.live-stage [data-kumu-path="/body/0"]';
    const point = () => chrome.evaluate<{ x: number; y: number }>(`(() => {
      const r = document.querySelector('${body}').getBoundingClientRect();
      return {x: r.x + r.width / 2, y: r.y + r.height / 2};
    })()`);
    const { x, y } = await point();
    const wheel = (deltaY: number) => chrome.evaluate<boolean>(`document.querySelector(".live-area svg").dispatchEvent(new WheelEvent("wheel", {
      ctrlKey: true, clientX: ${x}, clientY: ${y}, deltaY: ${deltaY}, bubbles: true, cancelable: true
    }))`);
    expect(await wheel(-70)).toBe(false);
    expect(await width()).toBeGreaterThan(initial * 1.5);
    expect(Math.abs((await point()).x - x)).toBeLessThan(2);
    expect(await layout()).toEqual(fixed);
    await chrome.click(body);
    await chrome.until('document.querySelector(".live-chip")?.title.endsWith("#/body/0")', "拡大中に本文を選べない");
    expect(await wheel(100)).toBe(false);
    expect(await width()).toBeLessThan(initial);
    await chrome.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
    const touch = (type: string, gap: number) => chrome.send("Input.dispatchTouchEvent", { type,
      touchPoints: gap ? [{ x: x - gap, y, id: 1 }, { x: x + gap, y, id: 2 }] : [],
    });
    await touch("touchStart", 40);
    await touch("touchMove", 90);
    await chrome.until('document.querySelector(".live-area svg").getBoundingClientRect().width > ' + initial, "2 本指で拡大できない");
    await touch("touchMove", 35);
    await touch("touchEnd", 0);
    const small = await width();
    expect(small).toBeLessThan(initial);
    expect(await chrome.evaluate<number>("visualViewport.scale")).toBe(1);
    expect(await chrome.evaluate<boolean>(`(() => {
      const area = document.querySelector(".live-area");
      const gesture = (type, scale) => area.dispatchEvent(Object.assign(new MouseEvent(type, {
        clientX: 580, clientY: 360, cancelable: true
      }), { scale }));
      const start = gesture("gesturestart", 1);
      gesture("gesturechange", 2);
      gesture("gesturechange", 3);
      gesture("gestureend", 3);
      const left = area.scrollLeft;
      area.scrollBy(40, 0);
      return !start && left > 0 && area.scrollLeft > left;
    })()`)).toBe(true);
    expect(await width()).toBeCloseTo(small * 3, 0);
    expect(await layout()).toEqual(fixed);
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("一覧・サイドバー・チャットを切り替えても表示中のページを渡し、別ページも編集できる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-grid-"));
  const pages = ["a.json", "b.json", "c.json"];
  pages.forEach((file, i) => writeFileSync(join(dir, file), JSON.stringify({
    apiVersion: "slides/v1", kind: "page", title: "見出し" + (i + 1), body: [{ type: "text", text: "本文 A" }, { type: "text", text: "本文 B" }],
  })));
  writeFileSync(join(dir, "theme.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "theme", pageLayouts: { page: { areas: {
    logo: { x: 1, y: 5, w: 2, h: 1, content: [{ type: "text", text: "共通ロゴ" }] },
  } } } }));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "デッキ", pages, theme_file: "theme.json" }));
  const srv = await start(dir, ["deck.json"]), chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".live-stage svg")', "スライドが表示されない");
    const width = () => chrome.evaluate<number>('document.querySelector(".live-stage").clientWidth');
    const original = await width();
    await chrome.click('[aria-label="サイドバーを閉じる"]');
    expect(await width()).toBeGreaterThan(original);
    await chrome.click('[aria-label="一覧ビュー"]');
    await chrome.until('getComputedStyle(document.querySelector(".live-rail")).display === "grid"', "一覧にならない");
    await chrome.click('.live-thumb[aria-label="ページ 3"]');
    await chrome.click('[aria-label="スライド表示に戻る"]');
    await chrome.until('location.hash === "#p3" && document.querySelector("main svg")?.textContent.includes("見出し3")', "選んだページが開かない");
    await chrome.click('[aria-label="サイドバーを開く"]');
    expect(await width()).toBe(original);
    const logo = '.live-stage [data-kumu-file$="theme.json"]';
    await chrome.click(logo);
    await chrome.until('!!document.querySelector(".live-reason")', "テーマ要素の説明がない");
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-chat-edit")')).toBe(false);
    await chrome.key("Escape");
    await chrome.until('!document.querySelector(".live-side")', "テーマ要素を閉じられない");
    await chrome.click('.live-top [aria-label="チャット"]');
    await chrome.click(logo);
    await chrome.until('document.querySelector(".live-toast")?.textContent.includes("編集できません")', "テーマ要素を選べない理由がない");
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-chip")')).toBe(false);
    expect(await chrome.evaluate<boolean>(`(() => {
      const panel = document.querySelector(".live-chat"), rect = panel.getBoundingClientRect();
      return rect.right < innerWidth && rect.bottom < innerHeight && getComputedStyle(panel).boxShadow !== "none" &&
        document.querySelector(".live-stage-frame").getBoundingClientRect().right < rect.left;
    })()`)).toBe(true);
    const send = async (text: string) => {
      await chrome.click(".live-chat textarea");
      await chrome.send("Input.insertText", { text });
      await chrome.key("Enter");
    };
    await send("このページ");
    await chrome.until('document.querySelector("main svg")?.textContent.includes("このページ")', "表示ページが編集されない");
    await chrome.until('document.querySelector("[role=log]").textContent.includes(\'"page":3\')', "ページ番号が伝わらない");
    await chrome.click(".live-chat textarea");
    await chrome.send("Input.insertText", { text: "この要素" });
    const pick = (i: number) => chrome.click(`.live-stage [data-kumu-path="/body/${i}"]`);
    await pick(0);
    await chrome.until('!!document.querySelector(".live-chat:not([hidden]) .live-chip") && !!document.querySelector("main .kumu-highlight")', "チャットから要素を選べない");
    await chrome.click(".live-chat .live-chip");
    expect(await chrome.evaluate<boolean>('!document.querySelector(".live-chip, main .kumu-highlight")')).toBe(true);
    await pick(0);
    await pick(1);
    const other = join(dir, "a.json");
    writeFileSync(other, readFileSync(other, "utf8").replace("見出し1", "別の保存"));
    await chrome.until('document.querySelector(".live-thumb").textContent.includes("別の保存")', "別ページの更新が届かない");
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-chip")')).toBe(true);
    expect(await chrome.evaluate<string>('document.querySelector(".live-chat textarea").value')).toBe("この要素");
    await chrome.key("Enter");
    await chrome.until('document.querySelector("main svg")?.textContent.includes("ここを変更") && !document.querySelector(".live-chip")', "指定した要素が変わらない");
    expect(JSON.parse(readFileSync(join(dir, "c.json"), "utf8")).body.map((e: { text: string }) => e.text)).toEqual(["本文 A", "ここを変更"]);
    await pick(0);
    await chrome.click('[aria-label="一覧ビュー"]');
    expect(await chrome.evaluate<boolean>('!document.querySelector(".live-chip")')).toBe(true);
    await send("別ページ");
    await chrome.until('document.querySelectorAll(".live-thumb")[1].textContent.includes("別ページ")', "別ページの変更が一覧に出ない");
    expect(await chrome.evaluate<string>("location.hash")).toBe("#p3");
    await chrome.click(".live-thumb:nth-child(2)");
    await chrome.key("Enter");
    await chrome.until('document.querySelector("main svg")?.textContent.includes("別ページ")', "一覧から編集に戻れない");
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 45_000);

test.skipIf(!existsSync(CHROME))("フォルダの検索・移動・原稿作成とプレビューからの復帰", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-folders-"));
  mkdirSync(join(dir, "データ #1".normalize("NFD")));
  const srv = await start(dir, []);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(srv.url);
    await chrome.evaluate('const q = document.querySelector(".pick-search input"); q.value = "データ"; q.dispatchEvent(new Event("input", {bubbles: true}))');
    await chrome.until('document.querySelectorAll(".pick-list a.pick-folder").length === 1', "検索できない");
    expect(await chrome.evaluate<boolean>('!document.querySelector(".pick-empty")')).toBe(true);
    await chrome.click(".pick-list a.pick-folder");
    await chrome.until('document.querySelector("h1")?.textContent.normalize() === "データ #1"', "フォルダに移動できない");
    const folder = await chrome.evaluate<string>("location.href");
    await chrome.click(".pick-actions .pick-canvas");
    await chrome.until('!!document.querySelector(".live-home")', "Canvas を開けない");
    expect(await chrome.evaluate<string>("location.href")).toBe(srv.url + "canvas");
    expect(await chrome.evaluate<string>('document.querySelector(".live-home").href')).toBe(folder);
    await chrome.open(srv.url + "canvas?dir=profile");
    await chrome.until('!!document.querySelector(".live-home")', "古い URL で Canvas を開けない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-home").href')).toBe(folder);
    await chrome.click(".live-home");
    await chrome.until('!!document.querySelector(".pick-list .pick-canvas")', "元のフォルダに戻れない");
    await chrome.click(".pick-toolbar nav a");
    await chrome.until('!!document.querySelector(".pick-list a.pick-folder")', "上の階層に戻れない");
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("狭い画面で作成予定名を開け、非対応の理由がボタンの幅を使う", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-pick-"));
  for (const name of ["deck", "01-cover", "canvas"]) writeFileSync(join(dir, name + ".json"), "{}");
  const srv = await start(dir, ["--company", "Example", "--copyright", "Example"]);
  const chrome = await openChrome(join(dir, ".profile"));
  try {
    await chrome.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
    await chrome.open(srv.url);
    expect(await chrome.evaluate<boolean>(`(() => {
      const button = document.querySelector(".pick-actions .pick-canvas");
      const title = button.querySelector(".pick-title"), reason = button.querySelector(".pick-reason");
      return button.disabled && title.scrollWidth <= title.clientWidth && reason.clientWidth >= button.clientWidth - 24;
    })()`)).toBe(true);
    await chrome.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    const point = await chrome.evaluate(`(() => {
      const r = document.querySelector(".pick-names summary").getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await chrome.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await chrome.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await chrome.until('document.querySelector(".pick-names").open', "タップでファイル名が開かない");
    expect(await chrome.evaluate<string[]>('[...document.querySelectorAll(".pick-names .pick-file")].filter(f => f.checkVisibility()).map(f => f.textContent)')).toEqual(["deck-2.json\n01-cover-2.json", "canvas-2.json"]);
    expect(existsSync(join(dir, "deck-2.json"))).toBe(false);
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);
