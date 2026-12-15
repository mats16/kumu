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

export function Workflows() {
  const base = location.pathname.slice(0, -"/workflows".length);
  const query = { dir: new URLSearchParams(location.search).get("dir") ?? "" };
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
          const data = await call(api.workflows.$get({ query }, { init: { signal: controller.signal } }));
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
  const [expanded, setExpanded] = useState(new Map<string, boolean>());
  const active = Object.hasOwn(steps, focus) ? focus : run?.ready[0] ?? Object.keys(steps).find(k =>
    ["paused", "failed", "running"].includes(run!.states[k]!.status)) ?? run?.history.at(-1)?.step ?? "";
  const layout = run && workflowLayout(run, expanded, active);
  function focusStep(key: string) {
    setFocus(key);
    const group = steps[key]?.group;
    if (group) setExpanded(prev => new Map(prev).set(group, true));
  }
  const step = steps[active], state = run?.states[active];
  const graph = useRef<HTMLDivElement>(null);
  const position = layout?.positions.get(active);
  useEffect(() => {
    const box = graph.current;
    if (box && position) box.scrollTo(position.x + position.width / 2 - box.clientWidth / 2, position.y + 30 - box.clientHeight / 2);
  }, [active, run?.runId, position?.x, position?.y]);
  const returns = Object.entries(step?.on ?? {}).flatMap(([result, action]) =>
    action.type === "revise" ? [{ result, target: action.target }] : []);
  async function act(action: "approve" | "reject" | "retry") {
    if (!run || !data) return;
    const note = window.prompt(tr("Optional note for", "申し送り（任意）") + " " + active, "");
    if (note === null) return;
    try {
      const updated = await call(api.workflows.$post({ query, json: { action, note, runId: run.runId, step: active, revision: run.revision } },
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
      {runs?.map(r => <button class="pick-card" key={r.runId} aria-pressed={run?.runId === r.runId} onClick={() => { select(r.runId); setExpanded(new Map()); setFocus(""); setProblem(""); }}>
        <span class="pick-body"><span class="pick-title">{r.name}</span>
          <span class="pick-meta">{labels[r.status]} · {r.ready.join(", ")}</span><span class="pick-meta">{date(r.updatedAt)}</span>
        </span>
      </button>)}
    </aside>
    <article class="pick-content">
      {error && <p role="alert" class="pick-error">{tr("Unable to refresh. Check that Live is still open.", "更新できません。Live が起動中か確認してください。")}</p>}
      {!runs && !error && <Spinner>{tr("Loading…", "読み込み中…")}</Spinner>}
      {runs && !run && <p class="pick-empty">{tr("No saved runs in this folder or its subfolders.", "このフォルダとサブフォルダには実行履歴がありません。")}</p>}
      {run && layout && <>
        <div class="pick-toolbar"><h1>{run.name}</h1><span class={`pick-badge ${run.status}`}>{labels[run.status]}</span></div>
        <p class="pick-meta">{run.root}</p>
        <div class="workflow-steps">
          {run.ready.map(key => <button key={key} onClick={() => focusStep(key)}>{steps[key]!.kind === "approval" ? tr("Approval", "承認待ち") : labels.ready} · {key}</button>)}
        </div>
        {step && state && <section aria-live="polite">
          {step.group && <small>{step.group}</small>}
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
          <svg width={layout.width + 24} height={layout.height} aria-label={tr("Dependency graph", "依存関係図")}>
            {layout.groups.map(group => <rect key={group.keys[0]} class="group-frame" x={group.x} y={group.y}
              width={group.width} height={group.height} rx="10" />)}
            {[...layout.positions].map(([key, box]) => steps[key]!.dependsOn?.map(dep => {
              const from = layout.positions.get(dep)!;
              if (from.y === box.y) return null;
              const x = from.x + from.width / 2, y = from.y + from.height, end = box.x + box.width / 2;
              const top = box.y - (box.header ?? 0);
              const path = top - y > 85 ? `M${x} ${y} v10 H3 V${top - 10} H${end} V${box.y}`
                : `M${x} ${y} C${x} ${y + 16} ${end} ${top - 16} ${end} ${top} V${box.y}`;
              return <path key={dep + ":" + key} d={path} fill="none" stroke="currentColor" opacity=".45" />;
            }))}
            {position && returns.map(({ result, target }) => {
              const dest = layout.positions.get(target)!;
              if (position.y === dest.y) return null;
              const start = position.x + position.width, end = dest.x + dest.width;
              const path = `M${start} ${position.y + position.height / 2} h5 V${position.y - 7} H${layout.width + 12}`
                + ` V${dest.y + dest.height + 7} H${end + 6} V${dest.y + dest.height / 2} h-6 l5 -4 m-5 4 l5 4`;
              return <path key={result} d={path}
                stroke="var(--slides)" stroke-dasharray="5 3" fill="none"><title>{result} → {target}</title></path>;
            })}
            {layout.groups.map(group => <foreignObject key={group.keys[0]} x={group.x + 1} y={group.y + 1} width={group.width - 2} height="40">
              <button class="workflow-group" aria-expanded={group.expanded} title={group.name}
                onClick={() => setExpanded(prev => new Map(prev).set(group.name, !group.expanded))}>
                <span aria-hidden="true">{group.expanded ? "▾" : "▸"}</span>
                <b>{group.name}</b>
                <span>{group.total ? group.done + " / " + group.total : labels.skipped}</span>
              </button>
            </foreignObject>)}
            {[...layout.positions].map(([key, { x, y, width, height }]) => !layout.hidden.has(key) &&
              <g key={key} transform={`translate(${x} ${y})`}
                role="button" tabIndex={0} aria-pressed={active === key} class={run.states[key]!.status}
                onClick={() => focusStep(key)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); focusStep(key); } }}>
                <title>{key}</title><rect width={width} height={height} rx="9" />
                <foreignObject x="6" y="7" width={width - 12} height="22"><div class="workflow-id">{key}</div></foreignObject>
                <text x={width / 2} y="43">{labels[run.states[key]!.status]}</text>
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
