---
name: kumu-docs
description: >-
  Write Japanese documents (proposals, research reports, explanatory materials, plans) in Markdown (YAML front matter with apiVersion docs/v1), create or update them in Google Docs with the kumu CLI, and check the built document (lint, page images, matching against doc.md and a template) until it reads well. Use when asked to write or revise a document 「文書を作って」「提案書を書いて」「Google Docs で組んで」「この文書を直して」, or when a folder has a doc.md whose apiVersion is docs/v1. Recording and checking the sources and claims behind a document (refs.json) belongs to kumu-core.
---

# Building Google Docs from Markdown (kumu)

Before planning or drafting any new material, follow [kumu-recipes selection](../kumu-recipes/SKILL.md#select-recipes). The header check is required. For minor edits reuse the existing selection. Keep [feedback](../kumu-recipes/references/feedback.md) outside the deliverable.

Write the content in `doc.md` (YAML front matter followed by Markdown), then use `kumu new` to create a Google Doc or `kumu apply` to replace an existing document's body. kumu decides fonts, sizes, colors and spacing from named styles and the theme, so doc.md only says what to write. Slides are a separate skill (kumu-slides).

**Edit the Markdown source and rebuild.** A rebuild replaces the whole body, so edits made in Google Docs are lost.

**Before reusing or fetching an external image, read [Shared images](../kumu-core/references/shared-images.md).** Search `~/.kumu/assets` (`$KUMU_HOME/assets` if set) first. Reuse a suitable file or save the new image there. Docs uses a plain path such as `![Acme logo](acme/logo-color.png)`, without the `asset:` prefix.

## Setup: install kumu

```sh
kumu --version
```

If the command is not found, install it by following [references/install.md](references/install.md) (also covers PATH fixes, version pinning and running without installing). Every command below is written as `kumu`.

- mermaid diagrams need Node.js: the CLI draws them with a pinned `@mermaid-js/mermaid-cli` through `npx` (the first run takes a few minutes).
- `check` also writes page images when `pdftoppm` (poppler) is installed. Without it, open the PDF it writes.

Both `new` and `apply` take the copyright notice shown in the footer (`--copyright "© 2026 Example, Inc. All rights reserved."`, the `KUMU_COPYRIGHT` environment variable, or `copyright` in config.json). Without a notice, `--company`, `KUMU_COMPANY` or `author.company` in config.json supplies the company name for `© 2026 {company} All rights reserved.`. Unlike slide themes, document theme files cannot set it.

`kumu configure` interactively sets the author, copyright notice and Live language. Only the company and copyright affect documents. Persistent CLI settings live in `$KUMU_HOME/config.json` (default `~/.kumu/config.json`). Flags override environment variables, then file values, then defaults. Document-specific values are under `docs`; paths in the file resolve from its directory. The file persists across shells. See [user settings](references/install.md#user-settings) for the complete format and validation rules.

**kumu routes `.md` files to document commands.** Write `apiVersion: docs/v1`, `kind: document` and `name` in the YAML front matter.

## Authentication

Credentials are looked up in this order: the `GOOGLE_OAUTH_ACCESS_TOKEN` environment variable, the authorized_user credentials that `GOOGLE_APPLICATION_CREDENTIALS` points to, then gcloud ADC. If there is no ADC, ask the user to run the following once (it needs a browser login, so do not run it for them).

```sh
gcloud auth application-default login --scopes="https://www.googleapis.com/auth/drive,https://www.googleapis.com/auth/presentations,https://www.googleapis.com/auth/documents,https://www.googleapis.com/auth/cloud-platform"
```

If Drive returns 403, pass a quota project (`GOOGLE_CLOUD_QUOTA_PROJECT=<project>`, or `quota_project_id` in the ADC file).

## Build the document

Copy this checklist and check off each step as you go.

```
- [ ] 1. Decide what the document says and the order of sections
- [ ] 2. Write doc.md
- [ ] 3. Run offline lint and render, then confirm the Drive folder, name and copyright with the user, then create the document with new or update it with apply
- [ ] 4. Run check: zero errors, every warning reviewed, every page image opened (after a fix, back to 3)
```

### 1. Decide the order of sections

- Start with the conclusion. The first H1 is a summary (「1. 要旨」) that states the conclusion and what the reader should decide.
- Each heading is a short statement, without 「。」 and without 「ください」「します」 at the end. Reading only the headings and the first sentence of each paragraph should tell the whole story.
- You may show the outline to the user before writing (the longer the document, the more it pays to agree first).

### 2. Write doc.md

```md
---
apiVersion: docs/v1
kind: document
name: 20261208_データ基盤の見直し｜Internal Only
title: データ基盤の見直し
---
# 1. 要旨

データ基盤の運用費を見直す。
```

Keep each document in one Markdown file. Write all sections below the closing `---`.

The whole format (front matter keys, tables, figures, mermaid, sources, quotes, page breaks) is in [references/document.md](references/document.md). A sample that builds as is: [examples/doc.md](examples/doc.md). Write only words, numbers and names found in the material the user gave you, and put a `出典:` line with a link under tables and figures with numbers.

Sources and claims live in a separate ledger (`refs.json`). If research started alongside a Canvas board, reuse its [research ledger](../kumu-core/SKILL.md#from-a-board-to-slides-or-a-document) and match claims to the final wording. `doc.md` points at it with `"refs": "<path>"` and each section names its facts with `<!-- facts: F1 F2 -->` under its heading; lint then checks those facts and the section's numbers. Where each part is written:

| What | Where |
|---|---|
| Sources, facts, `verifiedAt`, `kumu refs-dump` and `kumu refs-merge` | [kumu-core ledgers](../kumu-core/references/ledger.md) |
| Find earlier sources with `kumu search --kind refs` | [kumu-core search](../kumu-core/references/search.md#ledger-results) |
| `refs` in deck.json, `factIds` and `citation` on a page | the kumu-slides skill |
| `refs` in doc.md, `<!-- facts: … -->` under a heading, `--external` | [document.md](references/document.md#sources-and-facts-refs-and--facts----) |

If the user gives a company document template as a doc.md, start from it instead of a blank file:

```sh
kumu copy-template <template folder>/doc.md --out draft  # copies the document and local images
```

Replace the `[ ]` tags and the `> <担当: …>` notes with content; `check --template` reports them as errors while they remain. The template's doc.md must itself have `apiVersion: docs/v1`.

### 3. Preview locally, then write to Google Docs

```sh
kumu lint doc.md --brief
kumu lint doc.md --no-suppress --brief
kumu render doc.md --out preview --changed
kumu html doc.md --out viewer
kumu live doc.md --no-open
```

Click the name in the Live header to edit `name` and the optional `description` string in the YAML front matter. The document heading (`title`) and body stay unchanged.

In `kumu live`, choose **Create new** → **Document** to create a local `doc.md` in the displayed folder. **Planned filenames** shows the name, including numeric suffixes that avoid overwriting files. The folder browser starts in the working directory by default. `kumu live --root-dir ~/Documents` starts in Documents.

[Shared Live and MCP](../kumu-core/references/live.md) covers `kumu mcp` and server reuse. Use the complete returned URL, including any `/s/<id>` prefix.

`kumu live doc.md` opens the document at `/docs` and prints its URL as JSON. The folder picker uses a separate URL for each file, e.g. `/docs/team/doc.md` relative to the top folder. Later launches share the port chosen at startup. On first launch `--port 8080` requests port 8080. `--no-open` leaves the browser closed. Pages scroll vertically and update on save. The outline jumps to headings and lists pages when there are no headings. The toolbar controls page navigation, zoom and diagnostics. The [frontend library](../kumu-slides/references/frontend.md#embed-a-read-only-view) exposes a read-only view as `mountDocumentViewer`.

**Chat** (default or `--claude`) opens on the right. Sending shares your prompt, pasted images, the Markdown path, the displayed page number and its source locations with Claude. The selector beside Send controls the model and reasoning effort. Closing the panel preserves the draft and conversation in that tab. Chat requires Claude Code on `PATH` and Claude Agent SDK authentication. Opening a document alone makes no model request. The `--feedback` picker opens documents without chat. Only Slides and Canvas support the external agent queue.

Claude can edit the Markdown source file directly, run commands and use configured tools. Live requests automatic tool approval. Some calls still ask for **Allow once** or **Deny**. After Write, Edit or MultiEdit saves the document, Live runs `kumu lint` on the document and returns findings to Claude. Saves remain on disk even if a request fails. If a save breaks the preview, chat sends the error and omits the old page context so you can request a repair.

The settings gear saves the interface language (English or Japanese) in `display_language` and the shared `author` and `copyright` in [user settings](references/install.md#user-settings). It leaves the document language (`docs.lang`) unchanged.

`kumu search "<words>" --kind docs` finds local source text and prints JSON with file paths and snippets. Search, `kumu index` and the file picker in `kumu live` use `--root-dir <folder>`, then `KUMU_ROOT_DIR`, then the working directory. The picker creates a missing folder specified with `--root-dir`, including its parents. The picker searches the displayed folder and its subfolders. New files go in the displayed folder. An explicit Live file resolves from the working directory. The shared index stores source text in `$KUMU_HOME/search-index.sqlite`. `kumu dict download` adds Japanese base-form matching. See [local search](../kumu-core/references/search.md) for storage and index commands.

`render`, `html` and `live` download missing fonts from Google Fonts into `~/.kumu/cache/fonts`. The CLI can use cached fonts offline. The live browser view loads web fonts separately and reports substitutions in the diagnostics. `KUMU_HOME` changes the root (default `~/.kumu`, relative paths resolve from the working directory). The font cache is fixed at `$KUMU_HOME/cache/fonts`. Delete `~/.kumu/cache` (or `$KUMU_HOME/cache` for a custom root) to clear caches. Fonts are downloaded again on the next preview. Mermaid diagrams stay next to `doc.md`.

`render` writes WebP page images and returns absolute paths. Open the images for visual review. `--pages 1,3` limits the output; `--size large|medium|small` selects the long edge (1600/800/200 px). `--base64` returns images for MCP/SDK image blocks and cannot be combined with `--out` or `--changed`. The HTML viewer embeds its fonts and available images in a single file. A remote image that cannot be fetched produces a warning and a 16:9 placeholder; pagination can change when the image becomes available. Local pagination is an estimate; use Google `check` for the final layout. Local PDF generation is not provided.

For [file hooks](../kumu-slides/references/lint.md#lint-in-a-file-hook), `kumu lint "$file" --hook` skips unrelated files silently and always exits 0, including on execution errors.

Offline `lint` does not start Mermaid CLI. A missing cached diagram produces a warning that dimension checks were skipped. `render`, `html`, `live`, `apply`, `check`, and `lint --document` generate missing diagrams in `mermaid/` next to `doc.md`. Google fidelity checks use these rendered widths. The first uncached diagram can require downloading Mermaid CLI and Chrome through `npx` and take a few minutes.

With `refs` in doc.md, write to Google Docs only after `kumu lint doc.md` reports no `ref/*` findings, or after telling the user which ones stay and why.

This creates files in Drive and rewrites documents. Ask the following and wait for answers before running anything: the Drive folder (URL or ID), the document name (`YYYYMMDD_name`; it stops if the name does not start with a date), and the copyright notice. When rebuilding an existing document, confirm which document will be rewritten: the one in doc.md's `remote.google.fileId`.

Before `new`, set the front matter `name` to the approved Drive title, preserving any confidentiality suffix after `｜` (for example, `name: 20261204_データ基盤の見直し｜Internal Only` for the Drive title `20261204_データ基盤の見直し`). `check` applies the local front matter (source comparisons, template settings, and `suppress`) only when the Drive title contains the part of `name` before `｜`.

```sh
kumu new <Drive folder> 20261204_データ基盤の見直し doc.md --copyright "…"   # create the document. Prints {"documentId", "url", …}
kumu apply doc.md --copyright "…"                                             # replace the body at the same URL
```

- Give the `url` from the output of `new` to the user right away.
- `new` and `apply` take a Markdown file ending in `.md` (case-insensitive). `apply` normally replaces the whole body without a confirmation prompt. Sharing settings stay the same. `plan` is available only for slides.
- Both apply the optional [`description`](references/document.md) to the Drive file. On success, kumu writes three Drive `properties` visible to other apps with access to the file. These are `kumu_api_version: "docs/v1"`, `kumu_revision` (a hash of the saved document body) and `kumu_source_hash` (a hash of the compiled inputs). The edit check still uses private `appProperties`.
- With `description` supplied, `apply` preserves the body and comment anchors when both the compiled inputs and saved body match the previous publication. It compares local image bytes and remote image URLs. Missing hashes or `--force` trigger a full body update.
- `new` writes the created document's ID into doc.md in the YAML field `remote.google.fileId` (keeping the other settings and Markdown body), and `apply` reads it from there. If `remote` gains a destination or becomes invalid during creation, `new` leaves the edit intact. If writing fails, the document is kept and a warning shows the value to add by hand. `new` stops before creating anything if `remote.google` is already set. `kumu copy-template` does not copy `remote`; a folder copied by hand keeps it, so remove `remote.google` from the copy before `new`, or `apply` will rewrite the original document.
- If `new` fails, the document it created is moved to the trash before it stops.
- Local images, including [shared images](../kumu-core/references/shared-images.md), are uploaded through temporary files in Drive, which are deleted after the command finishes.
- Pass the same options to every `new`, `apply` and `check`: `--company`, `--copyright`, `--theme-file`, `--default-theme`, `--assets`, `--logo` (the logo on the cover), `--lang` (language of figure and table titles, default `ja`).
- Read every `Warning:` line on stderr (column widths that do not match the columns, a figure wider than the body, a `表:` line not followed by a table) and fix doc.md.

### 4. Check and look

```sh
kumu check <document URL or ID> [doc.md] [--template <template doc.md>] [--out <folder>]
```

Without a source argument, `check` compares against the current folder's `doc.md` only if its YAML front matter declares `apiVersion: docs/v1`. Otherwise it checks the Google document alone. An explicit source must be a valid Docs document.

It writes `document.json`, `text.md`, `doc.pdf` and page images (`p-N.png`) to `--out` (by default a temporary folder it prints), and prints:

- The outline: every heading and the first sentence of each paragraph. Read it as a summary; if it does not tell the story, fix the headings and first sentences.
- **Errors** (exit code 1): always fix them. Exit code 2 means the command itself could not run (wrong arguments, a missing file, Google); fix the command as the error says. **Review** (warnings): look at each one, and either fix it or be able to say why it stays (for example, a customer's quote may keep a different style).
- The difference between doc.md and the built document (`-` is doc.md, `+` the document). Anything there means content was lost or changed.
- With `template` in the front matter and `--template`, the match against the template (every H1 section present and in order, example tables with the same columns, cover and theme).

If the output says `Comparison skipped` or `Facts unchecked`, validation is incomplete even when the exit code is 0 (the facts are checked from the local doc.md, since the Google document keeps no `<!-- facts: … -->`). Correct the source `name` or document selection, or supply the missing source/template file, then rerun `check` and confirm the requested comparisons ran before delivery.

**Open every page image and look at it.** Look at table column widths and wrapping, figure sizes, a figure or table split from its title, headings left at the end of a page, and spacing. Then read `text.md` for missing content or wrong order. After a fix, update the document with `apply` and run `check` again.

## When it stops

| Message | Cause and fix |
|---|---|
| `… 画面で直されている` / `未解決のコメントが N 件ある` | Someone edited the document in Google Docs, or comments are open. Read the edits and every comment thread, put what should stay into doc.md, tell the user that rebuilding erases the edits and detaches the comments, and with their consent rebuild with `apply … --force`. Leave resolving comments to the user |
| `テーマを選んでから組む …` | Theme files were passed but doc.md has no `theme`. The list printed above it shows each theme's description; write `"theme": "<name>"` (or `"theme": "standard"`) in the front matter |
| `著作権表示（copyright）を渡してから組む` | Pass `--copyright` or `KUMU_COPYRIGHT` |
| `Drive 上の名前は YYYYMMDD_ で始める` | Start the name with a date and `_` |
| `Asset not found: <path>` | Check the path relative to the Markdown file that names the image, then the [shared image folders](../kumu-core/references/shared-images.md#reference-the-same-file). Omit `asset:` |
| `mermaid の図を描くには Node.js が要る` | Install Node.js, or turn the diagram into an image and place it with `![title](image)` |
| HTTP 401, 403 | Credentials expired, or no write access to the folder or document. Recheck "Authentication" and confirm access with the user |

## Writing for reuse

For a decision memo, answer the original question up front. Tie the closing recommendation to the evidence and remaining conditions. For a procedure, separate the input to copy from example output and show what confirms success. When adapting a plan template, replace sample dates, owners, assumptions and acceptance thresholds with verified details or explicit open questions. Remove drafting instructions before delivery.

## Rules

- Deliver the Google Docs URL. Do not make PDFs or Word files unless the counterpart asks for Word; then export from Google Docs (File → Download → Microsoft Word), and keep Google Docs as the source of truth.
- Once people start editing the document together in Google Docs, stop rebuilding it from doc.md, and edit in Google Docs from then on.
- Page numbers and a table of contents cannot be inserted by the API. If needed, the user inserts page numbers in Google Docs (挿入 → ページ番号); they survive rebuilds (the first `apply` after that stops as an edit, so use `--force`).
- Bullet symbols and numbers are drawn in Arial; the API cannot change them.
- When doc.md is right and the result is still wrong (a lint false positive, a broken layout no doc.md change explains, an English runtime error), the fix belongs in kumu. Work around it only as far as the user needs, and file an issue at https://github.com/mats16/kumu/issues with a small doc.md that reproduces it (neutral wording, no customer names), `kumu --version` and the OS.
