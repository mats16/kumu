import { h, render } from "preact";
import { assertSceneFormat } from "@kumu/core/scene";
import type { ViewerInput } from "@kumu/render/viewer-input";
import type { Renderer } from "@kumu/render/renderer";
import { DocumentView } from "./DocumentView.tsx";

export type DocumentViewerOptions = {
  renderer?: Renderer;
  hideLogo?: boolean;
  /** true ならページと URL の #p1 などを同期する。 */
  syncHash?: boolean;
};
export type DocumentViewer = { update(input: ViewerInput): void; destroy(): void };

/** 文書を縦に並べて表示する。原稿を差し替えても目次の位置と倍率を保つ。 */
export function mountDocumentViewer(root: HTMLElement, input: ViewerInput, options: DocumentViewerOptions = {}): DocumentViewer {
  let destroyed = false;
  function update(next: ViewerInput) {
    if (destroyed) return;
    assertSceneFormat(next.deck);
    render(h(DocumentView, { input: next, renderer: options.renderer, syncHash: options.syncHash, hideLogo: options.hideLogo }), root);
  }
  update(input);
  return {
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      render(null, root);
    },
  };
}
