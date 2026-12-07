# doc.md format

Write the material's information in the front matter (between `---` lines) and Markdown in the body. Do not write formatting: font, size, color and spacing come from the named styles and the theme, and are reapplied on every build.

## Contents

- Front matter
- Body
- Notes on numbering, warnings and images
- mermaid diagrams
- Templates

## Front matter

```markdown
---
apiVersion: docs/v1
name: 20261204_Acme様_Lakebase導入の検討｜Internal Only   # only the trailing label (Internal Only, Confidential) appears in the footer
theme: acme                                      # a theme passed with --theme-file (file name = theme name). Omit for the default
title: Lakebase の導入の検討
subtitle: 2026 年 12 月 4 日
---
```

| Key | Content |
|---|---|
| `apiVersion` | Always `docs/v1`. kumu treats the file as a document only with it |
| `name` | Material name (required). Only the trailing confidentiality label after `｜` appears in the footer. This is a docs rule: in slides the deck `name` is only a name, and a page shows a confidentiality mark with its `badges` |
| `theme` | Theme name ([themes.md](themes.md)). If omitted, `--default-theme`, else `standard` (A4, 10.5pt body, navy headings) |
| `title`, `subtitle` | Title and subtitle (date, addressee) at the top of page 1. No cover page |
| `cover:` (a list of `  - <line>`) and `cover_left` | A cover page instead: the title lines large in the center, the left-hand words (such as the company name) and the logo (`--logo`) below, then a page break |
| `template`, `omit` | The template written from (set by `kumu init`), and template sections left out (`  - <section name>` under `omit:`). Used by `check --template` |

A trailing `  # note` on a front matter line is a comment, not part of the value.

## Body

| Syntax | What is built |
|---|---|
| `#`, `##`, `###` | Headings (H1–H3). Write numbers as text (「1. 要旨」). Go in order from H1 and do not skip levels |
| Paragraph | Separate with blank lines. You may break lines after 「。」; lines are joined when built (a space is inserted only between alphanumerics) |
| `**bold**`, `***red bold***` | Bold, and red bold for the key phrase of a conclusion only (once or twice in a document). Links and code can go inside (`***[text](URL)***`) |
| `[text](URL)`, `` `code` ``, `<br>` | Link, inline code, line break within a paragraph. Escape literal symbols with `\`, such as `\*` |
| `出典: …` (or `Source: …`) paragraph | Source line under a table or figure (small, supporting color). Add a link to the source |
| `- `, `1. ` | Bullet and numbered lists. Items indented 2 or more spaces are level 2. Put a normal paragraph between two numbered lists, or the numbering continues |
| `表: <title> {widths: 30 80 40}` (or `Table:`) followed by a `\|` table | Table with its title above (「表 N　…」). Row 1 is the header row (repeated when the table crosses pages). `widths` are ratios of column widths; the table spans the body width. Line breaks in a cell are `<br>`, a vertical bar is `\|` |
| `![<title>](<image>){width=150}` | Figure with its title below (「図 N　…」). Width in mm for a body width of 150 mm (scaled if the theme's body is wider); default 120. The image is a path from the folder of doc.md, from an `--assets` folder, or a URL (PNG, JPG, GIF) |
| `図: <title> {width: 120}` (or `Figure:`) followed by ```` ```mermaid ```` | A mermaid diagram as a figure (below). The `図:` line can be omitted (no title) |
| `> …` | Quote (a customer's words, notes to the writer of a template). A line on the left, supporting color |
| ```` ``` ```` | Code and commands. Alphanumerics in the monospace font, Japanese in the body font |
| `\newpage` | Page break (before an appendix, and so on) |
| `<!-- … -->` | Notes that are not built (the material it was based on, reasons for changes) |

## Notes on numbering, warnings and images

- Figures and tables are numbered in order of appearance. When the body refers to them (「表 1 のとおり」), check the number in `text.md` after building.
- A `表:` line not followed by a table, and a `図:` line not followed by ```` ```mermaid ````, stay body paragraphs (with a build warning for `表:`).
- Read each build warning (`警告:` on stderr) and fix doc.md: the number of column widths does not match the columns, a figure is wider than the body, a mermaid diagram's text would be under 9pt.
- Google Docs cannot read SVG. An SVG URL is converted to PNG through the public image proxy wsrv.nl, so use it only for public images. Convert a local SVG to PNG yourself.

## mermaid diagrams

Write diagrams that boxes and arrows are enough for (flows, sequences, states) as ```` ```mermaid ```` ([syntax](https://mermaid.js.org/intro/)). The content stays in doc.md, so editing and rebuilding changes the diagram too. Architecture diagrams that need icons or logos are better drawn elsewhere (for example as a slide) and placed as an image.

````markdown
図: 写しの流れ
```mermaid
flowchart LR
  A[(基幹の DB)] -->|数秒| B[Lakebase] --> C[分析]
```
````

- The CLI draws a PNG locally with a pinned mermaid-cli through `npx` (needs Node.js; the first run takes a few minutes). Do not send diagram content to outside rendering services.
- Colors come from the theme (box `PANEL`, border `HEAD`, lines `SUB`, text `TEXT`), the font is the theme's body font, and the text is drawn at the body size. The font must be installed locally; otherwise another Gothic font is used, so check the page images.
- The PNG is kept in `mermaid/` next to doc.md and reused while the content, colors, font and mermaid-cli version stay the same. To redraw after changing local fonts, delete `mermaid/` and rebuild.
- Omit the width usually: by default the diagram is as wide as keeps its text at the body size (up to the body width). If shrinking makes the text smaller than 9pt, a warning appears; use `flowchart TB` or split the diagram. Syntax errors stop with the mermaid-cli output.

## Templates

A template is a doc.md that fixes the order of sections (H1), example sentences and bullets, example tables (the header row defines the columns), notes to the writer (`> <担当: SA>`) and tags (`[会社名]`, `[氏名]`: `[ ]` that are not links), plus the theme and cover. It needs `apiVersion: docs/v1` like any doc.md.

- `kumu init <template folder>/doc.md` copies it to `./doc.md` with a placeholder `name:` and `template: <folder name>` (it removes the template-only keys `source` and `skeleton_ok`). It stops if `./doc.md` already exists.
- `kumu check <URL> doc.md --template <template folder>/doc.md` reports as 要修正 a missing H1 section (write intended omissions under `omit:`), an example table without the same columns (tags in column names match anything), a different cover or theme, and leftover tags and notes. Added or reordered H1 sections are 要確認. H2 inside sections and other tables are free.
- To make a template from a company document, copy its sections, order and content (nested bullets, example tables, notes) into the template's doc.md, translating if needed, rather than copying the Google Doc and replacing the text. Record the original's URL as `source:` in its front matter. To compare an initialized document with that original, also add `source: <original URL>` to the initialized doc.md: `init` removes it, and `--template` does not enable this comparison. `check` then compares the skeleton per section with the original (bullets per level, table sizes, number of figures). Fix the differences, or list accepted ones under `skeleton_ok:` in the doc.md being checked as `  - <section name>: <reason>`.
