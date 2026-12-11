// スライドの編集画面：左にページの一覧、中央に選んだページ、右に要素の案・指示・点検。
// 選択と開いている案はサーバーが持ち（state）、画面に残すのは見ているページ・表示中の案・書きかけの指示だけにする。
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, DiagnosticList, FeedbackStatus, Icon, IconButton, LintBadge, PromptBox, Spinner, SvgView, lintText } from "@kumu/ui";
import { createRenderer, type ViewerInput } from "@kumu/slides-render/viewer";
import { loadWebFonts } from "@kumu/slides-render/webfonts";
import type { Annotations } from "../../../live-feedback.ts";
import type { CompareItem } from "../../../variants.ts";
import type { SlidesState } from "../../server/slides.ts";
import { call, slidesApi as api } from "../api.ts";
import { SlideViewer } from "../viewer.tsx";
import { Annotate } from "./Annotate.tsx";
import { createPicker, unionRect, type Target } from "./hit.ts";

const PAGE_ICON = "M7 3h7l5 5v13H7zM14 3v5h5", ELEMENT_ICON = "M4 4l7 17 2.5-7.5L21 11z", CLOSE_ICON = "M6 6l12 12M18 6L6 18";
const EMPTY: SlidesState = { selection: null, proposal: null, building: false, buildError: "", undo: null, feedback: [] };
const hashPage = (): number => { const m = /^#p(\d+)$/.exec(location.hash); return m ? Number(m[1]) - 1 : 0; };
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

type Toast = { message: string; error?: boolean; undo?: string };

/** feedback が false なら、Agent への指示の欄（指示・コメント・手書き）を出さない（kumu live --feedback のときだけ受け付ける） */
export function SlidesApp({ input, title, feedback, state: live }: { input: ViewerInput; title: string; feedback: boolean; state: SlidesState | null }) {
  const state = live ?? EMPTY, deck = input.deck, count = deck.pages.length, diagnostics = input.diagnostics ?? [];
  const renderer = useMemo(() => createRenderer({ resolveImage: (u) => input.images?.[u] ?? null }), [input.images]);
  // 行は書体の字幅で決めるので、最初は書体がそろってから描く。保存のあとは前の絵を残したまま、そろったら描き直す
  const [ready, setReady] = useState(false), [fontsTick, setFontsTick] = useState(0);
  useEffect(() => { let on = true; void renderer.ready(deck).catch(() => ({})).then(() => { if (on) { setReady(true); setFontsTick((t) => t + 1); } }); return () => { on = false; }; }, [renderer, deck]);
  const rendered = useMemo(() => deck.pages.map((_, i) => renderer.renderPage(deck, i)), [renderer, deck, fontsTick]);

  const [page, setPage] = useState(() => Math.max(0, Math.min(count - 1, hashPage())));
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

  useEffect(() => { if (page > count - 1) setPage(Math.max(0, count - 1)); }, [count]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.undo ? 15_000 : 5_000); return () => clearTimeout(t); }, [toast]);

  const proposal = state.proposal, selection = state.selection;
  const here = <T extends { page: number }>(t: T | null | undefined): T | null => (t?.page === page + 1 ? t : null);
  // 新しい案が届いたら、その案の書体をそろえてから見せる。Agent の提案は案 1 から、組み込みの変換は元の状態から見せる
  useEffect(() => {
    if (!proposal) return;
    setActive(proposal.byAgent ? Math.min(1, proposal.variants.length) : 0);
    setDraft("");
    setDetails(false);
    if (proposal.page !== page + 1) go(proposal.page - 1);
    let on = true;
    void loadVariantFonts([proposal.original, ...proposal.variants].map((v) => v.svg)).then(() => { if (on) setReadyId(proposal.id); });
    return () => { on = false; };
  }, [proposal?.id]);
  useEffect(() => { if (!selection) setDraft(""); }, [selection]);

  const shownProposal = here(proposal);
  const items: CompareItem[] = shownProposal && readyId === shownProposal.id ? [shownProposal.original, ...shownProposal.variants] : [];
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
  }, [page]);

  const fail = (e: unknown) => setToast({ message: (e as Error).message, error: true });
  // 本文の到着順も応答順も保証されないので、選択・案の作成・解除を操作した順に送る
  function updateSelection<T>(update: () => Promise<T>): Promise<T> {
    const result = selectionUpdates.current.then(update);
    selectionUpdates.current = result.then(() => {}, () => {});
    return result;
  }
  async function openTarget(t: Target, pageNo: number): Promise<void> {
    const request = ++selectionRequest.current;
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
      setToast({ message: `反映しました (${it.label})`, undo: r.undoId });
    } catch (e) { fail(e); }
  }
  async function undo(id?: string): Promise<void> {
    try { await call(api.undo.$post({ json: id ? { undoId: id } : {} })); setToast({ message: "直前の変更を元に戻しました" }); }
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
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { startShow(false); e.preventDefault(); return; }
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
    const n = items.length;
    if (["ArrowDown", "ArrowRight", "PageDown"].includes(e.key)) go(page + 1);
    else if (["ArrowUp", "ArrowLeft", "PageUp"].includes(e.key)) go(page - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(count - 1);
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
  const target = pending ?? here(proposal) ?? chosen;
  const name = pending ? short(pending) : shownProposal?.target ?? chosen?.target ?? (target ? short(target) : "");
  return (
    <div class="live-app" onClickCapture={(e) => { if (e.target instanceof Element && e.target.closest("a") && !e.target.closest(".live-slideshow")) e.preventDefault(); }}>
      <header class="live-top">
        <span class="live-brand">KUMU / LIVE</span>
        <strong class="live-title">{title || deck.title}</strong>
        {state.undo && <Button onClick={() => void undo(state.undo!.id)}>元に戻す (Undo)</Button>}
        <div class="live-show" ref={menuGroup}>
          <Button primary class="live-show-start" title="ウィンドウの中でスライドショーを開始（⌘/Ctrl + Enter）。Esc で編集画面に戻る" onClick={() => startShow(false)}>▶ スライドショー</Button>
          <Button primary class="live-show-more" aria-label="スライドショーの開始の仕方" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>▾</Button>
          <div class="live-menu" role="menu" hidden={!menu}>
            <MenuItem title="ウィンドウの中で開始" detail="編集画面の代わりにスライドを表示する" keys="⌘/Ctrl+Enter" onClick={() => startShow(false)} />
            <MenuItem title="全画面で開始" detail="画面全体にスライドを表示する（Esc で戻る）" onClick={() => startShow(true)} />
          </div>
        </div>
      </header>
      <nav class="live-rail" ref={rail} aria-label="ページの一覧">
        {deck.pages.map((_, i) => {
          const ds = diagnostics.filter((d) => d.page === i + 1), errors = ds.filter((d) => d.severity === "error").length;
          return (
            <button key={i} type="button" class="live-thumb" aria-label={`ページ ${i + 1}`} aria-current={i === page} onClick={() => go(i)}>
              <span class="live-thumb-no">{i + 1}</span>
              <span class="live-page live-thumb-frame" style={{ aspectRatio: `${deck.pageSize.w} / ${deck.pageSize.h}` }}>
                {ready && <SvgView svg={rendered[i]!.svg} />}
                {ds.length > 0 && <span class={`live-dot${errors ? " live-dot-error" : ""}`} title={errors ? `要修正 ${errors}・要確認 ${ds.length - errors}` : `要確認 ${ds.length}`}>{ds.length}</span>}
              </span>
            </button>
          );
        })}
      </nav>
      <Stage input={input} page={page} svg={ready ? (item?.svg ?? rendered[page]?.svg ?? "") : ""} notes={rendered[page]?.notes ?? ""}
        pickable={!(item && active > 0)} target={highlight ? target : null} onPick={(t) => void openTarget(t, page + 1)}
        banner={item && active > 0 ? <><span>案 {active}「{item.label}」を表示中（採用するまでソースは変わらない）</span><Button onClick={() => select(0)}>元の状態 (0)</Button></> : null} />
      <aside class="live-side">
        {target ? (
          <>
            <PanelHead icon={ELEMENT_ICON} title={shownProposal?.title ?? "選択中の要素"} onClose={closeSelection} />
            <div class="live-name">
              <code title={name}>{name}</code>
              <Button onClick={() => { void navigator.clipboard?.writeText(name).then(() => setToast({ message: `コピー: ${name}` }), () => setToast({ message: name })); }}>コピー</Button>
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
            {loading ? <><Section title="案" /><Spinner>代替案を用意しています…</Spinner></>
              : !items.length ? <><Section title="案" /><div class="live-reason">{state.buildError || chosen?.reason || "この要素は編集できない"}</div></>
                : (
                  <>
                    <Section title={`案 ${shownProposal!.variants.length}`} hint="0〜9・[ ] で切り替え、H で選択範囲" />
                    <div class="live-cards">
                      {items.map((it, i) => (
                        <button key={it.id} type="button" class="live-card" aria-pressed={i === active} title={it.description || it.label} onClick={() => select(i)}>
                          <span class="live-page live-card-frame" style={{ aspectRatio: `${deck.pageSize.w} / ${deck.pageSize.h}` }}>
                            <SvgView svg={it.svg} />
                            {it.errors || it.warnings ? <LintBadge item={it} original={i === 0} class="live-corner" />
                              : <span class="live-ok live-corner" title={lintText(it, i === 0)} aria-label={lintText(it, i === 0)}><Icon d="M5 12l4 4 10-10" size={12} /></span>}
                          </span>
                          <span class="live-card-label">{i} {i === 0 ? "元の状態" : it.label}</span>
                        </button>
                      ))}
                    </div>
                    {shownProposal!.rejected?.length ? (
                      <div class="live-rejected">
                        <strong>組めないため除いた案 {shownProposal!.rejected.length}</strong>
                        {shownProposal!.rejected.map((r) => <div key={r.id}>• {r.id} ({r.label}): {r.error}</div>)}
                      </div>
                    ) : null}
                    {item && (
                      <div class="live-actions">
                        <div class="live-sub">{item.description || (active === 0 ? "現在のソース" : item.label)}</div>
                        <div class="live-row">
                          {active > 0 && <Button primary onClick={() => void adopt(item)}>この案を採用</Button>}
                          {feedback && <Button onClick={() => setAnnotating({ proposalId: shownProposal!.id, item })}>コメント・手書き</Button>}
                          <Button onClick={() => setDetails(!details)}>{details ? "詳細を閉じる" : "詳細"}</Button>
                        </div>
                        {details && (
                          <>
                            <Section title={`この案の lint ${item.diagnostics.length}`} />
                            <DiagnosticList items={item.diagnostics} class="live-pre" />
                            <Section title={active === 0 ? "現在の JSON" : `置き換え後の JSON（${item.id}）`} />
                            <pre class="live-pre live-json">{JSON.stringify(item.value, null, 2)}</pre>
                          </>
                        )}
                      </div>
                    )}
                    {feedback && (
                      <>
                        <Section title="Agent への指示" />
                        <PromptBox value={draft} onInput={setDraft} onSend={() => void sendText()} sending={sending} placeholder="表示中の案への指示（Enter で送信、Shift+Enter で改行）" />
                        <FeedbackStatus status={lastSent?.status} />
                      </>
                    )}
                  </>
                )}
          </>
        ) : (
          <>
            <PanelHead icon={PAGE_ICON} title={`ページ ${page + 1} / ${count}`} />
            <div class="live-hint">ページの要素をクリックすると選べます。選んだ要素の案を見比べ、反映できます。{feedback ? "Agent に指示を送ることもできます。" : ""}</div>
            <Section title={`点検 ${diagnostics.filter((d) => d.page === page + 1 || d.page === 0).length}`} />
            <DiagnosticList items={diagnostics.filter((d) => d.page === page + 1 || d.page === 0)} />
          </>
        )}
      </aside>
      {annotating && <Annotate item={annotating.item} prompt={draft} close={() => setAnnotating(null)} send={(marks, prompt) => sendFeedback(annotating.proposalId, annotating.item, marks, prompt)} />}
      {showing && <div class="live-slideshow" ref={show}><SlideViewer input={input} start={page} onPage={(i) => go(i)} /></div>}
      {toast && (
        <div class={`live-toast${toast.error ? " live-toast-error" : ""}`} role={toast.error ? "alert" : "status"}>
          <span>{toast.message}</span>
          {toast.undo && <Button primary onClick={() => { const id = toast.undo; setToast(null); void undo(id); }}>元に戻す (Undo)</Button>}
          <button type="button" class="live-toast-close" aria-label="閉じる" onClick={() => setToast(null)}>×</button>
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
      {onClose && <IconButton d={CLOSE_ICON} label="閉じる (Esc)" onClick={onClose} />}
    </div>
  );
}

function Section({ title, hint }: { title: string; hint?: string }) {
  return <div class="live-section"><span>{title}</span>{hint && <span class="live-sub">{hint}</span>}</div>;
}

/** 中央のページ。要素の上にホバーの枠を出し、クリックで選ぶ（案を見ている間は選ばせない。選んだ所がソースにない） */
function Stage({ input, page, svg, notes, pickable, target, onPick, banner }: {
  input: ViewerInput; page: number; svg: string; notes: string; pickable: boolean; target: Target | null; onPick: (t: Target) => void; banner: ComponentChildren;
}) {
  const deck = input.deck, frame = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), tag = useRef<HTMLDivElement>(null);
  // 要素の一覧はデッキが替わるたびに聞き直す（直した原稿で場所が変わる）
  const elementsOf = useMemo(() => new Map<string, Set<string>>(), [input]), asked = useMemo(() => new Set<string>(), [input]);
  const picker = useRef<ReturnType<typeof createPicker> | null>(null);
  useLayoutEffect(() => {
    const svgNode = frame.current!.querySelector<SVGSVGElement>(".kumu-svg-page");
    picker.current = svgNode ? createPicker(svgNode, frame.current!, elementsOf) : null;
    for (const file of picker.current?.files() ?? []) {
      if (asked.has(file)) continue;
      asked.add(file); // 一覧が届くまでは、押した場所のまま選ぶ（サーバーが要素に上げる）
      void call(api.inspect.$get({ query: { file, pointer: "", page: String(page + 1) } }))
        .then((r) => { elementsOf.set(file, new Set(r.elements)); picker.current?.reset(); }, () => asked.delete(file));
    }
  });
  const hide = () => { if (box.current) box.current.hidden = true; };
  const pick = (e: MouseEvent) => (pickable ? picker.current?.pick(e) ?? null : null);
  return (
    <main class="live-stage">
      {banner && <div class="live-banner" role="status">{banner}</div>}
      <div class="live-area">
        <div ref={frame} class={`live-page live-stage-frame${pickable ? "" : " live-nopick"}`} style={{ aspectRatio: `${deck.pageSize.w} / ${deck.pageSize.h}`, width: `min(100cqw, calc(100cqh * ${deck.pageSize.w} / ${deck.pageSize.h}))` }}
          onPointerMove={(e) => {
            const h = pick(e), svgNode = frame.current!.querySelector<SVGSVGElement>(".kumu-svg-page");
            const r = h && !h.root && elementsOf.get(h.file)?.size && svgNode ? unionRect(svgNode, h.pointer, h.file) : null;
            if (!h || !r) return hide();
            const c = frame.current!.getBoundingClientRect();
            Object.assign(box.current!.style, { left: `${r.left - c.left}px`, top: `${r.top - c.top}px`, width: `${r.width}px`, height: `${r.height}px` });
            box.current!.hidden = false;
            tag.current!.textContent = short(h);
          }}
          onPointerLeave={hide}
          onClick={(e) => { const h = pick(e); if (h) onPick(h); }}>
          {svg && <SvgView svg={svg} highlight={target} key={page} />}
          <div ref={box} class="live-hover" hidden><div ref={tag} class="live-hover-tag" /></div>
        </div>
      </div>
      {notes && <div class="live-notes" aria-label="ノート">{notes}</div>}
    </main>
  );
}
