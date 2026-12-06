---
name: declarative-docs
description: >-
  Write Japanese documents (proposals, research reports, explanatory materials, plans) in Markdown (doc.md with apiVersion docs/v1), build them in Google Docs with the kumu CLI, and check the built document (lint, page images, matching against doc.md and a template) until it reads well. Use when asked to write or revise a document 「文書を作って」「提案書を書いて」「Google Docs で組んで」「この文書を直して」, or when a folder has a doc.md whose front matter says apiVersion: docs/v1.
---

# Building Google Docs from Markdown (kumu)

Write the content in `doc.md` (Markdown with a front matter), then let `kumu` build it in Google Docs. kumu decides fonts, sizes, colors and spacing from named styles and the theme, so doc.md only says what to write. Slides are a separate skill (declarative-slides).

**doc.md is the source of truth.** Fix doc.md and rebuild; never fix the built document by hand. A rebuild replaces the whole body, so edits made in Google Docs are lost.

## Setup: install kumu

```sh
kumu --version
```

If it prints 0.2.1 or later, go on. Otherwise install it once with whichever tool the environment has; each puts the same `kumu` command on PATH, and every command below is written as `kumu`.

| Tool | Install |
|---|---|
| uv | `uv tool install kumu` (needs neither Node nor Bun) |
| pip | `pipx install kumu`, or `pip install kumu` inside a venv |
| npm | `npm install -g @mats16/kumu` (Node 24 or later) |
| Bun | `bun add -g @mats16/kumu` |
| None of these | The standalone binary `kumu-<os>-<arch>` from [GitHub Releases](https://github.com/mats16/kumu/releases): `curl -LO`, `chmod +x`, and move it onto PATH as `kumu` |

The PATH fixes, version pinning and running without installing are in the "Setup" of the declarative-slides skill.

- mermaid diagrams need Node.js: the CLI draws them with a pinned `@mermaid-js/mermaid-cli` through `npx` (the first run takes a few minutes).
- `check` also writes page images when `pdftoppm` (poppler) is installed. Without it, open the PDF it writes.

Every build takes the copyright notice shown in the footer (`--copyright "© 2026 Example, Inc. All rights reserved."` or the `KUMU_COPYRIGHT` environment variable). Ask the user for the value. Do not guess it. Unlike slide themes, document theme files cannot set it.

**kumu treats a `.md` file as a document only when its front matter has `apiVersion: docs/v1`.** Without it, the command stops with `… の頭に apiVersion: docs/v1 がない`.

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
- [ ] 3. Confirm the Drive folder, name and copyright with the user, then build (new, later build)
- [ ] 4. Run check: 要修正 to 0, every 要確認 looked at, every page image opened (after a fix, back to 3)
```

### 1. Decide the order of sections

- Start with the conclusion. The first H1 is a summary (「1. 要旨」) that states the conclusion and what the reader should decide.
- Each heading is a short statement, without 「。」 and without 「ください」「します」 at the end. Reading only the headings and the first sentence of each paragraph should tell the whole story.
- You may show the outline to the user before writing (the longer the document, the more it pays to agree first).

### 2. Write doc.md

```markdown
---
apiVersion: docs/v1
name: 20261204_データ基盤の見直し｜Internal Only   # only the trailing label (Internal Only, Confidential) appears in the footer
title: データ基盤の見直し
subtitle: 2026 年 12 月 4 日
---

# 1. 要旨

結論は「***分析と同じ基盤で管理したい表から移す***」です。
```

The whole format (front matter keys, tables, figures, mermaid, sources, quotes, page breaks) is in [references/doc-md.md](references/doc-md.md). A sample that builds as is: [examples/doc.md](examples/doc.md). Write only words, numbers and names found in the material the user gave you, and put a `出典:` line with a link under tables and figures with numbers.

If the user gives a company document template as a doc.md, start from it instead of a blank file:

```sh
kumu init <template folder>/doc.md     # copies it to ./doc.md, sets name to a placeholder and adds template: <folder name>
```

Replace the `[ ]` tags and the `> <担当: …>` notes with content; `check --template` reports them as 要修正 while they remain. The template's doc.md must itself have `apiVersion: docs/v1`.

### 3. Build in Google Docs

This creates files in Drive and rewrites documents. Ask the following and wait for answers before running anything: the Drive folder (URL or ID), the document name (`YYYYMMDD_name`; it stops if the name does not start with a date), and the copyright notice. When rebuilding an existing document, confirm which document will be rewritten.

Before `new`, set the front-matter `name:` to the approved Drive title, preserving any confidentiality suffix after `｜` (for example, `name: 20261204_データ基盤の見直し｜Internal Only` for the Drive title `20261204_データ基盤の見直し`). `check` compares the source only when the Drive title contains the part of `name:` before `｜`.

```sh
kumu new <Drive folder> 20261204_データ基盤の見直し doc.md --copyright "…"   # first build. Prints {"documentId", "url", …}
kumu build <document URL or ID> doc.md --copyright "…"                        # rebuild after edits (the URL does not change)
```

- Give the `url` from the output of `new` to the user right away.
- If `new` fails, the document it created is moved to the trash before it stops.
- Images: a path from the folder of doc.md, a folder passed with `--assets <folder>` (repeatable), or a URL. Local images are uploaded through temporary files in Drive, which are deleted after the build.
- Pass the same options to every `new`, `build` and `check`: `--copyright`, `--theme-file`, `--default-theme`, `--assets`, `--logo` (the logo on the cover), `--lang` (language of figure and table titles, default `ja`).
- Read every `警告:` line on stderr (column widths that do not match the columns, a figure wider than the body, a `表:` line not followed by a table) and fix doc.md.

### 4. Check and look

```sh
kumu check <document URL or ID> doc.md [--template <template doc.md>] [--out <folder>]
```

It writes `doc.json`, `text.md`, `doc.pdf` and page images (`p-N.png`) to `--out` (by default a temporary folder it prints), and prints:

- The outline: every heading and the first sentence of each paragraph. Read it as a summary; if it does not tell the story, fix the headings and first sentences.
- **要修正** (errors, exit code 1): always fix them. **要確認** (warnings): look at each one, and either fix it or be able to say why it stays (for example, a customer's quote may keep a different style).
- The difference between doc.md and the built document (`-` is doc.md, `+` the document). Anything there means the build lost or changed content.
- With `template:` in the front matter and `--template`, the match against the template (every H1 section present and in order, example tables with the same columns, cover and theme).

If the output says `照合をしなかった`, validation is incomplete even when the exit code is 0. Correct the source `name:` or document selection, or supply the missing source/template file, then rerun `check` and confirm the requested comparisons ran before delivery.

**Open every page image and look at it.** Look at table column widths and wrapping, figure sizes, a figure or table split from its title, headings left at the end of a page, and spacing. Then read `text.md` for missing content or wrong order. After a fix, rebuild with `build` and run `check` again.

## When it stops

| Message | Cause and fix |
|---|---|
| `… 画面で直されている` / `未解決のコメントが N 件ある` | Someone edited the document in Google Docs, or comments are open. Read the edits and every comment thread, put what should stay into doc.md, tell the user that rebuilding erases the edits and detaches the comments, and with their consent rebuild with `build … --force`. Leave resolving comments to the user |
| `テーマを選んでから組む …` | Theme files were passed but doc.md has no `theme:`. The list printed above it shows each theme's description; write `theme: <name>` (or `theme: standard`) in the front matter |
| `著作権表示（copyright）を渡してから組む` | Pass `--copyright` or `KUMU_COPYRIGHT` |
| `Drive 上の名前は YYYYMMDD_ で始める` | Start the name with a date and `_` |
| `assets にない: <path>` | The image is not in the folder of doc.md or in any `--assets` folder |
| `mermaid の図を描くには Node.js が要る` | Install Node.js, or turn the diagram into an image and place it with `![title](image)` |
| HTTP 401, 403 | Credentials expired, or no write access to the folder or document. Recheck "Authentication" and confirm access with the user |

## Rules

- Deliver the Google Docs URL. Do not make PDFs or Word files unless the counterpart asks for Word; then export from Google Docs (File → Download → Microsoft Word), and keep Google Docs as the source of truth.
- Once people start editing the document together in Google Docs, stop rebuilding it from doc.md, and edit in Google Docs from then on.
- Page numbers and a table of contents cannot be inserted by the API. If needed, the user inserts page numbers in Google Docs (挿入 → ページ番号); they survive rebuilds (the first `build` after that stops as an edit, so use `--force`).
- Bullet symbols and numbers are drawn in Arial; the API cannot change them.
- When doc.md is right and the result is still wrong (a lint false positive, a broken layout no doc.md change explains, an English runtime error), the fix belongs in kumu. Work around it only as far as the user needs, and file an issue at https://github.com/mats16/kumu/issues with a small doc.md that reproduces it (neutral wording, no customer names), `kumu --version` and the OS.
