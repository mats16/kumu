import { render, type RefObject } from "preact";
import type { CanvasLayout } from "@kumu/core/canvas";
import { CanvasLayoutButtons, Icon, IconButton, SERVICE_ICON, tr } from "@kumu/ui";

type Ref<T> = RefObject<T | null>;
export type CanvasRefs = { root: Ref<HTMLDivElement>; svg: Ref<SVGSVGElement>; world: Ref<SVGGElement>; menu: Ref<HTMLDetailsElement>; summary: Ref<HTMLElement> };

export type CanvasView = {
  refs: CanvasRefs; title: string; hideLogo?: boolean; onTitleClick?: () => void; scale: number; exporting: boolean; canCopy: boolean; status: string;
  controls?: CanvasLayout; changing: boolean; layoutError: string; dismissError(): void;
  change(layout: CanvasLayout["layout"], direction?: CanvasLayout["direction"]): void;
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
    <div ref={r.root} class="kumu-canvas kumu-light" tabIndex={0} aria-label={v.title}>
      {/* 箱は canvas-viewer.ts が id ごとに入れ替える */}
      <svg ref={r.svg} class="kumu-canvas-board" width="100%" height="100%"><g ref={r.world} /></svg>
      <div class="kumu-canvas-panel kumu-canvas-heading" aria-label={tr("Board information", "ボード情報")}>
        {!v.hideLogo && <span class="kumu-canvas-brand">kumu</span>}
        <Icon class="kumu-canvas-mark" size={23} d={SERVICE_ICON.canvas} />
        {v.onTitleClick ? <button type="button" class="kumu-canvas-title" aria-haspopup="dialog" title={tr("Edit file details", "ファイル情報を編集")} onClick={v.onTitleClick}>{v.title || tr("Untitled", "無題")}</button>
          : <div class="kumu-canvas-title">{v.title}</div>}
        {v.controls && <CanvasLayoutButtons layout={v.controls.layout} direction={v.controls.direction} changing={v.changing} change={v.change} />}
      </div>
      <ZoomControls scale={v.scale} zoom={v.zoom} fit={v.fit} />
      <details ref={r.menu} class="kumu-canvas-menu" onKeyDown={(e) => { if (e.key === "Escape") { r.menu.current!.open = false; r.summary.current!.focus(); e.preventDefault(); } e.stopPropagation(); }}>
        <summary ref={r.summary} class="kumu-canvas-panel">{tr("Options ▾", "オプション ▾")}</summary>
        <div class="kumu-canvas-panel kumu-canvas-actions">
          <button type="button" disabled={v.exporting} onClick={() => v.exportImage(false)}>{tr("Download image", "画像をダウンロード")}</button>
          <button type="button" disabled={v.exporting || !v.canCopy} title={v.canCopy ? undefined : tr("Open in a browser that supports copying images.", "画像のコピーに対応したブラウザーで開く")} onClick={() => v.exportImage(true)}>{tr("Copy image", "画像をコピー")}</button>
        </div>
      </details>
      <div class="kumu-canvas-panel kumu-canvas-status" hidden={!v.status && !v.layoutError}>
        {v.layoutError && <div role="alert">{v.layoutError}<IconButton d="M6 6l12 12M6 18 18 6" label={tr("Close", "閉じる")} onClick={v.dismissError} /></div>}
        <div role="status">{v.status}</div>
      </div>
    </div>
  );
}

export const drawCanvas = (el: HTMLElement, v: CanvasView | null): void => render(v && <Canvas {...v} />, el);
