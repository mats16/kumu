import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SceneDeck } from "@kumu/core/scene";
import { tr } from "@kumu/ui";
import { listenPageLinks, pageFromHash, replacePageHash } from "../page-links.ts";

export const GAP = 16;
export const pageLabel = (page: number) => tr(`Page ${page + 1}`, `ページ ${page + 1}`);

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

/** 目次・ページ送り・スクロールを同じ読書位置に対応付け、原稿や表示幅が変わっても位置を保つ。 */
export function useDocumentNavigation(deck: SceneDeck, syncHash: boolean) {
  const { w, h } = deck.pageSize, count = deck.pages.length;
  const root = useRef<HTMLDivElement>(null);
  const narrow = () => root.current!.clientWidth <= 900;
  const { entries, byPage } = useMemo(() => outline(deck), [deck, document.documentElement.lang]);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => setExpanded(!narrow()), []);
  const [zoom, setZoom] = useState<number | "fit" | "auto">("auto");
  const [measuredZoom, setMeasuredZoom] = useState(100);
  const percent = typeof zoom === "number" ? zoom : measuredZoom;
  const [page, setPage] = useState(0), [active, setActive] = useState(0);
  const area = useRef<HTMLElement>(null), nav = useRef<HTMLElement>(null);
  const position = useRef<Position>({ offset: syncHash ? pageFromHash() ?? 0 : 0, top: 0, manual: false });
  const width = zoom === "fit" ? "100%" : zoom === "auto" ? `min(100%, ${w}pt)` : `${w * zoom / 100}pt`;
  const height = () => area.current!.firstElementChild!.getBoundingClientRect().height;

  function mark(at: number) {
    const i = Math.max(0, Math.min(count - 1, Math.floor(at)));
    setPage(i);
    const next = entries.findIndex((e) => e.start > at);
    setActive((next < 0 ? entries.length : next) - 1);
    if (syncHash) replacePageHash(i);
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
    if (!count) return;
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
    if (count && area.current!.scrollTop !== position.current.top) readScroll();
  }
  // 用紙の幅が変わっても、読んでいたページ内の位置を保つ。
  useLayoutEffect(() => {
    if (!count) { setPage(0); setActive(0); return; }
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
    const abort = new AbortController();
    listenPageLinks(el, syncHash, go, abort.signal);
    return () => { observer.disconnect(); abort.abort(); };
  }, [deck, syncHash]);
  useLayoutEffect(() => {
    if (count && !position.current.anchor) alignPaper(entries[active]?.x);
  }, [zoom, expanded]);
  useLayoutEffect(() => {
    const list = nav.current!, selected = list.querySelector<HTMLElement>('[aria-current="location"]');
    if (!selected || !expanded) return;
    // scrollIntoView はホストのページまで動かすので、目次の中だけスクロールする。
    const box = list.getBoundingClientRect(), item = selected.getBoundingClientRect();
    if (item.top < box.top + 64) list.scrollTop += item.top - box.top - 64;
    else if (item.bottom > box.bottom) list.scrollTop += item.bottom - box.bottom;
  }, [active, expanded]);
  function closeOverlay() {
    if (!narrow()) return;
    if (nav.current?.contains(document.activeElement)) area.current!.focus({ preventScroll: true });
    setExpanded(false);
  }
  return {
    root, area, nav, page, go, track, zoom, setZoom, percent, width,
    outline: { entries, byPage, expanded, setExpanded, active, narrow, closeOverlay },
  };
}
