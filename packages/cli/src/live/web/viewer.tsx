// live の各画面から viewer SDK を使う。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { createRenderer, mountCanvasViewer, mountViewer, type CanvasInput, type CanvasViewer, type Viewer, type ViewerInput } from "@kumu/render/viewer";

export const hashPage = (): number => { const m = /^#p(\d+)$/.exec(location.hash); return m ? Number(m[1]) - 1 : 0; };

/** 行は書体の字幅で決めるので、最初は書体がそろってから見せ、保存後も読み込みが済んだら描き直す。 */
export function useRenderedPages({ deck, images, webFonts }: ViewerInput) {
  const renderer = useMemo(() => createRenderer({ resolveImage: (u) => images?.[u] ?? null, webFonts }), [images, webFonts]);
  const [fontErrors, setFontErrors] = useState<Record<string, string>>();
  useEffect(() => {
    let on = true;
    void renderer.ready(deck).catch(() => ({})).then((errors) => { if (on) setFontErrors(errors); });
    return () => { on = false; };
  }, [renderer, deck]);
  const rendered = useMemo(() => deck.pages.map((_, i) => renderer.renderPage(deck, i)), [renderer, deck, fontErrors]);
  return { rendered, ready: !!fontErrors, fontErrors };
}

/** input が替わると update する（ページ・ペンの線は viewer が保つ） */
export function SlideViewer({ input, start, onPage }: { input: ViewerInput; start?: number; onPage?: (index: number, count: number) => void }) {
  const ref = useRef<HTMLDivElement>(null), viewer = useRef<Viewer | undefined>(undefined), shown = useRef(input), page = useRef(onPage);
  page.current = onPage;
  useLayoutEffect(() => {
    viewer.current = mountViewer(ref.current!, input, { start, onPage: (i, n) => page.current?.(i, n) });
    return () => viewer.current!.destroy();
  }, []);
  useEffect(() => {
    if (shown.current === input) return;
    shown.current = input;
    viewer.current!.update(input);
  }, [input]);
  return <div ref={ref} class="kumu-viewer" />;
}

/** 更新しても表示の位置・倍率と箱の DOM を保つ。onDrawn は描き替えたあと（選んだ箱の印を付け直す） */
export function CanvasView({ input, onDrawn }: { input: CanvasInput; onDrawn?: (root: HTMLElement) => void }) {
  const ref = useRef<HTMLDivElement>(null), viewer = useRef<CanvasViewer | undefined>(undefined), shown = useRef(input), drawn = useRef(onDrawn);
  drawn.current = onDrawn;
  useLayoutEffect(() => {
    viewer.current = mountCanvasViewer(ref.current!, input);
    drawn.current?.(ref.current!);
    return () => viewer.current!.destroy();
  }, []);
  useLayoutEffect(() => {
    if (shown.current !== input) { shown.current = input; viewer.current!.update(input); }
    drawn.current?.(ref.current!);
  });
  return <div ref={ref} id="kumu-root" class="kumu-canvas-root" />;
}
