// Node/Bun 向けのライブラリ入口。ブラウザでは kumu/compile（組む）と kumu/viewer（描く）を使う。
import { compileDeck as compileDeckCore, type Compiled, type CompileOptions, type DeckInput } from "./compile-deck.ts";
import { nodeFs } from "./read-node.ts";

export { loadDeck, presentationOf, type DeckInput, type LoadOpts, type Loaded } from "./engine.ts";
export { Deck, makeDeck } from "./google/deck.ts";
export { memoryFs, overlayFs, SCENE_FORMAT, trackingFs, type Compiled, type CompileOptions, type ResolveImage, type SceneDeck, type SceneDiagnostic, type VirtualFS } from "./compile-deck.ts";
export { nodeFs } from "./read-node.ts";
/** Node/Bun 向けの compileDeck（fs 未指定時はホストの nodeFs() を使い、files を渡せば優先する）。 */
export function compileDeck(input: DeckInput, o: CompileOptions): Promise<Compiled> {
  return compileDeckCore(input, { ...o, fs: o.fs ?? nodeFs() });
}
export { defineComposer, QUIET_RULES, type Composer, type Component, type ElementJson, type BuiltinElementJson, type ExpandContext, type PageChrome, type PageExpandContext, type Chapter, type PageType } from "./composer.ts";
export { createRenderer, type Renderer, type RendererOptions, type RenderedPage, type ResolveIcon } from "./renderer.ts";
export { renderScenePageToSvg } from "./scene-svg.ts";
export { toSvg } from "./svg.ts";
export { deckFonts, fixLines, htmlLoaded, htmlSlides, imageResolver, resolveDeckFonts, sceneImageRefs, toHtml } from "./html.ts";
export { breakLines } from "./engine.ts";
export { lint, locate, RULES, type Diagnostic, type LintOpts, type RuleId } from "./lint.ts";
export { lintScene } from "./scene-lint.ts";
export { renderImages, fetchFonts, rasterize, SIZES, type FontFile, type Size } from "./raster.ts";
export { build, cmdPlan } from "./google/build.ts";
export { encodeGoogleSlides, fromGooglePresentation, normalizeRequestsByPage, type EncodedDeck, type EncodeOptions } from "./google/encode.ts";
export { thumbnails } from "./google/thumbs.ts";
export { inspect } from "./google/pages.ts";
export { compare, googleReference, readReference, structureDiff, TOLERANCE, type Finding, type PageReport, type Reference, type TextBounds, type TextFinding, type TextLine, type TextReport } from "./compare.ts";
export { deckThemeTools } from "./google/tools.ts";
export { createDeck } from "./create.ts";
