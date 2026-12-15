import { hc, type InferResponseType } from "hono/client";
import { useEffect, useState } from "preact/hooks";
import { IconButton, Spinner, tr } from "@kumu/ui";
import type { WorkflowApi } from "../server/workflows.ts";
import { call } from "./api.ts";

export function WorkflowButton() {
  return <IconButton label={tr("Workflows", "ワークフロー")} d="M4 4h6v5H4zM14 15h6v5h-6zM7 9v6a2 2 0 0 0 2 2h5M14 4h6v5h-6zM10 6.5h4"
    onClick={() => window.open(location.pathname + "/workflows", "_blank", "noopener")} />;
}

export function Workflows() {
  const base = location.pathname.slice(0, -"/workflows".length);
  const api = hc<WorkflowApi>("/api" + base);
  const [runs, setRuns] = useState<InferResponseType<typeof api.workflows.$get>>();
  const [selected, select] = useState("");
  const [error, setError] = useState(false);
  const title = tr("Workflows", "ワークフロー");
  document.title = title + " · kumu Live";
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      if (!document.hidden) {
        try {
          const data = await call(api.workflows.$get({}, { init: { signal: controller.signal } }));
          setRuns(data);
          setError(false);
        } catch { if (!controller.signal.aborted) setError(true); }
      }
      if (!controller.signal.aborted) timer = setTimeout(update, 2000);
    }
    void update();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
  const run = runs?.find(r => r.runId === selected) ?? runs?.[0];
  const labels = { running: tr("Running", "進行中"), paused: tr("Paused", "一時停止"), completed: tr("Completed", "完了") };
  const date = (at: string) => new Date(at).toLocaleString(document.documentElement.lang);
  return <main class="kumu-light pick workflows">
    <header><strong>kumu</strong><h1>{title}</h1></header>
    <aside>
      <h2>{tr("Runs", "実行一覧")}</h2>
      {runs?.map(r => <button class="pick-card" key={r.runId} aria-pressed={run?.runId === r.runId} onClick={() => select(r.runId)}>
        <span class="pick-body"><span class="pick-title">{r.name}</span>
          <span class="pick-meta">{labels[r.status]} · {r.step}</span><span class="pick-meta">{date(r.updatedAt)}</span>
        </span>
      </button>)}
    </aside>
    <article class="pick-content">
      {error && <p role="alert" class="pick-error">{tr("Unable to refresh. Check that Live is still open.", "更新できません。Live が起動中か確認してください。")}</p>}
      {!runs && !error && <Spinner>{tr("Loading…", "読み込み中…")}</Spinner>}
      {runs && !run && <p class="pick-empty">{tr("No saved runs in this folder or its subfolders.", "このフォルダとサブフォルダには実行履歴がありません。")}</p>}
      {run && <>
        <div class="pick-toolbar"><h1>{run.name}</h1><span class={`pick-badge ${run.status}`}>{labels[run.status]}</span></div>
        <p class="pick-meta">{run.root}</p>
        <section aria-live="polite">
          <h2>{tr("Current step", "現在の工程")}</h2>
          <b>{run.step}</b> {run.status !== "completed" && <small> · {tr("Visit", "試行")} {run.visit} / {run.maxVisits}</small>}
          {run.prompt && <p>{run.prompt}</p>}
          {run.files?.length ? <p>{tr("Required files", "必須ファイル")} · {run.files.join(", ")}</p> : null}
          {run.lint && <code>kumu lint {run.lint}</code>}
          {run.status === "paused" && <p>{tr("Visit limit reached. Allow one more visit with", "試行上限に達しました。もう一度進めるには次を実行してください。")} <code>{run.resume}</code></p>}
        </section>
        <section>
          <h2>{tr("History", "実行履歴")} · {run.history.length}</h2>
          <ol reversed>{run.history.slice().reverse().map((event, i) => <li key={run.revision - i}>
            <time class="pick-meta">{date(event.at)}</time>
            <b>{event.step}</b> · {event.result === "@resume" ? tr("Resumed", "再開") : event.result} → <b>{event.to}</b>
            {event.note && <p>{event.note}</p>}
          </li>)}</ol>
        </section>
        <footer class="pick-meta">{run.runId} · {tr("Revision", "リビジョン")} {run.revision}</footer>
      </>}
    </article>
  </main>;
}
