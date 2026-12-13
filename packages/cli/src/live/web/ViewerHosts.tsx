// live の各画面から viewer SDK を使う。
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { mountCanvasViewer, mountViewer, type CanvasInput, type CanvasViewer, type Viewer, type ViewerInput } from "@kumu/viewer";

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
export function CanvasView({ input, onDrawn, onEdit }: { onEdit(): void; input: CanvasInput; onDrawn?: (root: HTMLElement) => void }) {
  const ref = useRef<HTMLDivElement>(null), viewer = useRef<CanvasViewer | undefined>(undefined), lang = useRef(document.documentElement.lang), shown = useRef(input);
  useLayoutEffect(() => {
    viewer.current = mountCanvasViewer(ref.current!, input, { onTitleClick: onEdit });
    return () => viewer.current!.destroy();
  }, []);
  useLayoutEffect(() => {
    if (shown.current !== input || lang.current !== document.documentElement.lang) { lang.current = document.documentElement.lang; shown.current = input; viewer.current!.update(input); }
    onDrawn?.(ref.current!);
  });
  return <div ref={ref} id="kumu-root" class="kumu-canvas-root" />;
}
