import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, tr } from "@kumu/ui";
import type { ViewerInput } from "@kumu/viewer";
import { SlideViewer } from "../ViewerHosts.tsx";

function MenuItem({ title, detail, keys, onClick }: { title: string; detail: string; keys?: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" class="live-menu-item" onClick={onClick}>
      <span class="live-grow"><span>{title}</span><span class="live-sub">{detail}</span></span>
      {keys && <span class="live-sub">{keys}</span>}
    </button>
  );
}

export function useSlideshow(input: ViewerInput, page: number, go: (index: number) => void, annotating: boolean) {
  const count = input.deck.pages.length;
  const [showing, setShowing] = useState<"" | "window" | "full">("");
  const [menu, setMenu] = useState(false);
  const show = useRef<HTMLDivElement>(null), menuGroup = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    const outside = (e: PointerEvent) => { if (!menuGroup.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);

  function handleKey(e: KeyboardEvent) {
    if (showing) { if (e.key === "Escape" && !e.defaultPrevented) { endShow(); e.preventDefault(); } return true; } // viewer が閉じたメニュー・ペンの Esc は preventDefault が付く
    if (e.key === "Escape" && menu) { setMenu(false); e.preventDefault(); return true; }
    return false;
  }
  const controls = (
    <div class="live-show" ref={menuGroup}>
      <Button class="live-show-start" title={tr("Present in this window (⌘/Ctrl + Enter). Press Esc to return to the editor.", "ウィンドウの中でスライドショーを開始（⌘/Ctrl + Enter）。Esc で編集画面に戻る")} onClick={() => startShow(false)}><Icon d="M6 4l13 8-13 8z" size={16} /><span>{tr("Slideshow", "スライドショー")}</span></Button>
      <Button class="live-show-more" aria-label={tr("Slideshow options", "スライドショーの開始の仕方")} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon d="M6 9l6 6 6-6" size={16} /></Button>
      <div class="live-menu" role="menu" hidden={!menu}>
        <MenuItem title={tr("Present in this window", "ウィンドウの中で開始")} detail={tr("Show slides in place of the editor", "編集画面の代わりにスライドを表示する")} keys="⌘/Ctrl+Enter" onClick={() => startShow(false)} />
        <MenuItem title={tr("Present full screen", "全画面で開始")} detail={tr("Use the full screen (Esc to exit)", "画面全体にスライドを表示する（Esc で戻る）")} onClick={() => startShow(true)} />
      </div>
    </div>
  );
  const presentation = showing && <div class="live-slideshow" ref={show}><SlideViewer input={input} start={page} onPage={go} /></div>;
  return { controls, presentation, handleKey };
}
