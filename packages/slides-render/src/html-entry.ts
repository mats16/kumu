// index.html の中で動く入口（html.ts がまとめて埋め込む）。埋め込んだ JSON を読み、browser と viewer で描く。
import { mountCanvasViewer } from "./canvas-viewer.ts";
import type { CanvasScene } from "@kumu/core/canvas";
import type { SceneDiagnostic, SceneSuppressedDiagnostic } from "@kumu/core/scene";
import { createRenderer } from "./renderer.ts";
import { mountViewer } from "./viewer.ts";

const data = JSON.parse(document.getElementById("kumu-data")!.textContent!) as { canvas?: CanvasScene; shell?: string; deck: Parameters<typeof mountViewer>[1]; images: Record<string, string>; diagnostics: SceneDiagnostic[]; suppressed?: SceneSuppressedDiagnostic[] };
// 書体は html.ts が @font-face で埋め込む（file:// でもネットなしで開く）。Google Fonts には繋がない
if (data.canvas) {
  const viewer = mountCanvasViewer(document.getElementById("kumu-root")!, data.canvas, { resolveImage: (u) => data.images[u] ?? null, webFonts: false });
  const errors = document.createElement("pre");
  Object.assign(errors.style, { position: "absolute", left: "8px", bottom: "8px", background: "#fff0f0", maxHeight: "30%", overflow: "auto", whiteSpace: "pre-wrap" });
  document.body.append(errors);
  window.addEventListener("kumu-canvas", ((event: CustomEvent<{ canvas?: CanvasScene; shell?: string; images?: Record<string, string>; error?: string }>) => {
    if (event.detail.shell !== undefined && event.detail.shell !== data.shell) { location.reload(); return; }
    if (event.detail.images) data.images = event.detail.images;
    if (event.detail.canvas) viewer.update(event.detail.canvas);
    errors.textContent = event.detail.error ?? "";
  }) as EventListener);
} else {
const renderer = createRenderer({ resolveImage: (u) => data.images[u] ?? null, webFonts: false });
mountViewer(document.getElementById("kumu-root")!, data.deck, { renderer, diagnostics: data.diagnostics, suppressed: data.suppressed });

}
