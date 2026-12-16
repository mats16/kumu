import { listenPageLinks } from "@kumu/viewer/page-links";
import { HtmlSlide } from "@kumu/viewer/html-slide";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { SvgView, nodesAt, tr } from "@kumu/ui";
import { codePoints } from "@kumu/core/py";
import type { ViewerInput } from "@kumu/viewer";
import { call, useApi } from "../api.ts";
import { createPicker, targetName, unionRect, type Target } from "./hit.ts";
import { slideZoom } from "./zoom.ts";

export type HtmlTarget = { start: number; label: string };

/** 中央のページ。要素の上にホバーの枠を出し、クリックで選ぶ（案を見ている間は選ばせない。選んだ所がソースにない） */
export function SlideStage({ input, go, page, svg, notes, pickable, chat, target, onPick, htmlStart, onHtmlPick, banner }: {
  htmlStart?: number; onHtmlPick: (parts: HtmlTarget[]) => void;
  input: ViewerInput; go: (page:number)=>void; page: number; svg: string; notes: string; pickable: boolean; chat: boolean; target: Target | null; onPick: (t: Target, label: string) => void; banner: ComponentChildren;
}) {
  const deck = input.deck, area = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), tag = useRef<HTMLDivElement>(null);
  const hide = () => { if (box.current) box.current.hidden = true; };
  const { slidesApi: api } = useApi();
  useLayoutEffect(() => slideZoom(area.current!, frame.current!, hide), []);
  useLayoutEffect(() => {
    if (!input.htmlPages) return;
    const controller = new AbortController();
    listenPageLinks(frame.current!, false, go, controller.signal);
    return () => controller.abort();
  }, [input, go]);
  // 要素の一覧はデッキが替わるたびに聞き直す（直した原稿で場所が変わる）
  const elementsOf = useMemo(() => new Map<string, Set<string>>(), [input]), asked = useMemo(() => new Set<string>(), [input]);
  const picker = useRef<ReturnType<typeof createPicker> | null>(null);
  useLayoutEffect(() => {
    if (!pickable || input.htmlPages) { picker.current = null; return hide(); }
    const svgNode = frame.current!.querySelector<SVGSVGElement>(".kumu-svg-page");
    picker.current = svgNode ? createPicker(svgNode, frame.current!, elementsOf) : null;
    for (const file of picker.current?.files() ?? []) {
      if (asked.has(file)) continue;
      asked.add(file); // 一覧が届くまでは、押した場所のまま選ぶ（サーバーが要素に上げる）
      void call(api.inspect.$get({ query: { file, pointer: "", page: String(page + 1) } }))
        .then((r) => { elementsOf.set(file, new Set(r.elements)); picker.current?.reset(); }, () => asked.delete(file));
    }
  });
  useLayoutEffect(() => {
    if (htmlStart === undefined) return;
    const root = frame.current!.querySelector(".kumu-html-page")?.shadowRoot;
    const selected = root?.querySelector<HTMLElement>(`[data-kumu-start="${htmlStart}"]`);
    if (!selected) return;
    selected.style.outline = "3px solid var(--kumu-pick)";
    return () => { selected.style.outline = ""; };
  }, [input, page, htmlStart]);
  function htmlHit(e: MouseEvent) {
    if (!pickable || !input.htmlPages) return [];
    const path = e.composedPath();
    if (path.some(n => n instanceof HTMLAnchorElement)) return [];
    return path.filter((n): n is HTMLElement => n instanceof HTMLElement && !!n.dataset.kumuStart && n.parentElement !== null);
  }
  const pick = (e: MouseEvent) => (pickable ? picker.current?.pick(e, chat) ?? null : null);
  return (
    <main class="live-stage">
      {banner && <div class="live-banner" role="status">{banner}</div>}
      <div ref={area} class="live-area" onScroll={hide}>
        <div ref={frame} class={`live-page live-stage-frame${pickable ? "" : " live-nopick"}`} style={{ aspectRatio: `${deck.pageSize.w} / ${deck.pageSize.h}`, width: `calc(min(100cqw, 100cqh * ${deck.pageSize.w} / ${deck.pageSize.h}) * var(--slide-zoom, 1))` }}
          onPointerMove={(e) => {
            if (e.pointerType === "touch") return;
            const el = htmlHit(e)[0];
            const h = pick(e), svgNode = frame.current!.querySelector<SVGSVGElement>(".kumu-svg-page");
            const r = el ? el.getBoundingClientRect() : h && !h.root && elementsOf.get(h.file)?.size && svgNode ? unionRect(svgNode, h.pointer, h.file) : null;
            if (!r) return hide();
            const c = frame.current!.getBoundingClientRect();
            Object.assign(box.current!.style, { left: `${r.left - c.left}px`, top: `${r.top - c.top}px`, width: `${r.width}px`, height: `${r.height}px` });
            box.current!.hidden = false;
            tag.current!.textContent = el ? el.dataset.kumuLabel! : targetName(h!);
          }}
          onPointerLeave={hide}
          onClick={(e) => {
            const parts = htmlHit(e);
            if (parts.length) return onHtmlPick(parts.map(el => ({ start: Number(el.dataset.kumuStart), label: el.dataset.kumuLabel! })));
            const h = pick(e);
            if (!h) return;
            const svgNode = frame.current!.querySelector<SVGSVGElement>(".kumu-svg-page");
            const text = chat && svgNode && !h.root ? nodesAt(svgNode, h.pointer, h.file).find((n) => n.textContent?.trim())?.textContent : "";
            onPick(h, codePoints(text?.trim() ?? "").slice(0, 48).join(""));
          }}>
          {input.htmlPages?.[page] ? <HtmlSlide page={input.htmlPages[page]!} /> : svg && <SvgView svg={svg} highlight={target} key={page} />}
          <div ref={box} class="live-hover" hidden><div ref={tag} class="live-hover-tag" /></div>
        </div>
      </div>
      {notes && <div class="live-notes" aria-label={tr("Notes", "ノート")}>{notes}</div>}
    </main>
  );
}
