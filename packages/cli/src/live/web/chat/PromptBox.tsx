import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Icon, tr } from "@kumu/ui";

export type FeedbackState = "queued" | "received" | "completed";

/** Agent に送った指示の状態（受信待ち → 受信 → 完了）。error があればそれを出す */
export function FeedbackStatus({ status, error }: { status?: FeedbackState; error?: string }) {
  const FEEDBACK_TEXT = { queued: tr("Waiting for agent", "Agent の受信待ち"), received: tr("Received by agent", "Agent が受信しました"), completed: tr("Completed by agent", "Agent が処理を完了しました") };
  const text = error || (status ? FEEDBACK_TEXT[status] : "");
  return (
    <span class={`kumu-feedback${error ? " kumu-error-text" : ""}`} role="status" title={status === "queued" && !error ? tr("Ask the agent in chat to receive live feedback.", "チャットで Live Mode の指示を受信するよう Agent に伝えてください") : undefined}>
      {text}
    </span>
  );
}

/** Agent への指示の入力欄。Enter で送り、Shift+Enter で改行する。変換を確定する Enter は送らない（Safari は isComposing を外して keyCode 229 を返す）。
 * 本文と添付が両方空のときと送信中は、送信ボタンを押せない。高さは中身に合わせる。 */
export function PromptBox({ value, onInput, onSend, sending = false, readOnly, placeholder, label = tr("Instructions for the agent", "Agent への指示"), sendLabel = tr("Send to agent", "Agent に送信"), maxLength = 8000, children, controls, attachments, class: cls = "" }: {
  value: string; onInput: (v: string) => void; onSend: () => void; sending?: boolean; readOnly?: boolean; placeholder?: string; label?: string; sendLabel?: string; maxLength?: number; children?: ComponentChildren; controls?: ComponentChildren; attachments?: ComponentChildren; class?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const t = ref.current!;
    t.style.height = "auto";
    if (value) t.style.height = `${Math.min(t.scrollHeight, 160)}px`;
  }, [value]);
  const disabled = sending || (!value.trim() && !attachments);
  return (
    <form class={`kumu-prompt ${cls}`} aria-label={label} onSubmit={(e) => { e.preventDefault(); if (!disabled) onSend(); }}>
      {children}
      <div class="kumu-prompt-row">
        {attachments}
        <textarea ref={ref} readOnly={readOnly} rows={1} value={value} placeholder={placeholder} aria-label={label} maxLength={maxLength} class={value ? "" : "kumu-prompt-empty"}
          onInput={(e) => onInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); }
          }} />
        {controls}
        <button type="submit" class="kumu-prompt-send" disabled={disabled} title={sendLabel} aria-label={sendLabel}><Icon d="M12 19V5M6 11l6-6 6 6" /></button>
      </div>
    </form>
  );
}
