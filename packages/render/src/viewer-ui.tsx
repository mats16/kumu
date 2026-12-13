// viewer の操作の部品（ページ送りと番号、メニュー、ノートと点検の欄、ペンの色、Canvas の倍率とオプション）。
// 状態は viewer.ts・canvas-viewer.ts が持ち、変えるたびに draw* を呼ぶ。render は同期なので、呼んだ直後にフォーカスを動かせる。
// ページの SVG・払い・パン・ズームは呼ぶ側が命令的に扱い、ここは ref で場所を渡すだけにする（Preact はその中を比べない）。
import { render, type RefObject } from "preact";
import { Icon, IconButton, SERVICE_ICON, PenLayer, type PenPoint, type PenStroke, tr } from "@kumu/ui";

export type SlideMode = "" | "laser" | "pen";
type Ref<T> = RefObject<T | null>;

export type SlideRefs = {
  stage: Ref<HTMLDivElement>; pages: Ref<HTMLDivElement>; ink: Ref<SVGSVGElement>; ui: Ref<HTMLDivElement>;
  num: Ref<HTMLInputElement>; more: Ref<HTMLButtonElement>; menu: Ref<HTMLDivElement>;
  pen: Ref<HTMLButtonElement>; erase: Ref<HTMLButtonElement>; palette: Ref<HTMLDivElement>;
};

export type SlideView = {
  refs: SlideRefs;
  page: number; count: number;
  /** ページの幅 ÷ 高さ。描く前は null（枠に大きさを付けない） */
  ratio: number | null; width: number; height: number;
  shown: boolean; pass: boolean; menuOpen: boolean; palOpen: boolean; menuLeft: number; paletteLeft: number;
  mode: SlideMode; color: string; canFull: boolean;
  notesOpen: boolean; checksOpen: boolean; notes: string; checks: string; checkLabel: string; mark: string;
  strokes: PenStroke[]; laser: PenPoint | null;
  show(i: number): void; setMenu(open: boolean): void; setPalette(open: boolean): void; setMode(m: "laser" | "pen"): void; setColor(c: string): void;
  clearStrokes(): void; toggleNotes(): void; toggleChecks(): void; fullscreen(): void;
  numKey(e: KeyboardEvent): void; numBlur(): void;
};

export const PEN_COLORS = [["#ea4335", "Red", "赤"], ["#000000", "Black", "黒"], ["#4285f4", "Blue", "青"], ["#34a853", "Green", "緑"]] as const;

const PEN = "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3", ERASE = "M4 20h16M7 16l9-9 4 4-7 7H9z";

// 項目は Google のメニューと同じく、アイコン・名前・キーを並べる
function Item({ d, text, k, run, close }: { d: string; text: string; k: string; run: () => void; close: () => void }) {
  return (
    <button type="button" role="menuitem" class="kumu-viewer-item" onClick={() => { run(); close(); }}>
      <Icon d={d} /><span class="kumu-viewer-label">{text}</span><span class="kumu-viewer-key">{k}</span>
    </button>
  );
}

function Slides(v: SlideView) {
  const r = v.refs, close = () => v.setMenu(false);
  return (
    <>
      <div ref={r.stage} class="kumu-viewer-stage">
        <div class="kumu-viewer-frame" style={v.ratio ? { aspectRatio: String(v.ratio), width: `min(100cqw, calc(100cqh * ${v.ratio}))` } : {}}>
          {/* ページだけを切り、上に開くメニューや色の窓は切らない。ページの SVG は viewer.ts がこの線の層の前に入れる */}
          <div ref={r.pages} class="kumu-viewer-pages">
            <PenLayer svgRef={r.ink} width={v.width} height={v.height} strokes={v.strokes} strokeWidth={v.width * 0.004}
              style={{ pointerEvents: v.mode ? "auto" : "none", cursor: v.mode === "laser" ? "none" : v.mode === "pen" ? "crosshair" : "" }}>
              <g transform={v.laser ? `translate(${(v.laser.x * v.width).toFixed(1)} ${(v.laser.y * v.height).toFixed(1)})` : undefined} style={{ display: v.laser ? "" : "none" }}>
                <circle r={v.width * 0.012} fill="rgba(234,67,53,.35)" /><circle r={v.width * 0.006} fill="#ea4335" />
              </g>
            </PenLayer>
          </div>
        </div>
        {/* 操作パネル（Google Slides の発表者の画面の左下と同じ形）。置くのはページでなく表示領域の左下。--u はページの幅 1000 px で 0.6 px（小さく埋め込んでも押せるよう 0.4 px より小さくしない） */}
        <div ref={r.ui} class="kumu-viewer-ui" style={{ "--u": v.ratio ? `max(.4px, min(.06cqw, calc(.06cqh * ${v.ratio})))` : "max(.4px, .06cqw)", opacity: v.shown ? "1" : "0", pointerEvents: v.pass ? "auto" : "none" }}>
          <div class="kumu-viewer-pill">
            <IconButton d="M14.5 6.5 9 12l5.5 5.5" label={tr("Previous page (←)", "前のページ（←）")} onClick={() => v.show(v.page - 1)} />
            <input ref={r.num} class="kumu-viewer-num" inputMode="numeric" title={`${v.page + 1} / ${v.count}`} aria-label={tr(`Page number (of ${v.count})`, `ページ番号（全 ${v.count} ページ）`)} onKeyDown={v.numKey} onBlur={v.numBlur} />
            <IconButton d="M9.5 6.5 15 12l-5.5 5.5" label={tr("Next page (→)", "次のページ（→）")} onClick={() => v.show(v.page + 1)} />
            {/* ペンの間は Google と同じく、ペン（今の色の帯つき）と消しゴムを出す。ペンを押すと色を選ぶ */}
            {v.mode === "pen" && <>
              <IconButton ref={r.pen} class="kumu-viewer-pen" d={PEN} label={tr("Pen color", "ペンの色")} aria-expanded={v.palOpen} onClick={() => v.setPalette(!v.palOpen)}>
                <span class="kumu-viewer-bar" style={{ background: v.color }} />
              </IconButton>
              <IconButton ref={r.erase} d={ERASE} label={tr("Clear drawings (E)", "書いた線を消す（E）")} onClick={v.clearStrokes} />
            </>}
            {/* title を付けない: 開いたメニューに説明の吹き出しが重なる */}
            <IconButton ref={r.more} fill d="M12 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm0 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm0 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z" label={tr("More actions", "そのほかの操作")} title={undefined}
              aria-haspopup="menu" aria-expanded={v.menuOpen} onClick={() => v.setMenu(!v.menuOpen)} />
          </div>
          <div ref={r.menu} class="kumu-viewer-menu" role="menu" style={{ display: v.menuOpen ? "block" : "none", left: `${v.menuLeft}px` }}>
            <Item d="M5 7h14M5 12h14M5 17h9" text={tr("Notes", "ノート")} k="N" run={v.toggleNotes} close={close} />
            <Item d="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v2M12 19v2M3 12h2M19 12h2" text={v.mode === "laser" ? tr("Turn off laser pointer", "レーザーポインターを止める") : tr("Laser pointer", "レーザーポインター")} k="L" run={() => v.setMode("laser")} close={close} />
            <Item d={PEN} text={v.mode === "pen" ? tr("Turn off pen", "ペンを止める") : tr("Draw with pen", "ペンで書く")} k="Shift+L" run={() => v.setMode("pen")} close={close} />
            <Item d={ERASE} text={tr("Clear drawings", "書いた線を消す")} k="E" run={v.clearStrokes} close={close} />
            <div class="kumu-viewer-sep" />
            <Item d="M5 12l4 4 10-10" text={v.checkLabel} k="C" run={v.toggleChecks} close={close} />
            {v.canFull && <Item d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" text={tr("Full screen", "全画面")} k="F" run={v.fullscreen} close={close} />}
          </div>
          <div ref={r.palette} class="kumu-viewer-palette" style={{ display: v.palOpen ? "block" : "none", left: `${v.paletteLeft}px` }}>
            <div class="kumu-viewer-swatches">
              {PEN_COLORS.map(([c, name, ja]) => (
                <button key={c} type="button" class="kumu-viewer-swatch" style={{ background: c }} aria-label={tr(`Pen color: ${name}`, `ペンの色: ${ja}`)} aria-pressed={c === v.color} onClick={() => v.setColor(c)}>
                  {c === v.color && <Icon d="M6 12l4 4 8-8" />}
                </button>
              ))}
            </div>
            <button type="button" class="kumu-viewer-pen-off" onClick={() => v.setMode("pen")}>{tr("Turn off pen", "ペンを止める")}</button>
          </div>
        </div>
        {v.mark && <div class="kumu-viewer-mark">{v.mark}</div>}
      </div>
      <aside class="kumu-viewer-panel" style={{ display: v.notesOpen ? "block" : "none" }}>{v.notes}</aside>
      <aside class="kumu-viewer-panel" style={{ display: v.checksOpen ? "block" : "none" }}>{v.checks}</aside>
    </>
  );
}

export const drawSlides = (root: HTMLElement, v: SlideView | null): void => render(v && <Slides {...v} />, root);

export type CanvasRefs = { root: Ref<HTMLDivElement>; svg: Ref<SVGSVGElement>; world: Ref<SVGGElement>; menu: Ref<HTMLDetailsElement>; summary: Ref<HTMLElement> };

export type CanvasView = {
  refs: CanvasRefs; title: string; onTitleClick?: () => void; scale: number; exporting: boolean; canCopy: boolean; status: string;
  zoom(factor: number): void; fit(): void; exportImage(copy: boolean): void;
};

/** 縮小・倍率・拡大・全体 */
function ZoomControls({ scale, zoom, fit }: Pick<CanvasView, "scale" | "zoom" | "fit">) {
  return (
    <div class="kumu-canvas-panel kumu-canvas-zoom" role="group" aria-label={tr("Zoom", "表示倍率")}>
      <IconButton d="M5 12h14" label={tr("Zoom out", "縮小")} onClick={() => zoom(0.8)} />
      <output>{`${Math.round(scale * 100)}%`}</output>
      <IconButton d="M12 5v14M5 12h14" label={tr("Zoom in", "拡大")} onClick={() => zoom(1.25)} />
      <IconButton d="M8.5 4H4v4.5M15.5 4H20v4.5M4 15.5V20h4.5M20 15.5V20h-4.5" label={tr("Fit to screen", "全体を表示")} size={17} onClick={fit} />
    </div>
  );
}

function Canvas(v: CanvasView) {
  const r = v.refs;
  return (
    <div ref={r.root} class="kumu-canvas" tabIndex={0} aria-label={v.title}>
      {/* 箱は canvas-viewer.ts が id ごとに入れ替える */}
      <svg ref={r.svg} class="kumu-canvas-board" width="100%" height="100%"><g ref={r.world} /></svg>
      <div class="kumu-canvas-panel kumu-canvas-heading" aria-label={tr("Board information", "ボード情報")}><span class="kumu-canvas-brand">kumu</span><Icon class="kumu-canvas-mark" size={23} d={SERVICE_ICON.canvas} />
        {v.onTitleClick ? <button type="button" class="kumu-canvas-title" aria-haspopup="dialog" title={tr("Edit file details", "ファイル情報を編集")} onClick={v.onTitleClick}>{v.title || tr("Untitled", "無題")}</button>
          : <div class="kumu-canvas-title">{v.title}</div>}
      </div>
      <ZoomControls scale={v.scale} zoom={v.zoom} fit={v.fit} />
      <details ref={r.menu} class="kumu-canvas-menu" onKeyDown={(e) => { if (e.key === "Escape") { r.menu.current!.open = false; r.summary.current!.focus(); e.preventDefault(); } e.stopPropagation(); }}>
        <summary ref={r.summary} class="kumu-canvas-panel">{tr("Options ▾", "オプション ▾")}</summary>
        <div class="kumu-canvas-panel kumu-canvas-actions">
          <button type="button" disabled={v.exporting} onClick={() => v.exportImage(false)}>{tr("Download image", "画像をダウンロード")}</button>
          <button type="button" disabled={v.exporting || !v.canCopy} title={v.canCopy ? undefined : tr("Open in a browser that supports copying images.", "画像のコピーに対応したブラウザーで開く")} onClick={() => v.exportImage(true)}>{tr("Copy image", "画像をコピー")}</button>
        </div>
      </details>
      <div class="kumu-canvas-panel kumu-canvas-status" role="status" style={{ display: v.status ? "block" : "none" }}>{v.status}</div>
    </div>
  );
}

export const drawCanvas = (el: HTMLElement, v: CanvasView | null): void => render(v && <Canvas {...v} />, el);
