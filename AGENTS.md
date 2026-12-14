# AGENTS.md

Create office documents declaratively (slides and docs). It compiles declarative slide JSON into both local SVG and Google Slides, and Markdown documents into Google Docs. See [README.md](README.md) (Japanese: [README.ja.md](README.ja.md)) for the CLI.

## Layout

- `packages/core` (`@kumu/core`, private): glyph width tables, Japanese line breaking, BudouX, color contrast, the text rules shared by slides and docs lint (`textlint.ts`), round-half-even rounding (`roundHalfEven`), `SourceOrigin` (`origin.ts`), the schema builder (`schema.ts`), the Iconify and PNG image URLs (`icons.ts`), image header dimensions (`image.ts`), font file metrics (`font.ts`), Node-only cache/state paths and atomic writes (`home.ts`), WOFF2 subsetting (`subset.ts`, Node only); the shared `VirtualFS` (`fs.ts`: `memoryFs`, `overlayFs`, `trackingFs`) and Node adapter (`fs-node.ts`: `nodeFs`); and the `SceneDeck` IR with `resolveTextLayout` (`scene.ts`).
- `packages/google` (`@kumu/google`, private) provides `GoogleClient` (auth, requests, 429 back-off and clock), common Drive operations and the comment guard in `drive.ts`, and temporary image URLs for Docs and Slides in `image-urls.ts`. Slide revisions and composer markers belong to `slides-google/src/google/revision.ts`.
- `packages/elements` (`@kumu/elements`, private) owns the element notation shared by Slides and Canvas. `spec/schema.ts` defines fields, `spec/validate.ts` normalizes them, `spec/md.ts` parses inline markup, `composer.ts` and `composers/` expand components. `theme.ts`, `themes/`, `layouts.ts` and `palette.ts` read and validate theme files, including their page layout definitions. Keep positioning, measurement and drawing in the product that uses them.
- `packages/slides-core` (`@kumu/slides-core`, private) compiles slide JSON into `SceneDeck<"estimated">` without Node APIs. `compile-deck.ts` exposes `compileDeck`. `layout/compile-scene.ts` resolves the theme and orchestrates these steps.
  1. `spec/read-pages.ts` follows nested decks, references and spotlight sources through `VirtualFS`. Each `PageSource` retains its file and scopes. The CLI also uses this for page lists and reference dumps.
  2. `spec/compose-deck.ts` assigns chapters before expanding the composer, then collects suppressions and reference metadata as it lays out the deck.
  3. `spec/layout-page.ts` places a page. `spec/element-layout.ts` dispatches to `spec/elements/` for measurement and placement. `layout/element-builder.ts` builds scene nodes. `layout/scene-builder.ts` adds the page, background, footer, links and overlays.
  - `spec/schema.ts` defines decks and pages. `theme.ts` handles presentation masters and layouts. `layout/page-layout.ts` computes page spacing and checks for collisions.
- `packages/canvas-core` (`@kumu/canvas-core`, private) compiles `canvas/v1` into `CanvasScene` (`@kumu/core/canvas`). `compile-canvas.ts` validates scopes and connections. `compile-node.ts`, `data-nodes.ts` and `text.ts` size each box from its contents. `layout-graph.ts` places groups and nodes with ELK and `route.ts` routes connections. Slides and Canvas are peers. Both compilers run in a browser and depend only on core and elements within this workspace. Canvas has no pages, Google line breaking or slide rendering.
- `packages/ui` (`@kumu/ui`, private) provides shared Preact controls in `index.tsx`, SVG and pen components in `svg.tsx`, lint badges and lists in `diagnostics.tsx`, `tokens.css` and `ui.css`. It knows no API, SSE or source format. Keep single-screen components with their screen.
- `packages/render` (`@kumu/render`, private) draws scenes independently of the compilers and Preact. Its only UI import is `@kumu/ui/i18n` for font messages.
  - `page-fonts.ts`, `page-svg.ts`, `node-svg.ts` and `renderer.ts` render `SceneDeck` pages. `canvas-graphics.ts` and `canvas-svg.ts` draw the unbounded board. `svg.ts` and `webfonts.ts` provide shared SVG helpers and font measurement.
  - `viewer-input.ts` defines serializable inputs. `html.ts` embeds the inputs and generated viewer assets. `raster.ts` produces PNG and WebP.
- `packages/viewer` (`@kumu/viewer`, private) owns display in browsers and WebViews. `viewer.ts` is the public SDK entry. Keep it independent of Live, chat, server clients and compilers. Only `html-entry.ts` starts a viewer automatically. `viewer.css` combines styles scoped to viewer components.
  - `slides/slide-viewer.ts` manages page state, events and diagnostics. `slide-stage.ts` manages visible SVG, gestures and transitions. `canvas/canvas-viewer.ts` owns the viewport, `canvas-layers.ts` updates keyed layers and `canvas-export.ts` exports images.
  - `document/document-viewer.ts` mounts `DocumentView.tsx`, also used by Live. `use-document-navigation.ts` tracks headings and reading position. `page-links.ts` handles URL and local navigation. `use-rendered-pages.ts` loads fonts and renders pages for documents and the Live slide editor.
- `packages/slides-google` (`@kumu/slides-google`, private) separates the Slides data model from access to a Google account.
  - `prepare-deck.ts` compiles inputs and encodes requests. `loadDeckWithFonts` resolves line breaks before encoding. `html-deck.ts` uses the same encoding and diagnostics for preview.
  - `presentation/` translates data locally. `deck.ts` maps logical to physical IDs, `encode.ts` and `decode.ts` translate scenes, `simulate.ts` applies requests locally, `page-identity.ts` indexes requests and computes hashes, and `page-selection.ts` resolves partial builds.
  - `lint-deck.ts` matches saved slides, runs `lint.ts` and locates and filters diagnostics. Rules and measurements live in `lint/` ([docs/lint.md](docs/lint.md)). `compare/` compares saved references, geometry, pixels and text lines ([docs/compare.md](docs/compare.md)).
  - Only `google/` imports `@kumu/google`. `plan.ts` computes changes, `build.ts` applies them, `create.ts` creates decks and `reference.ts` downloads comparison inputs. Remote inspection, thumbnails, icon checks, image reuse and revisions have separate modules.
  - `tools/` generates the corpus, fit specimens and skill gallery. Theme checks and samples used by tests live in `test/theme-specimen.ts`.
- `packages/cli` (`@kumu/cli`, private) owns the Node entry points.
  - `src/cli.ts` dispatches shared commands directly and routes format-specific inputs to `slides.ts`, `docs.ts` or `canvas.ts`. `commands.ts` owns shared help and command flags. `docs-bin.ts` runs `kumu-docs`. `args.ts` reads arguments, `slide-options.ts` and `doc-options.ts` validate format-specific options, and `composer-input.ts` validates and loads local modules. `slide-pages.ts`, `slide-lint.ts` and `references.ts` implement page listing, lint output and ledger commands.
  - `src/search-command.ts`, `index-command.ts` and the Live picker use `search/catalog.ts` and share `root-dir.ts`. In `search/`, `sync.ts` reconciles discovered sources with the shared index. `sqlite.ts` owns transactions, path filtering and FTS. `extract.ts` reads metadata and entries. It shares slide references with traversal outside the search root. `source-text.ts` selects authored fields and markup by format and element role. It shares `slides-core/src/spec/card-body.ts` with slide measurement and placement. `query.ts` and `snippet.ts` prepare search terms and excerpts. `material-uses.ts` lists materials and resolves uses, reporting only indexed files. `ledgers.ts` deduplicates ledgers by canonical path and keeps their display paths separate. `@kumu/core/refs-search` groups matches before `@kumu/core/refs-markdown` formats them. `dict-command.ts` downloads the optional dictionary through `japanese/dictionary.ts`. Only `japanese/tokenizer.ts` loads Lindera.
  - `src/remote.ts` checks Google destinations and writes new file IDs back to the outer manifest. `slide-publish.ts` runs Slides `new`, `plan` and `apply`. `docs.ts` gets the destination and document together from `compileDocumentWithManifest`. Keep remote metadata out of scene data and page hashes.
  - `src/variants/` separates target inspection and safe edits (`target.ts`), candidate rendering and lint (`evaluate.ts`), and standalone HTML and manifest files (`output.ts`). The standalone comparison screen lives in `src/variants/web/` and shares `comparison.css` with the Live slide editor. `source-file.ts` supplies file hashes, formatting and conflict errors shared with live editing.
  - `src/live/server/` serves Slides, Canvas and Docs through Hono. `app.ts` checks requests and maps errors, `listen.ts` serves the picker and one active preview per format on the same port, `watch.ts` tracks inputs and `events.ts` sends full `session` and `state` snapshots. `feedback.ts` owns the instruction queue. `config.ts` reads and writes the shared `ui`, `company` and `copyright` settings. `web/settings.tsx` provides the settings dialog. Live controls use `tr` from `@kumu/ui` with the page language. Preact screens under `src/live/web/` use Hono RPC and type-only imports from the server.
  - `src/live/web/main.tsx` connects the picker and format screens to settings and the session from `events.ts`. `ViewerHosts.tsx` mounts Slides and Canvas. `slides/` separates selection and zoom, variant state, panels and slideshow controls. `chat/` owns prompts, progress and model selection. The server and chat share `src/live/chat-images.ts`.
  - `src/index.ts` is the public Node library entry. It exposes compilation, rendering, HTML and encoding. Google operations and direct lint execution stay in the CLI. `src/skills.ts` and `skills-assets.ts` distribute bundled skills. `doctor.ts` diagnoses the setup.
  - `test/boundaries.test.ts` checks the package DAG for source, tests and tools and guards internal dependency directions. End-to-end tests can import `@kumu/cli`. `tools/fixtures.ts` handles expected values.
- `packages/docs-core` (`@kumu/docs-core`, private): browser-safe `doc.json` + Markdown → `DocumentIR` (`compile-document.ts`, `schema.ts`, `md.ts`, `doc.ts`), themes, offline structure/template/layout lint, image dimensions and `paginateDocument` → resolved `SceneDeck`. `sections.ts` supplies document sections to lint, ledger dumps and search. No `node:` imports; inject `VirtualFS` and `renderDiagram`. See packages/docs-core/README.md.
- `packages/docs-google` (`@kumu/docs-google`, private): `DocumentIR` → Google Docs (`write.ts`, `google.ts`), Google lint and checks (`google-lint.ts`, `check.ts`), export and the Mermaid CLI adapter. Must not import render. Expected values: `fixtures/docs/expected/`. See packages/docs-google/README.md.
- The npm package `@mats16/kumu` bundles these (`.` from `packages/cli/src/index.ts`, `./compile` from slides-core, `./viewer` from viewer, `./canvas` from canvas-core) with `tools/build_npm.ts`.
- `omnigent/` (experimental, not part of kumu): Omnigent saved workflows kept as YAML in `omnigent/workflow/` (the `POST /v1/workflows` body). `kumu-slides-workflow.yaml` fixes the order of making a deck (sources, brief gate, outline, fresh-eyes reviews, pages, whole-deck check, delivery); its steps point at the skills for usage instead of repeating it. `omnigent/client.ts` is a small Omnigent API client: `workflow <yaml>` checks a workflow against Omnigent's limits, prints the JSON, and with `--server` creates or updates it by name.
- `fixtures/python/`: a deck the old Python implementation built (`local.json`, `meta.json`). Frozen input for the lint and render samples; never rewrite it.
- `fixtures/slides/`: expected output per theme (resolved form, phrases, masters, requests, `local.json`, meta), specimen pages, page hashes, schema. `fixtures/spec/`, `fixtures/lint/expected/`, `fixtures/template/`, `fixtures/docs/expected/` and `fixtures/text.json` are expected values too.
- `fixtures/corpus/`: generated specimens for differential testing of line breaks against Google (`packages/slides-google/tools/gen_corpus.ts`; Google images in `fixtures/compare/corpus/`). A holdout: never use it to choose values (docs/compare.md).
- `fixtures/fit/`: specimens that measured how far Google lets a line overflow before wrapping (`packages/slides-google/tools/gen_fit.ts`; Google images in `fixtures/compare/fit/`). Use these to choose line-break values (docs/rendering.md).
- Remaining work and its order is tracked in issue #12.

## Commands

Use Bun 1.4.5 (`.bun-version`). Other versions change the generated viewer.

```sh
bun install
bun run dev                   # Live in ./playground. Browser code reloads on save. Restart for server changes.
bun test                      # every *.test.ts
bunx tsc --noEmit -p .        # must pass
bun run test:node             # build dist/npm, pack it, install the tarball in an empty folder, run Node, types, npx, bunx
KUMU_TEST_DRIVE_FOLDER_ID=<Drive folder ID> bun test packages/cli/test/live.test.ts   # real Google; opt-in only, see docs/live-check.md
KUMU_TEST_DRIVE_FOLDER_ID=<Drive folder ID> bun test packages/docs-google/test/live.test.ts     # the same for kumu-docs
bun tools/gen_web.ts                            # rerun after edits to rendering, viewers, scene types, UI, Live or variants screens
bun packages/slides-google/tools/gen_skill_gallery.ts   # rerun after editing skills/kumu-slides/examples/gallery or the local rendering
bun packages/render/tools/gen_fonts.ts   # rerun after adding a font to TEXT or MONO (the fonts a theme's font and mono accept)
bun packages/cli/tools/gen_skills.ts            # rerun after editing files under skills/ (rebuilds packages/cli/assets/skills.bundle)
OMNIGENT_TOKEN=<token> bun omnigent/client.ts workflow omnigent/workflow/kumu-slides-workflow.yaml --server <Omnigent URL>   # save the workflow to Omnigent (without --server: print the JSON)
```

Before handing off a change, `bun test` and `bunx tsc --noEmit -p .` must pass. Also run `bun run test:node` when touching the public entry or packaging. Releases follow [docs/release.md](docs/release.md).

## Rules

- Before version 1.0.0, backward compatibility is not required. Breaking changes are allowed; do not add compatibility aliases or migration code solely to preserve older behavior. Document user-visible breaking changes in the release notes.
- AI agents are the main users of the CLI, the library and the skills. Design names, options, errors and skill descriptions so that an agent reads the intent right and cannot confuse two things: one meaning per word, the same name everywhere, unknown input stops with the nearest name, and errors say how to fix them. Check new names, options and skill text against [docs/agent-first.md](docs/agent-first.md); in skills, describe what a choice does and costs rather than instructing when to make it.
- How to use kumu (commands, JSON, themes, lint rules, composers, the frontend library) is written only in `skills/` (English). `docs/` is for people changing kumu (design, measured values, release); it links to the skill instead of repeating usage. When a change alters what a user writes or reads, update the skill.
- Write against Node APIs (`node:fs`, `node:path`, `node:crypto`, `fetch`); the npm package runs on Node. Bun-only APIs are for `tools/` and tests.
- The compile modules (`layout/`, `spec/`, `theme.ts`, `composer.ts`, `@kumu/core/fs`) also go into the browser bundle (`@mats16/kumu/compile`): they take a `VirtualFS` and never import `node:`. Node callers pass `nodeFs()` (`fs-node.ts`); the browser reads only `files`.
- The page JSON is `slides/v1` only. Colors are role names (`ACCENT`, `INVERSE`) in JSON and inside the code alike. Shared fields use `SPEC_TYPE` in `elements/src/spec/schema.ts` and slide-only fields use `SLIDE_TYPES` in `slides-core/src/spec/schema.ts`. Both use `@kumu/core/schema`. The schema is compared with `fixtures/slides/schema.json`.
- kumu no longer follows the Python implementation in ai-desktools. Do not narrow a design or keep a quirk to match Python.
- Decks and documents built by a released kumu carry two things: the page hashes at the end of slide IDs (`indexPageRequests` uses `canonJson` of the page's requests after normalizing IDs, images and links; `fixtures/slides/parity.json` pins them) and the appProperties keys (`kumu_slide_revision`, `kumu_doc_body`, `kumu_doc_fonts`, `kumu_slide_composer`). Changing the hash (including changing a released built-in composer's defaults) rebuilds every page of those decks once (comments lose their anchors); renaming a key makes the next build of those decks skip the on-screen edit check. Before version 1.0.0, old keys are not read (no migration code). Do it only on purpose and say so in the release notes.
- Expected values live in `fixtures/` (above). If a change alters them, rewrite them with `KUMU_WRITE_FIXTURES=1 bun test`, then run `bun test` again, and explain why in the PR.
- Count and index characters by code point with `codePoints()` from `@kumu/core/py`; Slides API indexes stay UTF-16. Round with `roundHalfEven` (half-even on the binary value).
- User-facing errors are `KumuError` (`@kumu/core/errors`) with Japanese messages; pass the `SourceOrigin` of the JSON that caused it when known.
- No module-global mutable state: theme (`ThemeContext`), glyph widths (`TextMetrics`), files (`VirtualFS`), spec settings (`SpecEnv`) and Google access (`GoogleClient`) are passed in. New settings are passed the same way.
- Copyright notice and company name come in as arguments. The library never reads `desk.toml` or host-specific settings. As an exception for the tool execution environment, Node-only `@kumu/core/home` reads `KUMU_HOME` on each call for default cache/state paths; explicit API paths take precedence.
- Regenerate `render/src/viewer.gen.ts`, `cli/src/live/web.gen.ts` and `cli/src/variants/web.gen.ts` together with `bun tools/gen_web.ts`. Do not edit them directly.
- To add a new element or setting to the JSON, follow [docs/new-element.md](docs/new-element.md).
- Write CLI help and documentation in English, except for `README.ja.md`. The live UI supports English and Japanese. Keep code comments, test names and CLI diagnostics in Japanese. Comments state only the why the code cannot show.
- A shortcut with a known limit gets `// shortcut: <limit>. <when to fix>`.

## Git

- Branch from `main`. Commit with `git commit -s` (Signed-off-by).
- Commit titles and PRs are in English.
- Do not commit plan files (implementation plans, `plan-*.md`). Keep a plan outside the repository; record what stays true after the change in `docs/` or the skill instead.
