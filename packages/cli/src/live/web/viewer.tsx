// viewer SDK（mountViewer・mountCanvasViewer）を Preact の部品として使う。live のスライドショー・Docs・Canvas が共有する。
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { mountCanvasViewer, mountViewer, type CanvasInput, type CanvasViewer, type Viewer, type ViewerInput } from "@kumu/slides-render/viewer";

/** input が替わると update する（ページ・ペンの線は viewer が保つ） */
export function SlideViewer({ input, start, onPage, class: cls = "" }: { input: ViewerInput; start?: number; onPage?: (index: number, count: number) => void; class?: string }) {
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
  return <div ref={ref} class={`kumu-viewer ${cls}`} />;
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
