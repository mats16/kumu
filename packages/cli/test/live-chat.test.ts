import { version } from "../package.json";
import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { CHROME, firstSession, japaneseHome, liveEvents, openChrome, ROOT, startLive } from "./live-server.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=";

// SDK の初期化だけに答え、認証もモデルへの送信も行わない。非ブロッキングの lint には hook_on_failure_supported は不要。
const stub = `
  for await (const line of console) {
    const { request_id, request } = JSON.parse(line);
    if (request?.subtype !== "initialize") process.exit(1);
    const models = [{ value: "local", displayName: "Claude Local" }];
    const response = { models };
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
      const { input } = await firstSession(srv.url);
      const chat = await post(srv.url, { prompt: "質問", revision: input.revision });
      expect(chat.status).toBe(400);
      expect(await chat.text()).toContain("PATH");
      writeFileSync(join(dir, "claude"), `#!${process.execPath}${stub}`, { mode: 0o755 });
      const response = await post(srv.url, {}, "models");
      expect(await response.json()).toEqual({ models: [{ value: "local", label: "Local", efforts: [] }] });
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(process.platform === "win32")("一時ディレクトリを PATH に載せられないときは別の kumu でチャットを始めない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu:chat-"));
  try {
    writeFileSync(join(dir, "canvas.json"), JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "図", nodes: [] }));
    const srv = await startLive([`
      process.env.TMPDIR = ${JSON.stringify(dir)};
      const { main } = await import(${JSON.stringify(join(ROOT, "packages/cli/src/cli.ts"))});
      await main(["live", "--no-open", "--port", "0", "canvas.json"]);
    `], { script: true, cwd: dir, home: japaneseHome(dir) });
    try {
      const { input } = await firstSession(srv.url);
      const response = await post(srv.url, { prompt: "質問", revision: input.revision });
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("一時ディレクトリ");
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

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
    const launch = () => startLive([`
      const { main } = await import(${JSON.stringify(join(ROOT, "packages/cli/src/cli.ts"))});
      if (process.platform !== "win32") Object.defineProperty(process, "platform", { value: "win32" });
      await main(["live", "--no-open", "--port", "0", "canvas.json"]);
    `], { script: true, cwd: dir, home: japaneseHome(dir), path: [local, dir, later].join(delimiter) });
    let srv = await launch();
    try {
      expect(await (await post(srv.url, {}, "models")).text()).toContain("PATH");
      writeFileSync(join(local, "claude.cmd"), "@exit /b 1", { mode: 0o755 });
      writeFileSync(join(later, "claude.exe"), "", { mode: 0o755 });
      expect(await (await post(srv.url, {}, "models")).json()).toEqual({ models: [{ value: "local", label: "Local", efforts: [] }] });
      await srv.stop();
      srv = await launch();
      rmSync(join(local, "claude.cmd"));
      writeFileSync(join(dir, "claude.cmd"), "@exit /b 1", { mode: 0o755 });
      writeFileSync(join(dir, "claude.ps1"), "exit 1", { mode: 0o755 });
      expect(await (await post(srv.url, {}, "models")).json()).toEqual({ models: [{ value: "local", label: "Local", efforts: [] }] });
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

// 実際の CLI と同じプロセスで SDK だけを差し替える。差し替えを確認するまでサーバーは開かない。
async function start(dir: string, args: string[], missingCmd = false) {
  const executable = join(dir, missingCmd || process.platform === "win32" ? "claude.exe" : "claude");
  writeFileSync(executable, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  return startLive([`
    import { mock } from "bun:test";
    import { readFileSync, realpathSync, writeFileSync } from "node:fs";
    import { dirname, join } from "node:path";
    import { execSync } from "node:child_process";
    const sdk = "@anthropic-ai/claude-agent-sdk";
    const sessions = new Map();
    function query({prompt, options}) {
      if (options.pathToClaudeCodeExecutable !== ${JSON.stringify(executable)}) throw Error("PATH の claude を使っていない");
      if (options.cwd !== process.cwd() || options.settingSources.join() !== "user,local") throw Error("Claude の設定元が違う");
      if (options.canUseTool && ${missingCmd}) {
        if (options.env.PATHEXT !== ".EXE;.BAT;.CMD" || process.env.PATHEXT !== ".EXE;.BAT") throw Error("Claude だけの PATHEXT に .CMD を追加していない");
      }
      if (options.canUseTool) return withImages(prompt, options);
      if (options.persistSession !== false || !options.strictMcpConfig) throw Error("モデル一覧で MCP に接続している");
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
        if (turn.type !== "user" || turn.message.role !== "user" || text.type !== "text") throw Error("画像付きの指示が不正");
        for (const {type, source} of parts.slice(0, -1)) {
          if (type !== "image" || source.type !== "base64" || source.media_type !== "image/png" || source.data !== ${JSON.stringify(PNG)}) throw Error("添付画像が違う");
        }
        yield* answer(text.text, options, parts.length - 1);
      }
    }
    async function* answer(prompt, options, images = 0) {
      if (options.outputFormat || options.persistSession === false || options.strictMcpConfig || options.permissionMode !== "auto" ||
        options.askWhenAutoModeCannotCheck !== true ||
        options.tools.preset !== "claude_code" || options.systemPrompt.preset !== "claude_code" || options.hooks.PreToolUse ||
        options.allowedTools || options.disallowedTools?.join() !== "AskUserQuestion" || options.skills !== "all") throw Error("Claude Code のツール・権限・出力設定が不正");
      if (prompt.includes("@")) throw Error("原稿や指示の @ が添付に展開される");
      const {file, selection, prompt: text, source, history, buildError, replyLanguage} = JSON.parse(prompt);
      if (replyLanguage !== undefined || options.systemPrompt.append.includes("replyLanguage")) throw Error("プロンプトで応答言語を指定している");
      if (history || source) throw Error("履歴や原稿全体を再送している");
      const canvas = buildError ? file.endsWith("canvas.json") : Array.isArray(selection?.ids);
      const docs = buildError ? file.endsWith("docs.json") : Array.isArray(selection?.sources);
      for (const name of ["kumu-docs","kumu-canvas","kumu-slides","kumu-slides-composers","kumu-core","kumu-flow-builder"]) {
        if (options.systemPrompt.append.includes(name)) throw Error("使用するスキルを指定している");
        if (!readFileSync(join(options.plugins[0].path,"skills",name,"SKILL.md"),"utf8")) throw Error("スキルが見つからない");
      }
      if (options.resume && !sessions.has(options.resume)) throw Error("未発行の会話");
      const session_id = options.resume ?? crypto.randomUUID(), count = sessions.get(session_id) ?? 0;
      const result = result => {
        sessions.set(session_id, count + 1);
        return { type:"result", subtype:"success", session_id, result };
      };
      if (text === "再試行") {
        const tool = id => ({ type: "tool_use", id, name: id, input: {} });
        const failed = id => ({ type: "tool_result", tool_use_id: id, is_error: true });
        const note = { type: "text", text: "撤回" };
        yield { type: "assistant", uuid: "first", message: {content: [note, tool("Read")]} };
        yield { type: "assistant", uuid: "second", supersedes: ["first"], message: {content: [note, tool("Edit")]} };
        yield { type: "system", subtype: "model_refusal_fallback", retracted_message_uuids: ["first", "second"] };
        yield { type: "tool_progress", tool_use_id: "Read", tool_name: "Read" };
        yield { type: "assistant", uuid: "third", message: {content: [tool("Write"), tool("Bash"), tool("Glob")]} };
        yield { type: "user", uuid: "old", message: {content: [failed("Glob")]} };
        yield { type: "assistant", supersedes: ["old"], message: {content: []} };
        yield { type: "user", message: {content: [failed("Write"), failed("Bash")]} };
        yield { type: "system", subtype: "permission_denied", tool_use_id: "Write" };
        yield {...result("完了"), permission_denials: [{tool_use_id:"Bash"}]};
        return;
      }
      if (text === "進捗確認") {
        const assistant = (...content) => ({ type: "assistant", message: { content } });
        const tool = (id, name) => ({ type: "tool_use", id, name, input: { file_path: "非公開の引数" } });
        const done = (tool_use_id, is_error = false) => ({ type: "tool_result", tool_use_id, is_error, content: "非公開の結果" });
        yield assistant({ type: "thinking", thinking: "非公開の思考" }, { type: "text", text: "資料を確認します。" });
        yield { ...assistant({ type: "text", text: "非公開の内部報告" }), parent_tool_use_id: "agent" };
        yield assistant(tool("skill", "Skill"));
        yield { type: "user", message: { content: [done("skill")] } };
        yield assistant(tool("a", "Read"), tool("b", "Read"));
        yield { type: "tool_progress", tool_use_id: "a", tool_name: "Read" };
        yield { type: "user", message: { content: [done("b"), done("a")] } };
        yield { type: "tool_progress", tool_use_id: "c", tool_name: "Bash" };
        yield assistant(tool("d", "mcp__資料__検索"));
        await options.canUseTool("mcp__資料__検索", {query:"公開日"}, {signal:options.abortController.signal, toolUseID:"d"});
        yield { type: "user", message: { content: [done("c", true), done("d", true)] } };
        yield assistant(tool("write", "Write"));
        yield { type: "user", message: { content: [done("write")] } };
        yield assistant({ type: "text", text: "確認終了" });
        yield result("確認終了");
        return;
      }
      if (text === "調べて") {
        const ask = (name, query, signal = options.abortController.signal) => options.canUseTool(name, {query}, {signal});
        const cancel = new AbortController();
        const abandoned = ask("WebSearch", "取り消し", cancel.signal);
        cancel.abort();
        const [first, second] = await Promise.all([ask("mcp__資料__検索", "発表日"), ask("mcp__資料__検索", "発表者")]);
        if ((await abandoned).behavior !== "deny" || first.behavior !== "allow" || first.updatedInput.query !== "発表日" ||
            second.behavior !== "deny" || (await ask("Bash", "kumu lint canvas.json")).behavior !== "allow" || (await ask("Write", "canvas.json")).behavior !== "deny") throw Error("ツールの許可が違う");
        yield result("調査完了");
        return;
      }
      if (text === "失敗" && images) {
        yield { type: "assistant", message: {content: [{type:"tool_use", id:"edit", name:"Edit", input:{}}]} };
        yield { type: "user", message: {content: [{type:"tool_result", tool_use_id:"edit"}]} };
        yield { type: "tool_progress", tool_use_id: "write", tool_name: "Write" };
        await options.canUseTool("Bash", {command:"lint"}, {signal:options.abortController.signal, toolUseID:"lint"});
      }
      if (text === "失敗") {
        writeFileSync("skill-dir.txt", options.plugins[0].path);
        throw Error("テストの認証エラー");
      }
      if (text === "修復") {
        if (!buildError || selection !== undefined) throw Error("組み直しに失敗した画面の選択を使っている");
        writeFileSync(file, readFileSync(file + ".bak"));
        yield result("修復完了");
        return;
      }
      if (text === "応答言語") {
        yield result(options.settings?.language ?? "未指定");
        return;
      }
      if (text === "表示配置") {
        yield result(JSON.stringify(selection));
        return;
      }
      if (file.endsWith(".html") && text === "新しい表紙") {
        if (selection.element.id !== "title") throw Error("表紙のタイトルを選択していない");
        writeFileSync(file, readFileSync(file, "utf8").replace(/<h1[^>]*>.*?<\\/h1>/, '<h1 id="title">' + text + '</h1>'));
      } else if (text && text !== "質問") {
        const hook = async (tool_name, file_path) => {
          const h = options.hooks.PostToolUse.find(h => new RegExp(h.matcher).test(tool_name));
          const input = {hook_event_name:"PostToolUse", cwd:process.cwd(), tool_name, tool_input:{file_path}};
          const output = await h.hooks[0](input, "id", { signal: options.abortController.signal });
          if (output.decision || output.continue === false) throw Error("編集がブロックされた");
          return output.hookSpecificOutput?.additionalContext;
        };
        if (text === "HTMLリンク先確認") {
          const reports = [];
          for (const path of [selection.pageFile, realpathSync.native("theme.css"), file, "other.css"]) {
            writeFileSync(path, readFileSync(path));
            reports.push(await hook("Edit", path));
          }
          yield result(JSON.stringify(reports));
          return;
        }
        const target = canvas || docs ? file : text === "別ページ" ? JSON.parse(readFileSync(file, "utf8")).pages[1] :
          text === "注釈" ? selection.pageFile : selection.file;
        const value = JSON.parse(readFileSync(target, "utf8"));
        if (docs) {
          if (text === "リンク先確認。") {
            const reports = [];
            for (const name of [...value.body, file]) {
              const path = realpathSync.native(name);
              writeFileSync(path, readFileSync(path));
              reports.push(await hook("Edit", path));
            }
            yield result(JSON.stringify(reports));
            return;
          }
          const body = join(dirname(file), value.body.at(-1));
          writeFileSync(body, "# " + text + "\\n\\n更新しました。\\n");
          const report = await hook("Edit", body);
          if (text === "本文確認。") {
            if (await hook("Write", "notes.md")) throw Error("別の Markdown を検査した");
            if (!(await hook("Edit", file))?.includes("structure/head-period")) throw Error("文書の診断がない");
          }
          yield result(JSON.stringify({selection, report, count}));
          return;
        }
        if (text === "台帳確認") {
          value.title = "更新した見出し";
          writeFileSync(target, JSON.stringify(value));
          const page = await hook("Edit", target);
          writeFileSync("standalone.json", JSON.stringify(value));
          const standalone = await hook("Write", "standalone.json");
          value.factIds = ["MISSING"];
          writeFileSync(target, JSON.stringify(value));
          const invalid = await hook("Edit", target);
          yield result(JSON.stringify({page, standalone, invalid}));
          return;
        }
        if (text === "lint確認") {
          const version = execSync("kumu --version", { env: options.env, encoding: "utf8" }).trim();
          if (version !== ${JSON.stringify(version)}) throw Error("Live と異なる kumu を実行した");
          writeFileSync("other.json", '{"name":"other"}');
          if (await hook("Write","other.json") || await hook("Edit","notes.md")) throw Error("無関係なファイルを検査した");
          writeFileSync(target, "{");
          if (!(await hook("Write", target))?.includes("kumu lint")) throw Error("不正な JSON の診断がない");
          const bad = structuredClone(value);
          if (canvas) Object.assign(bad.nodes[0], {shape:"pill",accentBar:{side:"left",color:"ACCENT"}});
          else bad.title = "TODO";
          writeFileSync(target, JSON.stringify(bad));
          const report = await hook("MultiEdit", target);
          if (!report?.includes(canvas ? "build/warning" : "text/leftover")) throw Error("保存後の診断がない " + report);
        }
        if (canvas) value.nodes[0].title = text;
        else if (text === "この要素") {
          if (selection.page !== 3 || selection.pointer !== "/body/1" || selection.element?.text !== "本文 B") throw Error("選択した要素が違う");
          value.body[1].text = "ここを変更";
        } else if (text === "注釈") value.text = "新しい注釈";
        else value.title = text;
        writeFileSync(target, JSON.stringify(value));
        const report = await hook("Edit", target);
        if (text === "lint確認" && report?.includes(canvas ? "build/warning" : "text/leftover")) throw Error("古い指摘を返した");
        if (text === "途中で失敗") throw Error("中断");
      }
      yield result("回答 " + JSON.stringify(canvas ? selection?.ids : selection) + " " + count + (options.model ? " " + options.model : "") + (options.effort ? " " + options.effort : "") + (images ? " 画像" + images : ""));
    }
    mock.module(sdk, () => ({query}));
    if ((await import(sdk)).query !== query) throw Error("SDK を差し替えられない");
    const {main} = await import(${JSON.stringify(join(ROOT, "packages/cli/src/cli.ts"))});
    if (${missingCmd}) {
      if (process.platform !== "win32") Object.defineProperty(process, "platform", { value: "win32" });
      process.env.PATHEXT = ".EXE;.BAT";
    }
    process.chdir(${JSON.stringify(dir)});
    await main(["live", "--no-open", "--port", "0", ...${JSON.stringify(args)}]);
  `], { script: true, home: japaneseHome(dir), path: dir });
}

const post = (url: string, body: object, route = "chat") => fetch(new URL(`/api${new URL(url).pathname}/${route}`, url), {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

test("Windows のチャットは PATHEXT に .CMD がなくても kumu.cmd を探せる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-pathext-"));
  try {
    writeFileSync(join(dir, "canvas.json"), JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "図", nodes: [] }));
    const srv = await start(dir, ["canvas.json"], true);
    try {
      const { input } = await firstSession(srv.url);
      const response = await post(srv.url, { prompt: "質問", ids: [], revision: input.revision });
      expect(await response.text()).toContain("回答");
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("設定がなければブラウザーの言語を使い、同一オリジンの選択だけを保存して別ポートで復元する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-language-")), path = join(dir, ".kumu/config.json");
  const first = await start(dir, []);
  try {
    writeFileSync(path, JSON.stringify({ author: { company: "private-company" } }));
    const shell = async (lang: string) => (await fetch(first.url, { headers: { "Accept-Language": lang } })).text();
    expect(await shell("ja-JP, en;q=0.8")).toContain('<html lang="ja">');
    expect(await shell("fr")).toContain('<html lang="en">');
    expect(await shell("en")).not.toContain("private-company");
    const save = (body: object, origin = first.origin) => fetch(first.url + "api/settings", {
      method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    expect((await save({ language: "ja" }, "https://example.org")).status).toBe(403);
    expect((await save({ language: "fr" })).status).toBe(400);
    expect((await save({ language: "en", composer: "sharp" })).status).toBe(400);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ author: { company: "private-company" } });
    expect((await save({ language: "ja" })).status).toBe(200);
    expect((await save({ author: { company: 12 } })).status).toBe(400);
    for (const author of [[], null, "Alice", { name: "Alice", email: "unknown" }]) expect((await save({ author })).status).toBe(400);
    expect((await save({ copyright: 12 })).status).toBe(400);
    expect((await save({ copyright: "© Example" })).status).toBe(200);
    expect(await (await fetch(first.url + "api/settings")).json()).toEqual({ language: "ja", author: { name: "", role: "", company: "private-company" }, copyright: "© Example" });
    expect((await save({ copyright: " " })).status).toBe(200);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ author: { company: "private-company" }, display_language: "ja" });
    await save({ author: { name: "Aki", role: "Engineer" } });
    await save({ author: { role: "" } });
    expect(JSON.parse(readFileSync(path, "utf8")).author).toEqual({ name: "Aki", company: "private-company" });
    const second = await start(dir, []);
    try {
      expect(await (await fetch(second.url, { headers: { "Accept-Language": "en" } })).text()).toContain('<html lang="ja">');
    } finally { await second.stop(); }
  } finally { await first.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.each(["", "固定"])("スライドは保存したコピーライトを再描画し、明示した値を優先する %p", async (override) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-copyright-")), file = join(dir, "page.json");
  writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "cover", title: "題" }));
  const srv = await start(dir, [file, ...override ? ["--copyright", override] : []]), events = await liveEvents(srv.url);
  try {
    await events.next("session");
    const response = await fetch(srv.origin + "/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ copyright: "© Example" }),
    });
    expect(response.ok).toBe(true);
    expect((await events.next("session")).input.deck.copyright).toBe(override || "© Example");
    await fetch(srv.origin + "/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ author: { name: "Aki", role: "Engineer", company: "Acme" }, copyright: "" }),
    });
    const { deck } = (await events.next("session")).input;
    expect(deck.copyright).toBe(override || "© 2026 Acme All rights reserved.");
    expect(JSON.stringify(deck.pages)).toContain("Aki");
    expect(JSON.stringify(deck.pages)).toContain("Engineer");
    await fetch(srv.origin + "/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ author: { role: "" } }),
    });
    expect(JSON.stringify((await events.next("session")).input.deck.pages)).not.toContain("Engineer");
  } finally { await events.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.each(["slides", "canvas", "docs"])("%s は組み直しに失敗しても古い選択を渡さず、チャットから原稿を修復できる", async (kind) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-repair-")), file = join(dir, kind + ".json");
  const source = kind === "slides" ? { apiVersion: "slides/v1", kind: "page", title: "元" }
    : kind === "docs" ? { apiVersion: "docs/v1", kind: "document", name: "文書", body: ["body.md"] }
    : { apiVersion: "canvas/v1", kind: "canvas", name: "図", nodes: [{ id: "a", type: "card", title: "元" }] };
  if (kind === "docs") writeFileSync(join(dir, "body.md"), "本文。");
  writeFileSync(file, JSON.stringify(source));
  writeFileSync(file + ".bak", JSON.stringify(source));
  const srv = await start(dir, [file]), events = await liveEvents(srv.url);
  try {
    const initial = await events.next("session");
    expect(initial.error).toBe("");
    writeFileSync(file, "{");
    await events.next("session", s => !!s.error);
    expect((await post(srv.url, { prompt: "変更", page: 1, ids: ["a"], revision: initial.revision ?? initial.input.revision })).status).toBe(409);
    const result = await post(srv.url, { prompt: "修復", repair: true });
    expect((await result.json()).reply).toBe("修復完了");
    await events.next("session", s => !s.error);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(source);
    expect((await post(srv.url, { prompt: "修復", repair: true })).status).toBe(409);
  } finally { await events.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.each(["base.json", "alias.json"])("spotlight の元ページ %s の選択を保ち、注釈をチャットで保存すると比較案を破棄する", async (base) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-spot-"));
  const page = { apiVersion: "slides/v1", kind: "page" };
  writeFileSync(join(dir, "base.json"), JSON.stringify({ ...page, title: "元", body: [{ type: "tag", id: "b", text: "本文 @notes.md @server:resource" }] }));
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
    expect(await response.json()).toMatchObject({ reply: expect.stringContaining("回答") });
    expect(JSON.parse(readFileSync(join(dir, "spot.json"), "utf8")).text).toBe("新しい注釈");
    const current = await fetch(new URL(`/api/slides/proposals/${proposal.id}?wait=1&timeout=5000`, srv.url));
    expect((await current.json()).status).toBe("discarded");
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

test("絶対パスの link/.. と字面が同じ別の原稿を区別して実体を Claude に伝える", async () => {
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
    writeFileSync(shadow, page);
    expect((await chat("更新 @notes.md")).status).toBe(200);
    expect(JSON.parse(readFileSync(a, "utf8")).title).toBe("更新 @notes.md");
    expect(readFileSync(shadow, "utf8")).toBe(page);
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("Claude の保存後の lint はデッキの台帳とテーマを使い、別の原稿は単体で検査する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-refs-"));
  const fixture = (file: string) => readFileSync(join(ROOT, "fixtures/lint", file), "utf8");
  for (const file of ["reference-page.json", "reference-refs.json"]) writeFileSync(join(dir, file), fixture(file));
  const deck = { ...JSON.parse(fixture("reference-deck.json")), theme_name: "custom" };
  writeFileSync(join(dir, "deck.json"), JSON.stringify(deck));
  mkdirSync(join(dir, "themes"));
  writeFileSync(join(dir, "themes/custom.json"), readFileSync(join(ROOT, "packages/elements/themes/navy.json")));
  const srv = await start(dir, ["deck.json", "--theme-dir", "themes"]);
  try {
    const { revision, error } = await firstSession(srv.url);
    expect(error).toBe("");
    const response = await post(srv.url, { prompt: "台帳確認", page: 1, revision });
    const result = await response.json();
    expect(response.status, result.error).toBe(200);
    const { page, standalone, invalid } = JSON.parse(result.reply);
    expect(page).toContain("ref/sourceless-fact");
    expect(page).not.toContain("Standalone pages");
    expect(standalone).toContain("Standalone pages have no deck ledger");
    expect(invalid).toContain("Unknown ID \"MISSING\" in facts");
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(process.platform === "win32")("HTML と CSS のリンク先を編集しても元のスライドを点検する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-html-lint-"));
  writeFileSync(join(dir, "source"), '<link rel="stylesheet" href="theme.css"><section data-slide id="cover"><h1>TODO</h1></section>');
  writeFileSync(join(dir, "styles"), "h1 { color: #123456 }");
  writeFileSync(join(dir, "other.css"), "");
  symlinkSync("source", join(dir, "slides.html"));
  symlinkSync("styles", join(dir, "theme.css"));
  const srv = await start(dir, ["slides.html"]);
  try {
    const { revision } = await firstSession(srv.url);
    const response = await post(srv.url, { prompt: "HTMLリンク先確認", page: 1, revision });
    const result = await response.json();
    expect(response.status, result.error).toBe(200);
    const report = expect.stringMatching(/slides\.html[\s\S]*text\/leftover/);
    expect(JSON.parse(result.reply)).toEqual([report, report, report, null]);
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("HTML のチャットには表示中のスライドと選択した要素の原稿位置を渡す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-html-chat-"));
  const file = join(dir, "slides.html");
  const source = '<section data-slide id="summary">\n<article id="card"><p>本文</p></article><svg width="64" height="64"><circle cx="32" cy="32" r="20" fill="#123456"/></svg></section>';
  writeFileSync(file, source);
  const srv = await start(dir, ["slides.html"]);
  try {
    const { revision } = await firstSession(srv.url);
    const htmlStart = source.indexOf("<article");
    const response = await post(srv.url, { prompt: "表示配置", page: 1, revision, htmlStart });
    expect(response.status).toBe(200);
    expect(JSON.parse((await response.json()).reply)).toEqual({
      page: 1, pageFile: realpathSync(file), slideId: "summary",
      element: { tag: "article", id: "card", line: 2, range: [htmlStart, source.indexOf("<svg")] },
    });
    const svg = await post(srv.url, { prompt: "表示配置", page: 1, revision, htmlStart: source.indexOf("<svg") });
    expect(JSON.parse((await svg.json()).reply).element.tag).toBe("svg");
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("Claude は実ファイルを直接編集し、保存ごとの lint を同じターンで読む。別の会話や古い選択は使わない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-"));
  if (process.platform !== "win32") writeFileSync(join(dir, "kumu"), "#!/bin/sh\necho other\n", { mode: 0o755 });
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
    expect(readFileSync(file, "utf8")).toBe(page);
    expect((await post(srv.url, { prompt: "質問", page: 1, revision: session.revision, sessionId: crypto.randomUUID() })).status).toBe(400);
    expect((await post(srv.url, { prompt: "別ページ", page: 1, revision: session.revision, element: { file: join(dir, "b.json"), pointer: "" } })).status).toBe(400);
    const edit = await (await chat("lint確認")).json();
    expect(edit.reply).toEndWith(" 0");
    expect(edit.sessionId).not.toBe(result.sessionId);
    expect(JSON.parse(readFileSync(file, "utf8")).title).toBe("lint確認");
    expect((await post(srv.url, {}, "undo")).status).toBe(400);
    expect((await chat("古い画面")).status).toBe(409);
    expect(readFileSync(join(dir, "b.json"), "utf8")).toBe(page);
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("文書は表示ページの原稿位置を渡し、本文の保存後に指定テーマで文書を点検する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-chat-")), sub = join(dir, "reports"), file = join(sub, "report.json");
  mkdirSync(sub);
  writeFileSync(file, JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "文書", title: "題", subtitle: "副題", body: ["a.md", "b.md"], theme: "custom" }));
  writeFileSync(join(dir, "custom.json"), JSON.stringify({ apiVersion: "docs/v1", kind: "theme", margins: [25, 30] }));
  writeFileSync(join(sub, "a.md"), "# 冒頭\n\n冒頭の本文。\n\n\\newpage\n");
  writeFileSync(join(sub, "b.md"), "# 次の節\n\n更新前。\n");
  const srv = await start(dir, [file, "--theme-file", "custom.json"]), events = await liveEvents(srv.url);
  try {
    const { revision, mode } = await events.next("session");
    expect(mode).toBe("claude");
    const first = await post(srv.url, { prompt: "表示配置", revision, page: 1 });
    expect(JSON.parse((await first.json()).reply).sources).toEqual(expect.arrayContaining([file + "#/title", file + "#/subtitle"]));
    const chat = (page: number) => post(srv.url, { prompt: "本文確認。", revision, page, sources: ["a.md:1"] });
    expect((await chat(3)).status).toBe(400);
    const response = await chat(2), result = await response.json();
    expect(response.status, result.error).toBe(200);
    const { selection, report } = JSON.parse(result.reply);
    const body = join(realpathSync.native(sub), "b.md");
    expect(selection).toEqual({ page: 2, sources: [body + ":1", body + ":3"] });
    expect(report).toContain("structure/head-period");
    expect(report).toContain("report.json");
    const updated = await events.next("session", s => s.revision !== revision && !s.error);
    expect(JSON.stringify(updated.input)).toContain("更新しました。");
    expect((await chat(2)).status).toBe(409);
    writeFileSync(join(sub, "a.md"), "別の場所で保存。\n");
    expect((await post(srv.url, { prompt: "質問", revision: updated.revision, page: 2 })).status).toBe(409);
  } finally { await events.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(process.platform === "win32")("文書と本文のリンク先を直接編集しても拡張子によらず元の文書を点検する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-lint-"));
  writeFileSync(join(dir, "manifest"), JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "文書", body: ["a.md", "b.md"] }));
  writeFileSync(join(dir, "source.markdown"), "# 見出し。\n");
  writeFileSync(join(dir, "source.json"), "本文。\n");
  symlinkSync("manifest", join(dir, "doc.json"));
  symlinkSync("source.markdown", join(dir, "a.md"));
  symlinkSync("source.json", join(dir, "b.md"));
  const srv = await start(dir, ["doc.json"]);
  try {
    const { revision } = await firstSession(srv.url);
    const response = await post(srv.url, { prompt: "リンク先確認。", page: 1, revision });
    const result = await response.json();
    expect(response.status, result.error).toBe(200);
    expect(JSON.parse(result.reply)).toEqual(Array(3).fill(expect.stringMatching(/doc\.json[\s\S]*structure\/head-period/)));
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("Canvas は選択を Claude に渡し、質問では書き込まず、失敗後も送れる", async () => {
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
    expect(JSON.parse(readFileSync(join(dir, ".kumu/config.json"), "utf8"))).toEqual({ display_language: "ja" });
    const unavailable = await fetch(srv.origin + "/api/canvas/preferences", {
      method: "POST", headers: { "content-type": "application/json", "X-Kumu-Language": "en" }, body: JSON.stringify({ model: "unknown" }),
    });
    expect((await unavailable.json()).error).toContain("Model unavailable");
    for (const [language, reply_language, expected] of [
      ["ja", undefined, "未指定"], ["en", undefined, "未指定"], ["ja", "en", "English"], ["en", "ja", "Japanese"],
    ] as const) {
      writeFileSync(join(dir, ".kumu/config.json"), JSON.stringify({ display_language: language, agent: { reply_language } }));
      const response = await fetch(srv.origin + "/api/canvas/chat", {
        method: "POST", headers: { "content-type": "application/json", "X-Kumu-Language": language },
        body: JSON.stringify({ prompt: "応答言語", revision: input.revision }),
      });
      expect((await response.json()).reply).toBe(expected);
    }
    expect((await ask("unknown")).status).toBe(400);
    expect((await ask("test/light", "low")).status).toBe(400);
    expect((await ask("test/sonnet", "high")).status).toBe(400);
    expect((await (await ask("default")).json()).reply).toBe("回答 [] 0");
    expect((await (await ask("test/sonnet", "medium")).json()).reply).toBe("回答 [] 0 test/sonnet medium");
    expect((await chat(" ")).status).toBe(400);
    expect((await chat("変更", ["b"])).status).toBe(400);
    expect(await (await chat("失敗")).text()).toContain("テストの認証エラー");
    expect(existsSync(readFileSync(join(dir, "skill-dir.txt"), "utf8"))).toBe(false);
    expect(await (await chat("質問")).json()).toMatchObject({ reply: '回答 ["a"] 0' });
    const preview = await (await post(srv.url, { revision: input.revision, layout: "mindmap", direction: "right" }, "layout")).json();
    const response = await post(srv.url, { prompt: "表示配置", ids: ["a"], revision: preview.revision });
    expect(JSON.parse((await response.json()).reply)).toEqual({ ids: ["a"], view: { layout: "mindmap", direction: "right", preview: true } });
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(await (await chat("lint確認")).json()).toMatchObject({ reply: expect.stringContaining("回答") });
    expect(JSON.parse(readFileSync(file, "utf8")).nodes[0]).toEqual({ id: "a", type: "card", title: "lint確認" });
    expect((await chat("古い画面")).status).toBe(409);
    const events = await liveEvents(srv.url);
    try {
      const latest = await events.next("session", s => s.input?.revision && s.input.revision !== input.revision);
      expect(await (await post(srv.url, { prompt: "途中で失敗", revision: latest.input.revision })).text()).toContain("中断");
    } finally { await events.close(); }
    expect(JSON.parse(readFileSync(file, "utf8")).nodes[0].title).toBe("途中で失敗");
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("実行中のチャットだけに進捗と承認を送り、再接続と完了時もツールを重複させない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-events-"));
  writeFileSync(join(dir, "canvas.json"), JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "図", nodes: [] }));
  const srv = await start(dir, ["canvas.json"]);
  try {
    const { input } = await firstSession(srv.url);
    const events = (id: string) => liveEvents(srv.url + "/chat/" + id);
    const stream = await events("current");
    const reply = post(srv.url, { prompt: "進捗確認", revision: input.revision, requestId: "current" });
    const status = await stream.next("message", s => s.permission);
    await stream.close();
    const initial = [{ text: "資料を確認します。" }, { tool: "Skill", status: "done" }, { tool: "Read", status: "done" }, { tool: "Read", status: "done" }];
    expect(status.steps).toEqual([...initial, { tool: "Bash", status: "pending" }, { tool: "mcp__資料__検索", status: "pending" }]);
    const snapshot = async (key: string) => {
      const eventsForKey = await events(key);
      try { return await eventsForKey.next("message"); }
      finally { await eventsForKey.close(); }
    };
    expect(await snapshot("other")).toEqual({ steps: [] });
    expect(await snapshot("current")).toEqual(status);
    expect((await post(srv.url, { id: status.permission.id, allow: false }, "permission")).ok).toBe(true);
    const result = await (await reply).json();
    expect(result.steps).toEqual([...initial, { tool: "Bash", status: "failed" }, { tool: "mcp__資料__検索", status: "denied" }, { tool: "Write", status: "done" }]);
    expect(result.reply).toBe("確認終了");
    expect(await snapshot("current")).toEqual({ steps: [] });
    const retry = await post(srv.url, { prompt: "再試行", revision: input.revision });
    expect((await retry.json()).steps).toEqual([
      { tool: "Write", status: "denied" }, { tool: "Bash", status: "denied" }, { tool: "Glob", status: "pending" },
    ]);
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

async function alertTexts(chrome: Awaited<ReturnType<typeof openChrome>>) {
  const { result } = await chrome.send("Accessibility.getFullAXTree") as {
    result: { nodes: { ignored: boolean; role: { value: string }; name: { value: string }; nodeId: string; childIds: string[] }[] };
  };
  const alerts = result.nodes.filter(n => !n.ignored && n.role.value === "alert");
  return alerts.map(n => result.nodes.filter(child => n.childIds.includes(child.nodeId)).map(child => child.name.value).join(""));
}

test.skipIf(!existsSync(CHROME))("スライドのチャットは途中報告とツールを表示し、回答後は所要時間の下に折りたたむ", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-progress-"));
  writeFileSync(join(dir, "slides.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "表紙" }));
  const srv = await start(dir, ["slides.json"]), chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".live-chat-toggle")', "スライドが開かない");
    await chrome.click(".live-chat-toggle");
    expect(await chrome.evaluate<string>('document.querySelector(".live-chat-heading").innerText')).toBe("チャット");
    await chrome.click(".live-chat textarea");
    await chrome.send("Input.insertText", { text: "進捗確認" });
    await chrome.key("Enter");
    await chrome.until('!!document.querySelector(".live-permission")', "承認待ちにならない");
    const log = () => chrome.evaluate<string>('document.querySelector("[role=log]").innerText');
    const pending = await log();
    expect(pending).toContain("資料を確認します。");
    expect(pending).toContain("ファイルの読み込み × 2");
    expect(pending).toContain("コマンドの実行");
    expect(await chrome.evaluate<number>('document.querySelectorAll(".live-tool .kumu-ring").length')).toBe(2);
    expect(pending).not.toContain("非公開");
    expect(pending).not.toContain("確認終了");
    await chrome.click(".live-permission button");
    await chrome.until('!!document.querySelector(".live-work summary")', "作業履歴が残らない");
    const folded = await log();
    expect(folded).toContain("作業時間");
    expect(folded).toContain("確認終了");
    expect(folded).not.toContain("資料を確認します。");
    await chrome.evaluate('document.querySelector(".live-work summary").scrollIntoView({ block: "nearest" })');
    await chrome.click(".live-work summary");
    const expanded = await log();
    expect(expanded).toContain("コマンドの実行 · 失敗");
    expect(expanded).toContain("資料 / 検索 · 拒否");
    expect(await chrome.evaluate<number>(`new Set(["Skill", "Read", "Bash", "Write"].map(tool =>
      document.querySelector('.live-tool[title="' + tool + '"] path').getAttribute("d"))).size`)).toBe(4);
    expect(expanded.match(/確認終了/g)).toHaveLength(1);
    expect(expanded).not.toContain("公開日");
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("チャットで MCP・Bash・Write の引数を確認し、呼び出しごとに許可・拒否できる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-mcp-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-canvas")', "作成ボタンが出ない");
    await chrome.click(".pick-canvas");
    await chrome.until('!!document.querySelector(".live-chat textarea")', "入力欄が出ない");
    const file = join(dir, "canvas.json"), before = readFileSync(file, "utf8");
    await chrome.until('!!document.querySelector("[data-canvas-item]")', "箱がない");
    await chrome.click("[data-canvas-item]");
    await chrome.until('!!document.querySelector(".live-selected")', "箱を選べない");
    writeFileSync(file, "{");
    await chrome.until('!!document.querySelector(".live-repair") && !document.querySelector(".live-selected")', "エラー中に箱の選択が残った");
    expect(await alertTexts(chrome)).toEqual(["プレビューエラー・選択なし"]);
    await chrome.click(".live-chat-heading button");
    await chrome.until('document.querySelector(".live-canvas-error")?.checkVisibility()', "閉じると詳細が読めない");
    expect(await alertTexts(chrome)).toEqual(["プレビューエラー・選択なし"]);
    await chrome.click(".live-open-chat");
    await chrome.until('document.querySelector(".live-chat textarea")?.checkVisibility()', "エラーを表示中にチャットを開けない");
    await chrome.click("[data-canvas-item]");
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-selected")')).toBe(false);
    writeFileSync(file, before);
    await chrome.until('!document.querySelector(".live-repair")', "復旧しない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-preview-alert").textContent')).toBe("");
    writeFileSync(file, "{");
    await chrome.until('!!document.querySelector(".live-repair")', "再度のエラーが出ない");
    expect(await alertTexts(chrome)).toEqual(["プレビューエラー・選択なし"]);
    writeFileSync(file, before);
    await chrome.until('!document.querySelector(".live-repair")', "再度のエラーから復旧しない");
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-chip, .live-selected")')).toBe(false);
    await chrome.click("textarea");
    await chrome.send("Input.insertText", { text: "調べて" });
    await chrome.key("Enter");
    await chrome.until('document.querySelector(".live-permission pre")?.textContent.includes("発表日")', "検索語が出ない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-permission code").textContent')).toBe("mcp__資料__検索");
    const create = await chrome.evaluate<string>('fetch("/").then(r=>r.text()).then(text=>JSON.parse(new DOMParser().parseFromString(text,"text/html").querySelector("#kumu-boot").textContent).pick.candidates.find(c=>c.create && c.kind==="canvas").id)');
    expect((await fetch(srv.url + "pick", { method: "POST", body: new URLSearchParams({ id: create }) })).status).toBe(200);
    expect(existsSync(join(dir, "canvas-2.json"))).toBe(true);
    await chrome.click(".live-permission .kumu-btn-primary");
    await chrome.until('document.querySelector(".live-permission pre")?.textContent.includes("発表者")', "次の確認が出ない");
    await chrome.click(".live-permission button:first-child");
    await chrome.until('document.querySelector(".live-permission code")?.textContent === "Bash"', "コマンドを許可できない");
    await chrome.click(".live-permission .kumu-btn-primary");
    await chrome.until('document.querySelector(".live-permission code")?.textContent === "Write"', "書き込みを拒否できない");
    await chrome.click(".live-permission button:first-child");
    await chrome.until('!document.querySelector(".live-permission") && document.querySelector("[role=log]").textContent.includes("調査完了")', "回答が返らない");
    expect(readFileSync(file, "utf8")).toBe(before);
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("チャットは行数に合わせて伸び、貼り付けた画像を外せる。失敗時は下書きに戻し、成功後は再送しない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-paste-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.send("Emulation.setDeviceMetricsOverride", { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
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
      if(String(args[0]).endsWith('/api/canvas/canvas.json/chat'))await new Promise(resolve=>window.releaseChat=resolve);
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
    await chrome.until('!!document.querySelector(".live-permission")', "確認がない");
    await chrome.click(".live-permission button");
    await chrome.until('document.querySelector(".live-chat [role=alert]")?.textContent.includes("テストの認証エラー")', "エラーが出ない");
    expect(await chrome.evaluate<string>('document.querySelector("textarea").value')).toBe("失敗");
    expect(await chrome.evaluate<number>('document.querySelectorAll(".kumu-prompt-row img").length')).toBe(1);
    await chrome.evaluate('document.querySelector(".live-work summary").scrollIntoView({ block: "nearest" })');
    await chrome.click(".live-work summary");
    const activity = await chrome.evaluate<string>('document.querySelector(".live-steps").innerText');
    expect(activity).toContain("ファイルの編集");
    expect(activity).not.toContain("ファイルの編集 · 結果不明");
    expect(activity).toContain("ファイルの書き込み · 結果不明");
    await send("画像を参考に変更");
    await chrome.until('document.querySelector("[role=log]").textContent.includes("画像1") && document.querySelector("[data-canvas-item]").textContent.includes("画像を参考に変更")', "画像と指示を送れない");
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-question img") && !document.querySelector(".kumu-prompt-row img")')).toBe(true);
    await send("質問");
    await chrome.until('document.querySelector("[role=log]").textContent.endsWith("回答 [] 1")', "画像を含めずに会話を続けられない");
    expect(await chrome.evaluate<number>('document.querySelectorAll("div.live-work").length')).toBe(2);
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-work summary, .live-tool")')).toBe(false);
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 45_000);

test.skipIf(!existsSync(CHROME))("保存した思考量が使えなくてもモデルを保って自動に戻せる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-effort-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    const config = join(dir, ".kumu/config.json");
    writeFileSync(config, JSON.stringify({ display_language: "en", agent: { model: "test/sonnet", reasoning_effort: "max" } }));
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-canvas")', "作成ボタンが出ない");
    await chrome.click(".pick-canvas");
    await chrome.until('document.querySelector(".live-model-toggle")?.textContent === "SonnetMax"', "保存した値が出ない");
    await chrome.click(".live-model-toggle");
    await chrome.click(".live-model-menu [role=alert] button");
    await chrome.until('document.querySelector(".live-effort input")?.getAttribute("aria-valuetext") === "Auto"', "自動に戻せない");
    await chrome.click(".live-home");
    await chrome.until('location.pathname === "/"', "設定の保存後に戻れない");
    expect(JSON.parse(readFileSync(config, "utf8"))).toEqual({ display_language: "en", agent: { model: "test/sonnet" } });
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

async function openSettings(chrome: Awaited<ReturnType<typeof openChrome>>) {
  await chrome.until('!document.querySelector(".live-settings") && !document.querySelector(".live-settings-button").disabled', "設定の保存が終わらない");
  await chrome.click(".live-settings-button");
  await chrome.until('!!document.querySelector("dialog[open] select")', "設定が開かない");
  expect(await chrome.evaluate('document.querySelector("dialog select").value === document.documentElement.lang')).toBe(true);
}

async function changeLanguage(chrome: Awaited<ReturnType<typeof openChrome>>, language: "en" | "ja") {
  await openSettings(chrome);
  await chrome.evaluate(`document.querySelector("dialog select").value = "${language}"`);
  await chrome.click("dialog button[type=submit]");
}

test.skipIf(!existsSync(CHROME))("文書の言語切り替えはページ・倍率・本文を保つ", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-language-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    writeFileSync(join(dir, "doc.json"), JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["body.md"] }));
    writeFileSync(join(dir, "body.md"), "本文。\n\n\\newpage\n\n続き。");
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-list .pick-docs")', "文書が出ない");
    const docsIcon = await chrome.evaluate<string>('document.querySelector(".pick-list .pick-docs .pick-icon path").getAttribute("d")');
    await chrome.click(".pick-list .pick-docs");
    await chrome.until('!!document.querySelector(".kumu-docs main svg")', "プレビューが出ない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-home .docs-mark path").getAttribute("d")')).toBe(docsIcon);
    await chrome.click('button[aria-label="拡大"]');
    await chrome.click('button[aria-label="次のページ"]');
    await chrome.until('location.hash === "#p2"', "次のページが出ない");
    const position = '[location.hash, document.querySelector(".kumu-docs-tools select").value, document.querySelector("main").scrollTop]';
    const before = await chrome.evaluate(position);
    await changeLanguage(chrome, "en");
    await chrome.until(`!!document.querySelector('button[aria-label="Zoom in"]')`, "表示が切り替わらない");
    expect(await chrome.evaluate(position)).toEqual(before);
    expect(await chrome.evaluate('document.querySelector("nav button:last-child").textContent')).toBe("Page 2");
    expect(await chrome.evaluate('document.querySelector("main").textContent')).toContain("続き。");
    expect(JSON.parse(readFileSync(join(dir, ".kumu/config.json"), "utf8")).display_language).toBe("en");
    await openSettings(chrome);
    await chrome.click('textarea[name="name"]');
    await chrome.send("Input.insertText", { text: "Aki" });
    await chrome.click('textarea[name="role"]');
    await chrome.send("Input.insertText", { text: "Engineer" });
    await chrome.click('textarea[name="company"]');
    await chrome.send("Input.insertText", { text: "Acme" });
    const notice = "© 2026 Acme All rights reserved.";
    await chrome.until(`document.querySelector("#copyright").placeholder === "${notice}"`, "会社名に追従しない");
    expect(await chrome.evaluate('document.querySelector("#copyright").value')).toBe("");
    await chrome.click("dialog button[type=submit]");
    await chrome.until(`document.querySelector("main").textContent.includes("${notice}")`, "会社名から著作権表示を生成できない");
    expect(JSON.parse(readFileSync(join(dir, ".kumu/config.json"), "utf8"))).toEqual({ author: { name: "Aki", role: "Engineer", company: "Acme" }, display_language: "en" });
    await openSettings(chrome);
    expect(await chrome.evaluate('document.querySelector("#copyright").placeholder')).toBe(notice);
    await chrome.click("#copyright");
    await chrome.send("Input.insertText", { text: "© Example" });
    await chrome.click("dialog button[type=submit]");
    await chrome.until('document.querySelector("main").textContent.includes("© Example")', "コピーライトが反映されない");
    const path = join(dir, ".kumu/config.json"), copyright = "© Acme\nConfidential";
    writeFileSync(path, JSON.stringify({ copyright, author: { company: "Acme\nJapan" }, display_language: "en" }));
    await changeLanguage(chrome, "ja");
    await chrome.until('document.documentElement.lang === "ja"', "言語を変更できない");
    expect(JSON.parse(readFileSync(path, "utf8")).copyright).toBe(copyright);
    await openSettings(chrome);
    for (const name of ["company", "copyright"]) {
      await chrome.evaluate(`{ const field = document.querySelector("textarea[name=${name}]"); field.focus(); field.setSelectionRange(field.value.length, field.value.length); }`);
      await chrome.send("Input.insertText", { text: "!" });
    }
    await chrome.click("dialog button[type=submit]");
    await chrome.until('!document.querySelector(".live-settings")', "改行を含む設定を保存できない");
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ copyright: copyright + "!", author: { company: "Acme\nJapan!" } });
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("空のフォルダで Canvas を作り、選択して Claude に送ると同じ画面で更新される", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chat-ui-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, ".profile"));
  try {
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-actions .pick-canvas")', "作成ボタンが出ない");
    expect(await chrome.evaluate<boolean>('!document.querySelector(".pick-list") && document.querySelector(".pick-empty").textContent.includes("原稿")')).toBe(true);
    expect(await chrome.evaluate<string[]>('[...document.querySelectorAll(".pick-actions button")].map(b => b.textContent)')).toEqual(["スライド", "Canvas", "文書"]);
    expect(await chrome.evaluate<boolean>('new Set([...document.querySelectorAll(".pick-actions button")].map(b => [b.offsetWidth, b.offsetHeight].join())).size === 1')).toBe(true);
    mkdirSync(join(dir, "profile"));
    await chrome.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
    await openSettings(chrome);
    expect(await chrome.evaluate('document.querySelector("#copyright").placeholder')).toBe("© 2026 Example, Inc. All rights reserved.");
    expect(await chrome.evaluate('document.querySelector("#copyright-help").checkVisibility()')).toBe(false);
    await chrome.click('[aria-controls="copyright-help"]');
    expect(await chrome.evaluate('document.querySelector("#copyright-help").checkVisibility()')).toBe(true);
    await chrome.evaluate(`document.querySelector("dialog select").value = "en";
    const request = window.fetch;
    window.fetch = (...args) => new Promise(resolve => window.saveLanguage = () => resolve(request(...args)))`);
    await chrome.click("dialog button[type=submit]");
    await chrome.until('!!window.saveLanguage && document.querySelector(".pick-canvas").disabled', "言語の保存中に原稿を作成できてしまう");
    await chrome.evaluate("window.fetch = request; window.saveLanguage()");
    await chrome.until('document.documentElement.lang === "en" && !document.querySelector(".pick-canvas").disabled', "保存後に作成を再開できない");
    await changeLanguage(chrome, "ja");
    await chrome.until('document.documentElement.lang === "ja" && !document.querySelector(".pick-canvas").disabled', "日本語に戻せない");
    await chrome.send("Emulation.clearDeviceMetricsOverride");
    const canvasIcon = await chrome.evaluate<string>('document.querySelector(".pick-actions .pick-canvas .pick-icon path").getAttribute("d")');
    await chrome.click(".pick-actions .pick-canvas");
    await chrome.until('!!document.querySelector("[data-canvas-item]")', "Canvas が開かない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-home .canvas-mark path").getAttribute("d")')).toBe(canvasIcon);
    expect(await chrome.evaluate<string>("location.pathname")).toBe("/canvas/canvas.json");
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
      if(String(args[0]).endsWith('/api/canvas/canvas.json/chat'))await new Promise(resolve=>window.releaseChat=resolve);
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
    await chrome.until('document.querySelector("textarea").value === "質問"', "下書きを入力できない");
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
    expect(await chrome.evaluate('document.querySelector(".kumu-canvas-title").getBoundingClientRect().right <= document.querySelector(".live-settings-button").getBoundingClientRect().left')).toBe(true);
    expect(await chrome.evaluate<boolean>('document.querySelector(".live-home .canvas-mark").checkVisibility()')).toBe(true);
    await chrome.send("Emulation.clearDeviceMetricsOverride");
    // 表示幅の復元が終わると、画面下端に固定したボタンのクリック位置も変わる。
    await chrome.until('innerWidth > 640', "画面幅が戻らない");
    await chrome.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    await chrome.click(".live-open-chat");
    await chrome.until('document.querySelector("textarea").value === "質問" && !!document.querySelector(".live-chat").offsetHeight', "下書きが戻らない");
    await openSettings(chrome);
    await chrome.evaluate('document.querySelector("#copyright").value = "未保存"');
    await chrome.click("#settings-title");
    expect(await chrome.evaluate('!!document.querySelector("dialog[open]")')).toBe(true);
    for (const type of ["mousePressed", "mouseReleased"])
      await chrome.send("Input.dispatchMouseEvent", { type, x: 5, y: 5, button: "left", clickCount: 1 });
    await chrome.until('!document.querySelector("dialog")', "設定を閉じられない");
    expect(JSON.parse(readFileSync(join(dir, ".kumu/config.json"), "utf8"))).toEqual({ display_language: "ja", agent: { model: "test/sonnet", reasoning_effort: "medium" } });
    await chrome.click("textarea");
    await chrome.key("Enter");
    await chrome.until('document.querySelector("[role=log]").textContent.includes(\'回答 ["root"] 1\')', "会話を続けられない");
    expect(JSON.parse(readFileSync(join(dir, "canvas.json"), "utf8")).nodes[0].title).toBe("変更後");
    // 別タブが原稿を開いても、このタブの原稿は変わらない。
    const id = JSON.stringify(["canvas", "canvas-2.json", {}]);
    expect((await fetch(srv.url + "pick", { method: "POST", body: new URLSearchParams({ id, language: "en" }) })).ok).toBe(true);
    expect(await chrome.evaluate<string>("location.pathname")).toBe("/canvas/canvas.json");
    await chrome.open(srv.url + "canvas/canvas-2.json");
    await chrome.until('document.querySelector("[data-canvas-item]")?.textContent.includes("First idea") && document.querySelector(".live-model-toggle")?.textContent === "Sonnet中"', "原稿を切り替えるとモデル・思考量が戻る");
    await chrome.click(".live-model-toggle");
    await chrome.evaluate(`window.originalFetch = window.fetch; window.fetch = async (...args) => {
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
    await chrome.click('[aria-label="チャットを折りたたむ"]');
    await chrome.evaluate('history.replaceState(null, "", "?dir=profile")');
    await chrome.click(".live-home");
    await chrome.evaluate("window.releaseSave()");
    await chrome.until('location.pathname === "/" && !location.search', "設定の保存後に以前のフォルダに戻ってしまった");
    await chrome.until('!!document.querySelector(".pick-list .pick-canvas")', "選択画面に戻れない");
    expect(JSON.parse(readFileSync(join(dir, ".kumu/config.json"), "utf8")).agent.reasoning_effort).toBeUndefined();
    expect(await chrome.evaluate<string[]>('[...document.querySelectorAll(".pick-list .pick-file")].map(f => f.textContent)')).toEqual(["canvas-2.json", "canvas.json"]);
    await chrome.evaluate('document.querySelector(".pick-names summary").focus()');
    await chrome.key("Enter");
    expect(await chrome.evaluate<string[]>('[...document.querySelectorAll(".pick-names .pick-file")].filter(f => f.checkVisibility()).map(f => f.textContent)')).toEqual(["slides.html", "canvas-3.json", "doc.json\nbody.md"]);
    await changeLanguage(chrome, "en");
    await chrome.until('document.documentElement.lang === "en" && !document.querySelector(".pick-slides").disabled', "英語に切り替わらない");
    const slidesIcon = await chrome.evaluate<string>('document.querySelector(".pick-actions .pick-slides .pick-icon path").getAttribute("d")');
    await chrome.click(".pick-actions .pick-slides");
    await chrome.until('location.pathname === "/slides/slides.html" && !!document.querySelector(".live-stage")', "Canvas の後にスライドを作れない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-home .slides-mark path").getAttribute("d")')).toBe(slidesIcon);
    expect(await chrome.evaluate<boolean>('document.querySelector(".live-home .slides-mark").checkVisibility()')).toBe(true);
    await chrome.click(".live-chat-toggle");
    await chrome.until('document.querySelector(".live-model-toggle")?.textContent === "Sonnet"', "別の形式で言語・モデル・思考量を復元できない");
    expect(await chrome.evaluate<string>('document.querySelector(".live-show-start span").textContent')).toBe("Slideshow");
    expect((await firstSession(srv.url + "canvas/canvas.json")).kind).toBe("canvas");
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 45_000);

test.skipIf(!existsSync(CHROME))("新規文書のチャットで本文を編集し、保存や開閉をまたいで会話を続ける", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-chat-ui-")), srv = await start(dir, []);
  const chrome = await openChrome(join(dir, ".profile"));
  try {
    const resize = (width: number) => chrome.send("Emulation.setDeviceMetricsOverride", { width, height: 680, deviceScaleFactor: 1, mobile: false });
    await resize(1280);
    await chrome.open(srv.url);
    await chrome.click('.pick-actions button[aria-label="文書を作成"]');
    await chrome.until('document.querySelector("main")?.textContent.includes("新しい文書")', "新規文書を開けない");
    const toggle = '.kumu-docs-status button[aria-label="チャット"]';
    await chrome.click(toggle);
    await chrome.until('document.activeElement.matches(".live-chat textarea")', "指示欄に移動できない");
    await chrome.send("Input.insertText", { text: "編集した見出し" });
    await chrome.key("Enter");
    await chrome.until('document.querySelector("main").textContent.includes("編集した見出し")', "本文が更新されない");
    const log = 'document.querySelector(".live-conversation").textContent';
    await chrome.until(log + '.includes("body.md:1")', "回答が出ない");
    expect(readFileSync(join(dir, "body.md"), "utf8")).toContain("編集した見出し");
    expect(await chrome.evaluate('!document.querySelector("nav").hidden')).toBe(true);
    await resize(320);
    await chrome.until('document.querySelector("nav").hidden && document.activeElement.matches(".live-chat textarea")', "画面を狭めてもチャットの裏に目次が残る");
    await chrome.key("Escape");
    expect(await chrome.evaluate('document.querySelector(".live-chat").hidden && document.activeElement.matches(".live-chat-toggle")')).toBe(true);
    await chrome.click(toggle);
    expect(await chrome.evaluate('document.querySelector(".kumu-prompt-send").getBoundingClientRect().right <= innerWidth')).toBe(true);
    expect(await chrome.evaluate('document.querySelector("nav").hidden')).toBe(true);
    await chrome.click('button[aria-controls$="-outline"]');
    expect(await chrome.evaluate('document.querySelector(".live-chat").hidden && !document.querySelector("nav").hidden')).toBe(true);
    await chrome.click(toggle);
    await chrome.send("Input.insertText", { text: "質問" });
    await chrome.key("Enter");
    await chrome.until(log + '.includes("回答") && ' + log + '.endsWith(" 1")', "会話を再開できない");
    expect(await chrome.evaluate(log)).toContain("編集した見出し");
    await resize(1280);
    await chrome.click('button[aria-controls$="-outline"]');
    await chrome.evaluate('document.querySelector("nav button").focus()');
    await resize(320);
    await chrome.until('document.querySelector(".live-chat").hidden && document.activeElement.matches("nav button")', "目次のフォーカスがチャットの裏に隠れる");
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("新規スライドは HTML の見出しを指定して編集し、保存後は選択を解除する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-slides-chat-ui-")), srv = await start(dir, ["--claude"]);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(srv.url);
    await chrome.until('!!document.querySelector(".pick-slides")', "作成ボタンが出ない");
    await chrome.click(".pick-slides");
    const title = 'document.querySelector(".live-stage .kumu-html-page")?.shadowRoot.querySelector("h1")';
    await chrome.until(title + '?.textContent === "新しいプレゼンテーション"', "表紙を開けない");
    await chrome.evaluate(title + ".click()");
    await chrome.until('document.querySelector(".live-chip")?.textContent.includes("#title")', "見出しが選択されない");
    await chrome.send("Input.insertText", { text: "新しい表紙" });
    await chrome.click(".kumu-prompt-send");
    await chrome.until(title + '?.textContent === "新しい表紙" && !document.querySelector(".live-chip")', "編集結果と選択の解除が反映されない");
    expect(existsSync(join(dir, "deck.json"))).toBeFalse();
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test.skipIf(!existsSync(CHROME))("JSON スライドでは要素を選ばずチャットでき、更新後も会話が残る", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-json-chat-ui-"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "新しいプレゼンテーション", pages: ["cover.json"] }));
  writeFileSync(join(dir, "cover.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "cover", title: "表紙" }));
  const srv = await start(dir, ["deck.json", "--claude"]);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(srv.url);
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
    await chrome.until('document.querySelector("[role=log]").textContent.includes("回答")', "会話が残らない");
    expect(await chrome.evaluate<string>('document.querySelector("[role=log]").textContent')).toContain("test/light");
    await chrome.click(button);
    await chrome.until('!!document.querySelector(".live-chat[hidden]")', "チャットを閉じられない");
    await chrome.click(button);
    expect(await chrome.evaluate<string>('document.querySelector(".live-chat").innerText')).toContain("回答");
    await chrome.click(button);
    await chrome.click(".live-stage svg tspan");
    await chrome.until('!!document.querySelector(".live-side .live-card") && !!document.querySelector(".live-chat[hidden]")', "要素の情報に切り替わらない");
    await chrome.evaluate('document.querySelector(".live-actions .live-row button").click()');
    await chrome.until('!!document.querySelector(".live-json")', "詳細を開けない");
    await chrome.click(".live-crumbs button");
    await chrome.until('document.querySelector(".live-json")?.textContent.includes("title")', "ページに切り替えると詳細が閉じる");
    expect(await chrome.evaluate<boolean>(`(() => {
      const side = document.querySelector(".live-side"), close = side.querySelector(".live-panel-head button");
      const top = close.getBoundingClientRect().top;
      side.style.height = "240px";
      side.querySelector(".live-actions .live-row button").focus({ preventScroll: true });
      const body = side.querySelector(".live-panel-body");
      body.scrollTop = body.scrollHeight;
      return body.scrollTop > 0 && close.getBoundingClientRect().top === top;
    })()`)).toBe(true);
    await chrome.key("Tab", 8);
    await chrome.key("Tab", 8);
    expect(await chrome.evaluate<boolean>('document.activeElement.matches(".live-chat-edit")')).toBe(true);
    expect(await chrome.evaluate<boolean>(`document.activeElement.getBoundingClientRect().top >= document.querySelector(".live-panel-head").getBoundingClientRect().bottom`)).toBe(true);
    await chrome.evaluate('document.querySelector(".live-side").style.height = ""');
    await chrome.click(".live-chat-edit");
    await chrome.until('!document.querySelector(".live-side") && !!document.querySelector(".live-chat .live-chip") && document.activeElement.matches(".live-chat textarea")', "選択を保ったままチャットに戻れない");
    expect(await chrome.evaluate<boolean>(`(() => {
      const chat = document.querySelector(".live-chat"), body = chat.querySelector(".live-panel-body");
      const close = chat.querySelector(".live-chat-heading button"), top = close.getBoundingClientRect().top;
      chat.style.height = "160px";
      body.scrollTop = body.scrollHeight;
      const fixed = body.scrollTop > 0 && close.getBoundingClientRect().top === top;
      chat.style.height = "";
      return fixed;
    })()`)).toBe(true);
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

    const deck = join(dir, "deck.json");
    writeFileSync(deck + ".bak", readFileSync(deck));
    writeFileSync(deck, "{");
    await chrome.until('document.querySelector(".live-repair summary")?.textContent.includes("選択なし") && !document.querySelector(".live-chip")', "壊れた原稿の選択が残っている");
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-chat-heading small")')).toBe(false);
    await chrome.click(".live-stage svg tspan");
    expect(await chrome.evaluate<boolean>('!!document.querySelector("main .kumu-highlight")')).toBe(false);
    expect(await chrome.evaluate('!!document.querySelector(".live-title + .live-settings-button")')).toBe(true);
    await openSettings(chrome);
    await chrome.evaluate('document.querySelector("#copyright").value = "未保存"');
    await chrome.key("Escape");
    await chrome.until('!document.querySelector("dialog")', "設定を閉じられない");
    await chrome.click(".live-model-toggle");
    await chrome.click(".live-model-name");
    await chrome.evaluate(`window.originalFetch = window.fetch; window.fetch = async () => new Response('{"error":"test"}', {status: 400})`);
    await chrome.click(".live-model-list button:first-child");
    await chrome.key("Escape");
    await chrome.until('document.querySelector("div.live-build-error")?.checkVisibility()', "設定エラーまで隠れている");
    expect(await alertTexts(chrome)).toEqual(["プレビューエラー・選択なし", expect.stringContaining("設定を保存できません")]);
    await chrome.evaluate('window.fetch = window.originalFetch');
    await chrome.click(".live-chat textarea");
    await chrome.send("Input.insertText", { text: "修復" });
    await chrome.click(".kumu-prompt-send");
    await chrome.until('!document.querySelector(".live-repair") && document.querySelector("[role=log]").textContent.includes("修復完了")', "チャットで修復できない");
    expect(await chrome.evaluate<string>('[...document.querySelectorAll(".live-question")].at(-1).querySelector("small").textContent')).toMatch(/選択なし|No selection/);
    expect(await chrome.evaluate<boolean>('!!document.querySelector(".live-chip, main .kumu-highlight")')).toBe(false);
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
    await chrome.until('!document.querySelector(".live-chat textarea").readOnly', "前の返答が終わらない");
    const heading = () => chrome.evaluate<string>('document.querySelector(".live-chat-heading").innerText');
    expect(await heading()).toBe("チャット");
    const deck = join(dir, "deck.json"), saved = readFileSync(deck);
    writeFileSync(deck, "{");
    await chrome.until('!!document.querySelector(".live-repair")', "一覧に修復欄が出ない");
    expect(await heading()).toBe("チャット");
    await chrome.click(".live-chat-heading button");
    await chrome.until('!!document.querySelector(".live-chat[hidden]")', "修復中にチャットを閉じられない");
    await chrome.click(".live-chat-toggle");
    writeFileSync(deck, saved);
    await chrome.until('!document.querySelector(".live-repair")', "一覧が復旧しない");
    expect(await heading()).toBe("チャット");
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
    const preview = srv.url + "canvas/" + new URL(folder).searchParams.get("dir")!.split("/").map(encodeURIComponent).join("/") + "/canvas.json";
    expect(await chrome.evaluate<string>("location.href")).toBe(preview);
    expect(await chrome.evaluate<string>('document.querySelector(".live-home").href')).toBe(folder);
    await chrome.open(preview + "?dir=profile");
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
  writeFileSync(join(dir, "slides.html"), "既存");
  writeFileSync(join(dir, "canvas.json"), "{}");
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
    expect(await chrome.evaluate<string[]>('[...document.querySelectorAll(".pick-names .pick-file")].filter(f => f.checkVisibility()).map(f => f.textContent)')).toEqual(["slides-2.html", "canvas-2.json", "doc.json\nbody.md"]);
    expect(existsSync(join(dir, "slides-2.html"))).toBe(false);
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);
