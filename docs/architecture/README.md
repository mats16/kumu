# Architecture

A source file describes content and relationships. The compiler for each format decides what to measure and where to place it. The [illustrated tour](https://mats16.github.io/kumu/deck/) follows those decisions through the three compilers.

## Slides share geometry across outputs

[compileDeck](../../packages/slides-core/src/compile-deck.ts) reads the manifest and pages through a virtual file system. The [composer](../../packages/elements/src/composer.ts) expands components before layout. For example, a warning can expand to a text box with a theme color. A row allocates widths to its children, then uses their measured heights to position the next row.

The result is an estimated `SceneDeck`. [Text resolution](../../packages/core/src/scene.ts) uses font metrics to settle line breaks and baselines. In Japanese, a phrase that crosses the right edge may move to the next line together with its punctuation. The [rendering notes](../rendering.md) explain these decisions and their limits.

The [SVG renderer](../../packages/render/src/page-svg.ts) and [Slides encoder](../../packages/slides-google/src/presentation/encode.ts) consume resolved geometry. If both outputs are wrong, inspect the scene first. If only Google differs, compare the encoded requests, saved shapes and [thumbnail measurements](../compare.md). Google can wrap text again.

## Documents branch before pagination

[Docs core](../../packages/docs-core/README.md) turns the manifest and Markdown blocks into `DocumentIR`. For a local preview, image dimensions and paragraph metrics determine page breaks in a resolved scene. The [Google adapter](../../packages/docs-google/README.md) writes paragraphs and styles from the document IR. Google paginates the result independently.

## Canvas places nodes before routing edges

[Canvas](../../packages/canvas-core/src/compile-canvas.ts) shares element notation with Slides. It measures labels and boxes, places nodes and groups with [ELK](../../packages/canvas-core/src/layout-graph.ts), then [routes connections](../../packages/canvas-core/src/route.ts). The resulting `CanvasScene` uses board coordinates. The [viewer](../../packages/viewer/src/canvas/canvas-viewer.ts) changes the viewport as the reader pans and zooms.

## Check a change

Schema validation catches unknown fields. Lint can flag geometry problems, while rendered images show whether the result reads clearly. The [package boundary tests](../../packages/cli/test/boundaries.test.ts) check dependency directions. Keep browser compilers independent of Node APIs and Google account access.

## Build this site

Run `bun run docs:build` after installing dependencies. Open `dist/pages/index.html`. The build checks [the deck](deck.json), embeds the standalone viewer and converts the developer Markdown to HTML and agent-readable text. The first build needs fonts and icons. Register new pages in [the site builder](../../tools/pages.ts). The [Pages workflow](../../.github/workflows/pages.yml) publishes from main.
