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
  }, [renderer, deck, document.documentElement.lang]);
  const rendered = useMemo(() => deck.pages.map((_, i) => renderer.renderPage(deck, i)), [renderer, deck, fontErrors]);
  return { rendered, ready: !!fontErrors, fontErrors };
}

/** 原稿の更新はペンの線を消す。言語だけが替わったら同じページを表示して線を保つ。 */
export function SlideViewer({ input, start, onPage }: { input: ViewerInput; start?: number; onPage?: (index: number, count: number) => void }) {
  const ref = useRef<HTMLDivElement>(null), viewer = useRef<Viewer | undefined>(undefined), lang = useRef(document.documentElement.lang), shown = useRef(input), page = useRef(onPage);
  page.current = onPage;
  useLayoutEffect(() => {
    viewer.current = mountViewer(ref.current!, input, { start, onPage: (i, n) => page.current?.(i, n) });
    return () => viewer.current!.destroy();
  }, []);
  useEffect(() => {
    const current = viewer.current!;
    if (shown.current !== input) current.update(input);
    else if (lang.current !== document.documentElement.lang) current.show(current.page);
    lang.current = document.documentElement.lang;
    shown.current = input;
  });
  return <div ref={ref} class="kumu-viewer" />;
}

/** 更新しても表示の位置・倍率と箱の DOM を保つ。onDrawn は描き替えたあと（選んだ箱の印を付け直す） */
export function CanvasView({ input, onDrawn, onEdit }: { input: CanvasInput; onEdit(): void; onDrawn?: (root: HTMLElement) => void }) {
  const ref = useRef<HTMLDivElement>(null), viewer = useRef<CanvasViewer | undefined>(undefined), lang = useRef(document.documentElement.lang), shown = useRef(input), drawn = useRef(onDrawn);
  drawn.current = onDrawn;
  useLayoutEffect(() => {
    viewer.current = mountCanvasViewer(ref.current!, input, { onTitleClick: onEdit });
    drawn.current?.(ref.current!);
    return () => viewer.current!.destroy();
  }, []);
  useLayoutEffect(() => {
    if (shown.current !== input || lang.current !== document.documentElement.lang) { lang.current = document.documentElement.lang; shown.current = input; viewer.current!.update(input); }
    drawn.current?.(ref.current!);
  });
  return <div ref={ref} id="kumu-root" class="kumu-canvas-root" />;
}
