// Canvas の live の画面。箱をクリックで選び、チャット欄の指示を Agent へ送る。
import { SettingsButton } from "../settings.tsx";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { FeedbackStatus, IconButton, PromptBox, tr } from "@kumu/ui";
import type { CanvasInput } from "@kumu/render/viewer";
import type { CanvasState } from "../../server/canvas.ts";
import { call, useApi } from "../api.ts";
import { Chat, CHAT_ICON } from "../Chat.tsx";
import { CanvasView } from "../viewer.tsx";

export function CanvasApp({ input, feedback, error, state, home }: { home: ComponentChildren; input: CanvasInput; feedback: boolean; error: string; state: CanvasState | null }) {
  const { canvasApi: api } = useApi();
  const [collapsed, setCollapsed] = useState(() => matchMedia("(max-width: 640px)").matches);
  const repairing = !!error && !feedback;
  const [selected, setSelected] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string>();
  const [failure, setFailure] = useState("");
  const root = useRef<HTMLElement | null>(null);
  // 更新で消えた箱は選択から外す（消える箱の DOM がアニメーションで残っていても、新しい図の id で決める）
  useEffect(() => {
    const present = new Set([...input.canvas.nodes, ...input.canvas.groups].map((n) => n.id));
    setSelected((s) => (s.every((id) => present.has(id)) ? s : s.filter((id) => present.has(id))));
  }, [input]);
  const mark = (el: HTMLElement) => {
    root.current = el;
    for (const node of Array.from(el.querySelectorAll<SVGGElement>("[data-canvas-item]"))) node.classList.toggle("live-selected", !repairing && selected.includes(node.dataset.canvasItem!));
  };
  // viewer はドラッグで動かすためポインターを捕まえるので、click ではなく押した位置と離した位置で決める
  useLayoutEffect(() => {
    if (repairing) { setSelected([]); return; }
    let press: { id: string | undefined; x: number; y: number; pointer: number } | undefined;
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      press = e.button === 0 && root.current?.contains(t) ? { id: t.closest<SVGGElement>("[data-canvas-item]")?.dataset.canvasItem, x: e.clientX, y: e.clientY, pointer: e.pointerId } : undefined;
    };
    const up = (e: PointerEvent) => {
      const p = press;
      press = undefined;
      if (!p?.id || p.pointer !== e.pointerId || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) return;
      setSelected((s) => (s.includes(p.id!) ? s.filter((x) => x !== p.id) : [...s, p.id!]));
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    return () => { document.removeEventListener("pointerdown", down, true); document.removeEventListener("pointerup", up, true); };
  }, [repairing]);

  async function send(): Promise<void> {
    const prompt = draft;
    setSending(true);
    setFailure("");
    try {
      const r = await call(api.feedback.$post({ json: { prompt, ids: selected, revision: input.revision } }));
      setSent(r.id);
      setDraft((d) => (d === prompt ? "" : d)); // 送る間に書いた次の下書きは消さない
    } catch (e) { setFailure((e as Error).message); }
    finally { setSending(false); }
  }
  const collapse = <IconButton d="M6 9l6 6 6-6" label={tr("Collapse chat", "チャットを折りたたむ")} onClick={() => setCollapsed(true)} />;
  const status = state?.feedback.find((f) => f.id === sent)?.status;
  const chips = selected.length > 0 && (
    <div class="live-chips">
      {selected.map((id) => <button key={id} type="button" class="live-chip" aria-label={tr(`Deselect ${id}`, `${id} の選択を外す`)} onClick={() => setSelected((s) => s.filter((x) => x !== id))}>{id} ×</button>)}
    </div>
  );
  return (
    <div class="live-canvas kumu-light">
      <CanvasView input={input} onDrawn={mark} />
      <div class="live-canvas-tools">{home}<SettingsButton /></div>
      {collapsed && <IconButton class="live-open-chat" d={CHAT_ICON} size={22} label={tr("Open chat", "チャットを開く")} onClick={() => setCollapsed(false)} />}
      {feedback ? (
        <aside class="live-chat" hidden={collapsed}>
          <header class="live-chat-heading"><strong>{tr("Instructions for the agent", "Agent への指示")}</strong>{collapse}</header>
          <div class="live-conversation">
            {failure || status ? <FeedbackStatus status={status} error={failure} /> : tr("Click boxes to select them for your request.", "箱をクリックすると指示の対象を選べます。")}
          </div>
          <PromptBox value={draft} onInput={setDraft} onSend={() => void send()} sending={sending} placeholder={tr("Enter instructions for the agent", "Agent への指示を入力")}>{chips}</PromptBox>
        </aside>
      ) : (
        <Chat buildError={error} visible={!collapsed} action={collapse} label={selected.length ? tr("the selected boxes", "選択した箱") : "Canvas"} target={{ ids: selected, revision: input.revision }}>{chips}</Chat>
      )}
    </div>
  );
}
