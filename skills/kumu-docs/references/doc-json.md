# Document manifest and Markdown body

`doc.json` holds metadata and the ordered list of Markdown files. `kumu schema docs` prints the installed JSON Schema; `--brief` prints the available keys. Markdown files contain only the body, with no YAML manifest.

```json
{
  "apiVersion": "docs/v1",
  "kind": "document",
  "name": "20261208_Lakebase の導入の検討｜Internal Only",
  "description": "Lakebase の導入候補と検証項目",
  "theme": "standard",
  "title": "Lakebase の導入の検討",
  "subtitle": "2026 年 12 月 8 日",
  "body": ["01-summary.md", "chapters/02-background.md"]
}
```

`new` and `apply` set the Drive file description from the optional `description` string. Omitting it preserves the existing description. An empty string clears it. When both source and published body hashes match, a regular `apply` with `description` updates only the description and preserves comments.

`body: ["body.md"]` keeps a short document together. Multiple files let you edit or reorder chapters separately; their boundaries close Markdown blocks but do not add page breaks. Figure and table numbering continues across all files. Duplicate body paths stop with an error.

`cover: {"lines": ["Title", "Proposal"], "left": "Acme", "logo": "logo.png"}` adds a cover followed by a page break. It cannot be combined with `title` or `subtitle`. A subtitle needs a title. The cover logo is relative to `doc.json`; body images are relative to the Markdown file that names them. If the file is absent there, the CLI searches the [shared image folders](../../kumu-core/references/shared-images.md#reference-the-same-file). Use a plain path such as `acme/logo-color.png` in both places, without `asset:`.

The trailing `｜Internal Only` or `｜Confidential` in `name` is appended to the copyright footer. `template`, `original`, `omit` and `skeletonOk` support template checks (below). `refs` names the ledger of sources and facts ([below](#sources-and-facts-refs-and--facts----)). `remote` names the Google Docs document that `apply` rewrites (`{"google": {"fileId": "<ID>"}}`); `kumu new` writes it. `suppress` records reasoned `warn` exceptions (`[{"rule": "structure/no-summary", "reason": "…", "match"?: "…"}]`; `error` rules and `build/unused-suppress` cannot be suppressed). Suppressed findings remain visible in `lint` JSON (`suppressed`), `--brief`, `check`, and the HTML viewer's checks panel; pass `--no-suppress` to ignore `suppress` entries, and unused entries produce `build/unused-suppress`.

## Body

| Syntax | What is built |
|---|---|
| `#`, `##`, `###` | Headings (H1–H3). Write numbers as text (「1. 要旨」). Go in order from H1 and do not skip levels |
| Paragraph | Separate with blank lines. You may break lines after 「。」; lines are joined when built (a space is inserted only between alphanumerics) |
| `**bold**`, `<mark>accent bold</mark>` | Bold, and bold in the theme's `ACCENT_TEXT` color, without a background fill. Links, code and bold can go inside (`<mark>[text](URL)</mark>`); bold can also wrap emphasis |
| `[text](URL)`, `` `code` ``, `<br>` | Link, inline code, line break within a paragraph. Escape literal symbols with `\`, such as `\*` |
| `出典: …` (or `Source: …`) paragraph | Source line under a table or figure (small, supporting color). Add a link to the source |
| `- `, `1. ` | Bullet and numbered lists. Items indented 2 or more spaces are level 2. Put a normal paragraph between two numbered lists, or the numbering continues |
| `表: <title> {widths: 30 80 40}` (or `Table:`) followed by a `\|` table | Table with its title above (「表 N　…」). Row 1 is the header row (repeated when the table crosses pages). `widths` are ratios of column widths; the table spans the body width. Line breaks in a cell are `<br>`, a vertical bar is `\|` |
| `![<title>](<image>){width=150}` | Figure with its title below (「図 N　…」). Width in mm for a body width of 150 mm (scaled if the theme's body is wider), default 120. Use a path relative to the Markdown file, a [shared image path](../../kumu-core/references/shared-images.md#reference-the-same-file) or a URL (PNG, JPG, GIF). `<image>` cannot contain whitespace or `)`. |
| `図: <title> {width: 120}` (or `Figure:`) followed by ```` ```mermaid ```` | A mermaid diagram as a figure (below). The `図:` line can be omitted (no title) |
| `> …` | Quote (a customer's words, notes to the writer of a template). A line on the left, supporting color |
| ```` ``` ```` | Code and commands. Alphanumerics in the monospace font, Japanese in the body font |
| `\newpage` | Page break (before an appendix, and so on) |
| `<!-- … -->` | Notes that are not built (the material it was based on, reasons for changes). An unclosed comment stops at its opening line; comment markers inside inline code or fenced code remain literal text. On a later line, `<!--` is processed as a note before looking for a multiline inline code closer; a closer before that marker still closes the code. Keep such examples in a fenced code block |
| `<!-- facts: F1 F2 -->` right under a heading | The facts of the `refs` ledger that the section states ([below](#sources-and-facts-refs-and--facts----)). Not built |

`<mark>` needs nonempty content within one paragraph, without attributes or another `<mark>`. Unsupported HTML formatting tags stop with an error; the line-break tag is exactly `<br>`. `\<mark>` and `` `<mark>` `` display the literal tag; `<` and `>` accept the same backslash escape as `*` and brackets. Each extra emphasis competes with the document's other key phrases.

## Sources and facts (`refs` and `<!-- facts: … -->`)

The ledger of sources and claims is its own file (`refs.json`, `apiVersion: "refs/v1"`), written and checked with [kumu-core](../../kumu-core/references/ledger.md), often during research before the document exists. The document reads it with one key, relative to doc.json; nothing is copied:

```json
{ "apiVersion": "docs/v1", "kind": "document", "name": "20261212_提案｜Internal Only", "refs": "../research/refs.json", "body": ["body.md"] }
```

Each section names the facts it states in one comment right under its heading (only blank lines between):

```markdown
## 処理速度
<!-- facts: F1 F3 -->

同じハードウェアで、集計は最大 3.2 倍速い。
```

- **A section** runs from its heading to the next heading of any level, or to the end of the body file. A subsection does not inherit its parent's facts; each section's facts are visible right where it starts. Text before the first heading of a body file is its own section: put its comment at the very top of the file.
- One comment per section, on its own line, only in those two places. A comment starting with `<!-- fact` that is misspelt (`fact:`, `Facts:`), not closed, misplaced or doubled stops the build with the line and the right form, so a binding that was meant is never skipped silently. Inside a ```` ``` ```` code block it is text, not a binding. An ID not in the ledger stops with the nearest ID. A comment in a document without `refs` stops.
- `kumu lint doc.json` then checks each section with the same rules as a slide page: the bound facts (`ref/unverified-fact`, `ref/weak-source`, `ref/sourceless-fact`, `ref/stale-source`), numbers not in their claims (`ref/unbacked-number`), and sections with numbers and no comment (`ref/no-facts`). The last two list, for each number, the ledger facts whose claim contains it; bind one only when its claim's subject and conditions match the section. `--external` makes a link to a source that is not `public` an error (`ref/nonpublic-source`). Numbers in `出典:` lines, code, and figure and table titles are not compared.
- The `出典:` line is the document's own citation; nothing is drawn from the ledger.
- `kumu refs-dump doc.json` prints the ledger next to each section's Markdown, for checking claims against sources. It needs no theme file and uses the same image lookup as `lint`.
- `kumu check` reads the Google document, where the comments are gone; it runs these rules from the local doc.json it compares with. When it compares with none, it says `事実の検査をしなかった`; run `kumu lint doc.json`.

## Notes on numbering, warnings and images

- Figures and tables are numbered in order of appearance. When the body refers to them (「表 1 のとおり」), check the number in `text.md` after building.
- A `表:` line not followed by a table, and a `図:` line not followed by ```` ```mermaid ````, stay body paragraphs (with a build warning for `表:`).
- Read each build warning (`Warning:` on stderr) and fix the source: the number of column widths does not match the columns, a figure is wider than the body, a mermaid diagram's text would be under 9pt.
- Google Docs cannot read SVG. An SVG URL is converted to PNG through the public image proxy wsrv.nl, so use it only for public images. Convert a local SVG to PNG yourself.

## mermaid diagrams

Write diagrams that boxes and arrows are enough for (flows, sequences, states) as ```` ```mermaid ```` ([syntax](https://mermaid.js.org/intro/)). The content stays in the Markdown source, so editing and rebuilding changes the diagram too. Architecture diagrams that need icons or logos are better drawn elsewhere (for example as a slide) and placed as an image.

````markdown
図: 写しの流れ
```mermaid
flowchart LR
  A[(基幹の DB)] -->|数秒| B[Lakebase] --> C[分析]
```
````

- The CLI draws a PNG locally with a pinned mermaid-cli through `npx` (needs Node.js; the first run takes a few minutes). Do not send diagram content to outside rendering services.
- Colors come from the theme (box `PANEL`, border `HEAD`, lines `SUB`, text `TEXT`), the font is the theme's body font, and the text is drawn at the body size. The font must be installed locally; otherwise another Gothic font is used, so check the page images.
- The PNG is kept in `mermaid/` next to doc.json and reused while the content, colors, font and mermaid-cli version stay the same. To redraw after changing local fonts, delete `mermaid/` and rebuild.
- Omit the width usually: by default the diagram is as wide as keeps its text at the body size (up to the body width). If shrinking makes the text smaller than 9pt, a warning appears; use `flowchart TB` or split the diagram. Syntax errors stop with the mermaid-cli output.

## Templates

A template is a `doc.json` and its body files, containing H1 sections, example tables, `[company]` placeholders and `> <担当: …>` writer notes.

- `kumu copy-template template/doc.json --out draft` copies the manifest, body files and local images. It checks the destination files before writing: body files must stay inside the template folder, and local images must resolve from the copied Markdown file (or manifest for the cover) without relying on the original folder or `--assets`. URL images remain references. A `refs` ledger inside the template folder is copied; a ledger outside it stays shared, and the command rewrites the pointer so the draft refers to the same ledger from its new folder. Source locations remain relative to that shared ledger. Relative paths use the physical manifest and output folders, so opening the draft through a directory symlink or its real path reaches the same ledger. This exception does not allow external body files or images. A default cover logo from config.json, the environment or `--logo` is a build-time setting. The command neither copies it nor writes it into the manifest; subsequent builds apply the default. An explicit `cover.logo` remains subject to the template-image checks. The draft contains only the generated manifest; the source manifest and its symlink alias are watched but are not copied as extra files. It sets a placeholder `name`, adds `template`, removes `original`, `skeletonOk`, `suppress` and `remote` (so building the draft never rewrites the template's document), and stops before writing if any output file already exists.
- `kumu lint draft/doc.json --template template/doc.json` checks the cover, theme, section order, table columns and remaining placeholders. `omit` lists intentionally omitted H1 sections by their visible heading text, without markup or backslash escapes.
- `kumu check <URL> draft/doc.json --template template/doc.json` also compares the built document. Set `original` to the original Google Docs URL for skeleton comparison; `"skeletonOk": [{"section": "Intro: Background", "reason": "History: approved"}]` records accepted differences. Both fields must be nonblank. `section` matches the complete visible heading from the built document exactly, including any soft break as `\n` in JSON; report messages may shorten long headings. The generated section names are `(cover)` before the first heading and `(missing)` for a section missing from the built document. `reason` explains the accepted difference and does not affect which section is approved.
