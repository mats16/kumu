# kumu

English | [Japanese](README.ja.md)

Create office documents declaratively (slides and docs).

Write unbounded whiteboards as `canvas/v1` JSON, slides as `slides/v1` JSON with [CSS themes](skills/kumu-slides/references/themes.md), and documents as Markdown with `docs/v1` YAML front matter. The inputs compile into typed intermediate representations (`CanvasScene` / `SceneDeck` / `DocumentIR`), then render locally as SVG, WebP or a single HTML viewer, or write to Google Slides and Google Docs.

| Public entry | Contents |
|---|---|
| `@mats16/kumu` | Node compilation, rendering, HTML output and Google Slides request encoding |
| `@mats16/kumu/compile` | Compile slide JSON into `SceneDeck` in the browser |
| `@mats16/kumu/canvas` | Compile an unbounded whiteboard with automatic flow or mind map layout |
| `@mats16/kumu/viewer` | Display slides, paginated documents and Canvas in a browser or WebView |
| `kumu` / `kumu-docs` | CLI for Slides and Docs / document-only entry |

The internal packages and their dependency boundaries are described in [AGENTS.md](https://github.com/mats16/kumu/blob/main/AGENTS.md); the document compiler is described in [packages/docs-core](packages/docs-core/README.md).

Local rendering decides the lines before drawing. The CLI reads the glyph widths from the font files; the browser (`@mats16/kumu/viewer`, `index.html`) measures the web fonts it has loaded, so an app needs the library, its stylesheet and the JSON. To show a deck that is already compiled, a page loads `@mats16/kumu/viewer` (`mountViewer`, `createRenderer`) and `@mats16/kumu/viewer.css` ([frontend setup](skills/kumu-slides/references/frontend.md)); `@mats16/kumu/compile` (`compileDeck`) compiles page JSON in the browser and is needed only then ([docs/rendering.md](docs/rendering.md)). When the page has no `@font-face` for a font, the browser library loads it from Google Fonts (turn this off with `createRenderer({ webFonts: false })`). When preparing Google Slides requests (`new`, `plan`, `apply`), the CLI puts a line break (`\v`) at each place where it wrapped a line with the font files, so Google shows the same lines; it stops if it cannot get the fonts. How it works and the measured values are in [docs/rendering.md](docs/rendering.md).

[User guide](https://mats16.github.io/kumu/) · [Interactive tour](https://mats16.github.io/kumu/tour.html) · [Markdown index for agents](https://mats16.github.io/kumu/llms.txt)

## Status

`kumu` started as a port of the Python implementation in ai-desktools (`build_slides.py`) and no longer follows it: the resolved form, error messages, build requests and the presentations.get shape are checked against this repository's own expected values in `fixtures/` (rewrite them with `KUMU_WRITE_FIXTURES=1 bun test`). Until the first official release, changes to the page hashes and appProperties keys do not read the old forms. The next `apply` on a deck or document with only old keys does not check for on-screen edits, so move those edits into the source first. The remaining work is tracked in issue #12.

## Install

`kumu` is the package and CLI name from `v0.2.0` (formerly `dslides`). Release assets through `v0.1.1` still use `dslides` (through `v0.1.0-rc.2`, `d2slides`).

On npm the package is `@mats16/kumu` from `v0.2.1` (the library, plus the `kumu` command: `npm i -g @mats16/kumu`, or `npx -p @mats16/kumu kumu`).

Standalone binaries are available from [GitHub Releases](https://github.com/mats16/kumu/releases). They are built for macOS arm64, Linux x64 and arm64 (glibc), and need neither Node nor Bun ([downloading on macOS](docs/release.md#downloading-on-macos)). The installer ([tools/install.sh](tools/install.sh)) picks the binary for the host, checks it against `SHA256SUMS` and puts it in `~/.local/bin` (`KUMU_INSTALL_DIR`; `KUMU_VERSION=0.4.2` picks a version). `kumu update` updates through whichever way kumu was installed.

```sh
(
  kumu_installer=$(mktemp) || exit
  trap 'rm -f "$kumu_installer"' EXIT
  curl -fsSL -o "$kumu_installer" https://github.com/mats16/kumu/releases/latest/download/install.sh &&
    sh "$kumu_installer"
)
uvx kumu --version            # with uv (a PyPI wheel; inside is the standalone binary that needs neither Node nor Bun)
pip install kumu              # with pip only (pipx run kumu also works)
```

The PyPI wheels are for macOS arm64 and Linux x64 and arm64 (glibc). Release candidates are planned for TestPyPI; once published, use `uvx --default-index https://test.pypi.org/simple/ --from kumu==<version> kumu` ([release steps](docs/release.md)).

## Usage

kumu is used mainly by AI agents (such as Claude Code). How to write, check and update files in Google Drive is in the skills you install in the agent; people can read them too. Run `kumu skills` to install the bundled skills into detected coding agents (`claude`, `codex`, `cursor`, `copilot`, `gemini`, `agents`), and `kumu doctor --brief` to diagnose the environment (skills, fonts, Google auth, composer, themes, npx, poppler, Chrome).

The skills also install as a plugin. The Claude Code plugin includes a [non-blocking lint hook](skills/kumu-slides/references/lint.md#lint-in-a-file-hook) for JSON and Markdown edits. It uses Node.js and a separately installed `kumu` CLI with `lint --hook` on PATH.

```sh
claude plugin marketplace add mats16/kumu && claude plugin install kumu@kumu   # Claude Code (in a session: /plugin install kumu --marketplace mats16/kumu)
codex plugin marketplace add mats16/kumu && codex plugin add kumu@kumu         # Codex
pi install npm:@mats16/kumu                                                    # pi (the npm package; its kumu command stays inside pi and is not put on PATH)
```

The pi skills require the next npm release after 0.5.1; 0.5.1 does not include them. If you already installed that package in pi, run `pi update npm:@mats16/kumu` after the release.

| Skill | Use it to |
|---|---|
| [skills/kumu-arena](skills/kumu-arena/SKILL.md) | Compare storylines, reusable designs or individual visuals when the choice affects understanding. [Configure triggers, candidates and judges](skills/setup-kumu/SKILL.md#arena-preferences). |
| [skills/kumu-prototype](skills/kumu-prototype/SKILL.md) | Test distinct ways to read the same evidence. Pass actual renders to Arena for selection without generating them again. |
| [skills/kumu-canvas](skills/kumu-canvas/SKILL.md) | write whiteboards and mind maps with familiar component syntax, preview interactive HTML, and render images for inspection |
| [skills/kumu-core](skills/kumu-core/SKILL.md) | reuse images, search earlier work and record, verify or merge research in a ledger (`refs.json`) across Canvas, Slides and Docs |
| [skills/kumu-slides](skills/kumu-slides/SKILL.md) | write slides as JSON, check them with lint and WebP images, and create or update a Google Slides deck when asked. Components, themes, lint rules and embedding in a web page are in its [references](skills/kumu-slides/references) |
| [skills/kumu-slides-composers](skills/kumu-slides-composers/SKILL.md) | write team defaults and company components in a typed `composer.ts`, extend `default` or `sharp`, and check a specimen deck |
| [skills/kumu-docs](skills/kumu-docs/SKILL.md) | write Markdown with YAML front matter, preview locally with lint, render, html and live, then write to Google Docs and verify with `check` |
| [skills/kumu-recipes](skills/kumu-recipes/SKILL.md) | Select and maintain audience recipes, record corrections and review proposed edits with dreaming. |
| [skills/kumu-review](skills/kumu-review/SKILL.md) | Review the slides without editing. Compare what a reader understands with the brief, evidence and recipes. |
| [skills/kumu-help](skills/kumu-help/SKILL.md) | Find the right skill and get a prompt to try without starting the work. |
| [skills/setup-kumu](skills/setup-kumu/SKILL.md) | Check installation, configure authoring defaults and choose host model and effort preferences. |
| [skills/kumu-mode](skills/kumu-mode/SKILL.md) | Choose among 13 playbooks by purpose, from a comparison or workshop to resuming an unfinished deck. |

For a narrower task, call a specialist directly. [Storytelling](skills/kumu-storytelling/SKILL.md) develops the argument, [number-check](skills/kumu-number-check/SKILL.md) recalculates figures, [reader review](skills/kumu-reader-review/SKILL.md) interprets images separately for each audience, [Japanese review](skills/kumu-japanese-review/SKILL.md) flags misleading wording and [rehearsal](skills/kumu-rehearse/SKILL.md) budgets speaking time. These checks do not publish slides. Keep the skills together so relative links work.

The Claude plugin and Live chat include `kumu-agent`. Copied skills and MCP resources provide the [shared worker instructions](skills/kumu-mode/worker.md) without registering an agent. Each authorized delegation, including nested work, starts with a request to read those instructions. This is guidance, not runtime enforcement.

Use [recipe feedback and dreaming](skills/kumu-recipes/references/feedback.md) to compare outcomes and propose edits. `kumu feedback stats` reads personal records. Add `--root-dir <project>` for project records only.

Keep [personal recipes](skills/kumu-recipes/references/recipes.md) in `~/.kumu/recipes/<name>/RECIPE.md`. `kumu recipes list` reads only headers. Include team recipes with `--root-dir <project>` and open selected bodies with `kumu recipes read <id>` using the same root.

Start with `$kumu-mode` in Codex, `/skill:kumu-mode` in pi or `/kumu-mode` in Claude Code (`/kumu:kumu-mode` with the plugin). Example: “Turn these notes into a customer briefing. Compare both options on the same case. Stop at the outline.” The agent selects a playbook and uses the existing skills directly. No saved run or MCP setup is required.

```sh
kumu configure                                                        # set up author, copyright and Live language interactively
kumu lint deck.json --copyright "© 2026 Example, Inc."               # check the JSON and the layout
kumu render deck.json --copyright "© 2026 Example, Inc." --out render   # p-01.webp … (800×450)
kumu plan deck.json --copyright "© 2026 Example, Inc."               # preview changes to the Google Slides deck without writing
kumu apply deck.json --copyright "© 2026 Example, Inc."              # update the deck identified by remote.google.fileId
kumu lint doc.md                                                   # check document structure, templates and layout
kumu apply doc.md --copyright "© 2026 Example, Inc."               # replace the body of the existing Google Doc
kumu schema --brief                                                   # quick reference for the JSON (slides/v1)
```

Run `kumu --help` to choose a command by task. Run `kumu <command> --help` for arguments, build options and environment variables. CLI messages are always in English. Commands that write files (`render`, `thumbnails`, `html`, `compare`, `inspect`) need `--out <folder>`. Exit codes: 0 success, 1 lint found errors, 2 the command could not run. The Google token comes from `GOOGLE_OAUTH_ACCESS_TOKEN`, or else from `GOOGLE_APPLICATION_CREDENTIALS` or gcloud ADC.

## Development

Use Bun 1.4.5 (pinned in `.bun-version` and `packageManager`). The generated viewer changes with the Bun version, so generate and test with the same version.

Bun runs the TypeScript entry points directly. The public package for Node is built into `dist/npm` with `bun run build:npm`. Release steps and artifacts are in [docs/release.md](docs/release.md).

```sh
bun install
bun test
bunx tsc --noEmit -p .
KUMU_WRITE_FIXTURES=1 bun test   # rewrite the expected values in fixtures/ after an intended change (explain why in the PR)
bun run build:bin   # standalone binary dist/kumu (needs neither Node nor Bun); run it with sh tools/smoke_bin.sh dist/kumu
bun run build:npm   # the public npm package dist/npm (JS bundling the dependencies and @kumu/*, types, wasm and themes)
bun run test:node   # install the packed tarball of dist/npm in an empty folder and run it with Node, npx and bunx
KUMU_TEST_DRIVE_FOLDER_ID=<Drive folder ID> bun test packages/cli/test/live.test.ts   # build in real Google (opt-in only; docs/live-check.md)
KUMU_UPDATE_COMPARE=1 bun test packages/cli/test/compare.test.ts   # after improving rendering and narrowing the gap with Google, rewrite the expected values (docs/compare.md)
```
