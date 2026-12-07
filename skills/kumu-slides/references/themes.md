# Theme files

A theme file (`kind: theme`) holds everything about the look that is the same on every page: colors, fonts, where the title, body and footer go, and the cover and divider patterns. Pages write color roles and layout names; the theme gives them values. To copy the look of an existing company deck into a theme, follow [theme-from-deck.md](theme-from-deck.md).

The file name is the theme name: `themes/acme.json` is used by a deck with `"theme": "acme"` when you pass `--theme-file themes/acme.json` (or `KUMU_THEME_FILE`) to every compiling command (`lint`, `requests`, `render`, `html`, `serve`, `upgrade`, `new`, `plan`, `build`, `compare`). A theme file with a built-in name (`navy`, `blue`, `white`) replaces the built-in one.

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
| `cornerRadius` | the corner radius of rounded boxes in inches, the same for the whole deck |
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
- Image paths are relative to the theme file. Keep the images next to it and pass `--theme-file` to every compiling command, including `new`, `plan` and `build`; without the file, a build stops before writing to Google.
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
