import { useEffect, useMemo, useState } from "preact/hooks";
import { createRenderer, type Renderer } from "@kumu/render/renderer";
import type { ViewerInput } from "@kumu/render/viewer-input";

/** 一覧と文書は全ページを描く。保存や言語の変更をまたいで前の書体の読み込み結果を使わない。 */
export function useRenderedPages({ deck, images, webFonts }: ViewerInput, custom?: Renderer) {
  const renderer = useMemo(() => custom ?? createRenderer({ resolveImage: (u) => images?.[u] ?? null, webFonts }), [custom, images, webFonts]);
  const request = useMemo(() => ({ renderer, deck }), [renderer, deck, document.documentElement.lang]);
  const [loaded, setLoaded] = useState<{ request: typeof request; errors: Record<string, string> }>();
  useEffect(() => {
    let on = true;
    void renderer.ready(deck).catch(() => ({})).then((errors) => { if (on) setLoaded({ request, errors }); });
    return () => { on = false; };
  }, [request]);
  const fontErrors = loaded?.request === request ? loaded.errors : undefined;
  const rendered = useMemo(() => fontErrors ? deck.pages.map((_, i) => renderer.renderPage(deck, i)) : [], [renderer, deck, fontErrors]);
  return { rendered, ready: !!fontErrors, fontErrors };
}
