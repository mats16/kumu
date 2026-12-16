# Shared line layout and rendering (#6)

This document covers Google Slides and local slide rendering. Canvas wraps text and sizes boxes in [text.ts](../packages/canvas-core/src/text.ts) before placing them on a board. [canvas-svg.ts](../packages/render/src/canvas-svg.ts) defines the drawing order for live updates and image export.

For JSON slides, CLI images, browser previews and `index.html` share lines, baselines and fonts. `layoutParagraphs` and `resolveTextLayout` in `@kumu/core/scene` determine lines. `packages/render/src/page-svg.ts` draws them. Saved Google presentations follow the same path after `fromGooglePresentation` in `presentation/decode.ts` converts them to SceneDeck. Lint uses `toTextParagraphs` and `layoutParagraphs` too. Both paths default to `deckFont(p)`. Glyph widths come from files in the CLI and loaded web fonts in browsers.

## Direct HTML viewer calibration (2026-12-16)

[HTML slides](html-slides.md) share measured breaks and placement with the exporter. The viewer lays out DOM text using CSS. A CSS line box centers extra leading around its font metrics. Google keeps a top-relative baseline. For a uniform Noto Sans JP paragraph, the browser baseline estimate in points is `(line.height + line.big * (ascent - descent)) / 2` with ascent and positive descent in em. Shift the inline runs by the difference from the shared line baseline plus the measured browser correction. Relative positioning preserves the allocated height, backgrounds, wrapping and subsequent flow. Mixed sizes, mixed fonts and table cells keep native positioning.

The HTML slide root uses `-webkit-font-smoothing: antialiased` to approximate Google thumbnails on macOS. In Chrome at 1600 × 900, the mean absolute difference in total text contrast against the local background across 24 regions on 13 sample pages fell from 15.9% with `auto` to 0.14%. This measures apparent ink coverage, not glyph alignment. Font weights stay at 400 and 700.

The two pages of [example.html](../fixtures/html/example.html) were published together with the current HTML compiler. The Google large images were held constant throughout. Allowing fixed table layout restored equal columns and reduced the second page's DOM mismatch from 0.771% to 0.437%. With that fix in place, the following trials changed only the browser's vertical text position. Values are percentages of differing pixels at 1600 × 900.

| Correction after baseline alignment | Cards | Table page |
|---|---:|---:|
| No alignment | 0.428 | 0.437 |
| 0 em | 0.333 | 0.367 |
| +0.01 em | 0.333 | 0.367 |
| +0.02 em | 0.308 | 0.355 |
| +0.03 em | 0.299 | 0.355 |
| +0.04 em | 0.305 | 0.364 |

The minimum sum was at +0.03 em. The medium regression check improved from 1.754% to 1.669% and 1.573% to 1.223%. WebP and Google requests stayed unchanged. The [comparison helper](../packages/cli/tools/compare_html.ts) requires matching dimensions. Use the [tuning skill](../.agents/skills/tune-svg-google/SKILL.md) to reproduce the measurement. These two pages do not establish accuracy for other fonts or browser engines.

## Architecture

```
spec/ → layout (SceneBuilder) → SceneDeck<"estimated"> → resolveTextLayout (@kumu/core/scene)
  → SceneDeck<"resolved"> → page-svg.ts (SVG) or presentation/encode.ts (Google requests)
```

- Layout places JSON pages in point coordinates with an `origin` per page and element. Both outputs share positions, sizes, Japanese phrase breaks (`\v`) and arrow labels. To match Google's available line width, `googleSize` derives frame dimensions from a 3,000,000 EMU square with scales rounded to four decimals. This constrains placement for any additional output format.
- `presentation/decode.ts` maps presentations.get text, colors, backgrounds and elements into SceneDeck. `geometry.ts` handles units and matrices.
- `resolveTextLayout` determines lines, baselines, fonts and glyph widths. Only table row heights can change at this stage.
- `page-svg.ts` writes resolved lines to SVG. `presentation/encode.ts` inserts `\v` at line breaks in Google requests. The CLI rasterizes with resvg. Browser `createRenderer` and `index.html` draw the same SVG.

`compileToSceneDetailed` returns a scene and logical ID metadata. Google `BuiltDeck` combines encoding results with that metadata, preserving original IDs. HTML and live preview run `prepareDeck`, fetch fonts and call `resolveTextLayout` once for both the HTML and the Google encoding used by lint. With `loadDeck` and `breakLines` the caller controls whether requests include breaks. `compare` omits them.

### Design decisions

- Since 2026-12-05 the scene determines line breaks and the CLI sends `\v` to Google. Predicting Google's wrapping left at least eight mismatches in the 396 `fixtures/fit` frames.
- The theme in `deck.json` and the template marker select the design. There is no separate `design` ID or schema change. The internal scene stays out of author JSON. A design that supplies presentations.get geometry can reuse the renderers.

## Fonts

- `readFont` in `@kumu/core/font` reads advances, ascent and descent from TTF files obtained by `fetchFonts` from Google Fonts (cmap formats 4 and 12, hmtx, hhea). Noto Sans JP has 1000 units per em, ascent 1160 and descent 288. Before files are available, layout estimates widths with `@kumu/core/fonts.gen.ts`. `packages/render/tools/gen_fonts.ts` rounds widths for all theme `font` and `mono` choices to two decimal places, three for monospace.
- `checkFonts` stops on a missing family or weight. The browser flags missing fonts. Do not silently substitute a different family.
- For a missing glyph, explicitly select another supplied font containing it, such as Noto Sans JP for Japanese in Cascadia Mono. Prefer the same weight. Otherwise measure and draw with the selected weight. Explicit selection keeps resvg and browser fallback consistent. Warn when no supplied font covers a glyph, such as an emoji.
- Browsers measure loaded web fonts and use `FONT_VERTICAL` in `fonts.gen.ts` for ascent and descent. Without a DOM (Node `createRenderer()` or a web worker), line layout uses draft estimates.

## Line height and baseline

Line height equals font size × 1.2 × line spacing. Scale the ascent/descent box to 1.2 times the font size and raise its baseline by 2% of the font size. In Noto Sans JP this places the baseline 0.94 em below the line top. We minimized pixel differences against 39 medium Google pages in `fixtures/compare`.

Extra spacing above 100% goes below the line, leaving the baseline fixed. Splitting it equally shifted 11 pt text at 125% spacing down by 1.7–2.1 pt. [Comparison of 41 large pages](compare.md#reference-size) supported this change. A second sweep from 0.01 to 0.04 on large images also favored 0.02. The table shows medium results before changing spacing.

| Line height / baseline from line top | 0.90 | 0.94 | 0.98 |
|---|---|---|---|
| 1.15 | 0.817 | 0.799 | 0.836 |
| 1.20 | 0.821 | **0.799** | 0.831 (previous) |
| 1.25 | 0.831 | 0.812 | 0.838 |
| 1.30 | 0.844 | 0.826 | 0.849 |

### Google recalibration (2026-12-08)

We rebuilt five specimens (69 pages) with `new` and varied only baseline lift for large (1600×900) images. Each candidate used a separate process with a temporary change in `layoutParagraphs` so tables and generated footers used the same value. Google requests, glyph widths, line heights and comparison thresholds stayed fixed.

| Lift | Mean pixel difference across 69 pages | Pages worse than current | `moved` frames |
|---|---|---|---|
| 1.0% | 0.343% | 60 | 122 |
| 1.5% | 0.326% | 54 | 151 |
| **2.0% (current)** | **0.313%** | **0** | 128 |
| 2.5% | 0.335% | 58 | 140 |
| 3.0% | 0.335% | 55 | 207 |

Retain 2% for the lowest pixel difference. Although 1% produced fewer `moved` frames, counts depend on crossing the 0.5 pt threshold. We restored the source, confirmed no diff in `@kumu/core/scene` and checked small and medium images, existing expectations and the holdout corpus. See the [measurements](compare.md#google-recalibration-2026-12-08) and [API tests](live-check.md).

## Horizontal text insets (2026-12-03, large)

`TEXT_X` in `@kumu/core/scene` uses 6.79 pt for text frames and table cells. The API value is 7.2 pt (0.1 in). Vertical insets remain 7.2 pt.

- We shifted images by 0.05 px per step to minimize squared differences per line across 509 parity lines. Local offsets in large pixels were +0.67 left-aligned, −0.18 centered and −0.95 right-aligned, independent of font size (9–88 pt) and table membership. Symmetry around the center implies a 0.4–0.5 pt difference per side. The center offset and roughly −0.3 px at shape edges reflect a global Google image offset. Leave that out of text corrections.
- Summed differences over six large specimens by inset in pt were 7.2 → 27.67%, 7.0 → 26.85%, 6.9 → 24.83%, 6.85 → 23.72%, 6.82 → 23.18%, 6.8 → 23.09%, **6.79 → 23.05%**, 6.78 → 23.07%, 6.77 → 23.25%, 6.75 → 23.62%, 6.7 → 24.87%, 6.6 → 27.01% and 6.5 → 27.99%.
- Subtract these insets before testing line fit.
- At medium, 71 pages improved and none regressed. At small, 29 pages regressed by less than 0.14%. Small images have 2.4 pt per pixel and the best measured offset was zero at both 7.2 and 6.79, likely due to pixel snapping. Use large for calibration.

## Tables, bullets and cylinders (large)

- Google expands rows to fit text at render time. API `rowHeight` and `minRowHeight` precede expansion. Use the greater of the minimum and text height plus 14.4 pt (7.2 pt each side vertically). Empty cells count as one 14 pt line. For 10, 11 and 12 pt text and empty cells this matches Google's 26.4, 27.6, 28.8 and 31.2 pt. Horizontal insets match text frames.
- For table cells, Google excludes extra final line spacing (size × 1.2 × (spacing − 1)) from both height and vertical alignment. `layoutParagraphs` uses `cell` for this distinction. Text frames include the extra spacing. On 2026-12-04 `compare --text` showed 11 pt cells at 120% spacing added 2.64 pt locally and shifted later rows down by 2.5–2.9 pt (parity and samples p10). Summed differences over six large specimens by excluded fraction were 0 → 23.05%, 0.5 → 22.36% (height only), 0.75 → 22.35%, **1 → 22.34%** and 1.25 → 22.35%. Applying this to text frames raised the difference to 22.83% and shifted centered paragraphs by 1.5–3.8 pt. Changing only row height left centered cells off by 1.5 pt on parity p10.
- Draw filled circles for bullets. Google's diameter is 0.44 em and the center lies 0.32 em left of `indentFirstLine` and 0.3 em above the baseline. HTML lists use the [Google Slides paragraph example](https://developers.google.com/workspace/slides/api/concepts/text) as a reference for the 18 pt first-line and 36 pt text indents. These are example values. Above 24 pt, scale both with the largest font size in the item to keep a margin before the marker.
- For cylinders (CAN), Google outlines the top ellipse without darkening it.

## Spotlight overlay (2026-12-07, large)

We compared the black 0.6-opacity rectangles and overlay text on two pages based on gallery's diagram.json and a divider. The source pages have separate coverage.

- Pixels under the overlay matched Google for BACKGROUND (101, 99, 97) and PANEL (94, 95, 92). Relative to the source, opacity measured 0.598–0.604 in both cases. Google composites alpha like SVG `fill-opacity`.
- Cutout edges differed by at most 0.23 px at 1600 px. `veilRects` snaps edges to a 1/12 in grid to avoid bright seams.
- White 18 pt text had matching line counts and pixel bounds within 1 px (0.008 in).
- Bold centered text shifted down to avoid underlying elements (0.3 in cutout margin, 0.5 in gap) also matched line counts, bounds and horizontal centers within 1 px on the same two pages.
- No calibration changes were needed.

## Component badges (2026-12-09, large)

Four pages each for standard and sharp covered 10 pt badges crossing borders, white text on red, outlined badges and image badges. Measurable text positions matched within 0.5 pt and outlines agreed. We retained shared insets, baselines and corner radii and saved all three sizes. See [measurements and obscured frames](compare.md#component-badges-2026-12-10).

## Line consistency across outputs

- The CLI and browser measure the same fonts for the same scene. `index.html` embeds WOFF2 for measurement and a presentation with `\v` at CLI breaks. Browsers wrap further only if their measurements exceed the frame. `scene.test.ts` checks all pages of parity, samples and corpus 1 against CLI lines in headless Chrome.
  - Browser-only `compileDeck` has no CLI breaks. The browser margin is zero and the CLI margin is 0.1 pt. Borderline lines can differ by one word (6 of 790 in corpus 1 and 2 of 692 in fit 1 on 2026-12-05). Chrome can omit kerning at Japanese/Latin boundaries, increasing the difference to 8 pt on a long 48 pt line.
- Google honors the CLI's `\v` breaks. `scene.test.ts` pins lines on parity p19 and p20 using Google images built with those breaks.
- Each SVG line records its engine width in `data-kumu-w`. `compare --browser` records the largest difference from Chrome in `drift`. Parity stayed below 0.04 pt. Only one mixed-style line on samples p3 was 0.97 pt narrower in Chrome. Before kerning, Chrome was 0.6–2.3 pt narrower on both decks.
- Chrome's default `text-spacing-trim` compresses adjacent Japanese punctuation by half a character. Disable it in the viewer and comparison pages to match Google. Leaving it on caused 6 pt shifts.

## Embedding in applications (webviews and CDNs)

The browser entry points keep compilation, drawing and interaction separate.

| Package | Responsibility |
|---|---|
| `@kumu/render` | Draw pages and boards independently. The page renderer can run without a DOM. Only the font code uses the UI language helper. |
| `@kumu/ui` | Provide Preact controls, diagnostics, SVG helpers and shared styles. |
| `@kumu/viewer` | Mount and update slides, paginated documents and Canvas. Own the DOM, listeners and viewer state for each root. |
| `@kumu/cli` | Connect the Live screens to sessions, source edits, settings and chat. Build the standalone comparison separately. |

The npm entry `@mats16/kumu/viewer` exposes the mounts, rendering functions and scene types. Importing it does not mount a screen. The npm build bundles `viewer.js` separately so an app can ship it without hashed sibling chunks. This duplicates some core text and scene code when a browser also loads a compiler. The npm smoke test imports an isolated copy. CLI HTML starts through `packages/viewer/src/html-entry.ts` with embedded JSON. Live also uses the document component directly to supply file navigation and settings. Only the host screen adds page-wide styles. The generated script and stylesheet in `render/src/viewer.gen.ts` let Node serialize a standalone HTML file without importing Preact.

`boundaries.test.ts` checks imports between packages. `browser.test.ts` checks the actual inputs to each browser bundle and keeps compiler code, Node APIs, Google clients, image wasm, lint, Live and chat out of the viewer. `web-gen.test.ts` compares the HTML, Live and comparison assets against fresh builds.

The [frontend reference](../skills/kumu-slides/references/frontend.md) covers CSS (`@mats16/kumu/viewer.css`), SDK integration and CDN examples. The implementation maintains these boundaries.

- Invalid source JSON returns `scene: null` and a `json/spec` diagnostic. Build warnings use `json/build`. Both carry a JSON Pointer (`path`) and the page `file`, a normalized virtual key or absolute disk path at read time.
- The browser reads only `files` and resolves relative paths from `/`. Compiler modules accept `VirtualFS` and exclude `node:` imports. `compileDeck` defaults to an empty `memoryFs` in browsers and `nodeFs` in Node.
- IDs restart per page (`p3`, `p3_1`, …). Editing another page preserves the ID and SVG, allowing `createRenderer` to reuse results and `viewer.update` to keep identical visible SVG. Image contents are absent from cache keys. When no custom `renderer` is supplied, replacing `images` recreates the renderer to refresh changed data at the same path.
- Icons arrive as `IconNode` with Iconify name and color. Call `resolveIcon` first. Only a null result sends the Google PNG URL (Iconify via wsrv.nl, `iconify` in `icons.ts`) to `resolveImage`. See [images](../skills/kumu-slides/references/frontend.md#images).
- SVG pages and elements expose `data-kumu-id` and `data-kumu-path` (`origin` JSON Pointer). File-backed pages add `data-kumu-file`. Local image references use paths, allowing `resolveImage` to return custom-scheme URLs. Allow those URLs in CSP `img-src`.
- `onDiagnostics` receives render warnings, missing fonts and measured line-width differences (`layout/render-warning`, `layout/font-missing`, `layout/width-drift`).
- `onPage(index, count)` reports a changed zero-based page index or total. Navigation goes through `show()`. `report()` compares with the previous pair. `turn()` schedules swipe or tap animation before notifying so callbacks can safely call `show`, `update` or `destroy`. `history.replaceState` emits no `hashchange` and `update` can change the count without a hash change.
- Direct renderer callers should await `renderer.ready(scene)`. Earlier renders use estimated widths and return `renderPage` warnings. Repeated calls fetch only missing fonts.

### Touch navigation

The current and neighboring page follow the finger. On release after a pause, crossing half the displayed slide width advances a page. Shorter drags snap back. For flicks, project 200 ms ahead using velocity over the last 100 ms. Require at least 40 CSS px and 10% of the displayed width. Reversing direction discards prior velocity. A drag never becomes a tap.

The design follows Apple HIG [Gestures](https://developer.apple.com/design/human-interface-guidelines/gestures) and [Motion](https://developer.apple.com/design/human-interface-guidelines/motion) for direct tracking, predictability and cancellation, using a velocity projection like SwiftUI's [predictedEndTranslation](https://developer.apple.com/documentation/swiftui/draggesture/value/predictedendtranslation). The thresholds and linear projection are viewer-specific. Apple does not specify UIKit's internal formula.

## Browser glyph metrics and fonts

`DomGlyphs` in `webfonts.ts` measures loaded fonts with the same SVG `<text>` used to render. Through 0.2.0, applications supplied `fonts` or `metrics` to `createRenderer` and the browser parsed TTF files.

### Measurement

- Use an invisible zero-size SVG with `xml:space="preserve"` to keep spaces measurable, `text-spacing-trim: space-all` to retain punctuation spacing and the same `font-family` as each tspan.
- Place one styled run in `<text>` and derive advances from successive `getStartPositionOfChar` values. Chrome shapes by script and can omit kerning at boundaries, such as `(j` after Japanese text. Summing isolated pairs overestimated width by 2 pt at 24 pt. Measure isolated glyph widths separately and cache until fonts change.
- Wrapping changes shaping. Remeasure each candidate as rendered, move overflow to the next line and remeasure the final line. For example, `(j` can regain positive kerning at line start.
- Avoid canvas `measureText`. Chrome compressed adjacent punctuation even with kerning off and omitted kerning between katakana, unlike SVG (Chrome 158, macOS, 2026-12-05).
- Initial measurement of parity's 21 pages took 35–65 ms in headless Chrome, similar to samples' 22 pages.

### Font loading
`mountViewer` calls `renderer.ready` automatically.

1. Collect family, weight and required glyphs for each face in the deck.
2. For each family, a `@font-face` in `document.fonts` supplied outside the library means the page owns it (embedded WOFF2 or self-hosted). Otherwise fetch Google Fonts.
3. Send only family and weight to Google Fonts. Keep slide text out of URL parameters such as `text=`. The browser selects files using CSS `unicode-range` and reuses CSS after edits. Fetch 400 for `SINGLE_WEIGHT` families and let the browser synthesize bold.
4. Share requests across viewers and library copies via `data-kumu-font` (family and weight) and `data-kumu-state` (`loading`, `loaded`, `error`) on each `<link>`. All wait on the same link (`webfonts.test.ts`).
5. Wait for CSS `load`, then for the face to appear in `document.fonts` (Chrome and Safari can lag), then for `document.fonts.load()`. Check returned and loaded faces because Safari can still return false from `check()`. Replace a failed link and retry once, allowing a fresh attempt on the next `ready`. After ten seconds render anyway and redraw if the font arrives later.
6. `layout/font-missing` explains how to adjust CSP or supply `@font-face` with `webFonts: false`. For missing page-owned weights, report the issue without fetching. Measure synthetic bold as rendered.
7. When fonts load, including on `document.fonts` `loadingdone`, clear cached metrics and page SVGs and redraw.

While waiting for fonts, `mountViewer` hides pages to avoid showing provisional line breaks.

### Optional settings

- `createRenderer({ webFonts: false })` treats every font as page-owned and makes no Google Fonts requests. This supports webviews and offline HTML with restrictive CSP.
- `createRenderer({ webFonts: "https://…/css2" })` selects another compatible endpoint, such as an internal mirror.

### Limits and verification

- Missing glyphs in page-owned fonts are undetected. Browsers measure and draw fallback glyphs.
- Only `fonts.gen.ts` families have vertical metrics. Other families, including decorative template fonts, use Noto Sans JP values.
- On macOS on 2026-12-05, Chrome 158, Firefox 161 and Safari 27.2 matched CLI lines for parity, samples and corpus 1 (1,804 lines), both with embedded WOFF2 and Google Fonts. Only Chrome runs the link sharing, delay, failure and retry tests in `webfonts.test.ts`.

## Japanese line breaking, kerning and fit (#18)

Calibration used Google and local lines on parity p19 and p20.

- Keep punctuation and closing brackets off line starts and opening brackets off line ends by moving the preceding character. Google also excludes small kana and the prolonged sound mark at line starts, stricter than Chrome defaults. `NO_START` in `@kumu/core/scene` follows Google. `@kumu/core/text` inserts phrase breaks, leaving extra wrapping mainly for long katakana words and Latin paragraphs.
- Add GPOS pair adjustments (`gposKern` in `@kumu/core/font`) only within one style, font and line. In Noto Sans JP, the test phrase containing Tableau, AWS, Azure and WAVE narrowed by 1.1%. Kana pairs also kern.
- Since 2026-12-05, `wrapRuns` in `@kumu/core/scene` accepts a line if total advances plus positive kerning fit within available width minus the metrics provider's margin. CLI font files use 0.1 pt (`MARGIN`), browsers zero. Actual width includes negative kerning and cannot exceed this estimate.
  - The 2026-12-04 predictor used 0.83 times font kerning and allowed 0.89 pt overflow (`KERN_FIT` and `FIT`). Across 396 frames slightly narrower than measured text (`packages/slides-google/tools/gen_fit.ts`, `fixtures/fit`), at least eight disagreed with Google despite varying kerning, rounding and variable-font default weights.
  - We therefore choose conservative breaks locally and send `\v` to Google.
- An oversized Latin word first moves to a fresh line and then splits by character if necessary, like CSS `overflow-wrap: break-word` (`brk` in `wrapRuns`).
- Google keeps currency symbols such as ¥ with following digits (UAX #14 PR × NU). `NO_END` prohibits line-final currency symbols.
- Google renders bold Cascadia Mono at regular weight (`fixtures/fit` 10–24 pt and the red line on parity p8). `NO_BOLD` applies regular metrics and rendering.

## Sending line breaks to Google

`loadDeckWithFonts` in `prepare-deck.ts` loads font files and `encodePreparedDeck` resolves lines before encoding. For `new`, `apply`, `plan`, `requests` and saved-deck `lint`, the CLI inserts `\v` before each wrapped line. Google honors the break and can still wrap longer lines according to its own metrics.

- **Hypothesis H.** Google's fit width does not exceed the same font file's total advances plus positive kerning.
  - Google never wrapped a line whose unkerned advances fit across 396 `fixtures/fit` frames and 68 explicit-break frames.
  - On 2026-12-05 all 32 frames with strong positive kerning (katakana, `(j[j` and `fVfY` at 10, 24 and 48 pt, regular and bold, `packages/slides-google/tools/gen_kern_fit.ts`) stayed on one line at both conservative and advance-only widths. Positive kerning would exceed advance-only frames by 4–38 pt. Google likely ignores it for fit. kumu can wrap earlier.
- On 2026-12-05, rebuilding with `\v` and comparing large images via `compare --text` produced zero `wrap` or `wrap?` differences on parity (21 pages), corpus seeds 1–6 (126 pages) and fit (27 pages). The old predictor produced about 30 corpus and 10 fit differences. We refreshed their `fixtures/compare` images then.
- Insert `\v` after trailing spaces to preserve searchability. Adjust style, link and bullet ranges for each insertion. Include `\v` in the preceding character's range so line height stays constant. `breaks.test.ts` verifies that removing breaks restores the original text and ranges and that the scene does not wrap these lines again.
- For emoji sequences and decomposed accents, insert breaks only at original grapheme boundaries (`Intl.Segmenter`). Update text and offsets at the same positions. Discard breaks inside a grapheme.
- `fetchFonts` stops before Google requests if font acquisition fails.
- Still insert `\v` for unverified lines. Lint reports `layout/wrap-unverified` for fonts beyond Noto Sans JP and Cascadia Mono, fallback glyphs and unbreakable runs wider than their frames.
- Only pages with inserted breaks changed requests and hashes (2 of 21 parity pages). The next `apply` rebuilt those pages, losing comment anchors.
- HTML and live preview also pass `\v` to browsers to preserve CLI lines. Local `render` and `compare` omit it because it leaves their lines unchanged. Browser `compileDeck` omits it too. Browser-generated requests do not go to Google.
- Within `@kumu/slides-google`, pass `loaded.deck` from `loadDeckWithFonts` to `build`.

## Automatic arrow placement

The spec determines number circles and labels (`lineMarks` in `spec/elements/arrow.ts`) and U-turn depth (`uTurn`). Local and Google positions match on parity p18. Identical layout failures evade pixel comparisons, so `prepare-deck.test.ts` pins p18 positions and warnings for unavoidable collisions (`fixtures/parity/ng/arrows.json`).

## Fonts in index.html

`@kumu/core/subset` embeds WOFF2 for deck text and bullets. Browsers measure the fonts directly. No width JSON or Google Fonts connection is needed (`webFonts: false`). Preserve glyph indices, clearing only unused outlines. Retain GSUB targets (vertical forms, variants, ligatures) and composite components. Compress untransformed tables with Brotli via Node `zlib`.

| Specimen | TTF | Embedded WOFF2 | index.html |
|---|---|---|---|
| parity (17 pages, 464 characters) | Noto Sans JP 5,570 and 5,565 KB, Cascadia Mono 384 and 386 KB | 154, 157, 124 and 124 KB | 17.4 MB → 1.91 MB |
| samples (22 pages, 483 characters) | Same | 157, 160, 124 and 124 KB | 1.87 MB |

- All pixels matched between full and subset fonts on 17 parity pages in Chrome 158 on macOS (2026-12-03). `scene.test.ts` checks resvg parity too.
- Noto Sans JP and Noto Sans Mono use SIL OFL 1.1. Noto Sans JP's reserved name “Source” is absent from its family name, so the project keeps that name when subsetting. For Cascadia Mono, Microsoft reserves “Cascadia Code”. We convert to WOFF2 without subsetting to preserve contents and name (OFL FAQ). The shortcut in `html.ts` subsets only Noto Sans and Noto Serif families. Review licenses before adding other theme fonts.
- Embed one font per family and weight (400 or 700), matching SVG `font-weight`.

## Cover and divider decorations

On 2026-12-06 we removed local template master and layout snapshots (`template save`, `--template`). Cover and divider decorations use `areas` entries with `content` in [theme page layouts](slides-layouts.md). They produce ordinary page component requests and render locally without a template snapshot.
