import { spawn } from "node:child_process";
import { claudeConfigDir } from "./relay.ts";
import { once } from "node:events";
import { json } from "node:stream/consumers";
import { cliArgs } from "../cli-args.ts";
import type { LiveClient } from "./sessions.ts";
import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { isDict } from "@kumu/elements/spec/schema";
import { z } from "zod";

export type HistoryEntry = { role: "assistant" | "user"; text: string; tools: string[]; requestId?: string };
export type Conversation = { claudeSessionId: string; entries: HistoryEntry[] };

function blocks(message: unknown) {
  const content = isDict(message) ? message.content : undefined;
  return typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content.filter(isDict) : [];
}

function parsed(text: string) {
  try { const value: unknown = JSON.parse(text); return isDict(value) ? value : undefined; }
  catch { return undefined; }
}

// 同じ原稿や分岐した会話を区別するため、呼び出しと返された Live の ID を両方確認する。
function opened(messages: SessionMessage[], toolId: string, liveId: string) {
  let called = false;
  for (const m of messages) {
    for (const b of blocks(m.message)) {
      if (m.type === "assistant" && b.type === "tool_use" && b.id === toolId && typeof b.name === "string" && b.name.endsWith("__live_open")) called = true;
      if (called && m.type === "user" && b.type === "tool_result" && b.tool_use_id === toolId && !b.is_error &&
        blocks(b).some(r => r.type === "text" && typeof r.text === "string" && parsed(r.text)?.sessionId === liveId)) return true;
    }
  }
  return false;
}

function conversationEntries(messages: SessionMessage[]): HistoryEntry[] {
  const entries: HistoryEntry[] = [];
  for (const { type, message } of messages) {
    if (type !== "user" && type !== "assistant") continue;
    const content = blocks(message);
    const tools = type === "assistant" ? content.flatMap(b => b.type === "tool_use" && typeof b.name === "string" ? [b.name] : []) : [];
    const text = content.flatMap(b => b.type === "text" && typeof b.text === "string" ? [b.text] : []).join("\n");
    const channel = type === "user" && /^<channel [^>]*>\s*([\s\S]*)<\/channel>$/.exec(text.trim());
    if (channel) {
      const data = parsed(channel[1]!);
      if (typeof data?.prompt === "string" && typeof data.requestId === "string")
        entries.push({ role: type, text: data.prompt, tools, requestId: data.requestId });
    } else if (text.trim() || tools.length) entries.push({ role: type, text, tools });
  }
  return entries;
}

type Lookup = { dir: string; sessionId?: string; verified?: string; toolId: string; liveId: string };

export async function readConversation({ dir, sessionId, verified, toolId, liveId }: Lookup): Promise<Conversation | null> {
  const { listSessions, getSessionMessages } = await import("@anthropic-ai/claude-agent-sdk");
  const read = async (id: string) => (await getSessionMessages(id, { dir })).filter(m => m.session_id === id);
  if (verified) return { claudeSessionId: verified, entries: conversationEntries(await read(verified)) };
  // Claude Code がツールの結果を書き込む前なら次の画面更新で照合し直す。
  const candidates = sessionId ? [sessionId] : (await listSessions({ dir, includeWorktrees: false })).map(s => s.sessionId);
  let match: Conversation | undefined;
  for (const id of candidates) {
    const messages = await read(id);
    if (!opened(messages, toolId, liveId)) continue;
    if (match) return null;
    match = { claudeSessionId: id, entries: conversationEntries(messages) };
  }
  return match ?? null;
}

export function claudeHistory(client: LiveClient, toolId: unknown, liveId: string) {
  if (typeof toolId !== "string" || !toolId || !client.claudeConfigDir) return;
  const profile = client.claudeConfigDir;
  const local = claudeConfigDir();
  const lookup: Lookup = { dir: client.cwd, sessionId: z.uuid().safeParse(client.claudeSessionId).data, toolId, liveId };
  return async (): Promise<Conversation | null> => {
    let match: Conversation | null;
    if (profile === local) match = await readConversation(lookup);
    else {
      // SDK はプロセスの環境から設定先を読む。共有ホストの他の接続に影響させない。
      const child = spawn(process.execPath, [...cliArgs(), "--live-history"], {
        env: { ...process.env, CLAUDE_CONFIG_DIR: profile, KUMU_HISTORY_REQUEST: JSON.stringify(lookup) },
        stdio: ["ignore", "pipe", "ignore"], timeout: 10_000,
      });
      const [[code], conversation] = await Promise.all([once(child, "close"), json(child.stdout)]);
      if (code !== 0) throw new Error("Could not read Claude Code history.");
      match = conversation as Conversation | null;
    }
    if (match) lookup.verified = match.claudeSessionId;
    return match;
  };
}
