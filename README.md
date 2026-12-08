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

A slide deck that explains how to use kumu (write JSON, check it as images) and how it works (layout, line breaking, how SVG and Google Slides stay the same, and customizing composition with composers) is at <https://mats16.github.io/kumu/>. It is built with this repository from [docs/architecture](docs/architecture/deck.json); see the [build and Pages setup instructions](docs/architecture/README.md).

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

kumu is used mainly by AI agents (such as Claude Code). How to write, check and publish is in the skills you install in the agent; people can read them too.

| Skill | Use it to |
|---|---|
| [skills/kumu-slides](skills/kumu-slides/SKILL.md) | write slides as JSON, check them with lint and WebP images, and publish to Google Slides when asked. Components, themes, lint rules and embedding in a web page are in its [references](skills/kumu-slides/references) |
| [skills/kumu-slides-composers](skills/kumu-slides-composers/SKILL.md) | choose a built-in composer (`default`, `sharp`), or write team defaults and company components in a typed `composer.ts` and check them |
| [skills/kumu-docs](skills/kumu-docs/SKILL.md) | write doc.md, build it in Google Docs and check it with `check` |

```sh
kumu lint deck.json --copyright "© 2026 Example, Inc."               # check the JSON and the layout
kumu render deck.json --copyright "© 2026 Example, Inc." --out render   # p-01.webp … (800×450)
kumu build <Google Slides URL> deck.json --copyright "© 2026 Example, Inc."   # build only the pages that changed
kumu schema --brief                                                   # quick reference for the JSON (slides/v1)
```

Run `kumu --help` for every command and build option (with their environment variables), and `kumu <command> --help` for one command. Commands that write files (`render`, `thumbnails`, `html`, `compare`, `inspect`) need `--out <folder>`. Exit codes: 0 success, 1 lint found errors, 2 the command could not run. The Google token comes from `GOOGLE_OAUTH_ACCESS_TOKEN`, or else from `GOOGLE_APPLICATION_CREDENTIALS` or gcloud ADC.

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
KUMU_LIVE_FOLDER=<Drive folder ID> bun test packages/slides-google/test/live.test.ts   # build in real Google (opt-in only; docs/live-check.md)
KUMU_UPDATE_COMPARE=1 bun test packages/slides-google/test/compare.test.ts   # after improving rendering and narrowing the gap with Google, rewrite the expected values (docs/compare.md)
```
