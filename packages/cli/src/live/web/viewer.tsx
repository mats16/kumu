// viewer SDK（mountViewer・mountCanvasViewer）を Preact の部品として使う。live のスライドショー・Docs・Canvas が共有する。
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { mountCanvasViewer, mountViewer, type CanvasInput, type CanvasViewer, type Viewer, type ViewerInput } from "@kumu/render/viewer";

/** 原稿の更新はペンの線を消す。言語だけが替わったら同じページを表示して線を保つ。 */
export function SlideViewer({ input, start, onPage, class: cls = "" }: { input: ViewerInput; start?: number; onPage?: (index: number, count: number) => void; class?: string }) {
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
  return <div ref={ref} class={`kumu-viewer ${cls}`} />;
}

/** 更新しても表示の位置・倍率と箱の DOM を保つ。onDrawn は描き替えたあと（選んだ箱の印を付け直す） */
export function CanvasView({ input, onDrawn }: { input: CanvasInput; onDrawn?: (root: HTMLElement) => void }) {
  const ref = useRef<HTMLDivElement>(null), viewer = useRef<CanvasViewer | undefined>(undefined), lang = useRef(document.documentElement.lang), shown = useRef(input), drawn = useRef(onDrawn);
  drawn.current = onDrawn;
  useLayoutEffect(() => {
    viewer.current = mountCanvasViewer(ref.current!, input);
    drawn.current?.(ref.current!);
    return () => viewer.current!.destroy();
  }, []);
  useLayoutEffect(() => {
    if (shown.current !== input || lang.current !== document.documentElement.lang) { lang.current = document.documentElement.lang; shown.current = input; viewer.current!.update(input); }
    drawn.current?.(ref.current!);
  });
  return <div ref={ref} id="kumu-root" class="kumu-canvas-root" />;
}
