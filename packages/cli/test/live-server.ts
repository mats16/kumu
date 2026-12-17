// live の試験の補助：kumu live を別のプロセスで立てる、SSE を読む、Chrome を DevTools Protocol で動かす。
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fontsCacheDir } from "@kumu/core/home";

export const ROOT = join(import.meta.dir, "../../..");
export const CHROME = process.env.KUMU_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** Chrome や利用者の表示言語に左右されないよう、試験用の設定を用意する。再起動では保存済みの選択を保つ。 */
export function japaneseHome(dir: string) {
  const home = join(dir, ".kumu"), config = join(home, "config.json");
  const shared = fontsCacheDir(), fonts = fontsCacheDir(home);
  mkdirSync(shared, { recursive: true });
  mkdirSync(dirname(fonts), { recursive: true });
  if (!existsSync(fonts)) symlinkSync(shared, fonts, process.platform === "win32" ? "junction" : "dir");
  if (!existsSync(config)) writeFileSync(config, JSON.stringify({ display_language: "ja" }));
  return home;
}

/** bun でコマンドを動かし、出した URL がそろうまで待つ。urls() は出した URL を順に返し、lines() は標準出力の JSON の行を返す */
export async function startLive(args: string[], o: { cwd?: string; binary?: string; path?: string; script?: boolean; home?: string; rootDir?: string } = {}) {
  const command = o.binary ? [o.binary, ...args] : o.script ? [process.execPath, "-e", args[0]!] : [process.execPath, join(ROOT, "packages/cli/src/cli.ts"), ...args];
  const env: NodeJS.ProcessEnv = { ...process.env, KUMU_ROOT_DIR: o.rootDir };
  if (o.home) env.KUMU_HOME = o.home;
  if (o.path) env.PATH = o.path;
  const child = Bun.spawn(command, { cwd: o.cwd ?? ROOT, env, stdout: "pipe", stderr: "pipe" });
  let stderr = "", stdout = "";
  const log = (async () => { const reader = child.stderr.getReader(); for (;;) { const { value, done } = await reader.read(); if (done) break; stderr += new TextDecoder().decode(value); } })();
  const out = (async () => { const reader = child.stdout.getReader(); for (;;) { const { value, done } = await reader.read(); if (done) break; stdout += new TextDecoder().decode(value); } })();
  // biome-ignore lint: 試験で読む行の形
  const lines = (): any[] => stdout.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
  const urls = () => [...stderr.matchAll(/http:\/\/127\.0\.0\.1:\d+\/(?:s\/[a-f0-9-]{36}\/)?(?:slides|canvas|docs)?/g)].map((m) => m[0]);
  const waitFor = async (count: number) => {
    for (let i = 0; i < 800; i++) { if (urls().length >= count) return; await Bun.sleep(10); }
    throw new Error("kumu live が URL を出さない: " + stderr);
  };
  const stop = async () => { child.kill(); await child.exited; await log; await out; };
  try { await waitFor(1); } catch (e) { await stop(); throw e; }
  /** 標準出力の JSON の行が count 行そろうまで待つ */
  const waitLines = async (count: number) => {
    for (let i = 0; i < 800; i++) { if (lines().length >= count) return lines(); await Bun.sleep(10); }
    throw new Error("kumu live が JSON の行を出さない: " + stdout + stderr);
  };
  return { url: urls()[0]!, origin: new URL(urls()[0]!).origin, urls, waitFor, waitLines, lines, stop, get stderr() { return stderr; } };
}

/** GET /api/<形式>/events を読み、名前の合うイベントの値を順に返す */
export async function liveEvents(url: string) {
  const response = await fetch(new URL(`/api${new URL(url).pathname}/events`, url), { signal: AbortSignal.timeout(20_000) });
  const reader = response.body!.getReader(), decoder = new TextDecoder();
  let buffer = "";
  return {
    close: () => reader.cancel(),
    // biome-ignore lint: 試験で読む値の形はイベントごとに違う
    async next(name: "session" | "state" | "message", until: (data: any) => boolean = () => true): Promise<any> {
      for (;;) {
        while (!buffer.includes("\n\n")) { const { value, done } = await reader.read(); if (done) throw Error("イベントが届かない"); buffer += decoder.decode(value, { stream: true }); }
        const end = buffer.indexOf("\n\n"), block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1] ?? "message", data = block.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
        if (event === name) { const value = JSON.parse(data); if (until(value)) return value; }
      }
    },
  };
}

/** 最初に届く session */
export async function firstSession(url: string) {
  const events = await liveEvents(url);
  try { return await events.next("session"); } finally { await events.close(); }
}

/** レンダラーが落ちても Chrome 本体と接続は残るので、読み込みとコマンドの両方を中断する。 */
export function chromeCommands(socket: Pick<WebSocket, "addEventListener" | "send">) {
  type Reply = { result?: { result?: { value?: unknown }; exceptionDetails?: unknown } };
  const loaded = "Page.loadEventFired";
  const pending = new Map<number | string, ReturnType<typeof Promise.withResolvers<Reply>>>();
  let seq = 0, failure: Error | undefined;
  const fail = (reason: string) => {
    failure ??= new Error(reason);
    for (const reply of pending.values()) reply.reject(failure);
  };
  socket.addEventListener("close", () => fail("Chrome との接続が閉じた"));
  socket.addEventListener("error", () => fail("Chrome との通信に失敗した"));
  socket.addEventListener("message", (event) => {
    const m = JSON.parse(String(event.data));
    if (m.method === "Inspector.targetCrashed") return fail("Chrome のレンダラーが異常終了した");
    if (m.method === "Inspector.detached") return fail("Chrome から切断された: " + m.params.reason);
    const reply = pending.get(m.id ?? m.method);
    const error = m.error?.message ?? m.result?.errorText;
    if (error) reply?.reject(new Error(error));
    else reply?.resolve(m);
  });
  const send = async (method: string, params: object = {}) => {
    if (failure) throw failure;
    const id = ++seq, reply = Promise.withResolvers<Reply>();
    pending.set(id, reply);
    const load = method === "Page.navigate" ? Promise.withResolvers<Reply>() : undefined;
    if (load) pending.set(loaded, load);
    const timer = setTimeout(() => fail("Chrome から応答がない: " + method), 20_000);
    try {
      socket.send(JSON.stringify({ id, method, params }));
      const [response] = await Promise.all([reply.promise, load?.promise]);
      return response;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
      if (load) pending.delete(loaded);
    }
  };
  return { send, open: (url: string) => send("Page.navigate", { url }) };
}

/** headless の Chrome を開き、DevTools Protocol で操作する。EventSource が接続し続けるので、dump-dom ではなくこちらで結果を読む */
export async function openChrome(profile: string) {
  const chrome = Bun.spawn([CHROME, "--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank"], { stdout: "ignore", stderr: "pipe" });
  const stderr = new Response(chrome.stderr).text();
  let socket: WebSocket | undefined;
  try {
    const portFile = join(profile, "DevToolsActivePort");
    let port: string | undefined;
    // CI の初回起動では DevTools のポートが書き出されるまで 10 秒を超えることがある。
    const deadline = performance.now() + 20_000;
    while (chrome.exitCode === null && performance.now() < deadline) {
      if (existsSync(portFile)) port = /^(\d+)\r?\n/.exec(readFileSync(portFile, "utf8"))?.[1];
      if (port) break;
      await Bun.sleep(25);
    }
    if (!port) throw Error("Chrome のポート番号を取得できない");
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
    socket = new WebSocket(pages.find((p) => p.type === "page")!.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => { socket!.onopen = () => resolve(); socket!.onerror = reject; });
  } catch (cause) {
    socket?.close();
    chrome.kill();
    await chrome.exited;
    throw new Error(`Chrome を起動できない: ${await stderr}`, { cause });
  }
  const { send, open } = chromeCommands(socket);
  const close = async () => {
    const timer = setTimeout(() => chrome.kill(), 3000);
    try {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 0, method: "Browser.close" }));
      await chrome.exited;
    } finally { clearTimeout(timer); socket.close(); }
    await stderr;
  };
  const evaluate = async <T>(expression: string): Promise<T> => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(`ページの式が失敗: ${expression}\n${JSON.stringify(r.result.exceptionDetails)}`);
    return r.result?.result?.value as T;
  };
  const until = async (expression: string, why: string) => {
    for (let i = 0; i < 300; i++) { if (await evaluate<boolean>(expression)) return; await Bun.sleep(50); }
    throw new Error(why);
  };
  try {
    await send("Inspector.enable");
    await send("Page.enable");
  } catch (error) { await close(); throw error; }
  return {
    send, evaluate, until, open, close,
    /** 要素の中央をマウスで押して離す */
    async click(selector: string) {
      const p = await evaluate<{ x: number; y: number }>(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1 });
    },
    async key(key: string, modifiers = 0) {
      const named: Record<string, number> = { Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
      const code = key in named ? { code: key, windowsVirtualKeyCode: named[key], ...(key === "Enter" ? { text: "\r" } : {}) } : { text: key };
      for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, modifiers, ...code, ...(type === "keyUp" ? { text: undefined } : {}) });
    },
  };
}
