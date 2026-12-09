# Theme files

A theme file (`kind: theme`) holds everything about the look that is the same on every page: colors, fonts, where the title, body and footer go, and the cover and divider patterns. Pages write color roles and layout names; the theme gives them values. To copy the look of an existing company deck into a theme, follow [theme-from-deck.md](theme-from-deck.md).

## Starting from DESIGN.md

An existing `DESIGN.md` describes a visual system; translating it once into a theme and any needed composer lets later decks reuse executable definitions. This is agent authoring, not a compiler input or a synchronization command. For a Google deck as the source, use [theme-from-deck.md](theme-from-deck.md).

1. Read the explicitly supplied file, or look in the target project root, `.agents/context/`, then `docs/` for `DESIGN.md`, `Design.md` or `design.md`. In a monorepo, fall back to its owning repository root in that order, stopping at a separate repository/unrelated project boundary. Plain Markdown and optional YAML frontmatter are both usable; no Impeccable command, schema marker or new context file is required. If a compact file points to `.impeccable/design.json` or `.impeccable/design-full.md`, read those as optional supporting context. Keep all input context files read-only.
2. Compare with existing definitions. Theme values cover colors, fonts, page geometry, rounded-box radius and assets. A Slides composer covers component/page rules; [kumu-slides-composers](../../kumu-slides-composers/SKILL.md) can inherit an existing composer and add only the needed rules. `default`/`sharp` may already suffice. Creating reusable definitions from `DESIGN.md` includes routine implementation choices; ask only about missing scope or existing-deck decisions.
3. Resolve token references such as `{colors.primary}` to their values, convert CSS `rgb()`/`oklch()` to six-digit HEX **without `#`**, and map by meaning (ground, text, emphasis), not CSS token order. Do not guess unresolved tokens or an unknown background for alpha colors. Use `kumu schema --brief` for the installed theme roles; pages keep role names rather than color values.
4. Choose supported fonts and report substitutions for unmeasured fonts. UI pixel/rem scales are not slide geometry: use the direction of the shape system and inspect rendered pages to set `cornerRadius`. Web density, tiny text and dark mode need adapting to slide readability and contrast. Hover/focus, animation and blur have no slide equivalent; report unsupported effects or substitutions rather than approximating them with many positioned elements.
5. Validate the theme with a specimen deck using the actual composer: lint, render, and inspect every page. A custom composer also needs its own type/schema and parent-comparison checks. Record the source context path and revision (or date if unavailable), the mapping scope and substitutions in the definitions' existing README or handoff. Hand later authors the theme path/name and composer selection, not a requirement to re-read `DESIGN.md`.

`sharp` changes more than corners: chapter-number corner kickers, corner badges and suppression of `slides-visual-018` come with its square boxes. For square boxes while retaining title-row kickers and slot badges, a composer extending `default` changes less. A single-page change can use page settings instead of creating reusable rules. Radius values belong to the theme; the composer's shape selection decides whether they apply.

For an update request, compare current definitions with `DESIGN.md` and identify their consuming decks before editing. Font/layout changes in a **theme alone**, even with the same composer, can change page hashes and rebuild affected pages during an ordinary build, losing comment anchors. Explain that impact; follow the [composer handoff rules](../../kumu-slides-composers/SKILL.md#7-hand-it-over) for composer-name changes and `--force`. Ordinary deck authoring does not update shared definitions just because context differs. No reverse copy from code to `DESIGN.md` or automatic synchronization is needed.

## Selecting a theme in deck.json

Choose at most one of `theme`, `theme_name`, and `theme_file`. Supplying two or three is an error, even when a value is empty or null. The keys have distinct meanings:

| Key | Effect and cost |
|---|---|
| `"theme_name": "acme"` with `--theme-dir themes` or `KUMU_THEME_DIR=themes` | Shared brand assets stay in one folder for many decks; each compiling command needs the same search folders |
| `"theme_file": "./theme.json"` or `"theme_file": "../themes/acme.json"` | A bundled theme resolves from deck.json, so moving the bundle keeps the reference together; the referenced file and images must travel with it |
| `"theme": {"colors": {"ACCENT": "E4002B"}, "font": "Noto Sans JP"}` | A single deck carries its own theme definition; reuse across decks means copying the values |

`theme` accepts only an object, `theme_name` only a name (letters, digits, `-`, `_`), and `theme_file` a nonempty file path. Paths are never inferred from names. A file path resolves from deck.json, or from `fs.cwd()` for a deck passed as a value (browser default `/`). Absolute paths are accepted.

One theme applies to the whole compilation. Inner decks cannot change it; a different or unreadable inner theme produces a `json/build` warning. Equivalent file paths and identical inline values produce no warning. The exclusivity rule still applies to inner decks.

Name lookup checks each `--theme-dir <folder>` in order, then built-in `blue`, `navy`, `white`. The first matching `<folder>/<name>.json` wins, including built-in names. When all three keys are omitted, local compilation and `new` look up `navy` the same way. `--theme-dir` can be repeated; `KUMU_THEME_DIR` separates folders with `:` on macOS/Linux or `;` on Windows. CLI arguments replace the environment list. Relative search folders resolve from the command's working directory; `--assets` resolves from deck.json instead.

CLI `--theme-dir` values must be existing folders. Environment folders may be absent: lookup falls back to built-ins or reports the searched paths for an unknown name. A search entry ending in `.json` stops name lookup with instructions to pass a folder. This also applies when all theme keys are omitted (`navy` lookup). File and inline themes do not use or validate the environment search list. Explicit CLI folders are checked at entry even with those themes. No parent folders are searched automatically.

The file's stem is its theme name (`acme.json` → `acme`); only letters, digits, `-`, `_` are accepted. `inline` is reserved for inline definitions: neither `"theme_name": "inline"` nor a file named `inline.json` is accepted. An inline object accepts the keys below, all optional (`{}` is valid), and omits the file headers `apiVersion`, `kind`, `$schema`. Values not written keep the defaults; there is no theme inheritance or CLI `--theme` override.

File and inline themes need no `--theme-dir` for local commands, `new`, `plan`, `build` or `compare`. Google stores the file stem or `inline` as the theme mark. Changing the chosen theme key/value and running a full `kumu build` switches an existing presentation's theme while preserving its URL. Remove the previous key when changing forms. The marker name and values are updated even when only the name changes. When all three theme keys are omitted, Google commands use the presentation's theme mark. If that definition is unavailable locally, they reuse the saved values. An explicit `theme_name` can reuse those values only when it matches the saved mark; a different name requires a local definition, supplied through `--theme-dir` for a custom theme.

## External theme file

```json
{
  "apiVersion": "slides/v1",
  "kind": "theme",
  "description": "Acme の会社の資料の色と表紙",
  "font": "Noto Sans JP",
  "colors": { "INVERSE": "1B3139", "BACKGROUND": "FFFFFF", "ACCENT": "E4002B" },
  "footer": { "copyright": { "x": 0.6, "y": 7.08, "w": 10.73 }, "pageNumber": { "x": 11.73, "y": 7.08, "w": 1.0 } },
  "pageLayouts": {
    "cover-right": { "extends": "cover", "title": { "x": 7.0, "y": 2.3, "w": 5.7 } }
  },
  "cover": [{ "tone": "dark" }, { "tone": "light", "backgroundColor": "BACKGROUND", "pageLayout": "cover-right" }]
}
```

## Keys

| Key | Value |
|---|---|
| `description` | what the theme is for (one sentence) |
| `font`, `mono` | the text font and the monospace font. Only fonts kumu has measured are accepted; another name stops and lists them |
| `colors` | color role → 6 hex digits (`"ACCENT": "E4002B"`). Roles you leave out keep the navy values. `kumu schema --brief` lists every role |
| `cornerRadius` | the corner radius of rounded boxes in inches (default `0.05`), the same for the whole deck |
| `copyright`, `company` | a fixed copyright notice and cover company name. Write them only when every deck with this theme must show them; they win over `--copyright` and `--company` |
| `footer` | where the copyright notice and the page number go (below) |
| `badgeSlot` | where the page badges go (below) |
| `pageLayouts` | named page layouts (below) |
| `cover`, `divider` | the cover and divider patterns, numbered by `variant` on the page (below) |

All positions are in inches on the 13.333 × 7.5 in page. `x` is the left edge of the visible text, as in the body.

## Page layouts (`pageLayouts`)

A page layout places blocks: the title block, the body area, the source line, and named extra areas. kumu still arranges what is inside a block (a subtitle moves down when the title takes two lines), so you write blocks, not each line.

Built-in layouts and their blocks (default values in parentheses):

| Layout | Block | Meaning |
|---|---|---|
| `page` | `title` `{x, y, w}` | `y` is the top of the kicker; the title is at `y + 0.22`, the lead at `y + 0.8` (0.6, 0.4, 12.13) |
| | `body` `{x, y, w, h}` | the body area without a lead; a lead moves it down 0.16 in. `y + h` is the bottom of the takeaway band (0.6, 1.62, 12.13, 4.98) |
| | `source` `{x, y, w}` | the source line (0.6, 6.68, 12.13) |
| `cover` | `title` `{x, y, w}` | `y` is the top of the kicker; the title is at `y + 0.4` (0.6, 2.3, to the right edge of the body) |
| | `company`, `speaker` `{x, y, w}` | company name (0.6, 6.7) and speaker (0.6, 6.25); their width defaults to the title's |
| `divider` | `title` `{x, y, w}` | `y` is the top of the chapter number; the title is at `y + 1.55`, the subtitle at `y + 2.3` (0.6, 1.9) |
| `image-left`, `image-right` | as `page`, plus `areas.image` | half the page is the image area (stopping above the footer); title and body go in the other half |

Every layout can also have `areas`: name → `{x, y, w, h}`. A `blank` page uses only `body` and `areas`.

- A layout with a built-in name overrides it: the blocks you write change, the rest keep the built-in values.
- A new name needs `extends` (`page`, `cover` or `divider`; not `image-left` or `image-right`). It inherits the blocks and their values.
- Layout names are lowercase letters, digits and `-`. A block or area that leaves the page, an area named like a block, or `company` on a non-cover layout stops with an error.
- The cover and divider title is as wide as `title.w`; without it, as wide as the space to the right edge. Set `title.w` so the title does not run over decorations.

A page picks its layout with `pageLayout` (`page` and `blank` pages; covers and dividers get theirs from the pattern) and fills areas with `areas`:

```json
{"type": "page", "title": "…", "pageLayout": "image-left",
 "areas": {"image": [{"type": "image", "src": "img/photo.png", "fit": "cover"}]}}
```

Elements in an area stack from its top left like the body, and arrows can join elements in the body and in areas. On covers and dividers, area elements go under the title.

## Default area content (`content`)

A logo or a line that every cover shows belongs to the theme, as the default content of an area:

```json
"pageLayouts": {
  "cover": { "areas": { "logo": { "x": 0.6, "y": 0.5, "w": 1.6, "h": 0.5,
    "content": [{ "type": "image", "src": "acme-logo.png", "fit": "contain" }] } } }
}
```

- `content` is a list of elements, written like page elements (color roles).
- A page that writes an area of the same name replaces it; `"logo": []` hides it.
- Images and `code.src` in external themes resolve from the theme file, including files found through `--theme-dir`. In an inline theme they resolve from deck.json, or `fs.cwd()` for a deck passed as a value. A theme reconstructed only from a Google mark has no local base: local image and code paths stop with instructions to provide the theme definition.
- In the browser (`compileDeck`), pass the theme file and its images in `files`.

## Footer (`footer`)

One footer for the whole deck; page types and layouts cannot change it.

| Block | Meaning (default) |
|---|---|
| `copyright` `{x, y, w}` | the copyright notice (0.6, 7.08, 10.73) |
| `pageNumber` `{x, y, w}` | the page number (11.73, 7.08, 1.0). With it written, every build checks the page number's position in Google and moves it back if someone moved it |

Text size (9 pt) and color (from the ground) do not change. A build warns when the two overlap or when a layout's body, source or areas reach the footer row.

## Badges (`badgeSlot`)

`{x, y, w}` in inches: the row where a page's [`badges`](components.md#badges) go, right-aligned. One slot for the whole deck and every page type. The default (9.73, 0.4, 3.0) is the right end of the body page's kicker row, so the title keeps its full width and only the kicker gets shorter. Write only the values you change. A wider `w` lets more or longer badges fit; badges that do not fit stop the build. A build warns when the slot reaches the title of a layout.

## Cover and divider patterns (`cover`, `divider`)

Each is a list of patterns; a page picks one with `variant` (1 is the first; without a list, there is one pattern).

| Key | Value |
|---|---|
| `pageLayout` | a layout that extends `cover` (or `divider`); default `cover` (`divider`) |
| `tone` | how bright the ground is: `dark` (default), `accent` or `light`. Decides the text and footer colors |
| `backgroundColor` | the ground color role (default `INVERSE`) |

A page's own `background` (an image over the whole page, [components.md](components.md)) can be laid over any pattern.
