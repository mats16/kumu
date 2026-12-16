import { HtmlSlide } from "@kumu/viewer/html-slide";
// スライドの編集画面：左にページの一覧、中央に選んだページ、右に要素の案・指示・点検。
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, SERVICE_ICON, SvgView, tr } from "@kumu/ui";
import type { LiveSlidesInput } from "../../server/preview.ts";
import type { SlidesState } from "../../server/slides.ts";
import { pageFromHash, replacePageHash } from "@kumu/viewer/page-links";
import { useRenderedPages } from "@kumu/viewer/use-rendered-pages";
import { PublishButton } from "./Publish.tsx";
import { WorkflowButton } from "../Workflows.tsx";
import { SettingsButton } from "../settings.tsx";
import { Chat, CHAT_ICON } from "../chat/Chat.tsx";
import { Annotate } from "./Annotate.tsx";
import { targetName, type Target } from "./hit.ts";
import { SlideStage, type HtmlTarget } from "./SlideStage.tsx";
import { useSlideshow } from "./Slideshow.tsx";
import { useVariants, type Toast } from "./use-variants.ts";
import { PageChecks, VariantPanel, PAGE_ICON, ELEMENT_ICON, CLOSE_ICON } from "./SlidePanels.tsx";

const GRID_ICON = "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z";
const STRIP_ICON = "M3 4h18v16H3zM9 4v16M3 9h6M3 15h6", LEFT = "M15 6l-6 6 6 6", RIGHT = "M9 6l6 6-6 6";

export function SlidesApp({ input: source, title, previewOnly, canPublish, feedback, error, revision, state: live, home }: { home: ComponentChildren; previewOnly: boolean; canPublish: boolean; error: string; input: LiveSlidesInput; title: ComponentChildren; feedback: boolean; revision?: string; state: SlidesState | null }) {
  const next = useMemo(() => ({ ...source, revision }), [source, revision]);
  const { input, ready, rendered } = useRenderedPages(next);
  const deck = input.deck, count = deck.pages.length, diagnostics = input.diagnostics ?? [];

  const [page, setPage] = useState(() => Math.max(0, Math.min(count - 1, pageFromHash() ?? 0)));
  const [grid, setGrid] = useState(false), [collapsed, setCollapsed] = useState(false);
  const [panel, setPanel] = useState<"chat" | "page" | null>(null);
  const [chatPick, setChatPick] = useState<(Target & { label: string }) | null>(null);
  const [htmlParts, setHtmlParts] = useState<HtmlTarget[]>([]);
  const [highlight, setHighlight] = useState(true);
  const [toast, setToast] = useState<Toast | null>(null);
  const rail = useRef<HTMLElement>(null);
  const variants = useVariants(input.htmlPages ? null : live, page, {
    go, setToast, onPick: () => setPanel(null), onProposal: () => { setGrid(false); setPanel(null); },
  });
  const { target: selection, name, chosen, openTarget, closeSelection } = variants.selection;
  const { shownProposal, item, items, active, select } = variants.comparison;
  const { annotating, setAnnotating, draft, sendFeedback } = variants.feedback;
  const { undo, undoId } = variants;
  const slideshow = useSlideshow(input, page, go, !!annotating);

  // 送信時の競合検査にはデッキ全体の版を使うが、別ページの保存で指示の対象は外さない。
  const canChat = !feedback && !previewOnly;
  const repairing = !!error && canChat;
  const sources = input.pageSources?.[page];
  const editable = (t: Target) => !!sources && Object.hasOwn(sources, t.file);
  function clearPick() { setChatPick(null); setHtmlParts([]); }
  useLayoutEffect(clearPick, [page, JSON.stringify(sources), grid, repairing]);
  useLayoutEffect(() => { if (panel !== "chat") clearPick(); }, [panel]);
  useLayoutEffect(() => {
    if (panel === "chat") document.querySelector<HTMLTextAreaElement>(".live-chat textarea")?.focus({ preventScroll: true });
  }, [panel, chatPick, htmlParts[0]]);

  useEffect(() => { if (page > count - 1) go(count - 1); }, [count]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.undo ? 15_000 : 5_000); return () => clearTimeout(t); }, [toast]);

  function go(i: number): void {
    if (!count) return;
    const next = Math.max(0, Math.min(count - 1, i));
    setPage(next);
    replacePageHash(next);
  }
  // 一覧にフォーカスがあれば表示中のページへ移す（前のページに枠が残らない）
  useLayoutEffect(() => {
    const buttons = rail.current?.querySelectorAll<HTMLButtonElement>("button");
    const b = buttons?.[page];
    b?.scrollIntoView?.({ block: "nearest" });
    if (b && Array.from(buttons!).includes(document.activeElement as HTMLButtonElement)) b.focus({ preventScroll: true });
  }, [page, grid, collapsed]);

  // キーの操作。今の値を ref で読む（登録し直さない）
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (annotating) { if (e.key === "Escape") { setAnnotating(null); e.preventDefault(); } return; }
    if (slideshow.handleKey(e)) return;
    if (e.key === "Escape" && panel && !e.isComposing) { setPanel(null); e.preventDefault(); return; }
    if (e.key === "Escape" && grid) { setGrid(false); e.preventDefault(); return; }
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
    const n = items.length;
    if (grid && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      const columns = getComputedStyle(rail.current!).gridTemplateColumns.split(" ").length;
      go(page + (e.key === "ArrowDown" ? columns : -columns));
    }
    else if (["ArrowDown", "ArrowRight", "PageDown"].includes(e.key)) go(page + 1);
    else if (["ArrowUp", "ArrowLeft", "PageUp"].includes(e.key)) go(page - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(count - 1);
    else if (grid) return;
    else if (e.key >= "0" && e.key <= "9" && Number(e.key) < n) select(Number(e.key));
    else if (e.key === "[" && n) select((active - 1 + n) % n);
    else if (e.key === "]" && n) select((active + 1) % n);
    else if (e.key === "h" || e.key === "H") setHighlight((h) => !h);
    else if (e.key === "Escape" && (live?.selection || live?.proposal || selection)) closeSelection();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const target = grid ? null : selection;
  const chatTarget = !repairing && target && editable(target) ? target : null;
  const context = repairing ? null : chatPick ?? chatTarget;
  const chatVariant = context && context === shownProposal ? item : undefined;
  const htmlPart = !repairing ? htmlParts[0] : undefined;
  const contextName = htmlPart?.label ?? (context ? chatPick?.label ?? (chatVariant && active ? chatVariant.label : chosen?.ancestors.at(-1)?.label ?? name) : undefined);
  return (
    <div class={`live-app kumu-light${panel || target ? " live-with-side" : ""}${grid ? " live-grid" : collapsed ? " live-collapsed" : ""}`} onClickCapture={(e) => { if (e.target instanceof Element && e.target.closest("a") && !e.target.closest(".live-slideshow, .live-home, .live-publish")) e.preventDefault(); }}>
      <header class="live-top">
        {home}
        <span class="live-brand">kumu</span>
        {!home && <Icon class="slides-mark" size={23} d={SERVICE_ICON.slides} />}
        {title}
        <SettingsButton /><WorkflowButton />
        {undoId && <Button class="live-undo" title={tr("Undo", "元に戻す")} onClick={() => void undo(undoId)}><Icon d="M9 5L4 10l5 5M4 10h10a6 6 0 0 1 6 6v3" /><span>{tr("Undo", "元に戻す (Undo)")}</span></Button>}
        <IconButton d={PAGE_ICON} label={tr("Page checks", "ページの点検")} aria-pressed={panel === "page"} onClick={() => setPanel(panel === "page" ? null : "page")} />
        {slideshow.controls}
        <PublishButton revision={canPublish ? input.revision : undefined} disabled={!!error || input.revision !== revision} />
        {canChat && <IconButton class="live-chat-toggle" d={CHAT_ICON} label={tr("Chat", "チャット")} aria-pressed={panel === "chat"} onClick={() => setPanel(panel === "chat" ? null : "chat")} />}
      </header>
      <nav class="live-rail" ref={rail} aria-label={tr("Pages", "ページの一覧")} hidden={collapsed && !grid}>
        {deck.pages.map((_, i) => {
          const ds = diagnostics.filter((d) => d.page === i + 1), errors = ds.filter((d) => d.severity === "error").length;
          return (
            <button key={i} type="button" class="live-thumb" aria-label={tr(`Page ${i + 1}`, `ページ ${i + 1}`)} aria-current={i === page}
              onClick={(e) => { go(i); if (grid && e.detail === 0) setGrid(false); }} onDblClick={() => setGrid(false)}>
              <span class="live-thumb-no">{i + 1}</span>
              <span class="live-page live-thumb-frame" style={{ aspectRatio: `${deck.pageSize.w} / ${deck.pageSize.h}` }}>
                {ready && (input.htmlPages ? <HtmlSlide page={input.htmlPages[i]!} thumbnail /> : <SvgView svg={rendered[i]!.svg} />)}
                {ds.length > 0 && <span class={`live-dot${errors ? " live-dot-error" : ""}`} title={errors ? tr(`Errors ${errors} · Warnings ${ds.length - errors}`, `要修正 ${errors}・要確認 ${ds.length - errors}`) : tr(`Warnings ${ds.length}`, `要確認 ${ds.length}`)}>{ds.length}</span>}
              </span>
            </button>
          );
        })}
      </nav>
      <div class="live-rail-tools">
        <IconButton d={grid ? STRIP_ICON : GRID_ICON} label={grid ? tr("Return to slide view", "スライド表示に戻る") : tr("Grid view", "一覧ビュー")} aria-pressed={grid} onClick={() => setGrid(!grid)} />
        {!grid && <IconButton d={collapsed ? RIGHT : LEFT} label={collapsed ? tr("Open sidebar", "サイドバーを開く") : tr("Close sidebar", "サイドバーを閉じる")} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)} />}
      </div>
      <div class="live-pager">
        <IconButton d={LEFT} label={tr("Previous page", "前のページ")} size={16} disabled={!page} onClick={() => go(page - 1)} />
        <span>{page + 1} / {count}</span>
        <IconButton d={RIGHT} label={tr("Next page", "次のページ")} size={16} disabled={page + 1 >= count} onClick={() => go(page + 1)} />
      </div>
      {!grid && <SlideStage input={input} go={go} page={page} svg={ready ? (item?.svg ?? rendered[page]?.svg ?? "") : ""} notes={rendered[page]?.notes ?? ""}
        htmlStart={highlight ? htmlPart?.start : undefined} onHtmlPick={parts => { setHtmlParts(parts); setPanel("chat"); }}
        pickable={!previewOnly && input === next && !repairing && !(item && active > 0)} chat={panel === "chat"} target={!repairing && highlight ? (panel === "chat" ? context : target) : null} onPick={(t, label) => {
          if (panel !== "chat") return void openTarget(t, page + 1);
          if (!editable(t)) return setToast({ message: tr("Chat cannot edit elements outside the page source.", "この要素はページの原稿にないためチャットでは編集できません"), error: true });
          if (target) closeSelection();
          setChatPick({ ...t, label: label || targetName(t) });
        }}
        banner={item && active > 0 ? <><span>{tr(`Previewing variant ${active} “${item.label}”. Apply it to change the source.`, `案 ${active}「${item.label}」を表示中（採用するまでソースは変わらない）`)}</span><Button onClick={() => select(0)}>{tr("Original (0)", "元の状態 (0)")}</Button></> : null} />}
      {panel === "page" && <PageChecks html={!!input.htmlPages} previewOnly={previewOnly} page={page} count={count} diagnostics={diagnostics} feedback={feedback} onClose={() => setPanel(null)} />}
      {!panel && target && <VariantPanel variants={variants} feedback={feedback} aspectRatio={`${deck.pageSize.w} / ${deck.pageSize.h}`}
        onChat={canChat && chatTarget ? () => setPanel("chat") : undefined} />}
      {canChat && <Chat buildError={error} visible={panel === "chat"} label={context || htmlPart ? tr("the selected element", "選択した要素") : tr("Slides", "スライド")}
        context={contextName && `P${page + 1} · ${contextName}`}
        action={<IconButton d={CLOSE_ICON} label={tr("Close (Esc)", "閉じる (Esc)")} onClick={() => setPanel(null)} />}
        target={{ page: page + 1, revision: input.revision, ...(chatVariant ? { proposalId: shownProposal?.id, variantId: chatVariant.id }
          : input.htmlPages ? { htmlStart: htmlPart?.start }
          : context && { element: { file: context.file, pointer: context.pointer } }) }}>
        {(context || htmlPart) && <div class="live-chips">
          {htmlParts.slice(1).reverse().map((part, i) => <button type="button" class="live-chip" key={part.start}
            title={tr("Select parent element", "親要素を選択")} onClick={() => setHtmlParts(htmlParts.slice(htmlParts.length - i - 1))}>{part.label}</button>)}
          <button type="button" class="live-chip" title={context ? targetName(context) : contextName} aria-label={tr("Deselect element", "要素の選択を外す")} onClick={() => {
            if (chatPick || htmlPart) clearPick();
            else closeSelection();
          }}><Icon d={ELEMENT_ICON} size={14} /><span>{contextName}</span><Icon d={CLOSE_ICON} size={14} /></button>
        </div>}
      </Chat>}
      {annotating && <Annotate item={annotating.item} prompt={draft} close={() => setAnnotating(null)} send={(marks, prompt) => sendFeedback(annotating.proposalId, annotating.item, marks, prompt)} />}
      {slideshow.presentation}
      {toast && (
        <div class={`live-toast${toast.error ? " live-toast-error" : ""}`} role={toast.error ? "alert" : "status"}>
          <span>{toast.message}</span>
          {toast.undo && <Button primary onClick={() => { const id = toast.undo; setToast(null); void undo(id); }}>{tr("Undo", "元に戻す (Undo)")}</Button>}
          <button type="button" class="live-toast-close" aria-label={tr("Close", "閉じる")} onClick={() => setToast(null)}>×</button>
        </div>
      )}
    </div>
  );
}
