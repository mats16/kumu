# AGENTS.md

Create office documents declaratively (slides and docs). It compiles declarative slide JSON into both local SVG and Google Slides, and Markdown documents into Google Docs. See [README.md](README.md) (Japanese: [README.ja.md](README.ja.md)) for the CLI.

## Layout

- `packages/core` (`@kumu/core`, private): glyph width tables, Japanese line breaking, BudouX, color contrast, the text rules shared by slides and docs lint (`textlint.ts`), round-half-even rounding (`roundHalfEven`), `SourceOrigin` (`origin.ts`), the schema builder (`schema.ts`), the Iconify and PNG image URLs (`icons.ts`), image header dimensions (`image.ts`), font file metrics (`font.ts`), Node-only cache/state paths and atomic writes (`home.ts`), WOFF2 subsetting (`subset.ts`, Node only); the shared `VirtualFS` (`fs.ts`: `memoryFs`, `overlayFs`, `trackingFs`) and Node adapter (`fs-node.ts`: `nodeFs`); and the `SceneDeck` IR with `resolveTextLayout` (`scene.ts`).
- `packages/google` (`@kumu/google`, private): Google auth, `GoogleClient` (requests, 429 back-off, clock), Drive helpers (`drive.ts`: upload, trash, appProperties, the comment guard).
- `packages/slides-core` (`@kumu/slides-core`, private): the browser-safe compile of slide JSON into `SceneDeck<"estimated">` (`compile-deck.ts` → `compileDeck`, `layout/` (`SceneBuilder`, `compile-scene.ts`: `compileToSceneDetailed`, `LoadOptions`, `DeckInput`), `spec/` (JSON validation and resolution), `theme.ts` (`ThemeContext`), `composer.ts` and `composers/`, `themes/` (the built-in theme JSON), `icons.ts` (stops react-icons names), `layouts.ts`, `measure.ts`, `consts.ts`). Must not import `node:`. `spec/elements/` holds one module per element; they read `spec/page.ts` only with `import type` (shared helpers are in `spec/util.ts`).
- `packages/canvas-core` (`@kumu/canvas-core`, private): browser-safe `canvas/v1` validation and compilation into `CanvasScene` (`@kumu/core/canvas`), scoped flow/mindmap layout through ELK. Depends on core and slides-core; never imports `node:`. `compileElements` in slides-core shares component compilation without page chrome.
- `packages/slides-render` (`@kumu/slides-render`, private; depends only on `@kumu/core`): drawing a `SceneDeck`: `scene-svg.ts` (SceneDeck → SVG, shared by every local output), `canvas-viewer.ts` (pan/zoom and keyed updates), `renderer.ts` and `viewer.ts` (`@mats16/kumu/viewer`: `mountViewer`, `createRenderer`; the viewer must not import the compile modules), `webfonts.ts`, `html-entry.ts` and `viewer.gen.ts` (generated, `tools/gen_viewer.ts`), `raster.ts` (resvg and WebP through the wasm in `assets.ts`), `html.ts` (`toHtml`, the embedded fonts and images), `tools/gen_fonts.ts` (writes `packages/core/src/fonts.gen.ts`).
- `packages/slides-google` (`@kumu/slides-google`, private): what needs Google or the lint: `google/` (Slides API, build, `encode.ts` (`encodeGoogleSlides`), `decode.ts` (`fromGooglePresentation`, `toTextParagraphs`), `deck.ts` (`BuiltDeck`, `makeDeck`), Google theme requests (`theme.ts`), pages, thumbnails), `engine.ts` (`prepareDeck`, `loadDeck`, `breakLines`), `local.ts` (requests → presentations.get, the Google state model `lint` and `compare` read), `lint.ts` (JSON, layout and Google checks, docs/lint.md), `compare.ts` (local vs Google images, docs/compare.md), `html-deck.ts` (`htmlSlides`, `htmlLoaded`: the HTML of a deck that is laid out and linted), `create.ts` (`kumu new`, theme color checks, the specimen deck), `assets.ts` (the blank pptx), `fit-png.ts`, `geometry.ts`, and `tools/` (the specimen generators `gen_corpus.ts`, `gen_fit.ts`, `gen_kern_fit.ts`, `gen_skill_gallery.ts`).
- `packages/cli` (`@kumu/cli`, private): the `kumu` entry (`src/canvas.ts` (Canvas CLI), `src/canvas-api.ts` (Node HTML/images), `src/canvas-live.ts` and `src/canvas-live-client.ts` (`kumu live canvas.json`: the chat box and the instruction queue `live-poll` reads); `src/cli.ts`: routes `doc.json` with `apiVersion: docs/v1` to kumu-docs and everything else to `src/slides.ts`, the Slides commands; `src/skills.ts` and `src/skills-assets.ts` distribute bundled skills to coding agents; `src/doctor.ts` diagnoses the local setup; `src/docs.ts` orchestrates Docs commands, `src/docs-bin.ts` is the `kumu-docs` entry and `document-preview.ts` connects pagination to the shared renderer; `serve.ts` and `rebuild.ts` watch inputs and serialize previews). `src/index.ts` is the Node library entry `@mats16/kumu` (compile, render, HTML and encode only; Google operations and direct lint execution are CLI only; `htmlSlides` embeds lint results). `test/boundaries.test.ts` checks the package DAG for `src/`, `test/` and `tools/` (tests and tools may also import `@kumu/cli` for end-to-end checks). Tests that drive the Slides CLI (compare, lint, live, pages, breaks, browser, scene, compat) live in `packages/cli/test`. `tools/fixtures.ts` reads and writes the expected values in `fixtures/`.
- `packages/docs-core` (`@kumu/docs-core`, private): browser-safe `doc.json` + Markdown → `DocumentIR` (`compile-document.ts`, `schema.ts`, `md.ts`, `doc.ts`), themes, offline structure/template/layout lint, image dimensions and `paginateDocument` → resolved `SceneDeck`. No `node:` imports; inject `VirtualFS` and `renderDiagram`. See packages/docs-core/README.md.
- `packages/docs-google` (`@kumu/docs-google`, private): `DocumentIR` → Google Docs (`write.ts`, `google.ts`), Google lint and checks (`google-lint.ts`, `check.ts`), export and the Mermaid CLI adapter. Must not import slides-render. Expected values: `fixtures/docs/expected/`. See packages/docs-google/README.md.
- The npm package `@mats16/kumu` bundles these (`.` from `packages/cli/src/index.ts`, `./compile` from slides-core, `./viewer` from slides-render, `./canvas` from canvas-core) with `tools/build_npm.ts`.
- `fixtures/python/`: a deck the old Python implementation built (`local.json`, `meta.json`). Frozen input for the lint and render samples; never rewrite it.
- `fixtures/slides/`: expected output per theme (resolved form, phrases, masters, requests, `local.json`, meta), specimen pages, page hashes, schema. `fixtures/spec/`, `fixtures/lint/expected/`, `fixtures/template/`, `fixtures/docs/expected/` and `fixtures/text.json` are expected values too.
- `fixtures/corpus/`: generated specimens for differential testing of line breaks against Google (`packages/slides-google/tools/gen_corpus.ts`; Google images in `fixtures/compare/corpus/`). A holdout: never use it to choose values (docs/compare.md).
- `fixtures/fit/`: specimens that measured how far Google lets a line overflow before wrapping (`packages/slides-google/tools/gen_fit.ts`; Google images in `fixtures/compare/fit/`). Use these to choose line-break values (docs/rendering.md).
- Remaining work and its order is tracked in issue #12. One issue per PR.

## Commands

Use Bun 1.4.5 (`.bun-version`). Other versions change the generated viewer.

```sh
bun install
bun test                      # every *.test.ts
bunx tsc --noEmit -p .        # must pass
bun run test:node             # build dist/npm, pack it, install the tarball in an empty folder, run Node, types, npx, bunx
KUMU_TEST_DRIVE_FOLDER_ID=<Drive folder ID> bun test packages/cli/test/live.test.ts   # real Google; opt-in only, see docs/live-check.md
KUMU_TEST_DRIVE_FOLDER_ID=<Drive folder ID> bun test packages/docs-google/test/live.test.ts     # the same for kumu-docs
bun packages/slides-render/tools/gen_viewer.ts   # rerun after editing renderer.ts, viewer.ts, scene-svg.ts, webfonts.ts, html-entry.ts or @kumu/core/scene
bun packages/slides-google/tools/gen_skill_gallery.ts   # rerun after editing skills/kumu-slides/examples/gallery or the local rendering
bun packages/slides-render/tools/gen_fonts.ts   # rerun after adding a font to TEXT or MONO (the fonts a theme's font and mono accept)
bun packages/cli/tools/gen_skills.ts            # rerun after editing files under skills/ (rebuilds packages/cli/assets/skills.bundle)
```

Before handing off a change, `bun test` and `bunx tsc --noEmit -p .` must pass. Also run `bun run test:node` when touching the public entry or packaging. Releases follow [docs/release.md](docs/release.md).

## Rules

- Before version 1.0.0, backward compatibility is not required. Breaking changes are allowed; do not add compatibility aliases or migration code solely to preserve older behavior. Document user-visible breaking changes in the release notes.
- AI agents are the main users of the CLI, the library and the skills. Design names, options, errors and skill descriptions so that an agent reads the intent right and cannot confuse two things: one meaning per word, the same name everywhere, unknown input stops with the nearest name, and errors say how to fix them. Check new names, options and skill text against [docs/agent-first.md](docs/agent-first.md); in skills, describe what a choice does and costs rather than instructing when to make it.
- How to use kumu (commands, JSON, themes, lint rules, composers, the frontend library) is written only in `skills/` (English). `docs/` is for people changing kumu (design, measured values, release, plans); it links to the skill instead of repeating usage. When a change alters what a user writes or reads, update the skill.
- Write against Node APIs (`node:fs`, `node:path`, `node:crypto`, `fetch`); the npm package runs on Node. Bun-only APIs are for `tools/` and tests.
- The compile modules (`layout/`, `spec/`, `theme.ts`, `composer.ts`, `@kumu/core/fs`) also go into the browser bundle (`@mats16/kumu/compile`): they take a `VirtualFS` and never import `node:`. Node callers pass `nodeFs()` (`fs-node.ts`); the browser reads only `files`.
- The page JSON is `slides/v1` only. Colors are role names (`ACCENT`, `INVERSE`) in JSON and inside the code alike. Each schema type is one `SchemaType` in `SPEC_TYPE` (`spec/schema.ts`, on `@kumu/core/schema`). The schema is compared with `fixtures/slides/schema.json`.
- kumu no longer follows the Python implementation in ai-desktools. Do not narrow a design or keep a quirk to match Python.
- Decks and documents built by a released kumu carry two things: the page hashes at the end of slide IDs (`pagesOf`: `canonJson` of the page's requests after normalizing IDs, images and links; `fixtures/slides/parity.json` pins them) and the appProperties keys (`kumu_slide_revision`, `kumu_doc_body`, `kumu_doc_fonts`, `kumu_slide_composer`). Changing the hash (including changing a released built-in composer's defaults) rebuilds every page of those decks once (comments lose their anchors); renaming a key makes the next build of those decks skip the on-screen edit check. Before version 1.0.0, old keys are not read (no migration code). Do it only on purpose and say so in the release notes.
- Expected values live in `fixtures/` (above). If a change alters them, rewrite them with `KUMU_WRITE_FIXTURES=1 bun test`, then run `bun test` again, and explain why in the PR.
- Count and index characters by code point with `codePoints()` from `@kumu/core/py`; Slides API indexes stay UTF-16. Round with `roundHalfEven` (half-even on the binary value).
- User-facing errors are `KumuError` (`@kumu/core/errors`) with Japanese messages; pass the `SourceOrigin` of the JSON that caused it when known.
- No module-global mutable state: theme (`ThemeContext`), glyph widths (`TextMetrics`), files (`VirtualFS`), spec settings (`SpecEnv`) and Google access (`GoogleClient`) are passed in. New settings are passed the same way.
- Copyright notice and company name come in as arguments. The library never reads `desk.toml` or host-specific settings. As an exception for the tool execution environment, Node-only `@kumu/core/home` reads `KUMU_HOME` on each call for default cache/state paths; explicit API paths take precedence.
- `src/viewer.gen.ts` is generated: rerun `gen_viewer.ts` instead of editing it.
- To add a new element or setting to the JSON, follow [docs/new-element.md](docs/new-element.md).
- Code comments, test names and user-facing text are in Japanese. Comments state only the why the code cannot show.
- A shortcut with a known limit gets `// shortcut: <limit>. <when to fix>`.

## Git

- Branch from `main`. Commit with `git commit -s` (Signed-off-by).
- Commit titles and PRs are in English.
