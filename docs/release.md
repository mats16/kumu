# Releases (#8)

## Next release notes

- **Breaking (CLI output).** Both CLIs now emit English diagnostics, warnings, report labels and agent instructions regardless of locale or Live language. Update scripts that parse Japanese messages and `suppress.match` entries that quote them. Prefer rule IDs and quoted source text. For Docs `skeletonOk`, the generated labels for the cover and missing sections are now `(cover)` and `(missing)`. Authored headings are unchanged. Top-level help groups commands by task. Command-specific help lists flags and environment variables.

- The [browser viewer](../skills/kumu-slides/references/frontend.md#embed-a-read-only-view) now includes `mountDocumentViewer` for paginated documents with an outline and zoom controls. For embedded slides, `mountViewer` accepts `syncHash: false` and `autoFocus: false` so the host keeps its URL and keyboard focus. Both slide defaults are unchanged. Apps can ship the two files `viewer.js` and `viewer.css` with prepared scenes. The viewer entry point excludes the Live server, editing tools and chat.

- **Breaking (Slides and Docs).** With a company name and no explicit copyright notice, kumu now generates a footer from the company name. For existing Google Slides decks, this changes the hashes of pages that gain the footer. The first `kumu apply` after upgrading can replace those pages and detach comments anchored to them. Review the affected pages with `kumu plan` before applying. The Live settings dialog edits the shared company, copyright and interface language.

- **Breaking (live).** `kumu live` now selects a free port by default. Pass `--port 8080` to keep the previous address.

- **Breaking (live).** The standalone executable, wheel and npm package include the Claude Agent SDK JavaScript. This fixes missing SDK imports in standalone builds. Model selection and chat require Claude Code on `PATH`. On Windows, Live can launch the native executable behind npm’s `claude.cmd` and `claude.ps1` launchers.
- **Breaking (local search).** `kumu search --kind refs` replaces `kumu refs-search`. The default search includes Slides, Canvas, Docs and ledgers. The Live picker searches recursively. Its root settings change from `--live-root` and `KUMU_LIVE_ROOT` to `--root-dir` and `KUMU_ROOT_DIR`. Both use a shared SQLite index outside the cache. `kumu index` supports scripted updates. The optional `kumu dict download` command installs IPADIC for Japanese base-form matching. See [local search](../skills/kumu-refs/references/format.md#search).

- CLI help and developer documentation are in English. `kumu live` supports English and Japanese. The `ui` section of `$KUMU_HOME/config.json` stores `language`, `model` and `reasoning_effort` across ports and browsers. Without a language setting, live follows the browser's preferred language, falling back to English. This leaves document language, page hashes and Drive markers unchanged.
- **Breaking (live).** Without a file, `kumu live` keeps the picker at `/` and uses `/slides`, `/canvas` and `/docs` for previews. Event and feedback APIs are format-specific. External agents must give `live-poll` a URL including the format.
- The light slide editor supports collapsible sidebars and grid view.
- The local Live slide editor can create and update Google Slides presentations with the CLI’s Google credentials. The [slide editor reference](../skills/kumu-slides/SKILL.md) covers destination selection and update checks.
- **Breaking (live chat).** Claude reads and edits files directly in the working directory. Submissions include the active file and selection. Saves can update the preview before the reply arrives. Chat edits no longer have a validation gate or grouped Undo. Changes can remain after a failed turn. Undo still covers adopted slide variants.
- The Claude Code plugin and live chat return [non-blocking lint feedback](../skills/kumu-slides/references/lint.md#lint-in-a-file-hook) after JSON file edits. The new `lint --hook` option skips unrelated JSON and exits successfully even on errors.
- The Live picker can create a deck, a board or a document with its Markdown body. Slides and [Docs](../skills/kumu-docs/SKILL.md) open chat on the right. Docs sends the current page and source locations and checks the document after Markdown edits. Canvas places it below the upper-left title. Choose a model and, where supported, reasoning effort in the input area. The SDK resumes the tab’s conversation using local Claude session storage. Research and checks can use Bash, web search and user- and local-scope MCP servers. Review tool arguments and approve or reject individual requests in chat. `--feedback` remains available for external agents in [Slides](../skills/kumu-slides/SKILL.md) and [Canvas](../skills/kumu-canvas/SKILL.md).

- Canvas now handles its own wrapping, box sizing, tables and charts. Existing sources may lay out differently. Live updates reuse the contents of moving boxes. Fixed widths too narrow for markers or text and excessive column widths produce errors.
- **Breaking (Canvas library).** `CanvasScene` contains viewer drawing data. Removed `CANVAS_FORMAT`, `format`, `textLayout` and the compiler options `company` and `logWarnings`. Custom composers can expand the seven box types plus `text`, `tag`, `row`, `stack` and `grid`. Source files still use `canvas/v1`.

- Slides and Docs `new` and `apply` copy the source `description` to Drive and set `kumu_api_version` and `kumu_revision` in `properties`. Docs also records `kumu_source_hash` and skips body replacement for description-only changes when source and document match. Edit detection records survive a failed public property update. Page hashes and edit-detection `appProperties` keys are unchanged. See [Slides](../skills/kumu-slides/references/google-slides.md#drive-metadata) and [Docs](../skills/kumu-docs/references/doc-json.md).

- **Breaking.** `kumu build` and `kumu-docs build` became `kumu apply` and `kumu-docs apply`. Old commands stop with the replacement name. Slides `plan` previews changes without writing and `apply` computes the current diff. Docs `apply` normally replaces the body. Creation remains `new`. Sharing, manual edit and comment checks are unchanged.

- **Breaking (Google destinations).** `kumu plan`, `kumu apply` and `kumu-docs apply` now read `"remote": {"google": {"fileId": "<ID>"}}` from deck.json or doc.json. Rename `publish` to `remote` and keep the ID. The old key is rejected.
  - Remove positional destination arguments. Use `kumu plan deck.json`, `kumu apply deck.json` or `kumu-docs apply [doc.json]`. Passing a URL or ID produces an error showing the extracted `fileId` to save. Missing `remote.google` prompts creation or an explicit ID.
  - Both `new` commands reject existing `remote.google` and write the new ID back to `remote.google.fileId` after rereading the source. They preserve unrelated keys, indentation and final newline. Failed writeback keeps the Google file and reports the ID to add manually. Slides `new`, `plan` and `apply` require `kind: deck`. List individual pages under `pages`. Only the outermost deck supplies `remote`.
  - Slides `plan` and `apply` stop before updating if the destination changes while reading Google. If concurrent edits invalidate `remote` during creation, both products preserve the edits and report the created ID.
  - `--pages <number>,…` replaces positional page, nested deck, theme and element filenames. Numbering matches `kumu pages`, `lint` and `render`. Selecting a source also selects dependent spotlights, identified by `spotlightOf`. Select standalone spotlights by their own numbers. Reports include the destination `title` and `url` plus `selected` page numbers, files and titles for partial operations.
  - Document `kumu init` omits `remote` to protect the template. Remove `remote.google` from manual copies before `new`.
  - Export requires a case-insensitive `.json` extension. `new` checks before creating a file. Page selection syntax and ranges are checked before Google access.
  - Internal `fileId()` moved from `@kumu/google` to `@kumu/core/remote`. Public exports are unchanged.
  - `remote` stays out of page requests, hashes and appProperties keys. Changes to command examples and translated text in `docs/architecture/` change the affected example pages' hashes.

- **Breaking (source and fact ledgers).** [kumu-refs](../skills/kumu-refs/SKILL.md) now covers research and ledgers for both Slides and Docs. A single reference in either manifest enables checks. Old keys stop with guidance.
  - `references/v1` and `kind: "references"` became `refs/v1` and `kind: "refs"`. Rename `references` to `sources`. Replace fact `status` (`unverified`, `checked`, `verified`) with `verifiedAt`, the verification date. Omission means unverified. A date older than the source's `checkedAt` triggers `ref/unverified-fact`. `basis.quotes` maps IDs listed in `basis.refs` to supporting excerpts.
  - `refs` points to one ledger by relative path. Remove `references_file` and move inline deck `references` and `facts` to a separate ledger.
  - Rename page and theme layout `source` to `citation` and the doc.json template `source` to `original`. Change `ref/no-source` to `ref/no-citation` and `ref/source-link` to `ref/citation-link`, including suppressions.
  - `ref/no-facts` warns about numbered claims without fact links on pages and sections using a ledger. It and `ref/unbacked-number` suggest up to three matching claims per number with their IDs and source titles. Previously a missing `factIds` only triggered number matching across all facts.
  - Docs links `refs` in doc.json and `<!-- facts: F1 F2 -->` below headings to sections. `kumu lint doc.json [--external]` runs the same ref rules per section. `kumu check` uses the matched doc.json and reports skipped fact checks. `kumu refs-dump doc.json` includes section text. The IR block `source` became `citation`.
  - `kumu refs-merge <ledger>… --out refs.json` rebases relative paths and rejects conflicting IDs before writing. `kumu refs-dump` accepts a ledger alone or doc.json and includes `basis.quotes`. `kumu schema refs` publishes the schema.
  - Visuals, page requests, hashes and appProperties keys are unchanged. The old inline-only unused-source warning is gone.

- Slides `text/halfwidth-paren` flags ASCII parentheses touching or enclosing Japanese text except calls like `len(x)`. Slides, Docs and Canvas `text/punct-space` now check spacing around the Japanese middle dot. [Design principles](../skills/kumu-slides/references/design-principles.md) cover semantic line styles, comparison structure, flow and numbered arrows, logos and connections, availability badges, container and code headings, chart scales and Japanese typography. New warnings leave exit status, page hashes and appProperties unchanged.
- Cover `kicker` is optional. Omission matches `"kicker": ""` and creates no frame. Existing hashes and keys are unchanged.
- Slides gained warnings for non-chapter kickers and pale bottom bands on over half the body pages (`structure/kicker-overuse`, `structure/panel-band-overuse`), bottom gaps of at least 1.0 in or 0.6 in inside fills (`layout/bottom-gap`, `layout/box-bottom-gap`), adjacent column edge offsets of 0.03–1.0 in (`layout/column-misalign`) and ruled grids (`layout/line-grid`). `structure/takeaway-repeat` also checks lead paraphrases. Added `layout/size-step` (under 1.25× for equal weight and color within or across pages), `layout/line-length` (over 40 full-width characters), `layout/large-text-wrap` (20 pt or larger across multiple lines), `text/repeated-label` (same wording on at least three pages) and `structure/kicker-repeat` (title repetition). See [design principles](../skills/kumu-slides/references/design-principles.md) and [visual design](../skills/kumu-slides/references/visual-design.md) for adjustable defaults on sizes, kickers, takeaways and columns. Warnings leave exit status, hashes and keys unchanged.
- **Breaking (live).** `kumu live` and `kumu-docs live` use Hono, `@hono/node-server` and Preact. SSE reconnects send complete `session` and `state` snapshots, including selection, proposals, undo and feedback. Saves refresh in place and source changes close stale proposals and selections. All routes check Host and Origin. Format-specific endpoints replace `/api/live/*`. Slides exposes `inspect`, `proposals` (POST without `variants` for generated options), `proposals/<id>`, `selection` (PUT), `apply`, `undo` and `feedback` under `/api/slides/`. Canvas supports `/api/canvas/feedback`. Use matching versions of `live-poll` and live for events and feedback polling. Removed `/api/live/state`, `/events`, `/reload.js`, `/live.js` and Canvas `--no-chat`. The picker retains its port. External agent instructions, annotations, selections and polling require `--feedback`. Startup prints `{"url","next"}` and poll results include the next command. See [live mode](../skills/kumu-slides/references/live.md). Hashes and keys are unchanged.
- **Breaking (viewer).** Use `mountViewer(root, { deck, images?, diagnostics?, suppressed?, webFonts? }, { renderer?, start?, onPage?, onDiagnostics? })`, `viewer.update(input)` and `mountCanvasViewer(el, { canvas, images? }, options)`. Inputs mirror `kumu html` embedded JSON. Without a custom renderer, replacing `images` refreshes SVG even for changed content at the same reference. Updates replace the entire input, including diagnostics. See [frontend](../skills/kumu-slides/references/frontend.md#viewer-and-renderer) and [Canvas](../skills/kumu-canvas/SKILL.md).
- **Breaking (viewer styles).** Preact and `@kumu/ui` provide navigation, menus, notes, checks, fullscreen, laser, drawing, colors, Canvas zoom icons and options. SDK consumers must load `@mats16/kumu/viewer.css` to style controls and fill the parent. External CSS needs no CSP `'unsafe-inline'`. Standalone HTML embeds the same styles with a SHA-256 CSP hash. Root classes `kumu-viewer` and `kumu-canvas` set height to 100% unless overridden inline. Controls, keys, swipes and `onPage` timing are unchanged. Compressed JS and CSS grew from about 40.6 to 47.8 KB. See [frontend](../skills/kumu-slides/references/frontend.md). Hashes and keys are unchanged.
- `kumu variants` HTML moved data from `#kumu-compare-data` to `#kumu-boot` and the mounting point from `#kumu-root` to `#app`. Comparison and keyboard behavior are unchanged.
- Bundled dependencies now include MIT-licensed `hono`, `@hono/node-server` and `preact`.
- **Breaking.** v0.6.0's `fact-dump` and `fact-search` became `refs-dump` and `search --kind refs` without aliases. The names cover the entire ledger like `ref/*`. Update verification and search procedures, including ai-desktools prompts. `search --kind refs` groups equivalent local paths across ledgers (absolute, `~/`, `file://` and ledger-relative). See [kumu-refs](../skills/kumu-refs/SKILL.md). Hashes and keys are unchanged.
- **Breaking (Slides).** `kumu live` replaces `kumu serve deck.json`. Click elements directly without V mode. Compare alternatives in the right pane and center preview without obscuring original colors, then apply or undo. Feedback supports comments and drawing. Live loads Google Fonts with offline fallback while local files determine breaks. Proposals for a 46-page deck took about 1 second, down from 3.8. Start a slideshow with ⌘/Ctrl+Enter, choose full screen from its menu and return with Esc. See [Slides](../skills/kumu-slides/SKILL.md). Hashes and keys are unchanged.
- **Breaking (Docs).** Replace `kumu serve doc.json` and `kumu-docs serve doc.json` with `kumu live doc.json` and `kumu-docs live doc.json`. Both print the preview URL as JSON on stdout.
- **Breaking (Canvas).** `live` replaces `serve` and sends selections and instructions through `live-poll`. Built-in nodes are card, stat, code, table, image, gantt and bars. Cards size to text without a width. Images keep a default width. HTML embeds images and loads Google Fonts with offline fallback. Removed `htmlCanvas` option `fontsDir`. See [Canvas](../skills/kumu-canvas/SKILL.md). Slides requests, hashes and keys are unaffected.

- **Breaking (Slides appearance).** The default `cornerRadius` is 0.1 in (7.2 pt) for cards and other filled boxes. Explicit radii, square and pill shapes stay unchanged. New requests and hashes rebuild affected pages once, losing comment anchors when `apply` proceeds. Normal safeguards still block unresolved comments and detected manual edits. appProperties keys are unchanged.
- CLI settings live in `$KUMU_HOME/config.json` (default `~/.kumu/config.json`). Priority descends from arguments through environment and file to defaults. `doctor` diagnoses errors and value origins. See [user settings](../skills/kumu-slides/references/install.md#user-settings). Library behavior, hashes and keys are unchanged.

- **Breaking.** `KUMU_HOME` (default `~/.kumu`) consolidates cache and runtime state (#137). Fonts use `cache/fonts`, verified Iconify PNGs `cache/icons`, temporary PNGs `cache/fit`, placed images `cache/slides/<presentation-id>/images.json` and thumbnail pacing `state/thumbnails-pace`. Fonts are fetched again on first use. Remove obsolete `~/.cache/kumu/fonts` if desired. Removed `/tmp/slides_*` changed.json writes, shots.json deletion and Python file sharing. Clear only `$KUMU_HOME/cache`, or just `cache/icons` for fresh icons. See [Slides](../skills/kumu-slides/SKILL.md) and [Docs](../skills/kumu-docs/SKILL.md). Hashes and keys are unchanged.

- The [standalone installer](../skills/kumu-slides/references/install.md#standalone-installer) selects a binary by OS and CPU, checks `SHA256SUMS` and installs to `~/.local/bin/kumu`. `KUMU_INSTALL_DIR` and `KUMU_VERSION` override destination and version.
- `kumu update` detects the installation method by executable location. It verifies standalone replacements against the latest stable GitHub release checksums or delegates to npm, bun, uv, pipx or virtual-environment pip. It stops with guidance for npx, bunx, uvx and project dependencies.
- For pip wheels outside a virtual environment, `kumu update` now stops when a Python `RECORD` under the prefix's `lib` or `lib64` points to the executable (#134). It asks users to verify the Python and pip target and avoids suggesting ambiguous `--prefix` commands. Previously replacement left stale pip records. Standalone files without matching RECORD entries still update.
- Slide ledgers track sources, derived sources, disclosure and verification from explicit inputs. Seven rules run in lint and HTML. See [kumu-refs](../skills/kumu-refs/SKILL.md). Existing string citations retain requests, hashes and keys. Label and note changes in `docs/architecture/` changed ten example hashes, losing comment anchors on the next apply.
- Google groups `takeaway` text and band for joint movement. Lowering the text frame corrects a 1–1.5 pt centering offset caused by 115% final line spacing. Changed requests and hashes rebuild takeaway pages once on the next apply and lose comment anchors. Keys stay unchanged.
- Shared Slides and Docs number detection excludes `2M` in `M2M`, retains digits after Japanese and full-width digits, recognizes decimal and grouped currency values and excludes sentence-final product names. Fact matching preserves signs, currency precision and units.

- Slides and Docs use `<mark>…</mark>` for bold, background-aware accent text without a fill. Invalid marks and unsupported HTML stop with guidance. Plain-text fields such as slide titles reject markup. Rendering, requests, hashes and keys are unchanged. See [Slides](../skills/kumu-slides/references/authoring.md#markup) and [Docs](../skills/kumu-docs/references/doc-json.md#body).
- **Breaking (Slides).** Choose one of `theme` (inline), `theme_name` or `theme_file`, including in nested decks. Replace `theme: "navy"` with `theme_name: "navy"`. API equivalents are `theme`, `themeName` and `themeFile`. Paths and inline images resolve from deck.json or `fs.cwd()` for values. The name `inline` is reserved. Existing Google decks can change themes at the same URL. Name-only changes sync the marker. Built-in requests and hashes remain unchanged.
- **Breaking (Slides).** Replace `--theme-file`, `KUMU_THEME_FILE` and `LoadOptions.themeFiles` with `--theme-dir`, `KUMU_THEME_DIR` and `LoadOptions.themeDirs` for search paths relative to cwd. Specify individual files with `theme_file`. Old variables have no migration. Docs retains `--theme-file` and `KUMU_DOCS_THEME_FILE`. See [themes](../skills/kumu-slides/references/themes.md).
- Google output retains spacing below 100% and per-paragraph spacing. Local rendering from Google preserves image crops, rotation, reflection and shear of shapes and text including inside groups.
- Re-encoding rejects readable but unsupported Google writes before returning requests, with guidance for image crops, non-translation table transforms and tables in multi-child groups. Single-child groups can flatten translations into tables. Local rendering remains available.
- Browser compilation rejects links to missing pages and reports the source JSON location.
- **Breaking (types).** `BuiltinElementJson` checks nested card items, table rows, flow nodes and other values. Existing composers may fail tsc. Output is unchanged.
- **Breaking.** The Node entry `@mats16/kumu` exposes compilation, rendering, HTML and Google request encoding (`compileDeck`, `htmlSlides`, `createRenderer`, `renderImages`, `encodeGoogleSlides`). Use the CLI for Google operations and direct linting. Removed public `loadDeck`, `lint`, `createDeck` and `build`.
- **Breaking.** Colors use role names throughout, including `HEADING` and `ACCENT_SOFT` in `kumu theme=` JSON. Older decks rewrite theme colors once on the next apply without changing page contents or hashes. Unknown colors list roles without legacy hints such as `NAVY`.
- **Breaking.** Google markers `ai-deck-factory theme=…` and `ai-deck-factory bar` became `kumu theme=…` and `kumu bar`. Old markers are ignored. Recreate v0.3.x decks with `kumu new`.
- **Breaking.** `SceneDeck` (`format: "kumu-scene/1"`) uses points and per-page and per-element `origin`. `compileDeck` returns `{ scene, diagnostics }` without `presentation`. Viewer, renderer, `renderImages` and `toHtml` use scenes. Removed renderer `masters` and `layouts`. `resolveIcon` receives the icon name and color. Mismatched viewer and scene versions stop with guidance.
- **Breaking.** Merging identically styled ranges and omitting redundant styles changed request ordering and page hashes. The next apply rebuilds every existing page once and loses comment anchors. Comparing 172 Google pages found only one fewer overlapping circle at pill corners.
- **Breaking.** `kumu_slide_composer` replaces `kumu_composer` in appProperties. Supply the same `--composer` again on the next apply because the old key is ignored.
- **Breaking.** `KumuError` replaces `OdError`. Removed hints for `LoadOpts.deck` and 0.1.x keys such as `corner`, `edge` and `text`. Unknown keys stop processing.
- **Breaking.** Rename `fill` to `backgroundColor`, table `fills` to `backgroundColors` and list `markFill` to `markColor` for consistency with React and CSS. Old keys stop with suggestions. Filled `text`, `tag` and table cells (including table-level fills and headers) reject explicit `color`. Text color follows the background. `STAGE_GA`, `STAGE_PREVIEW` and `STAGE_PUBLIC_PREVIEW` use `ON_STAGE`. Use `<mark>…</mark>` for local emphasis. Renaming alone preserves requests and hashes. In mixed icon and number lists `markColor` also colors number circles, changing hashes.
- `badges` places labels at the upper right of `page`, `cover`, `divider` and `blank` pages, for example `[{"text":"Beta","backgroundColor":"STAGE_PREVIEW"},{"text":"Confidential"}]`. The theme's `badgeSlot` defaults to the right of the body-page kicker. Pages without badges stay unchanged.
- **Breaking (Slides).** Deck `name` suffixes `｜Internal Only` and `｜Confidential` no longer extend copyright footers. Use page `badges` for classification. Affected decks rebuild all pages once on the next apply and lose comment anchors. Lint still recognizes old footers. Docs `name:` is unchanged.
- **Breaking.** `kumu new <drive-folder> <YYYYMMDD_name> <deck.json>` converts a blank 13.333×7.5 in pptx to Google Slides and applies theme colors, fonts and markers (default navy). The old template argument is rejected. `presentations.create` ignores pageSize and the API cannot resize an existing deck.
- **Breaking.** Removed `kumu template` (`--from-base`, `--presentation`, `audit`, `save`), `--template` and `LoadOpts.template`. `kumu inspect <deck> --out <folder>` saves presentation.json, page size, masters, layouts, slides, images and thumbnails. Removed API `template` and `audit` and renamed `saveTemplate` to `inspect`. `createDeck(folder, title, loaded)` used the line-resolved result of `loadDeck`. The deck's theme supplies the only color scheme.
- **Breaking.** `themeFromDeck` replaces `LoadOpts.deck` and `CompileOptions.deck`. Use `{ themeFromDeck: { masters, layouts } }` for Google theme data. Page contents remain the first argument of `loadDeck` or `compileDeck`. Passing `deck` fails.
- **Breaking.** Theme `cover` and `divider` define variants with `pageLayout`, `tone` and `backgroundColor`. Removed template layout names, `layout`, `w` and string forms. Variants use a Blank layout and background fill. The `ai-deck-factory layout=…` marker is neither read nor written.
- Theme `areas` support default `content` such as a cover logo. Images resolve from the theme file. Omitting content preserves output. Built-in requests and hashes stay unchanged.
- **Breaking.** Custom components became **composers**. Added `sharp`, `page.expand` and `ctx.chapter` (see [composers](../skills/kumu-slides-composers/SKILL.md)). Use `--composer`, `KUMU_COMPOSER`, `composer` and `defineComposer`. The initial `kumu_composer` marker replaced `kumu_components` and later became `kumu_slide_composer`. For v0.3.x decks built with `--components`, supply the same composer. Default output and hashes are unchanged. Added object `kicker` with `text`, `num` and placement `title` or `corner`, `badgePlacement` (`slot` or `corner`), and `shape` for takeaway, code, stat and gantt.
- **Breaking.** Single-element files require `"kind": "element"` instead of `"kind": "component"`. Update pre-v0.2.1 files. Direct API objects without `apiVersion` or `kind` remain supported.
- **Breaking.** Unknown CLI options now stop execution with the nearest name where available. Previously they were silently discarded.
- Theme and asset lookup searches flags, then environment, then `$KUMU_HOME/theme` or `$KUMU_HOME/assets`, taking the first match. `--theme-dir`, `KUMU_THEME_DIR`, `--assets` and `KUMU_ASSETS` add locations. config.json rejects search paths. Shared resources use `assets` and skill render samples use `previews`.
- **Breaking.** resvg is the common baseline. `pixels.gslides` replaces `pixels.local` for Google vs resvg. `pixels.browser` now compares Chrome with resvg. `drift` remains Chrome measured width minus engine width in pt.
- `compare --browser <Chrome-path>` applies per run only, without config or environment settings. `doctor` only detects Chrome.
- **Breaking.** Removed deck-level `external`. Each lint invocation defaults to internal use unless passed `--external`. No config or environment override. Source-specific `external` remains. Rendering and hashes are unchanged.
- **Breaking.** Fonts use `$KUMU_HOME/cache/fonts` (default `~/.kumu/cache/fonts`). Removed `--fonts`, `KUMU_FONTS` and config `fonts`.
- Build environment variables include `KUMU_THEME_DIR`, `KUMU_ASSETS`, `KUMU_COMPOSER`, `KUMU_DOCS_THEME_FILE`, `KUMU_DOCS_DEFAULT_THEME`, `KUMU_DOCS_LOGO` and `KUMU_DOCS_LANG`. Search paths accumulate. Other flags override environment values.
- npm uses `@mats16/kumu` because npm rejected `kumu` as too similar to another package. Version 0.2.0 is unavailable on npm. CLI, PyPI and standalone names remain `kumu`.
- **Breaking.** `@mats16/kumu/compile` replaces `@mats16/kumu/browser` for `compileDeck`. Import `createRenderer` and rendering types from `@mats16/kumu/viewer`. Display-only pages can omit compiler code.
- **Breaking.** `KUMU_` replaces `OD_` for `COPYRIGHT`, `COMPANY`, `WRITE_FIXTURES`, `UPDATE_COMPARE`, `TEST_DRIVE_FOLDER_ID` and `CHROME`. Old names are ignored.
- **Breaking.** `kumu_slide_revision`, `kumu_doc_body` and `kumu_doc_fonts` replace `dslides_slide_revision`, `dslides_doc_body` and `dslides_doc_fonts`. Old keys are ignored, so the next apply on files built through 0.2 skips manual edit detection. Copy edits back to source first. Removed reading and blocking on Python keys `slides_py_revision`, `docs_py_body` and `docs_py_fonts`.
- **Breaking.** SVG `data-od-*` attributes became `data-kumu-*` for id, path, file, w, max, font and state. Update DOM-to-source lookups. HTML `#od-root` and `#od-data` became `#kumu-root` and `#kumu-data`. Browser `fit: cover` temporary paths moved from `/od-slides-fit/` to `/kumu-slides-fit/`.
- Empty table cells now reserve one 14 pt line (#29). Oversized Latin words start on a fresh line. Vertical cell insets and final line height match rendering. This realigns Gantt bars, milestones and today's line with expanded headers. Affected table and Gantt pages change hash and rebuild once on the next apply, losing comment anchors.
- **Breaking.** Rename `code.text` to `code.code` (`{"type":"code","code":"…"}`). Other components' `text` supports markup. Code is literal and rejects `text`. Requests and hashes stay unchanged.
- `code` accepts exactly one of `code`, `src` or `json` (#100). `src` supports `lines: [start, end]` and resolves from the page JSON directory, including outside the deck. `json` formats with two spaces. Displayed file contents enter the page hash, so changes can trigger a rebuild without editing page JSON. Live preview watches those files.
- **Breaking.** Like `inspect`, `render`, `thumbnails`, `html` and `compare` require explicit `--out <folder>` to write files. Implicit paths risked overwriting index.html or deleting other decks' images with `--changed`. `render` and `thumbnails` require exactly one of `--out` and `--base64`.
- **Breaking.** Commands reject unsupported flags such as `render --lossless`. Only compilation commands accept `--copyright`, `--company`, `--theme-dir`, `--assets` and `--composer`. `schema` accepts only `--composer` among these. `pages`, `thumbnails` and `inspect` reject them. Unused environment values do not block commands.
- **Breaking.** `render --out` returns `{rendered, unchanged, removed}` even without `--changed`. `render`, `thumbnails`, `html`, `compare` and `inspect` return absolute paths. `.kumu-render.json` tracks filenames, so existing renders remain reusable.
- **Breaking.** `compare --google` rejects `--size` before reading. Select a folder containing images of the desired size. `--presentation --size` remains valid. An option value of `-h` stays literal.
- **Breaking.** Exit codes are 0 for success, 1 for failed checks (Slides lint, Docs check and lint), and 2 for invocation, file, font or Google failures (formerly 1). `--help`, `-h` and `help` print usage to stdout and return 0. Command help and missing arguments show focused usage. Unknown commands suggest the nearest name.
- The font cache previously moved from `~/.cache/d2slides/fonts` to `~/.cache/kumu/fonts` before consolidation under `KUMU_HOME`. Earlier caches are ignored and may be removed.

The same tag produces standalone GitHub binaries, `@mats16/kumu` on npm and `kumu` wheels for PyPI. Keep binaries out of skills and git.

Use `mats16/kumu` for links, npm repository metadata and Trusted Publisher registration. npm provenance requires the repository to match the publishing repository.

## Artifacts

| File | Contents |
|---|---|
| `kumu-darwin-arm64`, `kumu-linux-x64`, `kumu-linux-arm64` | Standalone `bun build --compile` executables, about 100 MiB on darwin-arm64, requiring neither Node nor Bun |
| `kumu-<version>-py3-none-<tag>.whl` (three) | One platform binary per wheel. PEP 440 maps `0.1.0-rc.1` to `0.1.0rc1`. With `PYPI_PUBLISH` enabled, prereleases go to TestPyPI and stable releases to PyPI. |
| `mats16-kumu-<version>.tgz` | npm tarball from `npm pack` on `dist/npm` |
| `slides-v1.schema.json` | JSON Schema from `kumu schema` |
| `install.sh` | Installer copied from `tools/install.sh`. `kumu update` downloads the same assets. |
| `SHA256SUMS` | SHA-256 checksums of the preceding assets |
| `THIRD_PARTY_LICENSES.md` | Dependency and Bun notices, target SPDX expressions and LGPL rebuild instructions. Wheels include this file. npm excludes Bun. See [licenses](licenses.md). |
| `bun-runtime-<target>.txt` | Embedded Bun `--revision` and SHA-256 |

The CLI bundles the Claude Agent SDK JavaScript and loads it on model lookup or chat submission. The platform-specific Claude Code executables are excluded from all distributions. JavaScript includes private `@kumu/core`, pptxgenjs, resvg, jSquash, BudouX and built-in themes. Wasm and a blank pptx ship alongside it. `THIRD_PARTY_LICENSES.md` covers bundled dependencies. Entry points include `@mats16/kumu` (Node), `/compile`, `/viewer`, `/canvas` and CLI `kumu`, with type declarations. `tools/build_npm.ts` copies version, description and repository from `packages/cli/package.json` and uses the scoped npm name.

Add Windows builds when there is demand.

## Local checks

```sh
bun run test:node  # Build, pack, install in an empty directory and test imports, types, npx and bunx.
node tools/smoke_node.mjs dist/release  # Keep the tarball. Inspect with npm pack --dry-run dist/npm.
bun run build:bin && sh tools/smoke_bin.sh dist/kumu  # Run with neither Node nor Bun on PATH.
# Example wheel for darwin-arm64. check_wheel.sh compares the tag with binary requirements.
bun tools/licenses.ts dist/THIRD_PARTY_LICENSES.md --binary
python3 tools/build_wheel.py dist/kumu darwin-arm64 "$(jq -r .version packages/cli/package.json)" dist
sh tools/check_wheel.sh dist/kumu-*.whl && uvx --no-index --from dist/kumu-*.whl kumu --version
uvx twine check --strict dist/kumu-*.whl  # Fetching twine needs network access.
```

Package smoke tests install the npm tarball offline without fetching additional dependencies. They isolate `KUMU_HOME` under the repository's `tmp/kumu-home`, use `cache/fonts` and fetch missing fonts from Google Fonts.

## Release procedure

Before tagging, record the [Claude Agent SDK redistribution basis](licenses.md#claude-agent-sdk) and set `APPROVED_CLAUDE_AGENT_SDK` in `release.yml` to the exact SDK version it covers. An empty or mismatched version fails the tag build before Actions uploads any release artifacts.

1. Merge the `packages/cli/package.json` version bump into main. For Bun, `@resvg/resvg-wasm` or `@jsquash/webp` upgrades, first update pins and run `bun tools/gen_notices.ts`. When `tools/licenses/sources.json` changes its `release`, run the Sources workflow on main to archive [corresponding sources](licenses.md).
2. Push `v<version>`. `.github/workflows/release.yml` checks matching versions, tests, types and the npm tarball using Bun 1.4.5. Three platform runners build and run binaries, package wheels, validate tags, run `twine check --strict` and test pip and uvx. Linux also runs in a manylinux container at the tag's minimum version.
3. Passing checks and a published source archive allow a draft with artifacts and `SHA256SUMS`. Versions containing a hyphen, such as `1.0.0-rc.1`, become GitHub prereleases. Inspect the draft before publishing.
4. On publication `.github/workflows/publish.yml` checks tarball version and checksum before `npm publish`. Hyphenated versions use dist-tag `next`.
5. The independent `pypi` job checks exactly three wheels with `tools/check_release_wheels.py`. Filenames, WHEEL tags, METADATA versions and unique SHA256SUMS entries must match the release and PEP 440 version (`v1.0.0-rc.1` → `1.0.0rc1`). The GitHub prerelease flag must agree with the hyphen. Trusted Publishing sends prereleases to TestPyPI and stable versions to PyPI. `pypi-install` installs from the index using uvx and a clean pip venv on all three platforms and checks `--version`.

Pull requests and pushes to main build and test all packages on the runners. Only `v*` tag builds can upload the npm and platform artifacts. Rerunning an older workflow uses its original upload rules, so start a new run from the updated revision.

### First npm publication

Trusted Publishing requires an existing npm package. Bootstrap from `publish.yml` with a token. Company machines may map registry.npmjs.org to 127.0.0.1, preventing local login and publication. An authorized maintainer handles npm settings in a browser on an accessible device.

1. Enable npm 2FA and create a short-lived Granular Access Token with read/write access to All packages (the package does not exist yet) and Bypass 2FA.
2. Store it as `NPM_TOKEN` in GitHub's `npm` environment. The initial `publish.yml` passes it through `NODE_AUTH_TOKEN`.
3. Follow the release procedure above. Actions publishes with the token and `--provenance`.
4. In npmjs.com under `@mats16/kumu` → Settings → Trusted Publisher, register GitHub Actions, `mats16/kumu`, workflow `publish.yml` and environment `npm`. Publish the next version via OIDC within two days to prevent expiration. Use npm 11.5.1 or newer (included with Node 24 from v24.5.0).
5. Before that release, revoke the token, delete the GitHub secret and merge removal of `NODE_AUTH_TOKEN` into main. Verify OIDC publication. Optionally set Publishing access to “Require 2FA and disallow tokens”.

Subsequent releases publish without tokens. GitHub environment `npm` can require reviewer approval.

### First PyPI and TestPyPI publication

Pending publishers allow token-free setup before package creation but do not reserve the name. Publish promptly after registration to avoid a name conflict.

1. Review [licenses](licenses.md). Build a wheel locally. Confirm `tools/build_wheel.py` copied the target SPDX expression from `THIRD_PARTY_LICENSES.md` into METADATA `License-Expression` and included the license file.
2. Check [PyPI](https://pypi.org/simple/kumu/) and [TestPyPI](https://test.pypi.org/simple/kumu/). Even a 404 may indicate a reserved or conflicting name. Confirm acceptance at registration in step 4.
3. Create GitHub environments `testpypi` and `pypi`. Optionally require approval for `pypi`.
4. On each site an authorized maintainer opens Your projects → Publishing → Add a new pending publisher. Register project `kumu`, GitHub owner `mats16`, repository `kumu`, workflow `publish.yml` and the corresponding environment.
5. Set repository variable `PYPI_PUBLISH` to lowercase `true` under Settings → Secrets and variables → Actions → Variables. `pypi-gate` checks case in the shell before entering the environment.
6. Publish a candidate to TestPyPI and verify all three `pypi-install` jobs. Locally check `uvx --default-index https://test.pypi.org/simple/ --from kumu==<version> kumu --version`. Then publish the first stable PyPI release.

### Recovering a partial wheel upload

PyPI and TestPyPI reject duplicate filenames. Rerunning the job stops at the first existing wheel.

1. Download the three release wheels and `SHA256SUMS` into an empty directory. Run `python3 tools/check_release_wheels.py <folder> <tag> <true|false>` using the GitHub prerelease flag.
2. Compare each published `filename` and `digests.sha256` in `urls` at `https://pypi.org/pypi/kumu/<PEP440-version>/json` (or host `test.pypi.org`) with `SHA256SUMS`. Stop and investigate mismatches. Publish fixes under a new version.
3. If all published checksums match, copy **only unpublished wheels** into another empty directory. An authorized uploader runs `uvx twine upload --repository-url <URL> <unpublished-folder>/*.whl` using `https://test.pypi.org/legacy/` or `https://upload.pypi.org/legacy/`. Manual recovery requires separate index credentials because GitHub Trusted Publishing is unavailable locally.
4. Recheck all three files and hashes in the index JSON. The failed `pypi` job skips `pypi-install`. Repeat its uvx and clean-venv pip checks on all three platforms, verify the tagged version and record recovery.

Docs uses private `@kumu/docs-core` for compilation, offline lint and pagination and `@kumu/docs-google` for Google Docs and Mermaid CLI. `packages/cli` ships commands in npm's `kumu` and `kumu-docs`, standalone binaries and wheels. Internal packages stay private.

Docs now requires `doc.json` plus Markdown. Removed support for standalone `doc.md` with front matter. `check` saves a Google API dump as `document.json`. Pass the source to `lint` and the live document via `--document`. Slides page hashes and Google appProperties keys are unchanged.

## Downloading on macOS

Bun provides an ad hoc signature only. Binaries lack Developer ID signing and notarization. Browser downloads may carry quarantine attributes and trigger Gatekeeper. Download via `install.sh`, `kumu update` or `curl -LO`, or after verifying the binary remove the attribute with `xattr -d com.apple.quarantine kumu-darwin-arm64`. Run `chmod +x kumu-darwin-arm64` and `./kumu-darwin-arm64 --version`. Intel Mac builds are unavailable. Notarization requires an Apple Developer Program account.

On a managed macOS 26.7 machine on 2026-12-03 the first quarantined binary exited with code 137 and disappeared. The second run succeeded. Endpoint protection was a possible factor, so this observation cannot predict behavior on other machines.
