import { Fragment } from "preact";
import { Button, DiagnosticList, Icon, IconButton, LintBadge, Spinner, SvgView, lintText, tr } from "@kumu/ui";
import type { SceneDiagnostic } from "@kumu/viewer";
import { CHAT_ICON } from "../chat/Chat.tsx";
import type { useVariants } from "./use-variants.ts";
import { FeedbackStatus, PromptBox } from "../chat/PromptBox.tsx";

export const PAGE_ICON = "M7 3h7l5 5v13H7zM14 3v5h5", ELEMENT_ICON = "M4 4l7 17 2.5-7.5L21 11z", CLOSE_ICON = "M6 6l12 12M18 6L6 18";

// Google スライドの右の欄と同じく、アイコン・名前・閉じるボタンを 1 行に並べ、下を線で区切る
function PanelHead({ icon, title, onClose }: { icon: string; title: string; onClose?: () => void }) {
  return (
    <div class="live-panel-head">
      <Icon d={icon} size={22} class="live-mark" />
      <div class="live-panel-title">{title}</div>
      {onClose && <IconButton d={CLOSE_ICON} label={tr("Close (Esc)", "閉じる (Esc)")} onClick={onClose} />}
    </div>
  );
}

function Section({ title, hint }: { title: string; hint?: string }) {
  return <div class="live-section"><span>{title}</span>{hint && <span class="live-sub">{hint}</span>}</div>;
}

export function PageChecks({ page, count, diagnostics, html, previewOnly, feedback, onClose }: {
  page: number; count: number; diagnostics: SceneDiagnostic[]; html: boolean; previewOnly: boolean; feedback: boolean; onClose(): void;
}) {
  const checks = diagnostics.filter((d) => d.page === page + 1 || d.page === 0);
  return (
    <aside class="live-side">
      <PanelHead icon={PAGE_ICON} title={tr(`Page ${page + 1} / ${count}`, `ページ ${page + 1} / ${count}`)} onClose={onClose} />
      <div class="live-panel-body">
        {!previewOnly && <div class="live-hint">{html ? tr("Click an element to attach it to the chat.", "要素をクリックすると、チャットで編集対象に指定できます。") : tr("Click an element to compare and apply variants.", "ページの要素をクリックすると選べます。選んだ要素の案を見比べ、反映できます。")}{feedback ? tr(" You can also send instructions to the agent.", "Agent に指示を送ることもできます。") : ""}</div>}
        <Section title={tr(`Checks (${checks.length})`, `点検 ${checks.length}`)} />
        <DiagnosticList items={checks} />
      </div>
    </aside>
  );
}

export function VariantPanel({ variants, feedback, aspectRatio, onChat }: {
  variants: ReturnType<typeof useVariants>; feedback: boolean; aspectRatio: string; onChat?: () => void;
}) {
  const { name, chosen, openTarget, closeSelection } = variants.selection;
  const { shownProposal, items, active, item, loading, select, buildError, details, setDetails, adopt } = variants.comparison;
  const { setAnnotating, draft, setDraft, sending, sendText, status } = variants.feedback;
  const { setToast } = variants;
  return (
    <aside class="live-side">
      <PanelHead icon={ELEMENT_ICON} title={shownProposal?.title ?? tr("Selected element", "選択中の要素")} onClose={closeSelection} />
      <div class="live-panel-body">
        <div class="live-name">
          <code title={name}>{name}</code>
          <Button onClick={() => { void navigator.clipboard?.writeText(name).then(() => setToast({ message: tr(`Copied ${name}`, `コピー: ${name}`) }), () => setToast({ message: name })); }}>{tr("Copy", "コピー")}</Button>
        </div>
        {chosen?.ancestors.length ? (
          <div class="live-crumbs">
            {chosen.ancestors.map((a, i) => (
              <Fragment key={a.pointer}>
                {i > 0 && <span class="live-sep">›</span>}
                <Button class={a.pointer === chosen.pointer ? "live-crumb-on" : ""} onClick={() => void openTarget({ file: chosen.file, pointer: a.pointer }, chosen.page)}>{a.label}</Button>
              </Fragment>
            ))}
          </div>
        ) : null}
        {onChat && <Button class="live-chat-edit" onClick={onChat}><Icon d={CHAT_ICON} size={17} />{tr("Edit in chat", "チャットで修正")}</Button>}
        {loading ? <><Section title={tr("Variants", "案")} /><Spinner>{tr("Preparing variants…", "代替案を用意しています…")}</Spinner></>
          : !shownProposal || !items.length ? <><Section title={tr("Variants", "案")} /><div class="live-reason">{buildError || (chosen?.reason && tr("Themes, reference ledgers and files outside the deck are read-only.", chosen.reason)) || tr("This element cannot be edited.", "この要素は編集できない")}</div></>
            : (
              <>
                <Section title={tr(`Variants (${shownProposal.variants.length})`, `案 ${shownProposal.variants.length}`)} hint={tr("Switch with 0–9 or [ ]. Press H to highlight.", "0〜9・[ ] で切り替え、H で選択範囲")} />
                <div class="live-cards">
                  {items.map((it, i) => (
                    <button key={it.id} type="button" class="live-card" aria-pressed={i === active} title={it.description || it.label} onClick={() => select(i)}>
                      <span class="live-page live-card-frame" style={{ aspectRatio }}>
                        <SvgView svg={it.svg} />
                        {it.errors || it.warnings ? <LintBadge item={it} original={i === 0} class="live-corner" />
                          : <span class="live-ok live-corner" title={lintText(it, i === 0)} aria-label={lintText(it, i === 0)}><Icon d="M5 12l4 4 10-10" size={12} /></span>}
                      </span>
                      <span class="live-card-label">{i} {i === 0 ? tr("Original", "元の状態") : it.label}</span>
                    </button>
                  ))}
                </div>
                {shownProposal.rejected?.length ? (
                  <div class="live-rejected">
                    <strong>{tr("Variants that failed to build · ", "組めないため除いた案 ")}{shownProposal.rejected.length}</strong>
                    {shownProposal.rejected.map((r) => <div key={r.id}>• {r.id} ({r.label}): {r.error}</div>)}
                  </div>
                ) : null}
                {item && (
                  <div class="live-actions">
                    <div class="live-sub">{item.description || (active === 0 ? tr("Current source", "現在のソース") : item.label)}</div>
                    <div class="live-row">
                      {active > 0 && <Button primary onClick={() => void adopt(item)}>{tr("Apply variant", "この案を採用")}</Button>}
                      {feedback && <Button onClick={() => setAnnotating({ proposalId: shownProposal.id, item })}>{tr("Annotate", "コメント・手書き")}</Button>}
                      <Button onClick={() => setDetails(!details)}>{details ? tr("Hide details", "詳細を閉じる") : tr("Details", "詳細")}</Button>
                    </div>
                    {details && (
                      <>
                        <Section title={tr(`Variant lint (${item.diagnostics.length})`, `この案の lint ${item.diagnostics.length}`)} />
                        <DiagnosticList items={item.diagnostics} class="live-pre" />
                        <Section title={active === 0 ? tr("Current JSON", "現在の JSON") : tr(`Proposed JSON (${item.id})`, `置き換え後の JSON（${item.id}）`)} />
                        <pre class="live-pre live-json">{JSON.stringify(item.value, null, 2)}</pre>
                      </>
                    )}
                  </div>
                )}
                {feedback && (
                  <>
                    <Section title={tr("Instructions for the agent", "Agent への指示")} />
                    <PromptBox value={draft} onInput={setDraft} onSend={() => void sendText()} sending={sending} placeholder={tr("Describe changes to this variant. Enter sends, Shift+Enter adds a line.", "表示中の案への指示（Enter で送信、Shift+Enter で改行）")} />
                    <FeedbackStatus status={status} />
                  </>
                )}
              </>
            )}
      </div>
    </aside>
  );
}
