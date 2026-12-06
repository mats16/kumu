# kumu

English | [日本語](README.ja.md)

Create office documents declaratively (slides and docs).

A library that compiles declarative slide JSON into both local SVG and Google Slides. It is used by `build-slides` in [AI Desk Tools](https://github.com/mats16/ai-desktools).

| Package | Contents |
|---|---|
| `kumu` | Resolves and lays out JSON pages (`slides/v1`), then draws them as SVG, WebP and `index.html`, or builds them in Google Slides. The CLI is `kumu` |
| `kumu-core` | Shared internals, not published (glyph width tables, Japanese line breaking, BudouX, color contrast, shared text lint rules, round-half-even rounding) |

`kumu-docs` compiles Markdown documents (`doc.md`) into Google Docs, checks the built document, and compares it with the source. Its CLI is `kumu-docs`; it is not yet published to npm. `kumu` runs the same commands (`new`, `build`, `check`, `init`) when the `doc.md` passed to it has `apiVersion: docs/v1` in its front matter ([packages/docs/README.md](https://github.com/mats16/kumu/blob/main/packages/docs/README.md)).

Local rendering decides the lines before drawing. The CLI reads the glyph widths from the font files; the browser (`kumu/viewer`, `index.html`) measures the web fonts it has loaded, so an app only needs the library and the JSON. To show a deck that is already compiled, a page imports only `kumu/viewer` (`mountViewer`, `createRenderer`); `kumu/compile` (`compileDeck`) compiles page JSON in the browser and is needed only then ([docs/rendering.md](docs/rendering.md)). When the page has no `@font-face` for a font, the browser library loads it from Google Fonts (turn this off with `createRenderer({ webFonts: false })`). When building in Google Slides (`new`, `build`, `plan`), the CLI puts a line break (`\v`) at each place where it wrapped a line with the font files, so Google shows the same lines; it stops if it cannot get the fonts. How it works and the measured values are in [docs/rendering.md](docs/rendering.md).

A slide deck that explains the architecture (layout, line breaking, and how SVG and Google Slides stay the same) is at <https://mats16.github.io/kumu/>. It is built with this repository from [docs/architecture](docs/architecture/deck.json); see the [build and Pages setup instructions](docs/architecture/README.md).

## Status

`kumu` started as a port of the Python implementation in ai-desktools (`build_slides.py`) and no longer follows it: the resolved form, error messages, build requests and the presentations.get shape are checked against this repository's own expected values in `fixtures/` (rewrite them with `KUMU_WRITE_FIXTURES=1 bun test`). Until the first official release, changes to the page hashes and appProperties keys do not read the old forms. The next build of a deck or document with only old keys does not check for on-screen edits, so move those edits into the source first. The remaining work is tracked in issue #12.

## Install

`kumu` is the package and CLI name from `v0.2.0` (formerly `dslides`). Release assets through `v0.1.1` still use `dslides` (through `v0.1.0-rc.2`, `d2slides`).

On npm the package is `@mats16/kumu` from `v0.2.1` (the library, plus the `kumu` command: `npm i -g @mats16/kumu`, or `npx -p @mats16/kumu kumu`).

Standalone binaries are available from [GitHub Releases](https://github.com/mats16/kumu/releases). They are built for macOS arm64, Linux x64 and arm64, and need neither Node nor Bun ([downloading on macOS](docs/release.md#macos-でのダウンロード)).

```sh
uvx kumu --version            # with uv (a PyPI wheel; inside is the standalone binary that needs neither Node nor Bun)
pip install kumu              # with pip only (pipx run kumu also works)
```

The PyPI wheels are for macOS arm64 and Linux x64 and arm64 (glibc). Release candidates are planned for TestPyPI; once published, use `uvx --default-index https://test.pypi.org/simple/ --from kumu==<version> kumu` ([release steps](docs/release.md)).

## Usage

```sh
kumu lint deck.json --copyright "© 2026 Example, Inc. All rights reserved."   # check JSON and layout (--presentation <URL> also checks a saved deck; docs/lint.md)
kumu render deck.json --copyright … --out render              # p-01.webp … (default medium, 800×450, quality 80)
kumu render deck.json --copyright … --pages 3,5 --base64      # [{"page", "mimeType", "data"}]
kumu html deck.json --copyright … --out view                  # a single index.html (opens from file://; fonts are WOFF2 subsets of the characters used)
kumu serve deck.json --copyright …                            # open it in the browser and redraw whenever the JSON changes (--no-open only prints the URL)
kumu new <Drive folder> 20261204_name deck.json --copyright …  # create a blank Google Slides deck with the deck's theme and build it
kumu build <Google Slides URL> deck.json --copyright …        # build only the pages that changed
kumu inspect <Google Slides URL> --out src                    # read an existing deck (presentation.json, images, page images) to write a theme from it
kumu thumbnails <Google Slides URL> --size large --lossless --out img
kumu compare deck.json --presentation <Google Slides URL> --copyright … --out cmp   # draw locally at the size of Google's images and compare (saved in cmp/google)
kumu compare deck.json --google cmp/google/medium --copyright … --out cmp           # compare again with the saved images (no Google calls)
kumu schema --brief                                           # quick reference for the JSON (slides/v1)
kumu render deck.json --copyright … --components ./components.ts --out render   # build with your custom components (default shapes, company components; docs/custom-components.md)
```

Pass the copyright notice (`--copyright`, `KUMU_COPYRIGHT`) and the company name on the cover (`--company`, `KUMU_COMPANY`) from outside on every build. The built-in themes (`blue`, `navy`, `white`) are shared by every company, so they carry neither. A theme file's `copyright` and `company` are optional: write them only when decks built with that theme need a fixed value (for example, a theme made for one company). When written, they take precedence over the values passed from outside.

The other build options can also come from environment variables (`--theme-file` → `KUMU_THEME_FILE`, `--assets` → `KUMU_ASSETS`, `--fonts` → `KUMU_FONTS`, `--components` → `KUMU_COMPONENTS`, `--browser` → `KUMU_BROWSER`; documents use `KUMU_DOCS_THEME_FILE`, `KUMU_DOCS_DEFAULT_THEME`, `KUMU_DOCS_LOGO`, `KUMU_DOCS_LANG`). An argument wins over the variable. Options that can repeat take a list separated by the path delimiter (`:`, or `;` on Windows). `kumu` without arguments lists them.

From the library, pass a JSON file path or a JSON value and get back the contents of a self-contained `index.html` (fonts, images and lint results embedded). When you pass a value, paths inside it and `assetsDirs` resolve from the current directory.

```ts
import { htmlSlides } from "@mats16/kumu";
const html = await htmlSlides("deck.json", { copyright: "© 2026 Example, Inc." });
const html2 = await htmlSlides({ apiVersion: "slides/v1", kind: "page", title: "見出し", body: [] });
```

The viewer shows its controls (previous, page number, next, and the ⋮ menu) over the bottom left of the viewer only while the mouse is over them (on a touch screen, tapping the middle of the viewer shows or hides them). Keys: ← →, Home, End (pages), N (notes), L (laser pointer), Shift+L (pen; while it is on, the panel shows a pen and an eraser, and pressing the pen picks red, black, blue or green), E (erase drawn lines; they also clear when the page changes), C (checks), F (full screen), Esc (stop the laser or pen). Swiping left or right on a touch screen, or tapping or clicking the left or right 30% of the viewer, changes pages, the page follows the finger while swiping and the next page slides in from the side (keys and buttons change pages at once). `#p12` opens that page.

Change the title position, body area and footer position with the theme's `pageLayouts` and `footer`, and pick a page layout per page with `pageLayout` (built in: `page`, `image-left`, `image-right`, plus `cover` for covers and `divider` for section pages). Place cover and section decoration images in the layout's areas (`areas`) or the page background (`background`, with a translucent color laid over it by `overlay`); `"fit": "cover"` fills the frame with the image and crops it at the center. A theme can give an area default content (`content`, such as a logo on every cover), and list cover and section patterns (`cover`, `divider`) that pick a layout, a background color and a tone. See [docs/slides-layouts.md](docs/slides-layouts.md) and `fixtures/parity/deck_layouts.json` for how to write them and examples.

To change how the JSON is interpreted without changing this repository (for example, square boxes by default, or a company `callout` component), pass custom components from the caller: `components` in `loadDeck`/`compileDeck`, or `--components <path>` in the CLI. Custom components rewrite elements into built-in components before layout, so automatic layout and the match between Google Slides and the local SVG stay the same. See [docs/custom-components.md](docs/custom-components.md) (Japanese).

Run `kumu` with no arguments to list every command. The Google token comes from `GOOGLE_OAUTH_ACCESS_TOKEN`, or else from `GOOGLE_APPLICATION_CREDENTIALS` or gcloud ADC.

To have an AI agent (such as Claude Code) build slides, install the user skill [skills/kumu-slides](skills/kumu-slides/SKILL.md) (it writes the JSON, checks it with lint and WebP, and publishes to Google Slides when asked). For documents, install [skills/kumu-docs](skills/kumu-docs/SKILL.md) (it writes doc.md, builds it in Google Docs and checks it with `check`). To create or change custom components (team-wide defaults and company components), install [skills/kumu-slides-custom-components](skills/kumu-slides-custom-components/SKILL.md) (it writes a typed components.ts, checks it with tsc and a specimen deck, and hands it to the page writers).

## Development

Use Bun 1.4.5 (pinned in `.bun-version` and `packageManager`). The generated viewer changes with the Bun version, so generate and test with the same version.

Bun runs the TypeScript entry points directly. The public package for Node is built into `dist/npm` with `bun run build:npm`. Release steps and artifacts are in [docs/release.md](docs/release.md).

```sh
bun install
bun test
bunx tsc --noEmit -p .
KUMU_WRITE_FIXTURES=1 bun test   # rewrite the expected values in fixtures/ after an intended change (explain why in the PR)
bun run build:bin   # standalone binary dist/kumu (needs neither Node nor Bun); run it with sh tools/smoke_bin.sh dist/kumu
bun run build:npm   # the public npm package dist/npm (JS bundling the dependencies and kumu-core, types, wasm and themes)
bun run test:node   # install the packed tarball of dist/npm in an empty folder and run it with Node, npx and bunx
KUMU_LIVE_FOLDER=<Drive folder ID> bun test packages/slides/test/live.test.ts   # build in real Google (opt-in only; docs/live-check.md)
KUMU_UPDATE_COMPARE=1 bun test packages/slides/test/compare.test.ts   # after improving rendering and narrowing the gap with Google, rewrite the expected values (docs/compare.md)
```
