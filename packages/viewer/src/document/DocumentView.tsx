import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import type { SceneDiagnostic } from "@kumu/core/scene";
import type { ViewerInput } from "@kumu/render/viewer-input";
import type { DocumentViewerOptions } from "./document-viewer.ts";
import { measurePageText } from "@kumu/render/webfonts";
import { DiagnosticList, Icon, IconButton, SERVICE_ICON, Spinner, SvgView, tr } from "@kumu/ui";
import { GAP, pageLabel, useDocumentNavigation } from "./use-document-navigation.ts";
import { useRenderedPages } from "../use-rendered-pages.ts";

const ZOOMS = [25, 50, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300];

type Props<T extends ViewerInput> = DocumentViewerOptions & {
  input: T; title?: ComponentChildren; home?: ComponentChildren; actions?: ComponentChildren;
  sidebar?(input: T, page: number): ComponentChildren;
  closeSidebar?(): void;
};

export function DocumentView<T extends ViewerInput>({ input: source, title, hideLogo, home, actions, sidebar, closeSidebar, renderer, syncHash = false }: Props<T>) {
  // 別の Preact ルートにも同じ画面を埋め込めるように、目次とポップオーバーの ID を分ける。
  const [id] = useState(() => "kumu-docs-" + crypto.getRandomValues(new Uint32Array(2)).join("-"));
  const { input, ready, rendered, fontErrors } = useRenderedPages(source, renderer);
  const { deck } = input, { w, h } = deck.pageSize, count = deck.pages.length;
  const { root, nav, area, page, go, track, zoom, setZoom, percent, width, outline } = useDocumentNavigation(deck, syncHash);
  const { entries, byPage, active, expanded, setExpanded, closeOverlay } = outline;
  const [pageDraft, setPageDraft] = useState<string>();
  const smaller = ZOOMS.filter((z) => z < percent).at(-1);
  const larger = ZOOMS.find((z) => z > percent);

  // 両方開いたまま幅が狭まったら、フォーカスのある側を残す。
  useLayoutEffect(() => {
    if (!expanded || !closeSidebar) return;
    const observer = new ResizeObserver(() => {
      if (!outline.narrow()) return;
      if (nav.current?.contains(document.activeElement)) closeSidebar();
      else setExpanded(false);
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, [expanded, closeSidebar]);

  const [measured, setMeasured] = useState<SceneDiagnostic[]>([]);
  useEffect(() => {
    const svg = area.current?.children[page]?.querySelector("svg"), current = rendered[page];
    if (!svg || !current || !fontErrors) { setMeasured([]); return; }
    const measure = () => setMeasured(measurePageText(svg, current.fonts, fontErrors, page + 1).diagnostics);
    measure();
    document.fonts.addEventListener("loadingdone", measure);
    return () => document.fonts.removeEventListener("loadingdone", measure);
  }, [page, rendered, fontErrors]);
  const diagnostics = [
    ...(input.diagnostics ?? []).map((d) => ({ ...d, page: d.page || undefined })),
    ...measured,
    ...(rendered[page]?.warnings ?? []).map((message) => ({ rule: "layout/render-warning", severity: "warn", message })),
  ];
  const list = byPage ? tr("Pages", "ページ一覧") : tr("Outline", "アウトライン");
  const checks = tr("Document checks", "文書の点検");
  return (
    <div ref={root} class="kumu-docs kumu-light" onKeyDown={(e) => { if (e.key === "Escape") closeOverlay(); }}>
      <header class="kumu-docs-top">
        <div class="kumu-docs-name">
          {home}{!hideLogo && <span class="kumu-docs-brand">kumu</span>}
          {!home && <Icon class="kumu-docs-mark" size={23} d={SERVICE_ICON.docs} />}
          {title ?? <strong class="kumu-docs-title" title={deck.title}>{deck.title}</strong>}
        </div>
        <div class="kumu-docs-tools" role="group" aria-label={tr("View", "表示")}>
          <div>
            <IconButton d="M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11" label={tr(`${expanded ? "Hide" : "Show"} ${list.toLowerCase()}`, list + (expanded ? "を閉じる" : "を開く"))} aria-expanded={expanded} aria-controls={id + "-outline"} onClick={() => {
              if (!expanded && outline.narrow()) closeSidebar?.();
              setExpanded(!expanded);
            }} />
            <span class="kumu-docs-divider" />
            <IconButton d="M6 15l6-6 6 6" label={tr("Previous page", "前のページ")} size={17} disabled={!page} onClick={() => go(page - 1)} />
            <input aria-label={tr("Page number", "ページ番号")} inputMode="numeric" value={pageDraft ?? String(count ? page + 1 : 0)} disabled={!count} onFocus={(e) => e.currentTarget.select()}
              onInput={(e) => setPageDraft(e.currentTarget.value)} onBlur={() => setPageDraft(undefined)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && /^\d+$/.test(e.currentTarget.value)) go(Number(e.currentTarget.value) - 1);
                if (e.key === "Enter" || e.key === "Escape") area.current!.focus();
              }} />
            <span>/ {count}</span>
            <IconButton d="M6 9l6 6 6-6" label={tr("Next page", "次のページ")} size={17} disabled={page >= count - 1} onClick={() => go(page + 1)} />
          </div>
          <span class="kumu-docs-divider" />
          <div>
            <IconButton d="M5 12h14" label={tr("Zoom out", "縮小")} size={17} disabled={!smaller} onClick={() => smaller && setZoom(smaller)} />
            <select aria-label={tr("Zoom", "表示倍率")} value={zoom} onChange={(e) => {
              const v = e.currentTarget.value;
              setZoom(v === "fit" || v === "auto" ? v : Number(v));
            }}>
              <option value="auto">{tr("Auto", "自動")}</option>
              <option value="fit">{tr("Fit width", "幅に合わせる")}</option>
              {ZOOMS.map((z) => <option value={z} key={z}>{z}%</option>)}
            </select>
            <IconButton d="M5 12h14M12 5v14" label={tr("Zoom in", "拡大")} size={17} disabled={!larger} onClick={() => larger && setZoom(larger)} />
          </div>
        </div>
        <div class="kumu-docs-status" onClick={closeOverlay}>
          <IconButton label={checks} popovertarget={id + "-checks"} d="M9 5H5v16h14V5h-4M9 3h6v4H9zM9 14l2 2 4-5">
            {!!diagnostics.length && <span class={`kumu-docs-dot${diagnostics.some((d) => d.severity === "error") ? " kumu-docs-dot-error" : ""}`}>{diagnostics.length}</span>}
          </IconButton>
          <div class="kumu-docs-checks" id={id + "-checks"} popover="auto">
            <strong>{checks}</strong>
            <DiagnosticList items={diagnostics} />
            {!!input.suppressed?.length && <details>
              <summary>{tr(`Suppressed (${input.suppressed.length})`, `抑制 ${input.suppressed.length} 件`)}</summary>
              {input.suppressed.map((d) => <p>[{d.rule}] {d.message}{tr(` (reason: ${d.reason})`, `（理由: ${d.reason}）`)}</p>)}
            </details>}
          </div>
          {!sidebar && <span class="kumu-docs-readonly"><Icon d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0" size={17} />{title ? tr("Read-only body", "本文は閲覧のみ") : tr("Read only", "閲覧のみ")}</span>}
          {actions}
        </div>
      </header>
      <div class="kumu-docs-body">
        <nav ref={nav} class="kumu-docs-outline" id={id + "-outline"} aria-label={list} hidden={!expanded}>
          <h2>{list}</h2>
          {entries.map((entry, i) => (
            <button type="button" key={i} aria-current={active === i ? "location" : undefined} style={{ paddingLeft: `${16 * entry.level}px` }}
              onClick={() => { go(entry); closeOverlay(); }}>
              <span title={entry.label}>{entry.label}</span>{!byPage && <small>{entry.page + 1}</small>}
            </button>
          ))}
        </nav>
        <main ref={area} class="kumu-docs-scroll" tabIndex={0} aria-label={tr("Document", "文書")} onScroll={track} onPointerDown={closeOverlay}
          style={{ gap: `${GAP}px`, padding: `${GAP}px`, "--paper-width": width }}>
          {deck.pages.map((p, i) => (
            <section class="kumu-docs-paper" key={p.id} aria-label={pageLabel(i)} style={{ aspectRatio: `${w} / ${h}` }}>
              {ready ? <SvgView svg={rendered[i]!.svg} /> : i === page && <Spinner>{tr("Loading fonts…", "書体を読み込み中…")}</Spinner>}
            </section>
          ))}
        </main>
        {sidebar?.(input, page)}
      </div>
    </div>
  );
}
