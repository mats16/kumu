import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, tr } from "@kumu/ui";
import type { ChatModel } from "../../server/chat.ts";
import { call, useApi } from "../api.ts";

export type ModelChoice = { model?: string; effort?: ChatModel["efforts"][number] };

export function ModelPicker({ choice, onChange, visible }: { visible: boolean; choice: ModelChoice; onChange: (choice: ModelChoice) => void }) {
  const EFFORT = { low: tr("Low", "軽"), medium: tr("Medium", "中"), high: tr("High", "高"), xhigh: tr("Extra high", "超高"), max: tr("Max", "最大") };
  const { chatApi } = useApi();
  const [panel, setPanel] = useState<"effort" | "models" | null>(null);
  const [models, setModels] = useState<ChatModel[]>(), [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const open = panel !== null, value = choice.model ?? "default";
  const selected = models?.find((m) => m.value === value);
  const display = (m: ChatModel) => m.value === "default" ? tr("Default", "デフォルト") : m.label;
  const name = selected ? display(selected) : choice.model ?? tr("Default", "デフォルト");
  const efforts = selected?.efforts ?? [], level = choice.effort ? EFFORT[choice.effort] : tr("Auto", "自動");
  const step = choice.effort ? efforts.indexOf(choice.effort) + 1 : 0;
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!root.current?.contains(e.target as Node)) setPanel(null); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("focusin", outside); };
  }, [open]);

  useLayoutEffect(() => {
    if (!panel || !models) return;
    const target = root.current?.querySelector<HTMLButtonElement>(panel === "effort" ? ".live-model-name"
      : selected ? '[aria-pressed="true"]' : ".live-model-list button");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }, [panel, models]);

  useEffect(() => {
    if (visible && !models && (open || choice.model || choice.effort)) void load();
  }, [visible, open]);

  async function load() {
    setError("");
    try { setModels((await call(chatApi.models.$post({ json: {} }))).models); }
    catch (e) { setError((e as Error).message); }
  }

  return (
    <div class="live-model" data-effort={choice.effort} ref={root} onKeyDown={(e) => {
      if (!open) return;
      e.stopPropagation();
      if (e.key === "Escape" || (e.key === "Enter" && e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        if (panel === "models") setPanel("effort");
        else { setPanel(null); button.current?.focus(); }
      }
    }}>
      <button type="button" class="live-model-toggle" ref={button} title={tr("Model and reasoning effort", "モデルと思考量")} aria-expanded={open} onClick={() => setPanel(open ? null : "effort")}>
        <span>{name}</span>
        {choice.effort && <small>{level}</small>}
        <Icon d="M6 15l6-6 6 6" size={14} />
      </button>
      {open && <div class="live-model-menu" role="group" aria-label={tr("Model and reasoning effort", "モデルと思考量")}>
        {error ? <div role="alert" class="kumu-error-text">{error}</div>
          : !models?.length ? <div role="status">{models ? tr("No models available", "選択できるモデルがありません") : tr("Loading…", "読み込み中…")}</div>
          : panel === "models" ? <>
            <button type="button" class="live-model-back" aria-label={tr("Back to reasoning effort", "モデル一覧から戻る")} onClick={() => setPanel("effort")}>
              <Icon d="M15 6l-6 6 6 6" size={14} />{tr("Select model", "モデルを選択")}
            </button>
            <div class="live-model-list">
              {models.map((m) => (
                <button type="button" key={m.value} aria-pressed={m.value === value} onClick={() => {
                  onChange({ model: m.value, effort: choice.effort && m.efforts.includes(choice.effort) ? choice.effort : undefined });
                  setPanel("effort");
                }}>
                  {display(m)}{m.value === value && <Icon d="M5 12l4 4 10-10" size={16} />}
                </button>
              ))}
            </div>
          </> : <>
            {(!selected || (choice.effort && !step)) && <div role="alert" class="kumu-error-text">
              {tr("Saved choice unavailable. Select a model or effort.", "保存した設定は使えません。モデルか思考量を選び直してください")}
              {selected && <button type="button" onClick={() => onChange({ model: selected.value })}>
                {tr("Use automatic effort", "思考量を自動に戻す")}
              </button>}
            </div>}
            <button type="button" class="live-model-name" title={tr("Select model", "モデルを選択")} onClick={() => setPanel("models")}>
              {!!efforts.length && <strong>{level}</strong>}
              <span>{name}<Icon d="M9 6l6 6-6 6" size={12} /></span>
            </button>
            {!!efforts.length && (!choice.effort || step > 0) && <div class="live-effort" style={{ "--progress": `${100 * step / efforts.length}%` }}>
              <div aria-hidden="true">{["auto", ...efforts].map((effort, i) => <i key={effort} class={i < step ? "filled" : ""} />)}</div>
              <input type="range" min={0} max={efforts.length} value={step} aria-label={tr("Reasoning effort", "思考量")} aria-valuetext={level}
                onInput={(e) => onChange({ model: selected?.value, effort: efforts[e.currentTarget.valueAsNumber - 1] })} />
            </div>}
          </>}
      </div>}
    </div>
  );
}
