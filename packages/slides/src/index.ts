// Node/Bun 向けのライブラリ入口。ブラウザでは kumu/compile（組む）と kumu/viewer（描く）を使う。
export { loadDeck, presentationOf, type DeckInput, type LoadOpts, type Loaded } from "./engine.ts";
export { Deck, makeDeck } from "./deck.ts";
export { compileDeck, type Compiled, type CompileOptions, type Presentation, type ResolveImage } from "./compile-deck.ts";
export { defineComposer, QUIET_RULES, type Composer, type Component, type ElementJson, type BuiltinElementJson, type ExpandContext, type PageChrome, type PageExpandContext, type Chapter, type PageType } from "./composer.ts";
export { createRenderer, type Renderer } from "./renderer.ts";
export { toSvg } from "./svg.ts";
export { fixLines, htmlSlides, imageResolver, toHtml } from "./html.ts";
export { breakLines } from "./breaks.ts";
export { lint, locate, RULES, type Diagnostic, type LintOpts, type RuleId } from "./lint.ts";
export { renderImages, fetchFonts, rasterize, SIZES, type FontFile, type Size } from "./raster.ts";
export { build, cmdPlan } from "./google/build.ts";
export { thumbnails } from "./google/thumbs.ts";
export { inspect } from "./google/pages.ts";
export { compare, googleReference, readReference, structureDiff, TOLERANCE, type Finding, type PageReport, type Reference, type TextBounds, type TextFinding, type TextLine, type TextReport } from "./compare.ts";
export { deckThemeTools } from "./google/tools.ts";
export { createDeck } from "./create.ts";
