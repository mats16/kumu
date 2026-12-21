---
name: kumu-slides
description: >-
  Write slide decks as declarative JSON (slides/v1) with the kumu CLI - lint the JSON and look at every page rendered from SVG to WebP until it reads well. Separately, create or update a Google Slides deck from the finished deck.json and check the pages Google draws. Use when asked to make or revise slides or a presentation 「スライドを作って」「このページを直して」「見た目を確かめて」, when a folder has deck.json with "apiVersion": "slides/v1", when asked to put a finished deck on Google Slides 「Google Slides に公開して」「Google で組んで」「Google の見た目を確かめて」, when choosing or using an existing composer such as sharp, or when showing decks in a web page or app with @mats16/kumu/viewer 「Web ページにスライドを埋め込みたい」「ブラウザーで JSON から組みたい」. Creating or customizing reusable composer.ts rules belongs to kumu-slides-composers. Unbounded whiteboards and mind maps (canvas/v1) belong to kumu-canvas. Recording and checking the sources and claims behind a deck (refs.json) belongs to kumu-core.
---

# Building slides from declarative JSON (kumu)

Write structure and content in `slides/v1` JSON. Use [CSS themes](references/themes.md) for recurring visual rules, not HTML or a JSON theme object. Compare the [same pages with a custom theme](examples/css/deck.json) and [its CSS](examples/css/forest.css). Let the layout engine measure text and place components. Use a composer for structural expansion.

Before planning or drafting any new material, follow [kumu-recipes selection](../kumu-recipes/SKILL.md#select-recipes). The header check is required. For minor edits reuse the existing selection. Keep [feedback](../kumu-recipes/references/feedback.md) outside the deliverable.

Write each page as JSON, then render it locally with `kumu` to check it. kumu decides positions, sizes, line breaks and colors, so the JSON only says what to show and with which component.

**Before reusing or fetching an external image, read [Shared images](../kumu-core/references/shared-images.md).** Search `~/.kumu/assets` (`$KUMU_HOME/assets` if set) first. Reuse a suitable file or save the new image there and reference it as `"src": "asset:acme/logo-color.png"`.

This skill covers four separate tasks:

- **Build the slides**: write the JSON, then finish it with lint and by looking at the WebP images rendered from SVG. The steps under "Build the slides" below are all this task needs.
- **Write to Google Slides** only when the user asks. Create a deck with `new` or preview and update an existing deck with `plan` and `apply`. Check the images Google draws. See [references/google-slides.md](references/google-slides.md).
- **Show decks in a web page or app**: only when the user is building one, use the frontend library (`@mats16/kumu/viewer` and `@mats16/kumu/compile`) instead of the CLI. See [references/frontend.md](references/frontend.md).
- **Make a theme from an existing Google Slides deck**: only when the user wants decks that look like a company deck, read it with `kumu inspect` and write a theme file (colors, font, cover and section decorations). See [references/theme-from-deck.md](references/theme-from-deck.md).

## Theme, composer, or page change

Tell themes and composers apart by what changes:

- **Theme (`theme` / `theme_name` / `theme_file` in deck.json)**: assets that change when the **brand or company** changes — colors, fonts, copyright, logo cover/layouts, `border-radius` and `--badge-slot`.
  Shared theme folders (`--theme-dir` / `KUMU_THEME_DIR`) allow reuse by name but need the same search settings for each command. A bundled file path (`"theme_file": "./theme.css"`) travels with the deck; an inline CSS string keeps one deck self-contained but duplicates values when reused. [Theme forms and paths](references/themes.md).
- **Composer (`--composer`)**: composition rules that can change under the **same brand** — square vs. rounded boxes, custom components, corner chapter-number kicker tabs, corner badges, and which lint warnings to silence (`quiet`).

| The request | Where it goes |
|---|---|
| Choose or use an existing composer; angular look for every deck (「うちの資料は全部角張った見た目にして」) | `kumu-slides`: pass `--composer default` (rounded), `--composer sharp` (angular), or the existing module; no new file needed |
| Change a composition default across decks (「sharp のままカードの字だけ大きく」) | [kumu-slides-composers](../kumu-slides-composers/SKILL.md): override `components.*.expand` or `page.expand`, inheriting the closest composer |
| Add a reusable team or company component (a callout, a titled panel, a numbered step) | [kumu-slides-composers](../kumu-slides-composers/SKILL.md): a new component type with `schema` and `expand` |
| Change this page or this deck only (「このページの箱だけ四角に」「左上に章番号を出して」 on one page) | `kumu-slides`: write the keys on those pages |
| Brand assets: colors, fonts, template, logo (「ブランドの色にして」) | The theme (`theme` / `theme_name` / `theme_file` in deck.json). A composer does not change theme assets |
| Vague or missing scope (「デザインを変えて」「箱を四角にしたい」) | Ask: this page only, or every deck from now on? Do not create a composer unasked |
| Which components exist (「使える部品を教えて」) | `kumu schema --brief` with the active composer, and `kumu-slides` `references/components.md` |

## Setup: install kumu

```sh
kumu --version
```

If the command is not found, install it by following [references/install.md](references/install.md) (also covers PATH fixes, version pinning and running without installing). Every command in this skill is written as `kumu`.

Local rendering (`render`, `html`, `live`, `compare`) downloads missing fonts from Google Fonts into `~/.kumu/cache/fonts` and caches Iconify PNGs in `~/.kumu/cache/icons`. Cached fonts and icons work offline; missing fonts stop rendering. Other remote images are fetched each time. `html` embeds the fonts in the file; the `live` page does not embed them and its browser loads them from Google Fonts (line breaks still come from the cached font files), so offline it draws with fallback fonts.

`KUMU_HOME` changes the root (default `~/.kumu`); relative paths resolve from the working directory. The font cache is fixed at `$KUMU_HOME/cache/fonts`. Delete `~/.kumu/cache` (or `$KUMU_HOME/cache` for a custom root) to clear caches; the next use downloads them again. Deleting `cache/icons` also fetches updated Iconify artwork. Thumbnail pacing state stays in `state/`; persistent user settings live in `config.json`, outside `cache/` (see [user settings](references/install.md#user-settings)).

Every compiling command (`lint`, `requests`, `render`, `html`, `variants`, `live`, `new`, `plan`, `apply`, `compare`) takes the copyright notice shown at the bottom left of each page (`--copyright "© 2026 Example, Inc. All rights reserved."`, the `KUMU_COPYRIGHT` environment variable, or `copyright` in config.json). Without an explicit notice, the resolved company name supplies `© 2026 {company} All rights reserved.`. With neither value, the footer stays empty and Google publishing requires a notice.

`kumu configure` interactively saves the author, copyright and Live language in [user settings](references/install.md#user-settings). Covers default to `author.name`, `author.role` and `author.company`. A cover's [`speaker` object](references/components.md#cover) replaces the entire byline for that slide. `"speaker": {}` hides it. The footer stays unchanged.

Flags (`--author-name`, `--author-role`, `--company`) override the corresponding environment variables (`KUMU_AUTHOR_NAME`, `KUMU_AUTHOR_ROLE`, `KUMU_COMPANY`), which override config.json. Local and Google commands use these values directly. They do not recover them from an existing presentation.

A CSS theme can also set `--copyright` and `--company` on `:root`. Both are optional. These set the notice and default company for decks using that theme. They override the corresponding flags, environment variables and config.json values. The built-in themes (`blue`, `navy`, `white`) set neither, so pass the values on the command line as above. When the theme file in use sets `copyright`, you do not need to ask the user for it.

## Build the slides

**Read both [design principles](references/design-principles.md) and [visual design](references/visual-design.md) before planning the page order or choosing a layout, components or text sizes for a new or revised page.** The user's instructions, theme and composer take precedence. Choose a consistent set of text sizes for the deck. If you delegate pages, give each author those sizes and explicitly ask them to read both files before choosing the page layout.

Copy this checklist and check off each step as you go.

```
- [ ] 1. Read design-principles.md and visual-design.md, then decide what the deck says and the order of pages (one message per page)
- [ ] 2. Write deck.json and the page JSON files
- [ ] 3. Fix what lint reports (until there are 0 errors)
- [ ] 4. Render to WebP and look at every page (after a fix, go back to 3)
```

### What lint, local images and Google images each show

- **`kumu lint`** reads the JSON and the layout kumu computes, without drawing, and finishes in seconds. It finds JSON that does not compile (unknown keys, wrong values), text that overflows or overlaps, titles and leads that take two lines, predicted orphan lines, low contrast, and deck-level structure such as missing dividers. Findings include the JSON place to fix (`where`) when a source location can be mapped; deck-level findings may have none. Run right after an edit, a finding points at the change just made; run after many edits, several causes mix in one list. A finding is not a verdict on the page: findings marked `estimate: true` are predictions from computed positions, and some flag a choice the page makes on purpose. The rendered image helps judge both presentation and meaning: whether grouping, relationships, emphasis and reading order make the intended message easy to understand, not just whether the page looks tidy. This evidence helps distinguish a real communication problem from an intentional choice behind a lint finding. An intentional warn may stay, with its reason in `suppress` or told to the user; an error contradicted by evidence relevant to its rule may be a lint false positive ([references/reporting-issues.md](references/reporting-issues.md)). Images alone cannot establish source verification, public-source eligibility or compliance with deck-structure rules; those require the evidence described by their [lint rules](references/lint.md).
- **`kumu render`** produces local images that look almost the same as Google Slides: both use the positions, sizes and explicit line breaks kumu computes. Local images are useful for judging how the deck will look and communicate on Google Slides, though minor rendering differences can remain; `layout/wrap-unverified` flags lines whose wrapping has not been verified. Rendering runs on this machine from SVG in seconds, without Drive or Slides API access. Missing fonts are downloaded from Google Fonts; offline rendering needs cached fonts and icons, with other images available locally (see the setup note above). `--changed` draws only pages whose content changed. The images show what lint cannot judge: crowding, empty space, emphasis, and whether the page gets its point across.
- **Google's images** (`thumbnails`, `compare`) show the saved deck on Google, including on-screen visual edits, not necessarily the JSON as it is now. `apply` writes to Drive. Each replaced page gets a new ID and comments on it lose their anchors. Fetching Google's images is paced, so viewing a local edit through Google requires a write and a fetch. The images show Google's rendering; comments require the Google Slides UI or Drive API, and `lint --presentation` inspects Google's saved structure separately ([references/google-slides.md](references/google-slides.md)).

### 1. Decide the order of pages

- What relationship should someone be able to explain from the page? “Where do the services run?” and “Which services depend on the same store?” can give the same architecture different shapes. A result page pairs a claim with evidence for it. A reference page can name a task. [Inventing a composition](references/design-principles.md#inventing-a-composition) and [Japanese and English examples](references/reading-examples.md) explore the trade-offs.
- The first page is a cover (`type: "cover"`). Past 12 pages, mark each chapter transition with a divider (`type: "divider"`) or a spotlight on the next agenda item (see [authoring.md](references/authoring.md#when-to-use-spotlight-pages)). Lint infers chapter boundaries from layouts and backgrounds, so agenda spotlights can still receive `structure/no-divider`. When the spotlights already mark the chapter transitions, keep them and record the reason in `deck.json`'s `suppress` (or explain the retained warning to the user).
- Plan spotlight pages (`type: "spotlight"`) together with the page order. They darken a page except the part you name, which leads the audience's eye without a pointer but loses force with each use. What they do and cost, and examples: [references/authoring.md](references/authoring.md#when-to-use-spotlight-pages).
- You may show the page order to the user before writing JSON (the longer the deck, the more it pays to agree first).
- To review the flow of a deck that already exists (where the dividers fall, what the titles say in sequence, whether kickers use the same words), run `kumu pages deck.json --brief`: one line per page with the number, type, file, kicker (`num` for a divider) and title. It reads only the JSON (no fonts, images or Google), so it is fast. Without `--brief` it prints JSON with `lead` and `takeaway` too.
- Sources and claims live in a separate ledger (`refs.json`). If research started alongside a Canvas board, reuse its [research ledger](../kumu-core/SKILL.md#from-a-board-to-slides-or-a-document) and match claims to the final wording. The deck points at it with `"refs": "<path>"`. Use `factIds` on `page` and `blank` so lint can check the facts and numbers.

  | What | Where |
  |---|---|
  | Sources, facts, `verifiedAt`, `kumu refs-dump` and `kumu refs-merge` | [kumu-core ledgers](../kumu-core/references/ledger.md) |
  | Find earlier sources with `kumu search --kind refs` | [kumu-core search](../kumu-core/references/search.md#ledger-results) |
  | `refs` in deck.json, `factIds` and `citation` on a page, `--external` | [authoring.md](references/authoring.md#sources-and-facts-refs-factids-citation) |
  | `refs` in doc.md, `<!-- facts: … -->` under a heading | the kumu-docs skill |

### 2. Write the JSON

Put one page in each file and list them in order in `pages` of `deck.json`. Every file uses `slides/v1` (colors are written by role).

```json
{"apiVersion": "slides/v1", "kind": "deck", "name": "データ基盤の見直し", "theme_name": "white",
 "pages": ["01-cover.json", "02-flow.json"]}
```

```json
{"apiVersion": "slides/v1", "kind": "page",
 "title": "取り込み・整形・集計を 1 本の流れにする",
 "body": [{"type": "row", "arrows": true, "items": [
   {"type": "card", "num": 1, "title": "取り込む", "text": "届いたままの形で残す"},
   {"type": "card", "num": 2, "title": "整える", "text": "- 型をそろえる\n- 重複を外す"}]}]}
```

- [Authoring](references/authoring.md) covers component choices, markup, images and icons. The [Lakebase workshop examples](references/components.md#complex-architecture-in-a-frame) use `frame` for nested boundaries and multiple paths. [From relationships to coordinates](references/components.md#from-relationships-to-coordinates) shows how to derive positions from the facts.
- Every page type and component with its keys, an example, and an image of a rendered page: [references/components.md](references/components.md). Before using a component for the first time in a deck, open its image to see how it looks.
- For what each key means and its allowed values, print `kumu schema --brief` when you need it (it matches the installed version; do not write keys from memory).
- If the workspace builds with a composer (a built-in composer such as `--composer sharp`, or a `composer.ts` passed as `--composer ./composer.ts`), pass the same `--composer` to every compiling command (`lint`, `requests`, `render`, `html`, `variants`, `live`, `new`, `plan`, `apply`, `compare`, and `schema`) or set `KUMU_COMPOSER` in the workflow shell or `composer` in config.json. `pages`, `thumbnails` and `inspect` do not take build options and stop if you pass one; environment variables never stop them. Read any components a composer adds with `kumu schema --brief --composer <path>`. `--composer` takes a built-in name or a `.ts`/`.mjs`/`.js` module, never a JSON file.
- Start with the [four-page sample](examples/minimal/deck.json) and its page files. The [gallery](examples/gallery/deck.json) shows working component syntax. The [paired examples](references/reading-examples.md) show how a different question changes the arrangement of the same facts.

### 3. Fix what lint reports

```sh
kumu lint deck.json --copyright "…"
```

- Read `diagnostics` in the output. By default, any `severity: "error"` gives exit code 1. [File hooks](references/lint.md#lint-in-a-file-hook) can use `--hook` to always exit 0. Exit code 2 (from any command) means the command itself could not run (wrong arguments, a missing file, fonts or Google): fix the command as the error says, not the deck. What each rule checks and every field of a finding: [references/lint.md](references/lint.md). Always fix errors. A warn may stay if there is a reason, but tell the user which ones you left.
- `where` (for example `02-flow.json.body[0].items[1]`) is the place to fix. A diagnostic about the whole deck may list only page numbers (`p2, p4, …`); `kumu pages deck.json` maps each `page` to its `file` (relative to the real directory containing deck.json when possible, otherwise absolute (for example, across Windows drives); nested decks expanded) and `title`. In Node, resolve a listed file with `resolve(realpathSync.native(dirname(resolve(deckPath))), page.file)`, which handles both relative and absolute paths. `estimate: true` means a prediction, so confirm it in the images of step 4.
- After fixing one page, look at that page only: `kumu lint deck.json --copyright "…" --pages 3 --brief`. `--pages` (1-based, comma-separated, as in render) still checks the whole deck but prints only those pages plus deck-wide diagnostics (`page: 0`, shown as `deck`); the exit code is 1 only if an error remains among them, and errors on other pages are counted in one line on stderr (`ほかのページに error が 2 件（p7, p12）`). `--brief` prints one diagnostic per line (`page severity rule where message`, `-` for no `where`) instead of JSON. Run lint once without `--pages` before handing the deck back.
- Invalid JSON or schema violations stop the command before lint runs. The error identifies the source location and allowed values. For unknown keys, check the suggested spelling.

### 4. Render to WebP and look

```sh
kumu render deck.json --copyright "…" --out render --changed     # render/p-01.webp … drawn from SVG (800×450)
# {"rendered": ["/abs/path/render/p-01.webp", …], "unchanged": [], "removed": []}
kumu render deck.json --copyright "…" --pages 2 --size large --out render-large   # details at 1600×900
```

`--out <folder>` is required. Choose a separate folder for each deck and reuse it when rendering that deck again: sharing a folder can overwrite another deck's images, and `--changed` can delete them. The paths it returns are absolute: open each with your image viewer (for example the Read tool). Do not use `--base64` to look at pages: it prints the images as base64 text, which you cannot see as images; it is only for passing images on as content blocks (an MCP or SDK tool).

**On the initial visual review, open every page in `rendered` and `unchanged` one at a time and look at it.** The cache records rendering only. An existing folder may return every page in `unchanged`. From the image alone, what stands out first? Which things seem to belong together? What supports the claim, and what else might the arrangement imply? See the [visual review checklist](references/visual-review.md#reading-the-page).

After checking every baseline page, fix the JSON, go back to step 3 and repeat until both lint and the images pass. Run the same `render … --out render --changed` again and inspect the images in `rendered`. Use this shorter pass only when the other pages' current images have already been inspected; otherwise include those pages from `unchanged` too. A page that moved to a new number (you added or removed a page before it) is drawn again under its new name and listed in `rendered`. When the deck has fewer pages, the leftover images kumu drew are deleted and listed in `removed`. With `--pages`, an unselected page keeps its old filename if padding changes, until that page is rendered under its new name. kumu keeps what it drew in `render/.kumu-render.json` (every `--out` render writes it); if that file is missing or broken, every page is drawn. Changing `--size`, the fonts or the kumu version also draws every page, so render other sizes into another folder. Without `--changed`, every page is drawn and `unchanged` and `removed` are empty. `--changed` cannot be combined with `--base64`; with `--pages`, only the chosen pages that changed are drawn.

If the user wants to page through the deck themselves, give them `kumu html deck.json --copyright "…" --out view` (a single `view/index.html` that opens on its own) or `kumu live deck.json --copyright "…"` (the slide editor below; it re-renders when the JSON is saved, its **▶ Slideshow** button or ⌘/Ctrl+Enter shows the deck inside the browser window, the ▾ next to it starts it full screen, and Esc returns to the editor).

To compare alternative layouts for one element or page before editing the JSON, `kumu variants` renders a self-contained comparison HTML (`<out>/index.html`, grid by default with in-place flip, lint counts and JSON diff; opens without a server in a browser or chat HTML preview) and writes `<out>/manifest.json`:

```sh
kumu variants deck.json --target p03.json#/body/0 --out tmp/v1 --copyright "…"                       # automatic display-only alternatives (up to 3)
kumu variants deck.json --target p03.json#/body/0 --candidates candidates.json --out tmp/v1 --copyright "…"   # 1-8 custom variants (or - for stdin)
kumu variants deck.json --apply tmp/v1/manifest.json --variant v1 --copyright "…"                    # apply chosen variant (or original to revert)
```

Automatic alternatives keep element types, child order, text, links, data, markers and connections unchanged; they adjust only presentation settings such as surfaces, alignment, spacing, columns and table borders. Type changes (for example, a table redesigned as cards) belong in explicit candidates, where the agent can reason about the content. Some targets have fewer than three automatic alternatives or none.

`--target` uses `<file>[#<JSON Pointer>]` (omit `#…` for the whole page; omit `--target` for a single `kind: "element"` file). `--candidates` takes a JSON array of `{"id"?, "label", "description"?, "value"}`. `--apply` checks the file hash and compiles before writing, so it stops on concurrent edits or invalid JSON.

Use Live Mode for a user decision between materially different, valid visual directions (for example, an airy layout versus a dense comparison), for feedback whose target is easier to point at than describe, or when the user asks to adjust the design together. First fix clear defects and prepare concrete alternatives; routine lint fixes and choices already settled by the brief do not need a user decision. A one-time choice can use the static comparison above. For the decision flow and receiving loop, read [Live Mode feedback](references/live.md).

Click the name in the Live header to edit `name` and the optional `description` string in the current JSON file. This edits the outer deck only. The cover and page files stay unchanged.

The settings gear in the file picker and each preview changes the interface language (English or Japanese) and the shared `author` and `copyright` settings for slides and documents. Live saves `display_language`, `agent.model` and `agent.reasoning_effort` in [user settings](references/install.md#user-settings), shared across browsers and ports.

[Shared Live and MCP](../kumu-core/references/live.md) covers `kumu mcp` and server reuse. Use the complete returned URL, including any `/s/<id>` prefix.

`kumu live deck.json --copyright "…"` opens the browser editor at `/slides`. Pinch on the main slide to zoom from 25% to 400% of the fitted size. Scroll to move around the enlarged slide. Thumbnails, notes and side panels keep their size. Use the bottom-left controls to collapse the thumbnail sidebar or switch to grid view. Click a thumbnail in the grid to select a page. Double-click it or press Enter to return to that page in the editor. The floating right panel starts closed. Click an element to compare alternatives or the page icon to inspect lint findings. **Details** shows the current variant’s JSON and lint findings and stays open when you select another element. In Claude mode, click the chat icon and then an element to attach it to your draft. Click another element to replace the selection or × to clear it. From the comparison panel, **Edit in chat** opens chat with the selected element and displayed variant. Adopting a variant saves it to JSON with Undo. Later launches share the port chosen at startup. On first launch `--port 8080` requests port 8080 and `--no-open` prints the URL without launching a browser. `kumu html` produces a viewer without write access.

**Publish** in the local slide editor writes the entire saved deck to Google Slides. The server uses the [CLI's Google credentials](references/google-slides.md#authentication), including gcloud ADC. No agent or browser sign-in is needed once credentials are set up. For a new presentation, confirm the date-prefixed name and Drive folder (URL or ID, blank for My Drive). Live saves the ID in the outer deck's `remote.google.fileId`. For an existing destination, review the linked presentation and the planned changes before **Update**. Live uses the preview theme even when the deck omits the theme and Google has a different one. It keeps sharing settings unchanged and has no force option. Unapplied variants stay local. Publishing is available in both chat and feedback modes, only for a deck.

- **Claude chat** (default or `--claude`). Click the selector beside the send button, then click the model name or the effort level above it to choose a model from the local Claude Agent SDK. The default uses the SDK's configured model. On supported models, the slider below the name sets reasoning effort. The leftmost position restores automatic effort. Higher effort can take longer and cost more. Paste up to four PNG, JPEG, GIF or WebP images (5 MiB each) into the chat as visual references. Click × on a thumbnail to remove it. Sending shares the prompt, attached images, the deck path, displayed page, selected element and displayed variant when present. “This slide” means the displayed page or the selected page in grid view. Opening the preview alone makes no model request. The SDK saves session history locally and resumes the conversation in the same tab. Input and pasting pause while waiting. If sending fails, the draft and its images return together.

Chat shows elapsed time, progress notes and tool calls as Claude works. Consecutive calls to the same tool with the same status share a row. The activity list omits tool arguments and outputs. After a reply, **Worked for** shows the duration. Expand it to review the steps. With no steps, it is a plain label. If a request fails after activity arrives, expand **Worked for** above the error to see the last steps received. **Outcome unknown** means no result arrived for that call. Check the files before retrying.

Claude works in the directory where you started `kumu live`, with the bundled kumu skills and Claude Code tools. It can read files, edit them directly, run commands, search the web and use configured user and local MCP servers. Project `.mcp.json` files are excluded. Tool arguments can reach external services. Live requests the SDK's `auto` permission mode, so tool calls can run without prompting you. For requests that need approval, review the tool and arguments and choose **Allow once** or **Deny**.

The preview follows saves. A [non-blocking lint hook](references/lint.md#lint-in-a-file-hook) reports findings to Claude after JSON edits through Write, Edit or MultiEdit. Changes remain on disk even if the request fails or the source becomes invalid. If a save breaks the preview, chat sends the build error and omits the stale selection so you can ask for a repair. Undo covers adopted variants only. This mode prints `{url}` and needs no polling. All kumu distributions include the Claude Agent SDK JavaScript. Chat and model selection require SDK authentication and a separate Claude Code installation on `PATH`. Previewing a file works without Claude Code.
- **External agent** (`--feedback`). Comments, strokes and instructions on variants go to the `live-poll` queue. See [Live Mode feedback](references/live.md) for the receiving loop. The two flags are mutually exclusive.

`kumu search "<words>" --kind slides` finds local source text and prints JSON with file paths and snippets. Search, `kumu index` and the file picker in `kumu live` use `--root-dir <folder>`, then `KUMU_ROOT_DIR`, then the working directory. The picker creates a missing folder specified with `--root-dir`, including its parents. The picker searches the displayed folder and its subfolders. New files go in the displayed folder. An explicit Live file resolves from the working directory. The shared index stores source text in `$KUMU_HOME/search-index.sqlite`. `kumu dict download` adds Japanese base-form matching. See [local search](../kumu-core/references/search.md) for storage and index commands.

Without a file, `kumu live` opens a folder browser at `/`. It starts in the working directory. `kumu live --root-dir ~/Documents` changes the top folder for one run. The flag overrides `KUMU_ROOT_DIR`. Both expand `~` and `~/` and resolve relative paths from the working directory. The browser lists subfolders first, followed by kumu manifests, skipping dot-prefixed entries, `node_modules` and symbolic links. Search matches filenames, titles and source text. A slide text match opens the matching page. Breadcrumbs navigate to parent folders. **Create new** writes to the displayed folder.

The picker gives each file its own URL relative to the top folder, e.g. `/slides/team/deck.json#p3` for page 3. Open file links in separate tabs to keep multiple previews and feedback queues active. The folder icon returns to the picker. If a new file fails to open, it stays on disk and appears in the refreshed list. Under **Create new**, expand **Planned filenames** with Enter or a tap to inspect the filenames for **Slides**, **Canvas** and **Document**. Hovering over a creation button also shows the files it will create. The picker adds numeric suffixes to avoid overwrites. Incompatible flags disable the corresponding entries. The button beside the breadcrumbs selects the current folder in Finder on macOS or opens it in the file manager on other platforms. A failed first build leaves the picker open with the error. Explicit-file sessions keep watching for a fix.

To put the deck inside the user's own web page or app instead, see [references/frontend.md](references/frontend.md).

## Rules

- Component positions (`x`, `y`) are local to a [`frame`](references/components.md#frame). They can express who shares information or which connections cross a boundary. Automatic layouts adjust to content changes. Colors use theme roles such as `ACCENT` and `PANEL`.
- Write only words, numbers and names found in the material the user gave you. Put a source line (`citation`) on pages with numbers. On an English page, starting it with `Source:` overrides the theme's default label.
- Always fix the JSON, never the output.
- When the JSON is right and the result is still wrong (Google and local differ, a lint false positive, an automatic color that does not fit its ground), the fix belongs in kumu. Work around it in the JSON only as far as the user needs, and leave an issue: [references/reporting-issues.md](references/reporting-issues.md).
