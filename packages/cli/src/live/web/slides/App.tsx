// スライドの編集画面：左にページの一覧、中央に選んだページ、右に要素の案・指示・点検。
// 選択と開いている案はサーバーが持ち（state）、画面に残すのは見ているページ・表示中の案・書きかけの指示だけにする。
import { Fragment, type ComponentChildren } from "preact";
import { SettingsButton } from "../settings.tsx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { codePoints } from "@kumu/core/py";
import { Button, DiagnosticList, FeedbackStatus, Icon, IconButton, SERVICE_ICON, LintBadge, PromptBox, Spinner, SvgView, lintText, nodesAt, tr } from "@kumu/ui";
import type { ViewerInput } from "@kumu/render/viewer";
import { loadWebFonts } from "@kumu/render/webfonts";
import type { Annotations } from "../../../live-feedback.ts";
import type { CompareItem } from "../../../variants/evaluate.ts";
import type { SlidesState } from "../../server/slides.ts";
import { call, useApi } from "../api.ts";
import { Chat, CHAT_ICON } from "../Chat.tsx";
import { hashPage, SlideViewer, useRenderedPages } from "../viewer.tsx";
import { Annotate } from "./Annotate.tsx";
import { createPicker, unionRect, type Target } from "./hit.ts";
import { slideZoom } from "./zoom.ts";

const PAGE_ICON = "M7 3h7l5 5v13H7zM14 3v5h5", ELEMENT_ICON = "M4 4l7 17 2.5-7.5L21 11z", CLOSE_ICON = "M6 6l12 12M18 6L6 18";
const GRID_ICON = "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z";
const STRIP_ICON = "M3 4h18v16H3zM9 4v16M3 9h6M3 15h6", LEFT = "M15 6l-6 6 6 6", RIGHT = "M9 6l6 6-6 6";
const EMPTY: SlidesState = { selection: null, proposal: null, building: false, buildError: "", undo: null, feedback: [] };
const short = (t: Target) => `${t.file.split(/[\\/]/).pop() ?? t.file}#${t.pointer}`;

/** 案の書体も、ページと同じく Google Fonts から読む（案で初めて使う書体・字もそろえてから見せる） */
async function loadVariantFonts(svgs: string[]): Promise<void> {
  const need = new Map<string, Set<string>>();
  for (const svg of svgs) {
    for (const span of Array.from(new DOMParser().parseFromString(svg, "image/svg+xml").querySelectorAll("tspan[font-family]"))) {
      const key = `${span.getAttribute("font-family")!.replace(/^["']|["']$/g, "")}:${span.getAttribute("font-weight") ?? "400"}`;
      const chars = need.get(key) ?? new Set<string>();
      for (const c of span.textContent ?? "") chars.add(c);
      need.set(key, chars);
    }
  }
  await loadWebFonts(need).catch(() => {}); // 取れない書体はブラウザーの代わりの書体で描く
}

// 自動案だけを ID で訳す。Agent が付けた名前や説明は同じ ID でも原文を使う。
const variantText: Readonly<Record<string, [string, string]>> = {
  original: ["Original", "Current source JSON"],
  panel: ["Light background", "Group the content on a light PANEL background."],
  "accent-bar": ["Left accent bar", "Add an ACCENT bar to the left edge of each rectangular card."],
  inverse: ["Dark background", "Use an INVERSE fill to emphasize the content."],
  align: ["Change alignment", "Switch between left and center alignment."],
  borders: ["Change borders", "Switch between grid lines and horizontal rules."],
  zebra: ["Alternate row colors", "Toggle alternating row backgrounds."],
  "mark-shape": ["Change number markers", "Switch between circles and rounded rectangles."],
  gap: ["Change spacing", "Increase or reduce spacing between items."],
  "ratio-2-1": ["Wider left column (2:1)", "Give the left column twice the width of the right."],
  "ratio-1-2": ["Wider right column (1:2)", "Give the right column twice the width of the left."],
  columns: ["Change columns", "Rearrange the same items in a different number of columns."],
  orientation: ["Change orientation", "Switch between horizontal and vertical bars."],
  ticks: ["Toggle tick marks", "Show or hide axis ticks alongside the bar values."],
  border: ["Toggle image border", "Show or hide a light border around the image."],
};

type Toast = { message: string; error?: boolean; undo?: string };

type SlidesInput = ViewerInput & { pageSources?: Record<string, string>[] };

export function SlidesApp({ input, title, feedback, error, revision, state: live, home }: { home: ComponentChildren; error: string; input: SlidesInput; title: string; feedback: boolean; revision?: string; state: SlidesState | null }) {
  const { slidesApi: api } = useApi();
  const state = live ?? EMPTY, deck = input.deck, count = deck.pages.length, diagnostics = input.diagnostics ?? [];
  const { ready, rendered } = useRenderedPages(input);

  const [page, setPage] = useState(() => Math.max(0, Math.min(count - 1, hashPage())));
  const [grid, setGrid] = useState(false), [collapsed, setCollapsed] = useState(false);
  const [panel, setPanel] = useState<"chat" | "page" | null>(null);
  const [chatPick, setChatPick] = useState<(Target & { label: string }) | null>(null);
  const [active, setActive] = useState(0);
  const [readyId, setReadyId] = useState<string>();
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<(Target & { page: number }) | null>(null);
  const [highlight, setHighlight] = useState(true);
  const [details, setDetails] = useState(false);
  const [annotating, setAnnotating] = useState<{ proposalId: string; item: CompareItem } | null>(null);
  const [showing, setShowing] = useState<"" | "window" | "full">("");
  const [menu, setMenu] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [sending, setSending] = useState(false);
  const show = useRef<HTMLDivElement>(null), menuGroup = useRef<HTMLDivElement>(null), rail = useRef<HTMLElement>(null);
  const selectionRequest = useRef(0);
  const selectionUpdates = useRef(Promise.resolve());
  useEffect(() => () => { selectionRequest.current++; }, []);
  // 送信時の競合検査にはデッキ全体の版を使うが、別ページの保存で指示の対象は外さない。
  const repairing = !!error && !feedback;
  const sources = input.pageSources?.[page];
  const editable = (t: Target) => !!sources && Object.hasOwn(sources, t.file);
  useLayoutEffect(() => { setChatPick(null); }, [page, JSON.stringify(sources), grid, panel, repairing]);
  useLayoutEffect(() => {
    if (panel === "chat") document.querySelector<HTMLTextAreaElement>(".live-chat textarea")?.focus({ preventScroll: true });
  }, [panel, chatPick]);

  useEffect(() => { if (page > count - 1) go(count - 1); }, [count]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.undo ? 15_000 : 5_000); return () => clearTimeout(t); }, [toast]);

  const proposal = state.proposal, selection = state.selection;
  const firstState = useRef(true);
  const here = <T extends { page: number }>(t: T | null | undefined): T | null => (t?.page === page + 1 ? t : null);
  // 新しい案が届いたら、その案の書体をそろえてから見せる。Agent の提案は案 1 から、組み込みの変換は元の状態から見せる
  useEffect(() => {
    if (!live) return;
    // 初回の状態に残っている比較案は、検索などで指定されたページを上書きしない。
    const keepPage = firstState.current && /^#p\d+$/.test(location.hash);
    firstState.current = false;
    if (!proposal) return;
    if (proposal.byAgent) { setGrid(false); setPanel(null); }
    setActive(proposal.byAgent ? Math.min(1, proposal.variants.length) : 0);
    setDraft("");
    if (!keepPage && proposal.page !== page + 1) go(proposal.page - 1);
    let on = true;
    void loadVariantFonts([proposal.original, ...proposal.variants].map((v) => v.svg)).then(() => { if (on) setReadyId(proposal.id); });
    return () => { on = false; };
  }, [live !== null, proposal?.id]);
  useEffect(() => { if (!selection) setDraft(""); }, [selection]);

  const shownProposal = here(proposal);
  const items: CompareItem[] = shownProposal && readyId === shownProposal.id ? [shownProposal.original, ...shownProposal.variants] : [];
  if (document.documentElement.lang === "en" && shownProposal) {
    for (const [i, it] of items.entries()) {
      const text = variantText[it.id];
      if (text && (!shownProposal.byAgent || i === 0)) items[i] = { ...it, label: text[0], description: text[1] };
    }
  }
  const item = items[active];
  const loading = !!(here(picked) || (here(selection) && state.building) || (shownProposal && readyId !== shownProposal.id));

  function go(i: number): void {
    if (!count) return;
    const next = Math.max(0, Math.min(count - 1, i));
    setPage(next);
    history.replaceState(null, "", `#p${next + 1}`);
  }
  // 一覧にフォーカスがあれば表示中のページへ移す（前のページに枠が残らない）
  useLayoutEffect(() => {
    const buttons = rail.current?.querySelectorAll<HTMLButtonElement>("button");
    const b = buttons?.[page];
    b?.scrollIntoView?.({ block: "nearest" });
    if (b && Array.from(buttons!).includes(document.activeElement as HTMLButtonElement)) b.focus({ preventScroll: true });
  }, [page, grid, collapsed]);

  const fail = (e: unknown) => setToast({ message: (e as Error).message, error: true });
  // 本文の到着順も応答順も保証されないので、選択・案の作成・解除を操作した順に送る
  function updateSelection<T>(update: () => Promise<T>): Promise<T> {
    const result = selectionUpdates.current.then(update);
    selectionUpdates.current = result.then(() => {}, () => {});
    return result;
  }
  async function openTarget(t: Target, pageNo: number): Promise<void> {
    const request = ++selectionRequest.current;
    setPanel(null);
    setPicked({ ...t, page: pageNo });
    try {
      await updateSelection(async () => {
        if (request !== selectionRequest.current) return;
        const { selection: s } = await call(api.selection.$put({ json: { file: t.file, pointer: t.pointer, page: pageNo } }));
        if (request !== selectionRequest.current) return;
        if (s.editable) await call(api.proposals.$post({ json: { file: s.file, pointer: s.pointer, page: s.page } }));
      });
    } catch (e) { if (request === selectionRequest.current) fail(e); }
    finally { if (request === selectionRequest.current) setPicked(null); }
  }
  function closeSelection(): void {
    selectionRequest.current++;
    setPicked(null);
    void updateSelection(() => call(api.selection.$delete())).catch(fail);
  }
  async function adopt(it: CompareItem): Promise<void> {
    const p = shownProposal;
    if (!p) return;
    try {
      const r = await call(api.apply.$post({ json: { file: p.file, pointer: p.pointer, value: it.value, baseHash: p.baseHash, proposalId: p.id, variantId: it.id } }));
      setToast({ message: tr(`Applied ${it.label}`, `反映しました (${it.label})`), undo: r.undoId });
    } catch (e) { fail(e); }
  }
  async function undo(id?: string): Promise<void> {
    try { await call(api.undo.$post({ json: id ? { undoId: id } : {} })); setToast({ message: tr("Undid the last change", "直前の変更を元に戻しました") }); }
    catch (e) { fail(e); }
  }
  async function sendFeedback(proposalId: string, it: CompareItem, marks: Annotations, prompt: string): Promise<void> {
    await call(api.feedback.$post({ json: { proposalId, variantId: it.id, prompt, ...marks } }));
  }
  async function sendText(): Promise<void> {
    if (!item || !shownProposal || sending) return;
    const prompt = draft;
    setSending(true);
    try { await sendFeedback(shownProposal.id, item, { comments: [], strokes: [] }, prompt); setDraft((d) => (d === prompt ? "" : d)); }
    catch (e) { fail(e); }
    finally { setSending(false); }
  }
  function select(i: number): void { if (i >= 0 && i < items.length) setActive(i); }

  // スライドショー：viewer SDK の部品で見せる（編集画面と同じ描く部品を使う）
  function startShow(full: boolean): void {
    if (showing || !count) return;
    setMenu(false);
    setShowing(full ? "full" : "window");
  }
  // 入力欄の Enter 送信やボタンの既定動作より先に、スライドショー専用のキーを受け取る。
  useLayoutEffect(() => {
    if (annotating || showing) return;
    const present = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest("dialog")) return;
      if (e.key !== "Enter" || (!e.metaKey && !e.ctrlKey) || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      startShow(false);
    };
    window.addEventListener("keydown", present, true);
    return () => window.removeEventListener("keydown", present, true);
  }, [annotating, showing, count]);
  useLayoutEffect(() => {
    if (!showing) return;
    const el = show.current!;
    el.querySelector<HTMLElement>(".kumu-viewer")?.focus();
    if (showing === "full" && document.fullscreenEnabled) void el.requestFullscreen?.().catch(() => {});
  }, [showing]);
  function endShow(): void {
    setShowing("");
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }
  // 全画面で始めたときは Esc をブラウザーが取るので、全画面が解けたら編集画面に戻る
  useEffect(() => {
    const on = () => { if (!document.fullscreenElement && showing === "full") endShow(); };
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, [showing]);

  // キーの操作。今の値を ref で読む（登録し直さない）
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (annotating) { if (e.key === "Escape") { setAnnotating(null); e.preventDefault(); } return; }
    if (showing) { if (e.key === "Escape" && !e.defaultPrevented) { endShow(); e.preventDefault(); } return; } // viewer が閉じたメニュー・ペンの Esc は preventDefault が付く
    if (e.key === "Escape" && menu) { setMenu(false); e.preventDefault(); return; }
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
    else if (e.key === "Escape" && (selection || proposal || picked)) closeSelection();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    const outside = (e: PointerEvent) => { if (!menuGroup.current?.contains(e.target as Node)) setMenu(false); };
    window.addEventListener("keydown", on);
    document.addEventListener("pointerdown", outside);
    return () => { window.removeEventListener("keydown", on); document.removeEventListener("pointerdown", outside); };
  }, []);

  const lastSent = state.feedback.at(-1);
  // 押した直後は、サーバーの選択が届く前から押した要素を見せる
  const pending = here(picked), chosen = pending ? null : here(selection);
  const target = grid ? null : pending ?? here(proposal) ?? chosen;
  const chatTarget = !repairing && target && editable(target) ? target : null;
  const context = repairing ? null : chatPick ?? chatTarget;
  const chatVariant = context && context === shownProposal ? item : undefined;
  const name = pending ? short(pending) : shownProposal?.target ?? chosen?.target ?? (target ? short(target) : "");
  const contextName = context ? chatPick?.label ?? (chatVariant && active ? chatVariant.label : chosen?.ancestors.at(-1)?.label ?? name) : undefined;
  return (
    <div class={`live-app kumu-light${panel || target ? " live-with-side" : ""}${grid ? " live-grid" : collapsed ? " live-collapsed" : ""}`} onClickCapture={(e) => { if (e.target instanceof Element && e.target.closest("a") && !e.target.closest(".live-slideshow, .live-home")) e.preventDefault(); }}>
      <header class="live-top">
        {home}
        <span class="live-brand">kumu</span>
        {!home && <Icon class="slides-mark" size={23} d={SERVICE_ICON.slides} />}
        <strong class="live-title">{title || deck.title}</strong>
        <SettingsButton />
        {state.undo && <Button class="live-undo" title={tr("Undo", "元に戻す")} onClick={() => void undo(state.undo!.id)}><Icon d="M9 5L4 10l5 5M4 10h10a6 6 0 0 1 6 6v3" /><span>{tr("Undo", "元に戻す (Undo)")}</span></Button>}
        <IconButton d={PAGE_ICON} label={tr("Page checks", "ページの点検")} aria-pressed={panel === "page"} onClick={() => setPanel(panel === "page" ? null : "page")} />
        <div class="live-show" ref={menuGroup}>
          <Button class="live-show-start" title={tr("Present in this window (⌘/Ctrl + Enter). Press Esc to return to the editor.", "ウィンドウの中でスライドショーを開始（⌘/Ctrl + Enter）。Esc で編集画面に戻る")} onClick={() => startShow(false)}><Icon d="M6 4l13 8-13 8z" size={16} /><span>{tr("Slideshow", "スライドショー")}</span></Button>
          <Button class="live-show-more" aria-label={tr("Slideshow options", "スライドショーの開始の仕方")} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon d="M6 9l6 6 6-6" size={16} /></Button>
          <div class="live-menu" role="menu" hidden={!menu}>
            <MenuItem title={tr("Present in this window", "ウィンドウの中で開始")} detail={tr("Show slides in place of the editor", "編集画面の代わりにスライドを表示する")} keys="⌘/Ctrl+Enter" onClick={() => startShow(false)} />
            <MenuItem title={tr("Present full screen", "全画面で開始")} detail={tr("Use the full screen (Esc to exit)", "画面全体にスライドを表示する（Esc で戻る）")} onClick={() => startShow(true)} />
          </div>
        </div>
        {!feedback && <IconButton class="live-chat-toggle" d={CHAT_ICON} label={tr("Chat", "チャット")} aria-pressed={panel === "chat"} onClick={() => setPanel(panel === "chat" ? null : "chat")} />}
      </header>
      <nav class="live-rail" ref={rail} aria-label={tr("Pages", "ページの一覧")} hidden={collapsed && !grid}>
        {deck.pages.map((_, i) => {
          const ds = diagnostics.filter((d) => d.page === i + 1), errors = ds.filter((d) => d.severity === "error").length;
          return (
            <button key={i} type="button" class="live-thumb" aria-label={tr(`Page ${i + 1}`, `ページ ${i + 1}`)} aria-current={i === page}
              onClick={(e) => { go(i); if (grid && e.detail === 0) setGrid(false); }} onDblClick={() => setGrid(false)}>
              <span class="live-thumb-no">{i + 1}</span>
              <span class="live-page live-thumb-frame" style={{ aspectRatio: `${deck.pageSize.w} / ${deck.pageSize.h}` }}>
                {ready && <SvgView svg={rendered[i]!.svg} />}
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
      {!grid && <Stage input={input} page={page} svg={ready ? (item?.svg ?? rendered[page]?.svg ?? "") : ""} notes={rendered[page]?.notes ?? ""}
        pickable={!repairing && !(item && active > 0)} chat={panel === "chat"} target={!repairing && highlight ? (panel === "chat" ? context : target) : null} onPick={(t, label) => {
          if (panel !== "chat") return void openTarget(t, page + 1);
          if (!editable(t)) return setToast({ message: tr("Chat cannot edit elements outside the page source.", "この要素はページの原稿にないためチャットでは編集できません"), error: true });
          if (target) closeSelection();
          setChatPick({ ...t, label: label || short(t) });
        }}
        banner={item && active > 0 ? <><span>{tr(`Previewing variant ${active} “${item.label}”. Apply it to change the source.`, `案 ${active}「${item.label}」を表示中（採用するまでソースは変わらない）`)}</span><Button onClick={() => select(0)}>{tr("Original (0)", "元の状態 (0)")}</Button></> : null} />}
      {(panel === "page" || (!panel && target)) && <aside class="live-side">
        {panel !== "page" ? <>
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
            {!feedback && chatTarget && <Button class="live-chat-edit" onClick={() => setPanel("chat")}><Icon d={CHAT_ICON} size={17} />{tr("Edit in chat", "チャットで修正")}</Button>}
            {loading ? <><Section title={tr("Variants", "案")} /><Spinner>{tr("Preparing variants…", "代替案を用意しています…")}</Spinner></>
              : !items.length ? <><Section title={tr("Variants", "案")} /><div class="live-reason">{state.buildError || (chosen?.reason && tr("Themes, reference ledgers and files outside the deck are read-only.", chosen.reason)) || tr("This element cannot be edited.", "この要素は編集できない")}</div></>
                : (
                  <>
                    <Section title={tr(`Variants (${shownProposal!.variants.length})`, `案 ${shownProposal!.variants.length}`)} hint={tr("Switch with 0–9 or [ ]. Press H to highlight.", "0〜9・[ ] で切り替え、H で選択範囲")} />
                    <div class="live-cards">
                      {items.map((it, i) => (
                        <button key={it.id} type="button" class="live-card" aria-pressed={i === active} title={it.description || it.label} onClick={() => select(i)}>
                          <span class="live-page live-card-frame" style={{ aspectRatio: `${deck.pageSize.w} / ${deck.pageSize.h}` }}>
                            <SvgView svg={it.svg} />
                            {it.errors || it.warnings ? <LintBadge item={it} original={i === 0} class="live-corner" />
                              : <span class="live-ok live-corner" title={lintText(it, i === 0)} aria-label={lintText(it, i === 0)}><Icon d="M5 12l4 4 10-10" size={12} /></span>}
                          </span>
                          <span class="live-card-label">{i} {i === 0 ? tr("Original", "元の状態") : it.label}</span>
                        </button>
                      ))}
                    </div>
                    {shownProposal!.rejected?.length ? (
                      <div class="live-rejected">
                        <strong>{tr("Variants that failed to build · ", "組めないため除いた案 ")}{shownProposal!.rejected.length}</strong>
                        {shownProposal!.rejected.map((r) => <div key={r.id}>• {r.id} ({r.label}): {r.error}</div>)}
                      </div>
                    ) : null}
                    {item && (
                      <div class="live-actions">
                        <div class="live-sub">{item.description || (active === 0 ? tr("Current source", "現在のソース") : item.label)}</div>
                        <div class="live-row">
                          {active > 0 && <Button primary onClick={() => void adopt(item)}>{tr("Apply variant", "この案を採用")}</Button>}
                          {feedback && <Button onClick={() => setAnnotating({ proposalId: shownProposal!.id, item })}>{tr("Annotate", "コメント・手書き")}</Button>}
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
                        <FeedbackStatus status={lastSent?.status} />
                      </>
                    )}
                  </>
                )}
          </div>
        </> : <>
          <PanelHead icon={PAGE_ICON} title={tr(`Page ${page + 1} / ${count}`, `ページ ${page + 1} / ${count}`)} onClose={() => setPanel(null)} />
          <div class="live-panel-body">
            <div class="live-hint">{tr("Click an element to compare and apply variants.", "ページの要素をクリックすると選べます。選んだ要素の案を見比べ、反映できます。")}{feedback ? tr(" You can also send instructions to the agent.", "Agent に指示を送ることもできます。") : ""}</div>
            <Section title={tr(`Checks (${diagnostics.filter((d) => d.page === page + 1 || d.page === 0).length})`, `点検 ${diagnostics.filter((d) => d.page === page + 1 || d.page === 0).length}`)} />
            <DiagnosticList items={diagnostics.filter((d) => d.page === page + 1 || d.page === 0)} />
          </div>
        </>}
      </aside>}
      {!feedback && <Chat buildError={error} visible={panel === "chat"} label={context ? tr("the selected element", "選択した要素") : tr("Slides", "スライド")}
        context={contextName && `P${page + 1} · ${contextName}`}
        heading={`${grid ? tr("Selected", "選択中") : tr("Viewing", "表示中")} ${page + 1} / ${count}`}
        action={<IconButton d={CLOSE_ICON} label={tr("Close (Esc)", "閉じる (Esc)")} onClick={() => setPanel(null)} />}
        target={{ page: page + 1, revision, ...(chatVariant ? { proposalId: shownProposal?.id, variantId: chatVariant.id }
          : context && { element: { file: context.file, pointer: context.pointer } }) }}>
        {context && <div class="live-chips">
          <button type="button" class="live-chip" title={short(context)} aria-label={tr("Deselect element", "要素の選択を外す")} onClick={() => {
            if (chatPick) setChatPick(null);
            else closeSelection();
          }}><Icon d={ELEMENT_ICON} size={14} /><span>{contextName}</span><Icon d={CLOSE_ICON} size={14} /></button>
        </div>}
      </Chat>}
      {annotating && <Annotate item={annotating.item} prompt={draft} close={() => setAnnotating(null)} send={(marks, prompt) => sendFeedback(annotating.proposalId, annotating.item, marks, prompt)} />}
      {showing && <div class="live-slideshow" ref={show}><SlideViewer input={input} start={page} onPage={(i) => go(i)} /></div>}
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

function MenuItem({ title, detail, keys, onClick }: { title: string; detail: string; keys?: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" class="live-menu-item" onClick={onClick}>
      <span class="live-grow"><span>{title}</span><span class="live-sub">{detail}</span></span>
      {keys && <span class="live-sub">{keys}</span>}
    </button>
  );
}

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

/** 中央のページ。要素の上にホバーの枠を出し、クリックで選ぶ（案を見ている間は選ばせない。選んだ所がソースにない） */
function Stage({ input, page, svg, notes, pickable, chat, target, onPick, banner }: {
  input: ViewerInput; page: number; svg: string; notes: string; pickable: boolean; chat: boolean; target: Target | null; onPick: (t: Target, label: string) => void; banner: ComponentChildren;
}) {
  const deck = input.deck, area = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), tag = useRef<HTMLDivElement>(null);
  const hide = () => { if (box.current) box.current.hidden = true; };
  const { slidesApi: api } = useApi();
  useLayoutEffect(() => slideZoom(area.current!, frame.current!, hide), []);
  // 要素の一覧はデッキが替わるたびに聞き直す（直した原稿で場所が変わる）
  const elementsOf = useMemo(() => new Map<string, Set<string>>(), [input]), asked = useMemo(() => new Set<string>(), [input]);
  const picker = useRef<ReturnType<typeof createPicker> | null>(null);
  useLayoutEffect(() => {
    if (!pickable) return hide();
    const svgNode = frame.current!.querySelector<SVGSVGElement>(".kumu-svg-page");
    picker.current = svgNode ? createPicker(svgNode, frame.current!, elementsOf) : null;
    for (const file of picker.current?.files() ?? []) {
      if (asked.has(file)) continue;
      asked.add(file); // 一覧が届くまでは、押した場所のまま選ぶ（サーバーが要素に上げる）
      void call(api.inspect.$get({ query: { file, pointer: "", page: String(page + 1) } }))
        .then((r) => { elementsOf.set(file, new Set(r.elements)); picker.current?.reset(); }, () => asked.delete(file));
    }
  });
  const pick = (e: MouseEvent) => (pickable ? picker.current?.pick(e, chat) ?? null : null);
  return (
    <main class="live-stage">
      {banner && <div class="live-banner" role="status">{banner}</div>}
      <div ref={area} class="live-area" onScroll={hide}>
        <div ref={frame} class={`live-page live-stage-frame${pickable ? "" : " live-nopick"}`} style={{ aspectRatio: `${deck.pageSize.w} / ${deck.pageSize.h}`, width: `calc(min(100cqw, 100cqh * ${deck.pageSize.w} / ${deck.pageSize.h}) * var(--slide-zoom, 1))` }}
          onPointerMove={(e) => {
            if (e.pointerType === "touch") return;
            const h = pick(e), svgNode = frame.current!.querySelector<SVGSVGElement>(".kumu-svg-page");
            const r = h && !h.root && elementsOf.get(h.file)?.size && svgNode ? unionRect(svgNode, h.pointer, h.file) : null;
            if (!h || !r) return hide();
            const c = frame.current!.getBoundingClientRect();
            Object.assign(box.current!.style, { left: `${r.left - c.left}px`, top: `${r.top - c.top}px`, width: `${r.width}px`, height: `${r.height}px` });
            box.current!.hidden = false;
            tag.current!.textContent = short(h);
          }}
          onPointerLeave={hide}
          onClick={(e) => {
            const h = pick(e);
            if (!h) return;
            const svgNode = frame.current!.querySelector<SVGSVGElement>(".kumu-svg-page");
            const text = chat && svgNode && !h.root ? nodesAt(svgNode, h.pointer, h.file).find((n) => n.textContent?.trim())?.textContent : "";
            onPick(h, codePoints(text?.trim() ?? "").slice(0, 48).join(""));
          }}>
          {svg && <SvgView svg={svg} highlight={target} key={page} />}
          <div ref={box} class="live-hover" hidden><div ref={tag} class="live-hover-tag" /></div>
        </div>
      </div>
      {notes && <div class="live-notes" aria-label={tr("Notes", "ノート")}>{notes}</div>}
    </main>
  );
}
