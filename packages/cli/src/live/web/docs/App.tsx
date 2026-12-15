import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ViewerInput } from "@kumu/render/viewer-input";
import { IconButton, tr } from "@kumu/ui";
import { DocumentView } from "@kumu/viewer/document";
import { Chat, CHAT_ICON } from "../chat/Chat.tsx";
import { WorkflowButton } from "../Workflows.tsx";
import { SettingsButton } from "../settings.tsx";

export function DocsApp({ input, revision, title, home, error }: {
  input: ViewerInput; revision?: string; title: ComponentChildren; home: ComponentChildren; error: string;
}) {
  // 書体の読み込み中も、表示しているページと同じ版を送る。
  const source = useMemo(() => ({ ...input, revision }), [input, revision]);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null), toggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (open) panel.current?.querySelector("textarea")?.focus({ preventScroll: true });
  }, [open]);
  function close() {
    setOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }
  return <DocumentView syncHash input={source} title={title} home={home} closeSidebar={open ? () => setOpen(false) : undefined}
    actions={<><SettingsButton /><WorkflowButton />{revision && <IconButton ref={toggle} class="live-chat-toggle" d={CHAT_ICON}
      label={tr("Chat", "チャット")} aria-pressed={open} onClick={() => setOpen(!open)} />}</>}
    sidebar={revision ? (shown, index) => {
      const page = index + 1, context = tr(`Page ${page}`, `ページ ${page}`);
      return <div class="live-docs-side" ref={panel} hidden={!open} onKeyDown={e => {
        if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); close(); }
      }}>
        <Chat visible={open} buildError={error} label={tr("the document", "文書")} context={context}
          target={{ page, revision: shown.revision }}
          action={<IconButton d="M6 6l12 12M18 6L6 18" label={tr("Close (Esc)", "閉じる (Esc)")} onClick={close} />}>
          <small>{context}</small>
        </Chat>
      </div>;
    } : undefined} />;
}
