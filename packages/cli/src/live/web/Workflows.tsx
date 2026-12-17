import { hc, type InferResponseType } from "hono/client";
import { useEffect, useRef, useState } from "preact/hooks";
import { IconButton, Spinner, tr } from "@kumu/ui";
import type { WorkflowApi } from "../server/workflows.ts";
import { workflowLayout } from "./workflow-layout.ts";
import { call } from "./api.ts";

export function WorkflowButton() {
  return <IconButton label={tr("Workflows", "ワークフロー")} d="M4 4h6v5H4zM14 15h6v5h-6zM7 9v6a2 2 0 0 0 2 2h5M14 4h6v5h-6zM10 6.5h4"
    onClick={() => window.open(location.pathname + "/workflows", "_blank", "noopener")} />;
}

function dispatchCount(jobs: { status: string }[]) {
  return jobs.filter(job => job.status === "done").length + " / " + jobs.length;
}

function duration(start: number, end = Date.now()) {
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return (seconds >= 3600 ? Math.floor(seconds / 3600) + ":" : "") + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
}

export function Workflows() {
  const base = location.pathname.slice(0, -"/workflows".length);
  const query = { dir: new URLSearchParams(location.search).get("dir") ?? "" };
  const api = hc<WorkflowApi>("/api" + base);
  const [data, setData] = useState<InferResponseType<typeof api.workflows.$get>>();
  const runs = data?.runs;
  const [focus, setFocus] = useState<{ step: string; dispatchId?: string }>();
  const [problem, setProblem] = useState("");
  const [selected, select] = useState("");
  const [limit, setLimit] = useState(50);
  const [error, setError] = useState(false);
  const title = tr("Workflows", "ワークフロー");
  document.title = title + " · kumu Live";
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      if (!document.hidden) {
        try {
          const data = await call(api.workflows.$get({ query: { ...query, runId: selected, limit: String(limit) } }, { init: { signal: controller.signal } }));
          if (controller.signal.aborted) return;
          setData(data);
          if (!selected && data.runId) select(data.runId);
          setError(false);
        } catch { if (!controller.signal.aborted) setError(true); }
      }
      if (!controller.signal.aborted) timer = setTimeout(update, 2000);
    }
    void update();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [selected, limit]);
  const run = runs?.find(r => r.runId === (selected || data?.runId)) ?? runs?.[0];
  const journal = data?.runId === run?.runId ? data?.journal : undefined;
  const labels: Record<string, string> = {
    dispatch: tr("Delegated", "委任"), dispatch_result: tr("Result", "委任結果"),
    plan: tr("Plan", "計画"), note: tr("Note", "メモ"), cancel: tr("Cancelled", "キャンセル済み"),
    answer: tr("Answer", "回答"), retry: tr("Retry", "再試行"), release: tr("Returned to ready", "着手可能に戻しました"),
    cancelled: tr("Cancelled", "キャンセル済み"), waiting: tr("Waiting", "待機中"), ready: tr("Ready", "着手可能"),
    failed: tr("Failed", "失敗"), running: tr("Running", "進行中"), started: tr("Started", "作業中"),
    needs_input: tr("Needs input", "回答待ち"), done: tr("Done", "完了"), completed: tr("Completed", "完了") };
  const steps = Object.fromEntries((run?.graph.steps ?? []).map(s => [s.id, s]));
  const active = focus?.step ?? "";
  const layout = run && workflowLayout(run.graph.steps, run.states);
  const step = steps[active], state = run?.states[active];
  const assignment = state?.dispatches?.find(job => job.dispatchId === focus?.dispatchId);
  const timing = assignment && data?.runId === run?.runId ? data?.times?.[assignment.dispatchId] : undefined;
  const info = useRef<HTMLDivElement>(null);
  useEffect(() => { info.current?.scrollTo(0, 0); }, [active, assignment?.dispatchId]);
  const graph = useRef<HTMLDivElement>(null);
  const position = layout?.positions.get(run?.attention[0] ?? run?.ready[0]
    ?? Object.keys(steps).find(k => run!.states[k]!.status === "started") ?? journal?.entries.at(-1)?.step ?? "");
  useEffect(() => {
    const box = graph.current;
    if (box && position) box.scrollTo(position.x + position.width / 2 - box.clientWidth / 2, position.y + 30 - box.clientHeight / 2);
  }, [run?.runId]);
  async function act(action: "answer" | "retry" | "release" | "cancel") {
    if (!run || !data) return;
    if (action === "release" && !window.confirm(tr(
      "Have all agents working on this step stopped? Returning it to ready invalidates this attempt and pending assignments. It does not stop agents or file writes.",
      "この工程の全エージェントが作業を停止したことを確認しましたか？ 着手可能に戻すと、今回の試行と進行中の委任は無効になります。エージェントやファイルへの書き込みは停止しません。"))) return;
    const text = window.prompt(action === "release" ? tr("Reason and next steps", "着手可能に戻す理由と再開時の引き継ぎ")
      : action === "cancel" ? tr("Cancel this run? Files will be kept.", "実行を中止しますか？ ファイルは残ります。")
      : action === "answer" ? state?.text : tr("Reason for retry", "再試行の理由"), "");
    if (text === null) return;
    if (action !== "cancel" && !text.trim()) {
      setProblem(tr("Enter a response or reason.", "回答または理由を入力してください。"));
      return;
    }
    try {
      const updated = await call(api.workflows.$post({ query, json: { action, text, runId: run.runId, step: active, revision: run.revision } },
        { headers: { "X-Kumu-Preview": data.previewId, "X-Kumu-Language": document.documentElement.lang } }));
      setData({ ...data, runs: data.runs.map(r => r.runId === updated.runId ? updated : r) });
      setFocus(undefined);
      setProblem("");
    } catch (e) { setProblem((e as Error).message); }
  }
  const date = (at: string | number) => new Date(at).toLocaleString(document.documentElement.lang);
  const historyTime = new Intl.DateTimeFormat(document.documentElement.lang, {
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  function stepTime(key: string) {
    const s = run?.states[key];
    if (!s?.startedAt || !s.updatedAt || s.status === "ready" || s.status === "cancelled") return "";
    return duration(Date.parse(s.startedAt), s.status === "started" ? undefined : Date.parse(s.updatedAt));
  }
  function jobLabel(job: { dispatchId: string; status: string }) {
    const time = data?.runId === run?.runId ? data?.times?.[job.dispatchId] : undefined;
    return labels[job.status] + (time ? " · " + duration(time.start, time.end) : "");
  }
  function closeDetail() {
    graph.current?.querySelector<SVGGElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    setFocus(undefined);
  }
  function jump(key: string) {
    setFocus({ step: key });
    graph.current?.querySelector(`[data-step="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  const done = run?.graph.steps.filter(s => run.states[s.id]!.status === "done").length;
  const historyLabel = tr("History", "実行履歴");
  return <main class="kumu-light pick workflows">
    <header>
      <strong>kumu</strong><h1>{title}</h1>
      {error && <p role="alert" class="pick-error">{tr("Unable to refresh. Check that Live is still open.", "更新できません。Live が起動中か確認してください。")}</p>}
    </header>
    {!runs && !error && <Spinner>{tr("Loading…", "読み込み中…")}</Spinner>}
    {runs && !run && <p class="pick-empty">{tr("No saved runs in this folder or its subfolders.", "このフォルダとサブフォルダには実行履歴がありません。")}</p>}
    {run && layout && <>
      <nav class="workflow-runs" aria-label={tr("Runs", "実行一覧")}>
        <h2>{tr("Runs", "実行一覧")}</h2>
        {runs?.map(r => <button class="pick-card" key={r.runId} aria-current={run.runId === r.runId} onClick={() => {
          if (run.runId === r.runId) return;
          select(r.runId); setLimit(50); setFocus(undefined); setProblem("");
        }}>
          <span class="pick-body">
            <span class="pick-title" title={r.name}>{r.name}</span>
            <span class="pick-meta"><span class={r.status}>{labels[r.status]}</span>
              {r.attention.length > 0 && r.status === "running" && <span class="workflow-attention">{tr("Action needed", "要対応")}</span>}
              <span title={r.runId}>{r.runId.slice(-8)}</span>
            </span>
            <time class="pick-meta" dateTime={r.updatedAt}>{date(r.updatedAt)}</time>
          </span>
        </button>)}
      </nav>
      <article class="workflow-map" key={run.runId}>
        <div class="workflow-overview">
          <details><summary><h2>{run.name}</h2><span class={`pick-badge ${run.status}`}>{labels[run.status]}</span>{tr("Run details", "実行の詳細")}</summary>
            <div class="pick-meta">{run.root}</div>
            <p>{run.graph.description}</p>
            <div class="pick-meta">{run.runId} · {tr("Revision", "リビジョン")} {run.revision}</div>
          </details>
          {run.status !== "completed" && !run.cancelled && !run.active.length &&
            <button onClick={() => act("cancel")}>{tr("Cancel run", "実行を中止")}</button>}
          {problem && <p role="alert">{problem}</p>}
          {run.attention.map(key => <button class="workflow-attention" key={key} onClick={() => jump(key)}>{labels[run.states[key]!.status]} · {steps[key]!.name}</button>)}
          {run.ready.map(key => <button key={key} onClick={() => jump(key)}>{labels.ready} · {steps[key]!.name}</button>)}
        </div>
        <div class="workflow-heading">
          <h2>{tr("Dependencies", "依存関係")}</h2>
          <progress aria-label={labels.done} value={done} max={run.graph.steps.length} />
          <span>{done} / {run.graph.steps.length} {labels.done}</span>
        </div>
        <div class="workflow-graph" ref={graph}>
          <svg width={layout.width} height={layout.height} aria-label={tr("Dependency graph", "依存関係図")}>
            {[...layout.positions].map(([key, box]) => steps[key]!.depends_on.map(dep => {
              const from = layout.positions.get(dep)!;
              if (from.y === box.y) return null;
              const x = from.x + from.width / 2, y = from.y + from.height, end = box.x + box.width / 2;
              const top = box.y, bend = from.bottom + 12;
              const path = box.top - from.bottom > 24
                ? `M${x} ${y} V${bend} H3 V${box.top - 12} H${end} V${top}`
                : `M${x} ${y} V${bend - 10} C${x} ${bend + 6} ${end} ${bend - 6} ${end} ${bend + 10} V${top}`;
              return <path key={dep + ":" + key} d={path} fill="none" stroke="currentColor" opacity=".45" />;
            }))}
            {[...layout.positions].map(([key, { x, y, width, height, jobs }]) => {
              const { status, dispatches } = run.states[key]!;
              const label = [labels[status], !!dispatches?.length && tr("Delegated", "委任") + " " + dispatchCount(dispatches), stepTime(key)].filter(Boolean).join(" · ");
              return <>
                <g key={key} transform={`translate(${x} ${y})`}
                  data-step={key} role="button" tabIndex={0} aria-pressed={!assignment && active === key} class={status} aria-label={steps[key]!.name + " · " + label}
                  onClick={() => setFocus({ step: key })} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setFocus({ step: key }); } }}>
                  <title>{steps[key]!.name} · {key}</title><rect width={width} height={height} rx="9" />
                  <foreignObject x="6" y="7" width={width - 12} height="22"><div class="workflow-id">{steps[key]!.name}</div></foreignObject>
                  <text x={width / 2} y="43">{label}</text>
                </g>
                {jobs.map((box, i) => {
                  const job = dispatches![i]!, caption = jobLabel(job);
                  const open = () => setFocus({ step: key, dispatchId: job.dispatchId });
                  return <g key={job.dispatchId} class={`workflow-job ${job.status}`} role="button" tabIndex={0}
                    aria-pressed={assignment === job} aria-label={labels.dispatch + " · " + job.name + " · " + caption} onClick={open}
                    onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } }}>
                    <title>{job.name} · {caption}</title>
                    <path d={`M${x + width} ${y + height / 2} h16 V${box.y + box.height / 2} h16`} />
                    <rect {...box} rx="7" />
                    <foreignObject x={box.x + 10} y={box.y + 2} width={box.width - 20} height="22"><div class="workflow-id">{job.name}</div></foreignObject>
                    <text x={box.x + 10} y={box.y + 36}>{caption}</text>
                  </g>;
                })}
              </>;
            })}
          </svg>
        </div>
      </article>
      <aside key={run.runId + "-panel"}>
        <div class="workflow-history" hidden={!!step}>
          <h2>{historyLabel}</h2>
          <ol reversed>{journal?.entries.slice().reverse().map(event => {
            const body = event.kind === "dispatch" ? event.content.task
              : event.kind === "dispatch_result" || event.kind === "status" ? event.content.text
              : event.kind === "note" ? event.content.body : null;
            const name = event.kind === "dispatch" || event.kind === "dispatch_result" || event.kind === "plan"
              ? event.content.name : event.step && steps[event.step]?.name;
            const label = labels[event.kind === "status" ? event.content.status : event.kind === "note" ? event.action ?? "note" : event.kind];
            const heading = <>
              <time class="pick-meta" title={date(event.created_at * 1000)}>{historyTime.format(event.created_at * 1000)}</time>
              <span>{name && <b>{name} </b>}{label}{event.kind === "dispatch_result" && " · " + labels[event.content.status]}</span>
            </>;
            return <li key={event.id}>{body
              ? <details><summary>{heading}</summary><p>{body}</p></details>
              : <div>{heading}</div>}</li>;
          })}</ol>
          {journal?.page.has_more && <button onClick={() => setLimit(limit + 50)}>{tr("Show older entries", "以前の履歴を表示")}</button>}
        </div>
        {step && <div class="workflow-info" ref={info}>
          <IconButton class="workflow-close" d="M6 6l12 12M18 6L6 18" label={tr("Close details", "詳細を閉じる")} onClick={closeDetail} />
          {assignment ? <section key={assignment.dispatchId} aria-live="polite">
            <div class="workflow-heading"><h2>{assignment.name}</h2><span class={`pick-badge ${assignment.status}`}>{labels[assignment.status]}</span></div>
            {timing && <div class="pick-meta">{tr("Delegated", "委任日時")} {date(timing.start)} · {timing.end === undefined ? tr("Elapsed", "経過") : tr("Duration", "所要時間")} {duration(timing.start, timing.end)}</div>}
            <h3>{tr("Task", "依頼内容")}</h3>
            <p>{assignment.task}</p>
            {assignment.text && <><h3>{tr("Result", "報告結果")}</h3><p>{assignment.text}</p></>}
          </section> : state && <section key={active} aria-live="polite">
            <div class="workflow-heading"><h2>{step.name}</h2><span class={`pick-badge ${state.status}`}>{labels[state.status]}</span></div>
            <div class="pick-meta">{active} · {tr("Attempts", "試行回数")} {state.visits}</div>
            {stepTime(active) && <div class="pick-meta">{tr("Started", "開始")} {date(state.startedAt!)} · {state.status === "started" ? tr("Elapsed", "経過") : tr("Duration", "所要時間")} {stepTime(active)}</div>}
            {state.updatedAt && <div class="pick-meta">{tr("Last update", "最終更新")} {date(state.updatedAt)}</div>}
            {state.lastNote && <><h3>{tr("Latest working note", "直近の作業メモ")} · {date(state.lastNote.at)}</h3><p>{state.lastNote.body}</p></>}
            {state.text && <><h3>{tr("Report", "状況報告")}</h3><p>{state.text}</p></>}
            {state.status === "needs_input" && <button onClick={() => act("answer")}>{tr("Answer", "回答する")}</button>}
            {state.status === "started" && <button onClick={() => act("release")}>{tr("Return step to ready", "着手可能に戻す")}</button>}
            {state.status === "failed" && <button onClick={() => act("retry")}>{tr("Allow retry", "再試行を許可")}</button>}
            {step.goal && <><h3>{tr("Goal", "作業内容")}</h3><p>{step.goal}</p></>}
            {step.depends_on.length > 0 && <><h3>{tr("Depends on", "前提工程")}</h3><p>{step.depends_on.map(id => steps[id]!.name).join(", ")}</p></>}
          </section>}
        </div>}
      </aside>
    </>}
  </main>;
}
