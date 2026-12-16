import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { liveNext, pollLiveFeedback } from "../src/live-feedback.ts";
import { startLive } from "./live-server.ts";

test.each(["ja", "en"])("Live の言語が %s でも CLI の案内と受信エラーは英語で原稿の名前はそのまま", async (language) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-language-"));
  try {
    writeFileSync(join(dir, "config.json"), JSON.stringify({ display_language: language }));
    const file = join(dir, "原稿.json");
    writeFileSync(file, JSON.stringify({ apiVersion: "canvas/v1", kind: "canvas", name: "確認", nodes: [{ id: "a", type: "card", title: "確認" }] }));
    const server = await startLive(["live", file, "--no-open", "--feedback"], { home: dir });
    try {
      const [started] = await server.waitLines(1);
      expect(server.stderr).toContain(`${started.url} (watching ${file})`);
      expect(started.next).toStartWith("Keep kumu live running.");
      await expect(pollLiveFeedback(started.url, dir, "abcdef123456")).rejects.toThrow("Instruction not found");
    } finally { await server.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("live-poll の待ち切れは、同じコマンドをもう一度打つよう next で示す", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ feedback: null }) });
  try {
    const url = `http://127.0.0.1:${server.port}/slides`, dir = join(tmpdir(), "kumu-live-timeout");
    const r = await pollLiveFeedback(url, dir) as { type: string; next: string };
    expect(r.type).toBe("timeout");
    expect(r.next).toContain(`kumu live-poll ${url} --out ${dir}`);
    expect(r.next).toContain("Repeat this command");
  } finally { server.stop(true); }
});

test("next のコマンドは空白・引用符・シェルの記号を含む保存先を 1 つの引数で渡す", () => {
  const url = "http://127.0.0.1:8080/slides", dir = "/tmp/deck feedback's $name `literal`", id = "123456abcdef";
  const messages = [liveNext.start(url, dir), liveNext.feedback(url, dir, id, "image.png"), liveNext.timeout(url, dir), liveNext.ack(url, dir)];
  for (const message of messages) {
    const commands = message.match(/^kumu live-poll .+$/gm)!;
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) {
      const child = Bun.spawnSync(["sh", "-c", `kumu() { printf '%s\\n' "$@"; }; ${command}`], { stdout: "pipe", stderr: "pipe" });
      expect(child.exitCode, child.stderr.toString()).toBe(0);
      const args = child.stdout.toString().trimEnd().split("\n");
      expect(args[args.indexOf("--out") + 1]).toBe(dir);
    }
  }
});
