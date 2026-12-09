# Document themes

The default theme `standard` is A4, 10.5pt body, navy headings and a navy table header row. To match a company document template, write a theme file and pass it with `--theme-file <file>` to every `new`, `build` and `check` (repeatable). The file name is the theme name (alphanumerics, `-` and `_`); write `"theme": "<name>"` in doc.json.

```json
{"apiVersion": "docs/v1", "kind": "theme",
 "description": "米国の本社に出す文書。英語版のテンプレートに合わせた Letter の版面",
 "font": "Noto Sans JP", "mono": "Cascadia Mono",
 "colors": {"HEADING": "4A86E8", "TABLE_HEADER": "F3F3F3", "TABLE_HEADER_TEXT": "303F47"},
 "page": [215.9, 279.4], "margins": [12.7, 12.7],
 "styles": {"BODY": {"size": 10}, "H1": {"size": 12, "above": 16, "below": 6},
            "H2": {"size": 11}, "H3": {"size": 10.5, "color": "303F47", "spacing": 90}}}
```

| Key | Content |
|---|---|
| `apiVersion`, `kind` | Always `docs/v1` and `theme` |
| `description` | Which materials and audiences it is for, and when not to use it. Shown in the list `new` prints when doc.json has no `theme` |
| `font`, `mono` | Body font and monospace font for code. Only the supported fonts are accepted (the error lists them). Body: BIZ UDGothic, BIZ UDPGothic, BIZ UDPMincho, DM Sans (no Japanese glyphs), IBM Plex Sans JP, Klee One, Kosugi Maru, LINE Seed JP, M PLUS 1p, M PLUS 2, M PLUS Rounded 1c, Murecho, Noto Sans JP, Noto Serif JP, Sawarabi Gothic, Shippori Mincho, Zen Kaku Gothic New, Zen Maru Gothic, Zen Old Mincho. Monospace: BIZ UDGothic, Cascadia Mono, IBM Plex Mono, Inconsolata, M PLUS 1 Code, Noto Sans Mono, Roboto Mono, Source Code Pro (fonts with ligatures are not included). Default Noto Sans JP and Cascadia Mono |
| `colors` | Role → 6 hex digits without `#`: `HEADING` (title and headings, default `1B3139`), `TEXT` (body, `303F47`), `MUTED` (subtitle, figure and table titles, sources, quotes, footer, `5A6F77`), `RULE` (rules and the quote line, `DCE0E2`), `PANEL` (code background, `EEEDE9`), `ACCENT_TEXT` (`<mark>accent bold</mark>`, `CC2B17`), `TABLE_HEADER` and `TABLE_HEADER_TEXT` (table header row, `1B3139` and `FFFFFF`). mermaid diagrams take their colors from here too |
| `page`, `margins` | Paper width and height, and top/bottom and left/right margins (mm). Default A4 (210 × 297) with 25 and 30 |
| `styles` | Per named style (`TITLE`, `SUBTITLE`, `H1`, `H2`, `H3`, `BODY`): `size` (pt), `color` (6 digits; default `HEADING` for title and headings, `MUTED` for subtitle, `TEXT` for body), `above` and `below` (space in pt), `spacing` (line spacing in %; the line pitch is about 1.88 × size × %) |

- Values not written stay at the default. Unknown keys and roles, and values that cannot be written, stop before building with their location.
- Color contrast is not checked (company templates set their own colors), so check on the page images that the text is readable.
- The line pitch and character-width estimates were measured with Noto Sans JP and Cascadia Mono; with other fonts, characters per line and page breaks shift. After writing a theme, build a document with it and look at `PDF の書体` in the `check` output and at the page images.
- Themes on paper other than A4 do not get the lint findings for non-A4 paper and for too many characters per line.
- If any theme file is passed and doc.json has no `theme`, `new` prints the themes and stops, so that a theme is chosen per material. Write `"theme": "standard"` to keep the default, or pass `--default-theme <name>`.

## Starting from DESIGN.md

An existing visual system can supply a reusable **Docs theme**, separate from Slides themes/composers. Once the theme exists, ordinary writing reuses it rather than interpreting `DESIGN.md` each time.

- Read an explicit path first; otherwise look in the target project root, `.agents/context/`, then `docs/` for `DESIGN.md`, `Design.md` or `design.md`. In a monorepo fall back to the owning repository root in the same order, without crossing a separate repository or unrelated project boundary. If absent, use the existing theme/supplied brief; do not require a new context file. Keep the inputs read-only. Plain Markdown and optional frontmatter work; schema markers and Impeccable are not prerequisites. A compact file's pointers to `.impeccable/design.json` / `.impeccable/design-full.md` may supply missing context.
- Resolve color token references and convert CSS colors (`rgb()`, `oklch()`) into six HEX digits without `#`. Map by text/ground/emphasis meaning to the document roles above, including table-header text and fill. Report unresolved tokens or unknown alpha backgrounds rather than guessing. Do not use Slides-only roles or composer fields.
- Use supported fonts; report replacements for unmeasured fonts. Translate UI density and spacing into the document's paper size, margins (mm) and style sizes (pt), not a mechanical px/rem conversion. Hover/focus, animation, blur and unsupported visual effects are omitted or substituted and reported.
- Start with the existing document theme when available. For an explicit update, compare its current values and identify documents that use it before editing; a changed theme can reflow them on the next rebuild. Rebuilding Docs replaces the body: preserve the existing edit guard and never force a rebuild without agreement. A normal writing request does not update shared assets or `DESIGN.md`.
- Validate a specimen containing headings, body, a table and code: run offline lint/render and inspect every page with the chosen theme (see the main skill). There is **no automatic contrast check**. If publishing was requested, build/check with the same theme and inspect the Google page images and font report too; creating a theme alone does not authorize publication.
- In the existing asset README or handoff, record the context path/revision (or date), mapping scope, substitutions and omissions. Hand authors the theme file and selection method described above. There is no automatic sync or reverse copy into the shared Markdown.
