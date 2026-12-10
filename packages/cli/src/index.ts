// Node/Bun 向けのライブラリ入口（@mats16/kumu）。組む・描く・HTML・Google 向けの要求への変換だけを出す。
// Google の操作と lint の直接実行は CLI だけ。htmlSlides は lint 結果を埋め込む。ブラウザーは /compile と /viewer を使う。
import { compileDeck as compileDeckCore, type CompileOptions, type CompileResult, type DeckInput } from "@kumu/slides-core/compile-deck";
import { nodeFs } from "@kumu/core/fs-node";

export { memoryFs, overlayFs, SCENE_FORMAT, trackingFs, type CompileOptions, type CompileResult, type DeckInput, type SceneDeck, type SceneDiagnostic, type SceneSuppressedDiagnostic, type VirtualFS } from "@kumu/slides-core/compile-deck";
export { nodeFs } from "@kumu/core/fs-node";
export { defineComposer, QUIET_RULES, type Composer, type Component, type ElementJson, type BuiltinElementJson, type ExpandContext, type PageChrome, type PageExpandContext, type Chapter, type PageType } from "@kumu/slides-core/composer";
export { createRenderer, type Renderer, type RendererOptions, type RenderedPage, type ResolveIcon, type ResolveImage } from "@kumu/slides-render/renderer";
export { renderScenePageToSvg } from "@kumu/slides-render/scene-svg";
export { htmlSlides } from "@kumu/slides-google/html-deck";
export { resolveDeckFonts } from "@kumu/slides-render/html";
export { renderImages, fetchFonts, SIZES, type FontFile, type Size } from "@kumu/slides-render/raster";
export { encodeGoogleSlides, type EncodedDeck, type EncodeOptions } from "@kumu/slides-google/google/encode";
export { fromGooglePresentation } from "@kumu/slides-google/google/decode";

/** Node/Bun 向けの compileDeck（fs 未指定時はホストの nodeFs() を使い、files を渡せば優先する）。 */
export function compileDeck(input: DeckInput, o: CompileOptions): Promise<CompileResult> {
  return compileDeckCore(input, { ...o, fs: o.fs ?? nodeFs() });
}

export { compileCanvas, htmlCanvas, renderCanvasImage, type CanvasCompileOptions, type CanvasCompileResult, type CanvasScene } from "./canvas-api.ts";
export { toCanvasHtml } from "@kumu/slides-render/html";
export { renderCanvasToSvg } from "@kumu/slides-render/scene-svg";
