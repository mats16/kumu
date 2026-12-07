# AGENTS.md

Create office documents declaratively (slides and docs). It compiles declarative slide JSON into both local SVG and Google Slides, and Markdown documents into Google Docs. See [README.md](README.md) (Japanese: [README.ja.md](README.ja.md)) for the CLI.

## Layout

- `packages/core` (`kumu-core`, private): glyph width tables, Japanese line breaking, BudouX, color contrast, the text rules shared by slides and docs lint (`textlint.ts`), round-half-even rounding (`pyRound`), font file metrics (`font.ts`) and WOFF2 subsetting (`subset.ts`, Node only).
- `packages/slides` (`kumu`): `spec/` (JSON validation and resolution), `deck.ts` and `theme.ts` (Slides requests), `engine.ts` (`loadDeck`), `compile.ts` (exclusive use of shared settings), `scene.ts` (lines, baselines and fonts of text, shared by every local output; docs/rendering.md), `svg.ts`, `raster.ts`, `html.ts` (local rendering), `compile-deck.ts` (`kumu/compile`: `compileDeck`) and `viewer.ts` with `renderer.ts` (`kumu/viewer`: `mountViewer`, `createRenderer`; the webview entries, docs/rendering.md. `kumu/viewer` must not import the compile modules), `lint.ts` (JSON, layout and Google checks, docs/lint.md), `compare.ts` (local vs Google images, docs/compare.md), `google/` (Slides API), `create.ts` (`kumu new`: a blank deck from the pptx, theme color checks, the specimen deck), `composer.ts` and `composers/` (composers: built-in (`default`, `sharp`) and user-supplied rule sets that rewrite page chrome and JSON elements into built-in JSON before layout, skills/kumu-slides-composers/references/api.md), `cli.ts`.
- `packages/docs` (`kumu-docs`, private): `doc.md` → Google Docs (`md.ts`, `doc.ts`, `write.ts`, `google.ts`), checks of the built document (`check.ts`, `lint.ts`), `cli.ts` (`kumu` hands a `doc.md` with `apiVersion: docs/v1` in its front matter to it). Expected values: `fixtures/docs/expected/`. See packages/docs/README.md.
- `fixtures/python/`: a deck the old Python implementation built (`local.json`, `meta.json`). Frozen input for the lint and render samples; never rewrite it.
- `fixtures/slides/`: expected output per theme (resolved form, phrases, masters, requests, `local.json`, meta), specimen pages, page hashes, schema. `fixtures/spec/`, `fixtures/lint/expected/`, `fixtures/template/`, `fixtures/docs/expected/` and `fixtures/text.json` are expected values too.
- `fixtures/corpus/`: generated specimens for differential testing of line breaks against Google (`packages/slides/tools/gen_corpus.ts`; Google images in `fixtures/compare/corpus/`). A holdout: never use it to choose values (docs/compare.md).
- `fixtures/fit/`: specimens that measured how far Google lets a line overflow before wrapping (`packages/slides/tools/gen_fit.ts`; Google images in `fixtures/compare/fit/`). Use these to choose line-break values (docs/rendering.md).
- Remaining work and its order is tracked in issue #12. One issue per PR.

## Commands

Use Bun 1.4.5 (`.bun-version`). Other versions change the generated viewer.

```sh
bun install
bun test                      # every *.test.ts
bunx tsc --noEmit -p .        # must pass
bun run test:node             # build dist/npm, pack it, install the tarball in an empty folder, run Node, types, npx, bunx
KUMU_LIVE_FOLDER=<Drive folder ID> bun test packages/slides/test/live.test.ts   # real Google; opt-in only, see docs/live-check.md
KUMU_LIVE_FOLDER=<Drive folder ID> bun test packages/docs/test/live.test.ts     # the same for kumu-docs
bun packages/slides/tools/gen_viewer.ts   # rerun after editing renderer.ts, viewer.ts, svg.ts, scene.ts, webfonts.ts, html-entry.ts
bun packages/slides/tools/gen_skill_gallery.ts   # rerun after editing skills/kumu-slides/examples/gallery or the local rendering
bun packages/slides/tools/gen_fonts.ts   # rerun after adding a font to TEXT or MONO (the fonts a theme's font and mono accept)
```

Before handing off a change, `bun test` and `bunx tsc --noEmit -p .` must pass. Also run `bun run test:node` when touching the public entry or packaging. Releases follow [docs/release.md](docs/release.md).

## Rules

- AI agents are the main users of the CLI, the library and the skills. Design names, options, errors and skill descriptions so that an agent reads the intent right and cannot confuse two things: one meaning per word, the same name everywhere, unknown input stops with the nearest name, and errors say how to fix them. Check new names, options and skill text against [docs/agent-first.md](docs/agent-first.md); in skills, describe what a choice does and costs rather than instructing when to make it.
- How to use kumu (commands, JSON, themes, lint rules, composers, the frontend library) is written only in `skills/` (English). `docs/` is for people changing kumu (design, measured values, release, plans); it links to the skill instead of repeating usage. When a change alters what a user writes or reads, update the skill.
- Write against Node APIs (`node:fs`, `node:path`, `node:crypto`, `fetch`); the npm package runs on Node. Bun-only APIs are for `tools/` and tests.
- The compile modules (`engine.ts`, `theme.ts`, `deck.ts`, `spec/`, `compile.ts`) also go into the browser bundle (`kumu/compile`): they import Node APIs from `#host` and read files through `read.ts`, never from `node:` directly.
- The page JSON is `slides/v1` only, with role-based colors converted to internal names by `spec/colors.ts`. The schema is compared with `fixtures/slides/schema.json`.
- kumu no longer follows the Python implementation in ai-desktools. Do not narrow a design or keep a quirk to match Python.
- Decks and documents built by a released kumu carry two things: the page hashes at the end of slide IDs (`pagesOf`: `canonJson` of the page's requests after normalizing IDs, images and links; `fixtures/slides/parity.json` pins them) and the appProperties keys (`kumu_slide_revision`, `kumu_doc_body`, `kumu_doc_fonts`, `kumu_composer`). Changing the hash (including changing a released built-in composer's defaults) rebuilds every page of those decks once (comments lose their anchors); renaming a key makes the next build of those decks skip the on-screen edit check. Until the first official release, old keys are not read (no migration code). Do it only on purpose and say so in the release notes.
- Expected values live in `fixtures/` (above). If a change alters them, rewrite them with `KUMU_WRITE_FIXTURES=1 bun test`, then run `bun test` again, and explain why in the PR.
- Count and index characters by code point with `chars()` from `kumu-core/py`; Slides API indexes stay UTF-16. Round with `pyRound` (half-even on the binary value).
- User-facing errors are `OdError` (`kumu-core/errors`) with Japanese messages.
- Theme, glyph widths, assets, etc. live in module state and are guarded by `compile()` (`packages/slides/src/compile.ts`), one compilation at a time. New shared state must be set inside that guard.
- Copyright notice and company name come in as arguments. The library never reads `desk.toml` or host-specific settings.
- `src/viewer.gen.ts` is generated: rerun `gen_viewer.ts` instead of editing it.
- To add a new element or setting to the JSON, follow [docs/new-element.md](docs/new-element.md).
- Code comments, test names and user-facing text are in Japanese. Comments state only the why the code cannot show.
- A shortcut with a known limit gets `// shortcut: <limit>. <when to fix>`.

## Git

- Branch from `main`. Commit with `git commit -s` (Signed-off-by).
- Commit titles and PRs are in English.
