# CSS themes for JSON slides

Keep the content, component choice, order and relationships in `slides/v1` JSON. CSS styles the expanded component tree before measurement; it does not create a browser document. Use [a composer](../../kumu-slides-composers/SKILL.md) when a reusable structure needs to expand into multiple components. To adapt a company deck, see [theme-from-deck.md](theme-from-deck.md).

## Selecting a theme in deck.json

Use at most one of these settings. File and inline themes need no search path.

- `"theme_file": "forest.css"` resolves next to the deck, or relative to `fs.cwd()` for a deck passed by value. The name is the file stem. [Example deck](../examples/css/deck.json) and [stylesheet](../examples/css/forest.css).
- `"theme_name": "forest"` finds `forest.css`. Names use letters, digits, hyphens and underscores; `inline` is reserved. The first match wins: `--theme-dir` folders, `KUMU_THEME_DIR` folders, `$KUMU_HOME/theme`, then the built-ins `blue`, `navy` and `white`. The default is `navy`. Repeat the flag for multiple folders, relative to the working directory. The SDK uses only `themeDirs` and its supplied file system.
- `"theme": ":root { --accent: #007958; }"` embeds a CSS string for one deck. Use `theme`, `themeFile` or `themeName` in SDK options to override the deck. The outer deck controls nested pages.

Google stores master values, not CSS selectors. Keep the stylesheet with the deck. When you omit the theme in `deck.json`, CLI `plan` and `apply` prefer a matching local stylesheet, then the saved master palette, then a same-named built-in. When the saved marker requires component rules, restoring from the marker alone fails. Check `kumu plan deck.json` before applying changes; changing layouts can rebuild pages and detach comments.

CSS font sizes for page, cover and divider titles and page leads are upper bounds. Kumu reduces them to fit the fixed header frames and reports a warning. Shorten the text if the result is too small.

## External theme file

```css
:root {
  --brand: #00574B;
  --accent: var(--brand);
  --accent-text: #004538;
  --panel: #E4F4EB;
  font-family: "Noto Sans JP";
  border-radius: 8px;
}
page { padding: 48px 64px; }
page > title { font-size: 24pt; color: var(--brand); }
row { gap: 24px; }
row > card { background-color: PANEL; title-font-size: 16pt; }
card.highlight { background-color: var(--brand); color: #FFFFFF; }
stat::value { font-size: 36pt; }
stat::caption { font-size: 12pt; }
gantt bar[status="done"] { background-color: var(--brand); color: #FFFFFF; }
```

## Selectors and precedence

Match `:root`, page types (`page`, `cover`, `divider`, `blank`), built-in components, `*`, `#id`, `.class` or `[key="value"]`. Use `"class": "summary highlight"` on a component to opt into two classes. Select descendants with spaces, children with `>` and alternatives with commas. Body and area components are children of their page; `row`, `grid`, `stack` and `frame` contain the items. Use `page > title`, `page > lead`, `cover > title`, `divider > title`, `stat::value`, `stat::caption` and `gantt bar` for parts.

An explicit component field (including a composer result) wins over a CSS default. For competing CSS rules compare IDs, then classes and attributes, then types. Later ties win. Custom properties inherit. Use `var(--name)` or `var(--name, fallback)` as a whole value. Text color, size, weight and alignment inherit where the component supports them. No imports, browser layout, scripts, network loads, `!important`, `calc()` or media queries.

## Keys

`ON_INVERSE` and `STAGE_PUBLIC_PREVIEW` are fixed colors. You can reference them, but cannot redefine them with `--on-inverse` or `--stage-public-preview` on `:root`. To change one component, set its `color` or `background-color` directly.

- On `:root`, write palette roles in lowercase with hyphens: `--inverse-accent: #FFBB6F` sets `INVERSE_ACCENT`. Use six hex digits with `#`. Omitted colors use the default palette. `color` and `background-color` set TEXT and BACKGROUND. Use `font-family` for the measured text font and `--mono` for the monospace font. `--company`, `--copyright` and `--description` take strings. A cover speaker can override the affiliation.
- Use `pt`, `px` or `in` (72 pt = 96 px = 1 in); zero needs no unit. `border-radius` on `:root` sets the deck radius. `page` padding sets default layout margins, reserving the footer; `gap` sets the body spacing. Named layout blocks take precedence.
- Use `color`, `background-color`, `border-color`, `border-width`, `font-size`, `title-font-size`, `font-weight` (400 or 700), `text-align`, `vertical-align`, `gap`, `padding`, `line-height` (ratio or percent), `row-height` and `shape` where the [component](components.md) has the corresponding JSON field. Use role names or `#RRGGBB` for CSS colors. Cards also support `color` and `border-radius`; stats also support `padding`. Set both ink and fill when choosing a dark literal color. Page title and lead fields use size, weight and color. Bar parts use color and background-color.
- For structured layout geometry, use the following custom properties on `:root`: `--page-layouts`, `--footer`, `--badge-slot`, `--cover`, `--divider`. Their values are JSON objects or arrays, with **inch numbers** for geometry. The sections below describe these values. Keep actual page content in the page JSON.

## Migrating a JSON theme

Replace `colors.ACCENT` with `--accent: #...`, `font` with `font-family`, `cornerRadius` with `border-radius` in inches and camel-case layout keys with the custom properties above. Remove `kind`, `apiVersion` and `$schema`. Save as `.css`, change the deck reference, then lint and render the entire deck. Canvas and Docs still use their own JSON themes.

## Page layouts (`pageLayouts`)

A page layout places blocks: the title block, the body area, the source line, and named extra areas. kumu still arranges what is inside a block (a subtitle moves down when the title takes two lines), so you write blocks, not each line.

Built-in layouts and their blocks (default values in parentheses):

| Layout | Block | Meaning |
|---|---|---|
| `page` | `title` `{x, y, w}` | `y` is the top of the kicker; the title is at `y + 0.22`, the lead at `y + 0.8` (0.6, 0.4, 12.13) |
| | `body` `{x, y, w, h}` | the body area without a lead; a lead moves it down 0.16 in. `y + h` is the bottom of the takeaway band (0.6, 1.62, 12.13, 4.98) |
| | `citation` `{x, y, w}` | the source line (0.6, 6.68, 12.13) |
| `cover` | `title` `{x, y, w}` | `y` is the top of the kicker; the title is at `y + 0.4` (0.6, 2.3, to the right edge of the body) |
| | `company`, `speaker` `{x, y, w}` | company (0.6, 6.7) and name with role (0.6, 6.25). Both blocks use the cover's `speaker` object when present, otherwise the author defaults. Each block defaults to the title width |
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
 "areas": {"image": [{"type": "image", "src": "assets/photo.png", "fit": "cover"}]}}
```

Elements in an area stack from its top left like the body, and arrows can join elements in the body and in areas. On covers and dividers, area elements go under the title.

## Default area content (`content`)

A logo or a line that every cover shows belongs to the theme, as the default content of an area:

```css
:root {
--page-layouts: {
  "cover": { "areas": { "logo": { "x": 0.6, "y": 0.5, "w": 1.6, "h": 0.5,
    "content": [{ "type": "image", "src": "acme-logo.png", "fit": "contain" }] } } }
};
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
| `pageNumber` `{x, y, w}` | the page number (11.73, 7.08, 1.0). With it written, `apply` checks the page number's position in Google and moves it back if someone moved it |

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

The CLI searches `$KUMU_HOME/theme` (default `~/.kumu/theme`) for named slide themes before built-in themes. `--theme-dir` and `KUMU_THEME_DIR` add directories ahead of that fixed directory, in that order. Store reusable images in `$KUMU_HOME/assets` and reference them as `asset:logo.png`; theme-relative image paths still resolve beside the theme file.

## Color meaning

Color roles describe a theme, not fixed semantic statuses. Read the selected theme's colors in its CSS file and choose the closest role: blue tones can suggest positive/completed states, yellow caution, red blocked/critical states, and gray supporting context. If the theme has no suitable hue, `ACCENT` can mark the focus and `MUTED` supporting information. Keep a meaning mapped to the same role within one deck or Canvas, and add words or marks so color alone does not carry the meaning. No additional status color keys are needed.
