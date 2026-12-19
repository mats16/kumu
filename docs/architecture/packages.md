# Package map

Source paths are relative to `packages/<name>/src/`. Paths beginning with `packages/`, `fixtures/`, `tools/` or `omnigent/` start at the repository root. See the [architecture overview](README.md) for data flow.

## core

`packages/core` contains glyph width tables, Japanese line breaking, BudouX, color contrast, the text rules shared by slides and docs lint (`textlint.ts`), round-half-even rounding (`roundHalfEven`), `SourceOrigin` (`origin.ts`), the schema builder (`schema.ts`), the Iconify and PNG image URLs (`icons.ts`), image header dimensions (`image.ts`), font file metrics (`font.ts`), Node-only cache/state paths and atomic writes (`home.ts`), WOFF2 subsetting (`subset.ts`, Node only); the shared `VirtualFS` (`fs.ts`: `memoryFs`, `overlayFs`, `trackingFs`) and Node adapter (`fs-node.ts`: `nodeFs`); and the `SceneDeck` IR with `resolveTextLayout` (`scene.ts`).

## google

`packages/google` provides `GoogleClient` (auth, requests, 429 back-off and clock), common Drive operations and the comment guard in `drive.ts`, and temporary image URLs for Docs and Slides in `image-urls.ts`. Slide revisions and composer markers belong to `packages/slides-google/src/google/revision.ts`.

## elements

`packages/elements` owns the element notation shared by Slides and Canvas. `spec/schema.ts` defines fields, `spec/validate.ts` normalizes them, `spec/md.ts` parses inline markup, `composer.ts` and `composers/` expand components. `theme.ts`, `packages/elements/themes/`, `layouts.ts` and `palette.ts` read and validate theme files, including their page layout definitions. Keep positioning, measurement and drawing in the product that uses them.

## slides-core

`packages/slides-core` compiles slide JSON into `SceneDeck<"estimated">` without Node APIs. `compile-deck.ts` exposes `compileDeck`. `layout/compile-scene.ts` resolves the theme and orchestrates these steps.
1. `spec/read-pages.ts` follows nested decks, references and spotlight sources through `VirtualFS`. Each `PageSource` retains its file and scopes. The library uses this for structured decks. CLI page lists read HTML sections.
2. `spec/compose-deck.ts` assigns chapters before expanding the composer, then collects suppressions and reference metadata as it lays out the deck.
3. `spec/layout-page.ts` places a page. `spec/element-layout.ts` dispatches to `spec/elements/` for measurement and placement. `layout/element-builder.ts` builds scene nodes. `layout/scene-builder.ts` adds the page, background, footer, links and overlays.
- `spec/schema.ts` defines decks and pages. `theme.ts` handles presentation masters and layouts. `layout/page-layout.ts` computes page spacing and checks for collisions.

## canvas-core

`packages/canvas-core` compiles `canvas/v1` into `CanvasScene` (`@kumu/core/canvas`). `compile-canvas.ts` validates scopes and connections. `compile-node.ts`, `data-nodes.ts` and `text.ts` size each box from its contents. `layout-graph.ts` places groups and nodes with ELK and `@kumu/core/route` routes connections for Canvas and HTML slides. Slides and Canvas are peers. Both compilers run in a browser and depend only on core and elements within this workspace. Canvas has no pages, Google line breaking or slide rendering.

## ui

`packages/ui` provides shared Preact controls in `index.tsx`, SVG and pen components in `svg.tsx`, lint badges and lists in `diagnostics.tsx`, `tokens.css` and `ui.css`. It knows no API, SSE or source format. Keep single-screen components with their screen.

## render

`packages/render` draws scenes independently of the compilers and Preact. Its only UI import is `@kumu/ui/i18n` for font messages.
- `page-fonts.ts`, `page-svg.ts`, `node-svg.ts` and `renderer.ts` render `SceneDeck` pages. `canvas-graphics.ts` and `canvas-svg.ts` draw the unbounded board. `svg.ts` and `webfonts.ts` provide shared SVG helpers and font measurement.
- `viewer-input.ts` defines serializable inputs. `html.ts` embeds the inputs and generated viewer assets. `raster.ts` produces PNG and WebP.

## viewer

`packages/viewer` owns display in browsers and WebViews. `viewer.ts` is the public SDK entry. Keep it independent of Live, chat, server clients and compilers. Only `html-entry.ts` starts a viewer automatically. `viewer.css` combines styles scoped to viewer components.
- `slides/slide-viewer.ts` manages page state, events and diagnostics. `slides/slide-stage.ts` manages HTML or SVG pages, gestures and transitions. `canvas/canvas-viewer.ts` owns the viewport, `canvas/canvas-layers.ts` updates keyed layers and `canvas/canvas-export.ts` exports images.
- `document/document-viewer.ts` mounts `document/DocumentView.tsx`, also used by Live. `document/use-document-navigation.ts` tracks headings and reading position. `page-links.ts` handles URL and local navigation. `use-rendered-pages.ts` loads fonts and renders pages for documents and the Live slide editor.

## slides-html

`packages/slides-html` validates static HTML, loads local CSS, resolves theme variables and lays out 1280 × 720 pages without Chrome. `compiler.ts` returns HTML parts for the isolated viewer plus a scene for WebP and Slides. `text.ts` shares code-point break offsets across both outputs. See [HTML slides](../html-slides.md). The CLI and Live share `prepareInput` and only load the adapter for HTML.

## slides-google

`packages/slides-google` separates the Slides data model from access to a Google account.
- `prepare-deck.ts` compiles inputs and encodes requests. `loadDeckWithFonts` resolves line breaks before encoding. `html-deck.ts` uses the same encoding and diagnostics for preview.
- `presentation/` translates data locally. `presentation/deck.ts` maps logical to physical IDs, `presentation/encode.ts` and `presentation/decode.ts` translate scenes, `presentation/simulate.ts` applies requests locally, `presentation/page-identity.ts` indexes requests and computes hashes, and `presentation/page-selection.ts` resolves partial builds.
- `lint-deck.ts` matches saved slides, runs `lint.ts` and locates and filters diagnostics. Rules and measurements live in `lint/` ([docs/lint.md](../lint.md)). `compare/` compares saved references, geometry, pixels and text lines ([docs/compare.md](../compare.md)).
- Only `google/` imports `@kumu/google`. `google/plan.ts` computes changes, `google/build.ts` applies them, `google/create.ts` creates decks and `google/reference.ts` downloads comparison inputs. Remote inspection, thumbnails, icon checks, image reuse and revisions have separate modules.
- `packages/slides-google/tools/` generates the corpus, fit specimens and skill gallery. Theme checks and samples used by tests live in `packages/slides-google/test/theme-specimen.ts`.

## cli

`packages/cli` owns the Node entry points.
- `cli.ts` and `docs-bin.ts` share `entry.ts`, which starts the lightweight Live relay or loads the command handler. `dispatch.ts` dispatches shared commands directly and routes format-specific inputs to `slides.ts`, `docs.ts` or `canvas.ts`. `commands.ts` owns shared help and command flags. `docs-bin.ts` runs `kumu-docs`. `args.ts` reads arguments, `slide-options.ts` and `doc-options.ts` validate format-specific options, and `composer-input.ts` validates and loads local modules. `slide-pages.ts`, `slide-lint.ts` and `references.ts` implement page listing, lint output and ledger commands.
- `search-command.ts`, `index-command.ts` and the Live picker use `search/catalog.ts` and share `root-dir.ts`. In `search/`, `search/sync.ts` reconciles discovered sources with the shared index. `search/sqlite.ts` owns transactions, path filtering and FTS. `search/extract.ts` reads metadata and entries. It shares slide references with traversal outside the search root. `search/source-text.ts` selects authored fields and markup by format and element role. It shares `packages/slides-core/src/spec/card-body.ts` with slide measurement and placement. `search/query.ts` and `search/snippet.ts` prepare search terms and excerpts. `search/material-uses.ts` lists materials and resolves uses, reporting only indexed files. `search/ledgers.ts` deduplicates ledgers by canonical path and keeps their display paths separate. `@kumu/core/refs-search` groups matches before `@kumu/core/refs-markdown` formats them. `dict-command.ts` downloads the optional dictionary through `japanese/dictionary.ts`. Only `japanese/tokenizer.ts` loads Lindera.
- `workflow/definition.ts` validates the Omnigent workflow body and generates its JSON Schema. `workflow/graph.ts` projects run state, `workflow/run.ts` owns attempts, input and reopening, and `workflow/store.ts` persists current state and append-only journal entries transactionally for `live/mcp.ts` ([design](../workflow.md)). Live lays out dependencies in `live/web/workflow-layout.ts` and exposes folder-scoped progress, history, answers and retries through `live/server/workflows.ts` and `live/web/Workflows.tsx`.
- `remote.ts` checks Google destinations and writes new file IDs back to Markdown front matter or the HTML head. `slide-publish.ts` runs Slides `new`, `plan` and `apply`. `docs.ts` gets the destination and document together from `compileDocumentWithManifest`. Keep remote metadata out of scene data and page hashes.
- `variants/` separates target inspection and safe edits (`variants/target.ts`), candidate rendering and lint (`variants/evaluate.ts`), and standalone HTML and manifest files (`variants/output.ts`). The standalone comparison screen lives in `variants/web/` and shares `variants/web/comparison.css` with the Live slide editor. `source-file.ts` supplies file hashes, formatting and conflict errors shared with live editing.
- `live/mcp-local.ts` serves stdio MCP locally and connects to the shared host only when `live_open` requests a preview. Workflow, recipe and feedback tools remain available independently of Live and its version. `live/relay.ts` discovers the shared host and holds its SQLite lifetime lock in the child. `live/host.ts` accepts authenticated relay and HTTP connections, `live/mcp.ts` exposes tools and `live/sessions.ts` shares previews while tracking their clients. `live/server/` serves Slides, Canvas and Docs through Hono. `live/server/app.ts` checks requests and maps errors, `live/server/listen.ts` serves the picker and one shared preview per opened file on the same port, `live/server/watch.ts` tracks inputs and `live/server/events.ts` sends full `session` and `state` snapshots. `live/server/feedback.ts` owns the polling queue. `live/server/chat.ts` validates Live chat and calls the sender bound by `live/sessions.ts` for a private preview. `live/mcp.ts` translates those instructions into Claude Code channel notifications on the owning stdio connection. `live/claude-history.ts` matches the opening tool call and result, then reads the Claude Code transcript through the SDK. `config.ts` reads and writes the shared `display_language`, `agent`, `author` and `copyright` settings for Live and interactive setup in `configure-command.ts`. The Live picker in `live/server/pick.ts` selects the folder and available filenames, then opens the preview. `create-input.ts` writes the initial Slides, Docs or Canvas files without overwriting existing files. `live/web/settings.tsx` provides the settings dialog. Live controls use `tr` from `@kumu/ui` with the page language. Preact screens under `live/web/` use Hono RPC and type-only imports from the server.
- `live/web/main.tsx` connects the picker and format screens to settings and the session from `live/web/events.ts`. `live/web/ViewerHosts.tsx` mounts Slides and Canvas. `live/web/slides/` separates selection and zoom, variant state, panels and slideshow controls. `live/web/chat/` owns prompts, progress and model selection. The server and chat share `live/chat-images.ts`.
- `index.ts` is the public Node library entry. It exposes compilation, rendering, HTML and encoding. Google operations and direct lint execution stay in the CLI. `skills.ts` and `skills-assets.ts` distribute bundled skills. `doctor.ts` diagnoses the setup.
- `packages/cli/test/boundaries.test.ts` checks the package DAG for source, tests and tools and guards internal dependency directions. End-to-end tests can import `@kumu/cli`. `tools/fixtures.ts` handles expected values.

## docs-core

`packages/docs-core` contains browser-safe Markdown with YAML front matter → `DocumentIR` (`compile-document.ts`, `frontmatter.ts`, `schema.ts`, `md.ts`, `doc.ts`), themes, offline structure/template/layout lint, image dimensions and `paginateDocument` → resolved `SceneDeck`. `sections.ts` supplies document sections to lint, ledger dumps and search. No `node:` imports; inject `VirtualFS` and `renderDiagram`. See `packages/docs-core/README.md`.

## docs-google

`packages/docs-google` contains `DocumentIR` → Google Docs (`write.ts`, `google.ts`), Google lint and checks (`google-lint.ts`, `check.ts`), export and the Mermaid CLI adapter. Must not import render. Expected values: `fixtures/docs/expected/`. See `packages/docs-google/README.md`.

## Distribution and experiments

- The npm package `@mats16/kumu` bundles these (`.` from `packages/cli/src/index.ts`, `./compile` from slides-core, `./viewer` from viewer, `./canvas` from canvas-core) with `tools/build_npm.ts`.
- `omnigent/` (experimental, not part of kumu): Omnigent saved workflows kept as YAML in `omnigent/workflow/` (the `POST /v1/workflows` body). `kumu-slides-workflow.yaml` fixes the order of making a deck (sources, brief gate, outline, fresh-eyes reviews, pages, whole-deck check, delivery); its steps point at the skills for usage instead of repeating it. `omnigent/client.ts` is a small Omnigent API client: `workflow <yaml>` checks a workflow against Omnigent's limits, prints the JSON, and with `--server` creates or updates it by name.
