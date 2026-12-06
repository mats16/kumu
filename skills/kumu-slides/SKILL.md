---
name: kumu-slides
description: >-
  Write slide decks as declarative JSON (slides/v1) with the kumu CLI - lint the JSON and look at every page rendered from SVG to WebP until it reads well. Separately, publish a finished deck.json to Google Slides and check the pages Google draws. Use when asked to make or revise slides or a presentation 「スライドを作って」「このページを直して」「見た目を確かめて」, when a folder has deck.json with "apiVersion": "slides/v1", when asked to put a finished deck on Google Slides 「Google Slides に公開して」「Google で組んで」「Google の見た目を確かめて」, or when showing decks in a web page or app with @mats16/kumu/viewer 「Web ページにスライドを埋め込みたい」「ブラウザーで JSON から組みたい」.
---

# Building slides from declarative JSON (kumu)

Write each page as JSON, then render it locally with `kumu` to check it. kumu decides positions, sizes, line breaks and colors, so the JSON only says what to show and with which component.

This skill covers four separate tasks:

- **Build the slides**: write the JSON, then finish it with lint and by looking at the WebP images rendered from SVG. The steps under "Build the slides" below are all this task needs.
- **Publish to Google Slides**: only when the user asks, build the finished deck.json into Google Slides and check the images Google draws. See [references/google-slides.md](references/google-slides.md).
- **Show decks in a web page or app**: only when the user is building one, use the frontend library (`@mats16/kumu/viewer` and `@mats16/kumu/compile`) instead of the CLI. See [references/frontend.md](references/frontend.md).
- **Make a theme from an existing Google Slides deck**: only when the user wants decks that look like a company deck, read it with `kumu inspect` and write a theme file (colors, font, cover and section decorations). See [references/theme-from-deck.md](references/theme-from-deck.md).

## Setup: install kumu

```sh
kumu --version
```

If it prints 0.2.1 or later, go on. Otherwise install it once with whichever tool the environment has. Each one puts the same `kumu` command on PATH, and every command in this skill is written as `kumu`.

| Tool | Install | Notes |
|---|---|---|
| uv | `uv tool install kumu` | The PyPI wheel holds the standalone binary, so it needs neither Node nor Bun. macOS arm64 and Linux x64/arm64 (glibc) |
| pip | `pipx install kumu`, or `pip install kumu` inside a venv | The same wheel as uv |
| npm | `npm install -g @mats16/kumu` | Node 24 or later. The npm package is `@mats16/kumu`; the command is `kumu` |
| Bun | `bun add -g @mats16/kumu` | Works with Bun alone |
| None of these | Download `kumu-darwin-arm64`, `kumu-linux-x64` or `kumu-linux-arm64` from [GitHub Releases](https://github.com/mats16/kumu/releases) with `curl -LO`, `chmod +x` it, and move it onto PATH as `kumu` (for example `~/.local/bin/kumu`) | No runtime needed |

- If `kumu` is still not found, the tool's bin folder is not on PATH: run `uv tool update-shell`, or add `~/.local/bin` (pipx), `$(npm prefix -g)/bin` (npm) or `~/.bun/bin` (Bun) to PATH, then check `kumu --version` again.
- Pick the asset for the host. If no wheel or binary supports it, say so rather than using another platform's file.
- To keep a deck looking the same when it is rendered again later, pin the version (`uv tool install kumu==<version>`, `pipx install kumu==<version>`, `npm install -g @mats16/kumu@<version>`, `bun add -g @mats16/kumu@<version>`) and record `kumu --version` with the deck. Upgrade with `uv tool upgrade kumu`, `pipx upgrade kumu`, or by installing `@mats16/kumu@latest` again.
- Only when nothing may be installed (a locked-down sandbox), run it without installing (`uvx kumu`, `npx -y -p @mats16/kumu kumu`, `bunx --bun -p @mats16/kumu kumu`) and read `kumu` in this skill as that command.

The first render downloads fonts (Noto Sans JP and others) from Google Fonts into `~/.cache/kumu/fonts`. Without network access it stops.

Every render command takes the copyright notice shown at the bottom left of each page (`--copyright "© 2026 Example, Inc. All rights reserved."` or the `KUMU_COPYRIGHT` environment variable). Ask the user for the value. Do not guess it.

If the cover should show a company name, set `export KUMU_COMPANY="<company name>"` in the shell used for the workflow. Keep the same value for local lint/render and Google new/plan/build/compare; the CLI defaults it to empty on each invocation and does not read it back from an existing deck. You can instead pass `--company "<company name>"` to every compiling command.

A theme file can also set `"copyright"` and `"company"`. Both are optional. Write them only when every deck built with that theme must show a fixed notice or company name, such as a theme made for one company. They override `--copyright`/`KUMU_COPYRIGHT` and `--company`/`KUMU_COMPANY`. The built-in themes (`blue`, `navy`, `white`) set neither, so pass the values on the command line as above. When the theme file in use sets `copyright`, you do not need to ask the user for it.

## Build the slides

Copy this checklist and check off each step as you go.

```
- [ ] 1. Decide what the deck says and the order of pages (one message per page)
- [ ] 2. Write deck.json and the page JSON files
- [ ] 3. Fix what lint reports (until there are 0 errors)
- [ ] 4. Render to WebP and look at every page (after a fix, go back to 3)
```

### 1. Decide the order of pages

- Each page says one thing. The title is a short sentence stating that page's conclusion (not 「現状」 but 「集計を待つ時間が半分になった」).
- The first page is a cover (`type: "cover"`). Past 12 pages, add a divider (`type: "divider"`) for each chapter.
- You may show the page order to the user before writing JSON (the longer the deck, the more it pays to agree first).

### 2. Write the JSON

Put one page in each file and list them in order in `pages` of `deck.json`. Every file uses `slides/v1` (colors are written by role).

```json
{"apiVersion": "slides/v1", "kind": "deck", "name": "データ基盤の見直し", "theme": "white",
 "pages": ["01-cover.json", "02-flow.json"]}
```

```json
{"apiVersion": "slides/v1", "kind": "page",
 "kicker": "これから", "title": "取り込み・整形・集計を 1 本の流れにする",
 "body": [{"type": "row", "arrows": true, "items": [
   {"type": "card", "num": 1, "title": "取り込む", "text": "届いたままの形で残す"},
   {"type": "card", "num": 2, "title": "整える", "text": "- 型をそろえる\n- 重複を外す"}]}]}
```

- Choosing components, markup, images and icons, and common mistakes: [references/authoring.md](references/authoring.md).
- Every page type and component with its keys, an example, and an image of a rendered page: [references/components.md](references/components.md). Before using a component for the first time in a deck, open its image to see how it looks.
- For what each key means and its allowed values, print `kumu schema --brief` when you need it (it matches the installed version; do not write keys from memory).
- If the workspace has custom components (a `components.ts` passed as `--components`), pass the same `--components` to every command (or set `KUMU_COMPONENTS` once) and read the components they add with `kumu schema --brief --components <path>`. `--components` takes that module, never a JSON file.
- Which skill a request belongs to depends on its scope, not its words:

  | The request | Where it goes |
  |---|---|
  | Change this page or this deck only (「このページの箱を四角に」「このページのデザインを整えて」) | This skill: write the keys on those pages |
  | Change the default for every deck from now on, or add a team or company component (「うちの資料は箱をいつも四角に」「会社の callout を足したい」) | kumu-slides-custom-components |
  | Colors, fonts, template (「ブランドの色にしたい」) | The theme file (`--theme-file`) |
  | Says what (「箱を四角にしたい」) but not for whom | Ask: this page only, or every deck from now on? |
  | Which components exist (「使える部品を教えて」) | `kumu schema --brief` and [references/components.md](references/components.md) |
- A 4-page sample that passes as is: [examples/minimal/](examples/minimal/). A page that uses each component: [examples/gallery/](examples/gallery/) (copy the closest page and change its content).

### 3. Fix what lint reports

```sh
kumu lint deck.json --copyright "…"
```

- Read `diagnostics` in the output. If there is any `severity: "error"`, the exit code is 1. Always fix errors. A warn may stay if there is a reason, but tell the user which ones you left.
- `where` (for example `02-flow.json.body[0].items[1]`) is the place to fix. `estimate: true` means a prediction, so confirm it in the images of step 4.
- If the JSON itself is wrong, the command stops with a Japanese error before any diagnostics (`<file>.body[0]（row）: 知らないキー h（書けるもの: …）`; for a near miss it adds `近いもの: <key>`). It names the place and the allowed values; fix it to match.

### 4. Render to WebP and look

```sh
kumu render deck.json --copyright "…" --out render              # render/p-01.webp … drawn from SVG (800×450)
kumu render deck.json --copyright "…" --pages 2 --size large --out render   # details at 1600×900
```

**Open the images one page at a time and look at them.** lint only reads positions and lines, so problems such as too much space, crowding, or a page that does not get its point across show only in the images. The checklist for what to look at is in [references/visual-review.md](references/visual-review.md).

After a fix, go back to step 3 and repeat until both lint and the images pass.

If the user wants to page through the deck themselves, give them `kumu html deck.json --copyright "…" --out view` (a single `view/index.html` that opens on its own) or `kumu serve deck.json --copyright "…"` (re-renders each time the JSON is saved; http://localhost:8080 by default).

To put the deck inside the user's own web page or app instead, see [references/frontend.md](references/frontend.md).

## Rules

- Do not tune the look by writing positions (`x`, `y`) or color values (`#FF0000`). With components and color roles (`ACCENT`, `PANEL`, and so on), pages stay intact when the theme changes. Use `x` and `y` only inside a `frame`.
- `raw` (writing outside the defined shapes) is the last resort. lint flags it for review.
- Write only words, numbers and names found in the material the user gave you. Put a source line (`source`) on pages with numbers.
- Always fix the JSON, never the output.
- When the JSON is right and the result is still wrong (Google and local differ, a lint false positive, an automatic color that does not fit its ground), the fix belongs in kumu. Work around it in the JSON only as far as the user needs, and leave an issue: [references/reporting-issues.md](references/reporting-issues.md).
