import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

type ToolStep = { tool: string; status: "pending" | "done" | "failed" | "denied" };
export type ChatStep = ToolStep | { text: string };

export function chatProgress(notify: () => void) {
  type ToolEntry = { uuid?: string; id: string; tool: string };
  const entries: (ToolEntry | { uuid: string; text: string })[] = [];
  const tools = new Map<string, ToolEntry>();
  const results = new Map<string, { uuid?: string; failed: boolean }>();
  const denied = new Set<string>();

  function start(id: string, tool: string, uuid?: string) {
    const existing = tools.get(id);
    if (existing) {
      // 先に届いた tool_progress にも、撤回を受けるため本体の UUID を紐づける。
      existing.uuid ??= uuid;
      return;
    }
    const entry = { uuid, id, tool };
    tools.set(id, entry);
    entries.push(entry);
  }

  function receive(message: SDKMessage) {
    const before = entries.length;
    const retract = message.type === "assistant" ? message.supersedes
      : message.type === "system" && message.subtype === "model_refusal_fallback" ? message.retracted_message_uuids : undefined;
    if (retract?.length) {
      // ツール ID は残し、遅れて届く進捗で撤回済みの行を復活させない。
      for (let i = entries.length - 1; i >= 0; i--) {
        const { uuid } = entries[i]!;
        if (uuid && retract.includes(uuid)) entries.splice(i, 1);
      }
      for (const [id, result] of results) if (result.uuid && retract.includes(result.uuid)) results.delete(id);
    }
    let updated = !!retract?.length;
    if (message.type === "assistant") {
      for (const block of message.message.content) {
        if (block.type === "tool_use") start(block.id, block.name, message.uuid);
        if (block.type === "text" && !message.parent_tool_use_id && !message.error && block.text.trim())
          entries.push({ uuid: message.uuid, text: block.text });
      }
    } else if (message.type === "tool_progress") {
      start(message.tool_use_id, message.tool_name);
    } else if (message.type === "user" && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        if (block.type !== "tool_result") continue;
        results.set(block.tool_use_id, { uuid: message.uuid, failed: !!block.is_error });
        updated = true;
      }
    } else if (message.type === "system" && message.subtype === "permission_denied") {
      denied.add(message.tool_use_id);
      updated = true;
    }
    if (updated || entries.length !== before) notify();
  }

  function steps(): ChatStep[] {
    // 最後の本文は result で届く。後続のツールがある本文だけを途中報告にする。
    let end = entries.length;
    while (end && "text" in entries[end - 1]!) end--;
    return entries.slice(0, end).map(entry => {
      if ("text" in entry) return { text: entry.text };
      const { id, tool } = entry, result = results.get(id);
      if (denied.has(id)) return { tool, status: "denied" };
      return { tool, status: !result ? "pending" : result.failed ? "failed" : "done" };
    });
  }
  return { steps, receive, denied };
}
