import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { connect, type Socket } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { kumuHome } from "@kumu/core/home";
import { KumuError } from "@kumu/core/errors";
import { version } from "../../package.json";
import { one, type Args } from "../args.ts";

export const claudeConfigDir = () => resolve(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"));
const statePath = () => join(kumuHome(), "state", "live.json");
type State = { port: number; token: string; url: string; version: string; pid: number };
export type Hello = { docs: boolean; argv: string[]; cwd: string; env: NodeJS.ProcessEnv; proof: string };
export const proof = (token: string, challenge: string) => createHmac("sha256", token).update(challenge).digest("hex");

// 子がロックを保持する。異常終了でも OS が解放し、古い接続情報は次回の起動時に置き換わる。
export async function startHost(port?: string) {
  process.env.KUMU_HOME = kumuHome();
  const { DatabaseSync } = await import("node:sqlite");
  const file = statePath(), lock = new DatabaseSync(file + ".lock");
  // 同時に共有ロックを取った候補が両方とも排他への昇格を諦めないようにする。
  try { lock.exec("PRAGMA busy_timeout=500; BEGIN EXCLUSIVE"); }
  catch (e) { lock.close(); if (/locked/.test(String(e))) return; throw e; }
  process.stderr.on("error", () => {}); // 起動した中継が終了してもプレビューの警告で落とさない。
  const token = randomBytes(32).toString("hex");
  const { host } = await import("./host.ts");
  const endpoint = await host(token, port);
  const tmp = file + "." + randomUUID();
  writeFileSync(tmp, JSON.stringify({ ...endpoint, token, version, pid: process.pid }), { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
  process.on("exit", () => {
    try { if (JSON.parse(readFileSync(file, "utf8")).token === token) rmSync(file); }
    catch { /* 実行中にホームが削除された場合 */ }
    finally { lock.close(); }
  });
}

// 認証が済むまで標準入力は転送しない。再利用されたポートに秘密や原稿を送らない。
export function readLine(socket: Socket): Promise<string> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const closed = () => fail(new Error("Live disconnected during startup."));
    socket.once("close", closed);
    socket.on("data", function read(chunk: Buffer) {
      chunks.push(chunk);
      size += chunk.length;
      if (size > 1024 * 1024) return socket.destroy();
      if (chunk.at(-1) !== 10) return;
      socket.off("data", read);
      socket.off("close", closed);
      done(Buffer.concat(chunks).toString().trimEnd());
    });
  });
}

async function attach(argv: string[], docs: boolean) {
  let state: State;
  try { state = JSON.parse(readFileSync(statePath(), "utf8")); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return; throw e; }
  const socket = connect(state.port, "127.0.0.1");
  socket.on("error", () => socket.destroy());
  socket.setTimeout(2000, () => socket.destroy());
  let challenge: string;
  try {
    const nonce = randomBytes(32).toString("hex");
    socket.write(nonce + "\n");
    const [salt, signature] = (await readLine(socket)).split(" ");
    if (!salt || signature !== proof(state.token, "server:" + nonce + salt)) throw Error();
    challenge = "client:" + salt;
  } catch { socket.destroy(); return; }
  if (state.version !== version) {
    socket.destroy();
    throw new KumuError(`Live is running kumu ${state.version}. Close its clients before starting kumu ${version}.`);
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("KUMU_")));
  if (argv[0] === "mcp" && argv[1] === "--claude-channel") {
    env.CLAUDE_CODE_SESSION_ID = process.env.CLAUDE_CODE_SESSION_ID;
    env.CLAUDE_CONFIG_DIR = claudeConfigDir();
  }
  socket.write(JSON.stringify({ docs, argv, cwd: process.cwd(), env, proof: proof(state.token, challenge) }) + "\n");
  if (argv[0] === "mcp" && await readLine(socket) !== "ok") throw new KumuError("Live authentication failed.");
  socket.setTimeout(0);
  return socket;
}

export async function relay(argv: string[], args: Args, docs: boolean) {
  const port = one(args, "--port") ?? "0";
  if (!Number.isInteger(+port) || +port < 0 || +port > 65535) throw new KumuError("--port must be an integer from 0 to 65535");
  let socket = await attach(argv, docs);
  if (!socket) {
    mkdirSync(join(kumuHome(), "state"), { recursive: true, mode: 0o700 });
    const entry = import.meta.url.includes("/$bunfs/") ? [] : [process.argv[1]!];
    const child = spawn(process.execPath, [...entry, "--live-host", port], { detached: true, stdio: ["ignore", "ignore", "pipe"] });
    let error = "";
    child.stderr.on("data", data => error += data);
    child.on("error", e => error = e.message);
    child.unref();
    try {
      for (let i = 0; !socket && i < 200; i++) {
        await delay(Math.min(100, 10 + i * 5));
        socket = await attach(argv, docs);
        if (!socket && (child.exitCode || child.pid === undefined)) throw new KumuError(error.trim() || "Cannot start Live.");
      }
    } finally { child.stderr.destroy(); }
  }
  if (!socket) throw new KumuError("Live did not start within 20 seconds. Check KUMU_HOME and retry.");
  if (argv[0] === "mcp") {
    socket.pipe(process.stdout);
    process.stdin.pipe(socket);
    socket.on("close", () => process.stdin.pause());
    return;
  }
  const { createInterface } = await import("node:readline");
  for await (const line of createInterface({ input: socket })) {
    const { error, url, file, next, warnings } = JSON.parse(line);
    if (warnings) {
      for (const message of warnings) console.error(`Warning: ${message}`);
      continue;
    }
    if (error) throw new KumuError(error);
    console.error(`${url} (${file ? "watching " + file : "open or create a file"})`);
    if (file) console.log(JSON.stringify({ url, next }));
    if (!args.bools.has("--no-open") && (!!file === (args.pos.length > 1))) {
      const { openInOs } = await import("./server/listen.ts");
      openInOs(url);
    }
  }
}
