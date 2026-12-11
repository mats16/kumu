// Canvas の live の画面。箱をクリックで選び、チャット欄の指示を Agent へ送る（--feedback のときだけ。ないときは表示と更新だけ）。
import { useEffect, useRef, useState } from "preact/hooks";
import { FeedbackStatus, PromptBox } from "@kumu/ui";
import type { CanvasInput } from "@kumu/slides-render/viewer";
import type { CanvasState } from "../../server/canvas.ts";
import { call, canvasApi as api } from "../api.ts";
import { CanvasView } from "../viewer.tsx";

export function CanvasApp({ input, feedback, error, state }: { input: CanvasInput; feedback: boolean; error: string; state: CanvasState | null }) {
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
    for (const node of Array.from(el.querySelectorAll<SVGGElement>("[data-canvas-item]"))) node.classList.toggle("live-selected", selected.includes(node.dataset.canvasItem!));
  };
  // viewer はドラッグで動かすためポインターを捕まえるので、click ではなく押した位置と離した位置で決める
  useEffect(() => {
    if (!feedback) return;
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
  }, [feedback]);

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
  const status = state?.feedback.find((f) => f.id === sent)?.status;
  return (
    <>
      <CanvasView input={input} onDrawn={mark} />
      {error && <pre class="live-canvas-error" role="alert">{error}</pre>}
      {feedback && (
        <PromptBox class="kumu-light live-chat" value={draft} onInput={setDraft} onSend={() => void send()} sending={sending} placeholder="Agent への指示（箱をクリックで対象を選ぶ・Enter で送信・Shift+Enter で改行）">
          {selected.length > 0 && (
            <div class="live-chips">
              {selected.map((id) => <button key={id} type="button" class="live-chip" aria-label={`${id} の選択を外す`} onClick={() => setSelected((s) => s.filter((x) => x !== id))}>{id} ×</button>)}
            </div>
          )}
          {(failure || status) && <FeedbackStatus status={status} error={failure} />}
        </PromptBox>
      )}
    </>
  );
}
