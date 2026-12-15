import type { InferResponseType } from "hono/client";
import type { ComponentChildren } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { PromptBox } from "./PromptBox.tsx";
import { Button, Icon, tr } from "@kumu/ui";
import type { Conversation } from "../../claude-history.ts";
import type { ChatStatus } from "../../server/chat.ts";
import { IMAGE_MB, MAX_IMAGES, isImageType } from "../../chat-images.ts";
import { ChatProgress, Working } from "./ChatProgress.tsx";
import { visibleEvents } from "../events.ts";
import { call, useApi } from "../api.ts";
import { Settings } from "../settings.tsx";
import { ModelPicker, type ModelChoice } from "./ModelPicker.tsx";

export const CHAT_ICON = "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2zM8 9h8M8 13h5";
// Simple Icons (CC0) https://github.com/simple-icons/simple-icons/blob/develop/icons/claude.svg
const CLAUDE = "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z";
type Question = { prompt: string; context?: string; images: string[] };
type Turn = Question & { requestId?: string; reply: string; sessionId: string; steps: ChatStatus["steps"]; elapsed: number };

function Images({ images, remove }: { images: string[]; remove?: (index: number) => void }) {
  return <div class="live-images">
    {images.map((src, index) => <div key={index}>
      <img src={src} alt={tr(`Attachment ${index + 1}`, `添付画像 ${index + 1}`)} />
      {remove && <button type="button" aria-label={tr(`Remove attachment ${index + 1}`, `画像 ${index + 1} を外す`)} onClick={() => remove(index)}>
        <Icon d="M6 6l12 12M18 6L6 18" size={13} />
      </button>}
    </div>)}
  </div>;
}

function Message({ prompt, context, images }: Question) {
  return <div class="live-question">{context && <small>{context}</small>}{!!images.length && <Images images={images} />}{prompt}</div>;
}

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(tr("Could not read the image. Paste it again.", "画像を読み込めません。もう一度貼り付けてください")));
    reader.readAsDataURL(file);
  });
}

export const repairLabel = () => tr("Preview error · No selection", "プレビューエラー・選択なし");

export function Chat(props: {
  target: Record<string, unknown>; label: string; children?: ComponentChildren; action?: ComponentChildren; visible?: boolean; context?: string; buildError: string;
}) {
  const { chatApi, channel, history: readHistory } = useApi();
  const { action, visible = true, buildError } = props;
  const selection = buildError ? null : props;
  const context = selection ? selection.context : repairLabel();
  const { ui, save } = useContext(Settings);
  const choice = { model: ui.model, effort: ui.reasoning_effort };
  function choose(next: ModelChoice) {
    save({ model: next.model, reasoning_effort: next.effort },
      () => call(chatApi.preferences.$post({ json: { model: next.model ?? "default", effort: next.effort } })));
  }
  const [history, setHistory] = useState<Turn[]>([]);
  const [{ steps, permission }, setStatus] = useState<ChatStatus>({ steps: [] });
  const [images, setImages] = useState<string[]>([]), [reading, setReading] = useState(0);
  const [draft, setDraft] = useState(""), [pending, setPending] = useState<Question & { start: number } | null>(null);
  const [error, setError] = useState<string | { message: string; steps: ChatStatus["steps"]; elapsed: number }>("");
  const log = useRef<HTMLDivElement>(null), follow = useRef(true);
  const [conversation, setConversation] = useState<Conversation | null>();
  useEffect(() => {
    if (!channel || !visible) return;
    const cancel = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      if (!document.hidden) {
        const data = await readHistory(cancel.signal).catch(() => null);
        if (cancel.signal.aborted) return;
        setConversation(data);
        if (data) {
          const recorded = new Set(data.entries.map(e => e.requestId));
          setHistory(old => old.some(t => recorded.has(t.requestId)) ? old.filter(t => !recorded.has(t.requestId)) : old);
        }
      }
      timer = setTimeout(refresh, 2000);
    }
    void refresh();
    return () => { cancel.abort(); clearTimeout(timer); };
  }, [channel, visible, readHistory]);
  useLayoutEffect(() => {
    if (visible && log.current && (follow.current || permission || error || (!pending && !channel))) log.current.scrollTop = log.current.scrollHeight;
  }, [history, pending, steps, permission, error, visible, conversation?.entries.length]);

  async function decide(id: string, allow: boolean) {
    try { await call(chatApi.permission.$post({ json: { id, allow } })); }
    catch (e) { setError((e as Error).message); }
  }

  async function paste(e: ClipboardEvent) {
    if (pending) { e.preventDefault(); return; }
    const files = Array.from(e.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    if (images.length + reading + files.length > MAX_IMAGES) return setError(tr(`Attach up to ${MAX_IMAGES} images at a time.`, `画像は一度に ${MAX_IMAGES} 枚まで添付できます`));
    if (files.some((file) => !isImageType(file.type))) return setError(tr("Paste a PNG, JPEG, GIF or WebP image.", "PNG・JPEG・GIF・WebP の画像を貼り付けてください"));
    if (files.some((file) => file.size > IMAGE_MB * 1024 * 1024)) return setError(tr(`Each image must be ${IMAGE_MB} MB or smaller.`, `画像は 1 枚 ${IMAGE_MB} MB 以下にしてください`));
    setReading((n) => n + files.length);
    setError("");
    try {
      const added = await Promise.all(files.map(readImage));
      setImages((prev) => [...prev, ...added]);
    } catch (e) { setError((e as Error).message); }
    finally { setReading((n) => n - files.length); }
  }

  async function send() {
    const prompt = draft;
    const requestId = crypto.randomUUID(), start = performance.now();
    let latest: ChatStatus = { steps: [] };
    const stopEvents = channel ? undefined : visibleEvents(`/api${location.pathname}/chat/${requestId}/events`, es => es.addEventListener("message", event => {
      // 履歴を読み返している間は追従しない。行が増える前の末尾との距離で判定する。
      const el = log.current;
      follow.current = !el || el.scrollHeight - el.clientHeight - el.scrollTop < 24;
      latest = JSON.parse(event.data);
      setStatus(latest);
    }));
    follow.current = true;
    setPending({ prompt, context, images, start });
    setDraft("");
    setImages([]);
    setError("");
    try {
      const result = await call<InferResponseType<typeof chatApi.chat.$post>>(chatApi.chat.$post({ json: { ...(selection?.target ?? { repair: true }), requestId, prompt, images, ...(!channel && { ...choice, sessionId: history.at(-1)?.sessionId }) } }));
      const response = "sent" in result ? { reply: tr("Sent to MCP. Check Claude Code for the response.", "MCP に送信しました。応答は Claude Code で確認してください。"), sessionId: "", steps: [] } : result;
      setHistory((items) => [...items, { requestId, prompt, context, images, ...response, elapsed: performance.now() - start }]);
    } catch (e) {
      setDraft(prompt);
      setImages(images);
      const message = (e as Error).message;
      setError(latest.steps.length ? { message, steps: latest.steps, elapsed: performance.now() - start } : message);
    } finally {
      stopEvents?.();
      setStatus({ steps: [] });
      setPending(null);
    }
  }

  return (
    <aside class="live-chat" aria-label={tr("Chat", "チャット")} hidden={!visible} onPaste={(e) => void paste(e)}>
      <header class="live-chat-heading">
        <span role="img" aria-label="Claude"><Icon class="live-claude" d={CLAUDE} size={22} fill /></span>
        <strong>{channel ? "Claude Code · Channels" : tr("Chat", "チャット")}</strong>{action}
      </header>
      <div class="live-panel-body">
        {conversation && <small class="live-session-id" title={conversation.claudeSessionId}>{tr("Entire session", "会話全体")} · {conversation.claudeSessionId}</small>}
        <div class="live-conversation" onScroll={e => {
          const el = e.currentTarget;
          if (channel) follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 24;
        }} role="log" aria-label={tr("Conversation with Claude", "Claude との会話")} ref={log}>
          {channel && !conversation && <small>{conversation === null ? tr("History unavailable. Check Claude Code.", "履歴を確認できません。Claude Code を確認してください。") : tr("Loading history…", "履歴を読み込み中…")}</small>}
          {conversation?.entries.map((entry, i) => <div key={i}>
            {entry.role === "user" ? <Message prompt={entry.text || tr("Attachment", "添付画像")} images={[]} /> : entry.text}
            {!!entry.tools.length && <details><summary>{tr("Tools", "ツール")} · {entry.tools.length}</summary>{entry.tools.join("\n")}</details>}
          </div>)}
          {selection && !channel && !history.length && !pending && !error && <p class="live-chat-intro">{tr(`How would you like to change ${selection.label}?`, `${selection.label}をどう変えますか？`)}</p>}
          {history.map((turn, i) => <div key={i}>
            <Message {...turn} />
            {!channel && <ChatProgress steps={turn.steps} elapsed={turn.elapsed} />}
            <div>{turn.reply}</div>
          </div>)}
          {pending && <>
            <Message {...pending} />
            <ChatProgress steps={steps} />
            {permission ? <div class="live-permission" key={permission.id}>
              <strong>{tr("Allow this action?", "この操作を許可しますか？")}</strong>
              <code>{permission.tool}</code>
              <pre>{JSON.stringify(permission.input, null, 2)}</pre>
              <div>
                <Button onClick={() => void decide(permission.id, false)}>{tr("Deny", "拒否")}</Button>
                <Button primary onClick={() => void decide(permission.id, true)}>{tr("Allow once", "今回だけ許可")}</Button>
              </div>
            </div> : <Working start={pending.start} />}
          </>}
          {typeof error !== "string" && <ChatProgress steps={error.steps} elapsed={error.elapsed} />}
          {error && <div class="kumu-error-text" role="alert">{typeof error === "string" ? error : error.message}</div>}
        </div>
        <PromptBox label={tr("Message to Claude", "Claude への指示")} sendLabel={tr("Send", "送信")} value={draft} onInput={setDraft} onSend={() => void send()}
          readOnly={!!pending} sending={!!pending || !!reading} placeholder={selection ? tr(`Describe changes to ${selection.label}`, `${selection.label}への指示を入力`) : tr("Describe the repair", "修正内容を入力")} controls={!channel && <ModelPicker choice={choice} onChange={choose} visible={visible} />}
          attachments={!!images.length && <Images images={images} remove={(i) => { setImages((prev) => prev.filter((_, j) => j !== i)); setError(""); }} />}>
          {selection ? selection.children : <details class="live-repair"><summary>{context}</summary>{buildError}</details>}
        </PromptBox>
      </div>
    </aside>
  );
}
