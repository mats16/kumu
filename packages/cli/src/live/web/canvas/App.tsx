// Canvas の live の画面。箱をクリックで選び、チャット欄の指示を Agent へ送る。
import { SettingsButton } from "../settings.tsx";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { IconButton, tr } from "@kumu/ui";
import type { LiveCanvasInput } from "../../server/preview.ts";
import type { CanvasLayout, CanvasState } from "../../server/canvas.ts";
import { call, useApi } from "../api.ts";
import { Chat, CHAT_ICON } from "../chat/Chat.tsx";
import { FeedbackStatus, PromptBox } from "../chat/PromptBox.tsx";
import { CanvasView } from "../ViewerHosts.tsx";

export function CanvasApp({ input: source, feedback, error, state, home, onEdit }: { onEdit(): void; home: ComponentChildren; input: LiveCanvasInput; feedback: boolean; error: string; state: CanvasState | null }) {
  const { canvasApi: api } = useApi();
  const [preview, setPreview] = useState<LiveCanvasInput>();
  const input = useMemo(() => {
    if (!preview || preview.buildId !== source.buildId) return source;
    const revision = source.viewRevisions[preview.layout + ":" + preview.direction];
    if (!revision || preview.revision === revision) return preview;
    return { ...preview, revision, canvas: { ...preview.canvas, title: source.canvas.title } };
  }, [source, preview]);
  const [changing, setChanging] = useState(false);
  const [layoutError, setLayoutError] = useState<{ buildId: number; message: string }>();
  const map = input.layout === "mindmap", down = input.direction === "down";
  async function change(layout: CanvasLayout["layout"], direction = input.direction) {
    if (layout === input.layout && direction === input.direction) return;
    setLayoutError(undefined);
    setChanging(true);
    try {
      const result = await call(api.layout.$post({ json: { layout, direction, revision: source.revision } }));
      setPreview({ ...source, ...result, layout, direction });
    } catch (e) { setLayoutError({ buildId: source.buildId, message: (e as Error).message }); }
    finally { setChanging(false); }
  }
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
      <CanvasView onEdit={onEdit} input={input} onDrawn={mark} />
      <div class="live-canvas-tools">
        {home}
        <div class="live-layout" role="group" aria-label={tr("Canvas layout", "Canvas のレイアウト")}>
          <div class="live-layout-toggle">
            <IconButton d="M9 9h6v6H9zM9 12H7Q5 12 5 9V5H2m7 7H7q-2 0-2 3v4H2m13-7h2q2 0 2-3V5h3m-7 7h2q2 0 2 3v4h3" label={tr("Mind map", "マインドマップ")} aria-pressed={map} disabled={changing} onClick={() => change("mindmap")} />
            <IconButton d="M2 9h6v6H2zM16 9h6v6h-6zM8 12h7m-3-3 3 3-3 3" label={tr("Flow", "フロー")} aria-pressed={!map} disabled={changing} onClick={() => change("flow")} />
          </div>
          <IconButton data-direction={input.direction} d={down ? "M12 3v18m-7-7 7 7 7-7" : "M3 12h18m-7-7 7 7-7 7"} disabled={map || changing}
            label={map ? tr("Direction applies to flow only", "方向はフローでのみ変更できます") : down ? tr("Flow down · switch to right", "縦方向から横方向に切り替え") : tr("Flow right · switch to down", "横方向から縦方向に切り替え")}
            onClick={() => change("flow", down ? "right" : "down")} />
        </div>
        <SettingsButton />
      </div>
      {layoutError?.buildId === source.buildId && <div class="live-layout-error kumu-canvas-panel kumu-canvas-status" role="alert">{layoutError.message}<IconButton d="M6 6l12 12M6 18 18 6" label={tr("Close", "閉じる")} onClick={() => setLayoutError(undefined)} /></div>}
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
