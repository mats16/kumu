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
