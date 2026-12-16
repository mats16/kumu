import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { htmlRenderer } from "./html-slide.ts";
import { createRenderer, type Renderer } from "@kumu/render/renderer";
import type { ViewerInput } from "@kumu/render/viewer-input";

/** 一覧と文書は全ページを描く。保存や言語の変更をまたいで前の書体の読み込み結果を使わない。 */
export function useRenderedPages<T extends ViewerInput>(input: T, custom?: Renderer) {
  const { deck, images, webFonts } = input;
  const renderer = useMemo(() => htmlRenderer(input) ?? custom ?? createRenderer({ resolveImage: (u) => images?.[u] ?? null, webFonts }), [custom, images, webFonts, input.htmlPages]);
  // 書体を待つ間は、表示中の SVG と目次・要素選択の原稿を一緒に保つ。
  const [loaded, setLoaded] = useState<{ input: T; renderer: Renderer; errors: Record<string, string> }>();
  useLayoutEffect(() => {
    if (!deck.pages.length) { setLoaded(undefined); return; }
    let active = true;
    void renderer.ready(deck).catch(() => ({})).then((errors) => {
      if (active) setLoaded({ input, renderer, errors });
    });
    return () => { active = false; };
  }, [input, renderer, document.documentElement.lang]);
  const current = deck.pages.length ? loaded : undefined;
  const rendered = useMemo(() => {
    if (!current) return [];
    const { deck } = current.input;
    return deck.pages.map((_, i) => current.renderer.renderPage(deck, i));
  }, [current]);
  return { input: current?.input ?? input, rendered, ready: !!current, fontErrors: current?.errors };
}
