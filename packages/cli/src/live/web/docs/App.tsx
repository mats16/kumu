import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SceneDeck, SceneDiagnostic, ViewerInput } from "@kumu/render/viewer";
import { measurePageText } from "@kumu/render/webfonts";
import { DiagnosticList, Icon, IconButton, Spinner, SvgView, tr } from "@kumu/ui";
import { LanguagePicker } from "../settings.tsx";
import { hashPage, useRenderedPages } from "../viewer.tsx";

const GAP = 16;
const ZOOMS = [25, 50, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300];
const pageLabel = (page: number) => tr(`Page ${page + 1}`, `ページ ${page + 1}`);
const narrow = () => matchMedia("(max-width: 900px)").matches;

type Entry = { page: number; x: number; at: number; start: number; level: number; label: string; anchor?: string };
type Alignment = { x: number; width: number; viewport: number };
type Position = { offset: number; top: number; manual: boolean; anchor?: string; alignment?: Alignment };

function outline(deck: SceneDeck) {
  const occurrences = new Map<string, number>();
  const entries: Entry[] = deck.pages.flatMap((p, page) => p.nodes.flatMap((n) => {
    if (n.kind !== "text" || !n.headingLevel) return [];
    const label = n.paragraphs.flatMap((p) => p.runs.map((r) => r.text)).join("").replaceAll("\v", " ");
    // 前の節を直すと行番号もページも変わる。同じ原稿の同名・同階層の見出しは出現順で区別する。
    const key = JSON.stringify([n.origin?.file, n.headingLevel, label]);
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    const at = page + n.rect.y / deck.pageSize.h;
    return [{ page, x: n.rect.x / deck.pageSize.w, at, start: p.nodes[0] === n ? page : at, level: n.headingLevel, label, anchor: key + occurrence }];
  }));
  const pageEntry = (page: number): Entry => ({ page, x: 0.5, at: page, start: page, level: 1, label: deck.pages[page]!.pageLayout === "cover" ? tr("Cover", "表紙") : pageLabel(page) });
  if (!entries.length) return { byPage: true, entries: deck.pages.map((_, i) => pageEntry(i)) };
  if (deck.pages[0]?.pageLayout === "cover") entries.unshift(pageEntry(0));
  return { byPage: false, entries };
}

export function DocsApp({ input, title, home }: { input: ViewerInput; title: string; home: ComponentChildren }) {
  const { deck } = input, { w, h } = deck.pageSize, count = deck.pages.length;
  const { ready, rendered, fontErrors } = useRenderedPages(input);
  const { entries, byPage } = useMemo(() => outline(deck), [deck, document.documentElement.lang]);
  const [expanded, setExpanded] = useState(() => !narrow());
  const [zoom, setZoom] = useState<number | "fit" | "auto">("auto");
  const [measuredZoom, setMeasuredZoom] = useState(100);
  const percent = typeof zoom === "number" ? zoom : measuredZoom;
  const [page, setPage] = useState(0), [active, setActive] = useState(0);
  const [pageDraft, setPageDraft] = useState<string>();
  const area = useRef<HTMLElement>(null), nav = useRef<HTMLElement>(null);
  const position = useRef<Position>({ offset: hashPage(), top: 0, manual: false });
  const width = zoom === "fit" ? "100%" : zoom === "auto" ? `min(100%, ${w}pt)` : `${w * zoom / 100}pt`;
  const height = () => area.current!.firstElementChild!.getBoundingClientRect().height;

  function mark(at: number) {
    const i = Math.max(0, Math.min(count - 1, Math.floor(at)));
    setPage(i);
    const next = entries.findIndex((e) => e.start > at);
    setActive((next < 0 ? entries.length : next) - 1);
    if (location.hash !== `#p${i + 1}`) history.replaceState(null, "", `#p${i + 1}`);
  }
  function alignPaper(x = 0.5, previous?: Alignment): Alignment {
    const el = area.current!, width = el.firstElementChild!.getBoundingClientRect().width, viewport = el.clientWidth;
    // 中央寄せの結果が同じでも余白は変わりうる。版面が同じときだけ手動の横スクロールを保つ。
    if (previous?.x !== x || previous.width !== width || previous.viewport !== viewport) {
      el.scrollLeft = Math.min((el.scrollWidth - viewport) / 2, x * width);
    }
    return { x, width, viewport };
  }
  function go(target: number | Entry, restoring = false) {
    const at = typeof target === "number" ? target : target.at;
    const el = area.current!, offset = at >= count ? count - 1 : Math.max(0, at);
    const entry = typeof target === "number" ? undefined : target;
    const alignment = entry && alignPaper(entry.x, restoring ? position.current.alignment : undefined);
    el.scrollTop = offset * (height() + GAP);
    position.current = { offset, top: el.scrollTop, manual: false, anchor: entry?.anchor, alignment };
    mark(offset);
  }
  function readScroll() {
    const el = area.current!, top = el.scrollTop;
    const step = height() + GAP;
    position.current = { offset: top / step, top, manual: true };
    mark(top + el.clientHeight >= el.scrollHeight - 1 ? count : (top + Math.min(100, el.clientHeight / 4)) / step);
  }
  function track() {
    // 末尾でスクロールが止まっても、目次で選んだ見出しを手前の見出しに戻さない。
    if (area.current!.scrollTop !== position.current.top) readScroll();
  }
  // 用紙の幅が変わっても、読んでいたページ内の位置を保つ。
  useLayoutEffect(() => {
    const el = area.current!;
    const resize = () => {
      setMeasuredZoom(Math.round(height() / (h * 96 / 72) * 100));
      const { offset, manual, anchor } = position.current;
      if (!manual) {
        const target = anchor ? entries.find((entry) => entry.anchor === anchor) : undefined;
        return go(target ?? offset, true);
      }
      el.scrollTop = offset * (height() + GAP);
      readScroll();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    observer.observe(el.firstElementChild!);
    const jump = () => go(hashPage());
    window.addEventListener("hashchange", jump);
    return () => { observer.disconnect(); window.removeEventListener("hashchange", jump); };
  }, [deck]);
  useLayoutEffect(() => {
    if (!position.current.anchor) alignPaper(entries[active]?.x);
  }, [zoom, expanded]);
  useLayoutEffect(() => {
    nav.current?.querySelector('[aria-current="location"]')?.scrollIntoView({ block: "nearest" });
  }, [active, expanded]);
  const smaller = ZOOMS.filter((z) => z < percent).at(-1);
  const larger = ZOOMS.find((z) => z > percent);

  const [measured, setMeasured] = useState<SceneDiagnostic[]>([]);
  useEffect(() => {
    const svg = area.current?.children[page]?.querySelector("svg"), current = rendered[page];
    if (!svg || !current || !fontErrors) return;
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
  function closeOverlay() {
    if (!narrow()) return;
    if (nav.current?.contains(document.activeElement)) area.current!.focus({ preventScroll: true });
    setExpanded(false);
  }
  const list = byPage ? tr("Pages", "ページ一覧") : tr("Outline", "アウトライン");
  const checks = tr("Document checks", "文書の点検");
  return (
    <div class="live-docs kumu-light" onKeyDown={(e) => { if (e.key === "Escape") closeOverlay(); }}>
      <header class="live-top">
        <div class="docs-name">
          {home}<span class="live-brand">kumu</span>
          <Icon class="docs-mark" size={23} d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 12h6M9 16h6" />
          <strong class="live-title" title={title}>{title}</strong>
        </div>
        <div class="docs-tools" role="group" aria-label={tr("View", "表示")}>
          <div>
            <IconButton d="M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11" label={tr(`${expanded ? "Hide" : "Show"} ${list.toLowerCase()}`, list + (expanded ? "を閉じる" : "を開く"))} aria-expanded={expanded} aria-controls="docs-outline" onClick={() => setExpanded(!expanded)} />
            <span class="docs-divider" />
            <IconButton d="M6 15l6-6 6 6" label={tr("Previous page", "前のページ")} size={17} disabled={!page} onClick={() => go(page - 1)} />
            <input aria-label={tr("Page number", "ページ番号")} inputMode="numeric" value={pageDraft ?? String(page + 1)} onFocus={(e) => e.currentTarget.select()}
              onInput={(e) => setPageDraft(e.currentTarget.value)} onBlur={() => setPageDraft(undefined)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && /^\d+$/.test(e.currentTarget.value)) go(Number(e.currentTarget.value) - 1);
                if (e.key === "Enter" || e.key === "Escape") area.current!.focus();
              }} />
            <span>/ {count}</span>
            <IconButton d="M6 9l6 6 6-6" label={tr("Next page", "次のページ")} size={17} disabled={page >= count - 1} onClick={() => go(page + 1)} />
          </div>
          <span class="docs-divider" />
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
        <div class="docs-status">
          <IconButton label={checks} popovertarget="docs-checks" d="M9 5H5v16h14V5h-4M9 3h6v4H9zM9 14l2 2 4-5">
            {!!diagnostics.length && <span class={`live-dot${diagnostics.some((d) => d.severity === "error") ? " live-dot-error" : ""}`}>{diagnostics.length}</span>}
          </IconButton>
          <div id="docs-checks" popover="auto">
            <strong>{checks}</strong>
            <DiagnosticList items={diagnostics} />
            {!!input.suppressed?.length && <details>
              <summary>{tr(`Suppressed (${input.suppressed.length})`, `抑制 ${input.suppressed.length} 件`)}</summary>
              {input.suppressed.map((d) => <p>[{d.rule}] {d.message}{tr(` (reason: ${d.reason})`, `（理由: ${d.reason}）`)}</p>)}
            </details>}
          </div>
          <span class="docs-readonly"><Icon d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0" size={17} />{tr("Read only", "閲覧のみ")}</span>
          <LanguagePicker />
        </div>
      </header>
      <div class="docs-body">
        <nav ref={nav} id="docs-outline" aria-label={list} hidden={!expanded}>
          <h2>{list}</h2>
          {entries.map((entry, i) => (
            <button type="button" key={i} aria-current={active === i ? "location" : undefined} style={{ paddingLeft: `${16 * entry.level}px` }}
              onClick={() => { go(entry); closeOverlay(); }}>
              <span title={entry.label}>{entry.label}</span>{!byPage && <small>{entry.page + 1}</small>}
            </button>
          ))}
        </nav>
        <main ref={area} class="docs-scroll" tabIndex={0} aria-label={tr("Document", "文書")} onScroll={track} onPointerDown={closeOverlay}
          style={{ gap: `${GAP}px`, padding: `${GAP}px`, "--paper-width": width }}>
          {deck.pages.map((p, i) => (
            <section class="live-page docs-paper" key={p.id} aria-label={pageLabel(i)} style={{ aspectRatio: `${w} / ${h}` }}>
              {ready ? <SvgView svg={rendered[i]!.svg} /> : i === page && <Spinner>{tr("Loading fonts…", "書体を読み込み中…")}</Spinner>}
            </section>
          ))}
        </main>
      </div>
    </div>
  );
}
