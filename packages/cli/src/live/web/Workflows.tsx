import { hc, type InferResponseType } from "hono/client";
import { useEffect, useRef, useState } from "preact/hooks";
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
  const [data, setData] = useState<InferResponseType<typeof api.workflows.$get>>();
  const runs = data?.runs;
  const [focus, setFocus] = useState("");
  const [problem, setProblem] = useState("");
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
          setData(data);
          select(previous => previous || data.runs[0]?.runId || "");
          setError(false);
        } catch { if (!controller.signal.aborted) setError(true); }
      }
      if (!controller.signal.aborted) timer = setTimeout(update, 2000);
    }
    void update();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
  const run = runs?.find(r => r.runId === selected) ?? runs?.[0];
  const labels: Record<string, string> = {
    waiting: tr("Waiting", "待機中"), ready: tr("Ready", "着手可能"), skipped: tr("Skipped", "対象外"), failed: tr("Failed", "失敗"),
    running: tr("Running", "進行中"), paused: tr("Paused", "一時停止"), completed: tr("Completed", "完了") };
  const steps = run?.graph.steps ?? {};
  const positions = new Map<string, { x: number; y: number }>();
  const widths: number[] = [];
  for (const [key, step] of Object.entries(steps)) {
    const level = Math.max(0, ...(step.dependsOn ?? []).map(dep => positions.get(dep)!.y / 90 + 1));
    positions.set(key, { x: (widths[level] ?? 0) * 180, y: level * 90 });
    widths[level] = (widths[level] ?? 0) + 1;
  }
  const width = Math.max(1, ...widths) * 180;
  for (const pos of positions.values()) pos.x += (width - widths[pos.y / 90]! * 180) / 2;
  const active = positions.has(focus) ? focus : run?.ready[0] ?? Object.keys(steps).find(k =>
    ["paused", "failed", "running"].includes(run!.states[k]!.status)) ?? run?.history.at(-1)?.step ?? "";
  const step = steps[active], state = run?.states[active];
  const graph = useRef<HTMLDivElement>(null);
  const position = positions.get(active);
  useEffect(() => {
    const box = graph.current;
    if (box && position) box.scrollTo(position.x + 90 - box.clientWidth / 2, position.y + 30 - box.clientHeight / 2);
  }, [active, run?.runId]);
  const returns = Object.entries(step?.on ?? {}).flatMap(([result, action]) =>
    action.type === "revise" ? [{ result, target: action.target }] : []);
  async function act(action: "approve" | "reject" | "retry") {
    if (!run || !data) return;
    const note = window.prompt(tr("Optional note for", "申し送り（任意）") + " " + active, "");
    if (note === null) return;
    try {
      const updated = await call(api.workflows.$post({ json: { action, note, runId: run.runId, step: active, revision: run.revision } },
        { headers: { "X-Kumu-Preview": data.previewId, "X-Kumu-Language": document.documentElement.lang } }));
      setData({ ...data, runs: data.runs.map(r => r.runId === updated.runId ? updated : r) });
      setFocus("");
      setProblem("");
    } catch (e) { setProblem((e as Error).message); }
  }
  const date = (at: string) => new Date(at).toLocaleString(document.documentElement.lang);
  return <main class="kumu-light pick workflows">
    <header><strong>kumu</strong><h1>{title}</h1></header>
    <aside>
      <h2>{tr("Runs", "実行一覧")}</h2>
      {runs?.map(r => <button class="pick-card" key={r.runId} aria-pressed={run?.runId === r.runId} onClick={() => { select(r.runId); setFocus(""); setProblem(""); }}>
        <span class="pick-body"><span class="pick-title">{r.name}</span>
          <span class="pick-meta">{labels[r.status]} · {r.ready.join(", ")}</span><span class="pick-meta">{date(r.updatedAt)}</span>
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
        <div class="workflow-steps">
          {run.ready.map(key => <button key={key} onClick={() => setFocus(key)}>{steps[key]!.kind === "approval" ? tr("Approval", "承認待ち") : labels.ready} · {key}</button>)}
        </div>
        {step && state && <section aria-live="polite">
          <h2>{active} · {labels[state.status]}</h2>
          <small>{tr("Attempts", "試行回数")} {state.visits} / {step.maxVisits ?? 3}</small>
          {step.dependsOn?.length ? <p>{tr("Depends on", "前提工程")} · {step.dependsOn.join(", ")}</p> : null}
          <p>{step.kind === "command" ? <code>{JSON.stringify(step.run)}</code> : step.prompt}</p>
          {step.verify?.map(v => <p key={v.fileExists}>{tr("Required file", "必須ファイル")} · {v.fileExists}</p>)}
          {state.result && <p>{state.result} {Object.keys(state.output ?? {}).length ? JSON.stringify(state.output) : ""}</p>}
          {state.waitingFor?.length ? <p>{tr("Waiting for writes", "書き込みの終了待ち")} · {state.waitingFor.join(", ")}</p> : null}
          {state.invalidated && <p>{tr("Returned upstream. This result will be discarded.", "差し戻し済みのため、この結果は破棄されます。")}</p>}
          {returns.length > 0 && <p>{tr("Return paths", "差し戻し先")} · {returns.map(r => r.result + " → " + r.target).join(", ")}</p>}
          {step.kind === "approval" && state.status === "ready" && <>
            <button onClick={() => act("approve")}>{tr("Approve", "承認")}</button>
            <button onClick={() => act("reject")}>{tr("Reject", "却下")}</button>
          </>}
          {["failed", "paused"].includes(state.status) && <button onClick={() => act("retry")}>{tr("Allow retry", "再試行を許可")}</button>}
          {problem && <p role="alert">{problem}</p>}
        </section>}
        <h2>{tr("Dependencies", "依存関係")}</h2>
        <div class="workflow-graph" ref={graph}>
          <svg width={width + 24} height={widths.length * 90} aria-label={tr("Dependency graph", "依存関係図")}>
            {[...positions].map(([key, { x, y }]) => steps[key]!.dependsOn?.map(dep => {
              const from = positions.get(dep)!;
              return <path key={dep + ":" + key} d={`M${from.x + 90} ${from.y + 60} C${from.x + 90} ${from.y + 78} ${x + 90} ${y - 18} ${x + 90} ${y}`} fill="none" stroke="currentColor" opacity=".45" />;
            }))}
            {position && returns.map(({ result, target }) => {
              const dest = positions.get(target)!;
              return <path key={result} d={`M${position.x + 175} ${position.y + 32} H${width + 12} V${dest.y + 32} H${dest.x + 175} l7 -5 m-7 5 l7 5`}
                stroke="var(--slides)" stroke-dasharray="5 3" fill="none"><title>{result} → {target}</title></path>;
            })}
            {[...positions].map(([key, { x, y }]) => <g key={key} transform={`translate(${x + 5} ${y + 3})`}
              role="button" tabIndex={0} aria-pressed={active === key} class={run.states[key]!.status}
              onClick={() => setFocus(key)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setFocus(key); } }}>
              <title>{key}</title><rect width="170" height="57" rx="9" />
              <text x="85" y="23">{key.length > 21 ? key.slice(0, 19) + "…" : key}</text>
              <text x="85" y="43">{labels[run.states[key]!.status]}</text>
            </g>)}
          </svg>
        </div>
        <section>
          <h2>{tr("History", "実行履歴")} · {run.history.length}</h2>
          <ol reversed>{run.history.slice().reverse().map((event, i) => <li key={run.revision - i}>
            <time class="pick-meta">{date(event.at)}</time>
            <b>{event.step}</b> · {event.result === "claimed" ? tr("Claimed", "着手") : event.result === "discarded" ? tr("Discarded", "破棄") : event.result} {event.to && <b>→ {event.to}</b>}
            {event.note && <p>{event.note}</p>}
          </li>)}</ol>
        </section>
        <footer class="pick-meta">{run.runId} · {tr("Revision", "リビジョン")} {run.revision}</footer>
      </>}
    </article>
  </main>;
}
