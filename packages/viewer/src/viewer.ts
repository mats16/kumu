// 公開するブラウザー API。コンパイラや Live の起動処理は読み込まない。
export { assertSceneFormat, SCENE_FORMAT, type SceneDeck, type SceneDiagnostic, type SceneDiagnostic as Diagnostic, type SceneSuppressedDiagnostic } from "@kumu/core/scene";
export type { CanvasLayout, CanvasLayoutControls, CanvasScene } from "@kumu/core/canvas";
export { createRenderer, type RenderedPage, type Renderer, type RendererOptions, type ResolveIcon, type ResolveImage } from "@kumu/render/renderer";
export { renderCanvasToSvg } from "@kumu/render/canvas-svg";
export { missingFonts } from "@kumu/render/webfonts";
export type { ViewerInput } from "@kumu/render/viewer-input";
export { mountViewer, type Viewer, type ViewerOptions } from "./slides/slide-viewer.ts";
export { mountCanvasViewer, type CanvasInput, type CanvasViewer } from "./canvas/canvas-viewer.ts";
export { mountDocumentViewer, type DocumentViewer, type DocumentViewerOptions } from "./document/document-viewer.ts";
