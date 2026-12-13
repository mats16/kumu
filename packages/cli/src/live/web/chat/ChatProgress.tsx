import { useEffect, useState } from "preact/hooks";
import { Icon, SERVICE_ICON, tr } from "@kumu/ui";
import type { ChatStep } from "../../server/chat-progress.ts";

function duration(ms: number) {
  const seconds = Math.floor(ms / 1000), m = Math.floor(seconds / 60), s = seconds % 60;
  return m ? tr(`${m}m ${s}s`, `${m}分${s}秒`) : tr(`${s}s`, `${s}秒`);
}

export function Working({ start }: { start: number }) {
  const [elapsed, setElapsed] = useState(() => performance.now() - start);
  useEffect(() => {
    const timer = setInterval(() => setElapsed(performance.now() - start), 1000);
    return () => clearInterval(timer);
  }, [start]);
  return <div class="live-responding" role="status">
    {tr("Working", "作業中")}<span /><span /><span />
    <time aria-hidden="true">{duration(elapsed)}</time>
  </div>;
}

function toolInfo(tool: string): [label: string, icon: string] {
  switch (tool) {
    case "Skill": return [tr("Use skill", "スキルの使用"), "M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5Q16 3 12 6v14"];
    case "Bash": return [tr("Run command", "コマンドの実行"), "m4 5 7 7-7 7m9 0h8"];
    case "Read": return [tr("Read file", "ファイルの読み込み"), SERVICE_ICON.docs];
    case "Write": return [tr("Write file", "ファイルの書き込み"), "M3 18l1-5L15 2l4 4L8 17zM12 5l4 4M3 22h18"];
    case "Edit": case "MultiEdit": return [tr("Edit file", "ファイルの編集"), "M11 4H4v16h16v-7M9 15l1-4 9-9 3 3-9 9z"];
    case "Glob": case "Grep": return [tool === "Glob" ? tr("Find files", "ファイル検索") : tr("Search file contents", "ファイル内検索"),
      "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6"];
    case "WebSearch": case "WebFetch": return [tool === "WebSearch" ? tr("Search the web", "ウェブ検索") : tr("Fetch web page", "ウェブページの取得"),
      "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20"];
    default: return tool.startsWith("mcp__")
      ? [tool.slice(5).replaceAll("__", " / "), "M9 3v5m6-5v5M5 8h14M7 8v4a5 5 0 0 0 10 0V8m-5 9v4"]
      : [tool, "M4 5h16v14H4zM8 10l2 2-2 2m5 0h3"];
  }
}

export function ChatProgress({ steps, elapsed }: { steps: ChatStep[]; elapsed?: number }) {
  if (!steps.length && elapsed === undefined) return null;
  const rows = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    if ("text" in step) {
      rows.push(<div key={i}>{step.text}</div>);
      continue;
    }
    const { tool, status } = step;
    let count = 1;
    while (i + count < steps.length) {
      const next = steps[i + count]!;
      if (!("tool" in next) || next.tool !== tool || next.status !== status) break;
      count++;
    }
    const [label, icon] = toolInfo(tool);
    const issue = status === "failed" ? tr("Failed", "失敗")
      : status === "denied" ? tr("Denied", "拒否")
      : status === "pending" && elapsed !== undefined ? tr("Outcome unknown", "結果不明") : "";
    rows.push(<div key={i} class="live-tool" title={tool}>
      {status === "pending" && elapsed === undefined ? <span class="kumu-ring" role="img" aria-label={tr("In progress", "処理中")} />
        : <Icon size={14} d={icon} />}
      <span>{label}{count > 1 && ` × ${count}`}{issue && <span class="kumu-error-text"> · {issue}</span>}</span>
    </div>);
    i += count - 1;
  }
  const list = <div class="live-steps">{rows}</div>;
  if (elapsed === undefined) return list;
  const time = duration(elapsed);
  const label = tr(`Worked for ${time}`, `作業時間 ${time}`);
  if (!steps.length) return <div class="live-work">{label}</div>;
  return <details class="live-work">
    <summary>{label}<Icon size={14} d="M9 6l6 6-6 6" /></summary>
    {list}
  </details>;
}
