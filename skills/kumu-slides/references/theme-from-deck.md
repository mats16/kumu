# Making a theme from an existing Google Slides deck

Use this when the user wants decks that look like an existing company deck or template (its colors, fonts, and the logo or shapes on its cover and section pages). kumu does not copy that deck. You read it once and write a theme file (`kind: theme`); every deck built with that theme then carries the look, both locally and in Google Slides. Every key a theme file takes is in [themes.md](themes.md).

Copy this checklist and check off each step as you go.

```
- [ ] 1. Read the deck out with kumu inspect
- [ ] 2. Copy the colors and the font
- [ ] 3. Write the cover and section decorations and patterns
- [ ] 4. Render a specimen and compare it with the saved page images
- [ ] 5. Build it in Google Slides with new and look at Google's images
```

## Before you start

- Ask for the deck's URL and confirm the user may read it out. `kumu inspect` writes the deck's text, images, and page images to the local folder you name.
- That folder holds the customer's material. Keep it out of shared places (git, chat, issue trackers); keep only the theme file and the decoration images you saved for it.
- Authentication is the same as publishing ([google-slides.md](google-slides.md)).

## 1. Read the deck out

```sh
kumu inspect <deck URL or ID> --out src
```

It writes:

- `src/presentation.json`: `pageSize`, `masters`, `layouts`, and `slides` as the Slides API returns them. Image references (`contentUrl`) are rewritten to the saved file names; the temporary URLs are not kept. `sourceUrl`, where an image was first inserted from, stays as Google returns it; use the saved file, not that URL.
- `src/img-N.png` (or `.jpg`, `.gif`): every image used on the masters, layouts, and pages.
- `src/p-NN.png`: Google's image of every page (1600 × 900).

Look at the page images first to see which pages are covers, section pages, and body pages, and which decorations repeat.

Positions in `presentation.json` are in EMU (914400 per inch). An element's left edge is `transform.translateX / 914400`, its top is `transform.translateY / 914400`, and its width is `size.width.magnitude × transform.scaleX / 914400` (height likewise with `scaleY`). kumu pages are 13.333 × 7.5 in; if `pageSize` is different (for example 10 × 5.625 in), scale every position by the ratio of the widths.

## 2. Copy the colors and the font

Write the theme file next to where the decks will live, for example `themes/acme.json`:

```json
{
  "apiVersion": "slides/v1",
  "kind": "theme",
  "description": "Acme の会社の資料の色と表紙",
  "font": "Noto Sans JP",
  "colors": { "INVERSE": "1B3139", "BACKGROUND": "FFFFFF", "ACCENT": "E4002B", "MUTED": "5A6F77" }
}
```

- Colors: `masters[0].pageProperties.colorScheme.colors` lists the deck's theme colors (`DARK1`, `LIGHT1`, `ACCENT1`…; each `color` is red, green, blue from 0 to 1, so multiply by 255 and write 6 hex digits). Assign them by what they do in the deck, not by slot name: the cover and section background → `INVERSE`, the body page background → `BACKGROUND`, the brand accent → `ACCENT`, secondary text → `MUTED`, and so on (`kumu schema --brief` lists every role). Roles you do not write keep the navy values.
- Font: take the font of the body text on the master (`textRun.style.fontFamily`). The theme accepts only fonts kumu has measured; if the deck's font is not one of them, kumu stops and lists the accepted ones, so pick the closest and tell the user.
- The theme's `copyright` and `company` set the notice and the default affiliation for all decks using it ([SKILL.md](../SKILL.md)).

## 3. Write the cover and section decorations and patterns

Decorations live in the theme's page layouts as default area content (`pageLayouts.<layout>.areas.<name>.content`). Every cover (or section page) built with that layout shows them below the title. Look at both places in `presentation.json`: the layouts used by the cover and section pages (`slideProperties.layoutObjectId`), and the pages themselves, because many decks place the logo or a band directly on the page rather than on a layout.

```json
"pageLayouts": {
  "cover": {
    "title": { "w": 7.0 },
    "areas": {
      "logo": { "x": 0.6, "y": 0.5, "w": 1.6, "h": 0.5, "content": [{ "type": "image", "src": "acme-logo.png", "fit": "contain" }] },
      "rule": { "x": 0.6, "y": 1.3, "w": 1.2, "h": 0.06, "content": [{ "type": "box", "h": 0.06, "backgroundColor": "ACCENT" }] }
    }
  },
  "cover-photo": {
    "extends": "cover",
    "title": { "w": 6.0 },
    "areas": {
      "rule": { "x": 0.6, "y": 1.3, "w": 1.2, "h": 0.06, "content": [] },
      "photo": { "x": 6.667, "y": 0, "w": 6.667, "h": 6.95, "content": [{ "type": "image", "src": "acme-cover.jpg", "fit": "cover" }] }
    }
  }
},
"cover": [
  { "tone": "dark" },
  { "pageLayout": "cover-photo", "tone": "light", "backgroundColor": "BACKGROUND" }
]
```

- For customer-specific decorations, keep the `img-N` file beside the theme under a descriptive name such as `acme-logo.png`. Relative paths in `src` resolve from the theme file. For artwork cleared for reuse across projects, follow [Shared images](../../kumu-core/references/shared-images.md) and use a reference such as `asset:acme/logo-color.png`.
- Shapes: a filled shape becomes a `box` with `backgroundColor` (a color role; add `shape` only when the deck's shape is not a rounded rectangle); a thin line becomes a narrow box. Write the area at the element's position and size. Keep areas above the footer row (7.08 in); lint warns when an area overlaps it. If the deck's own band sits along the bottom edge, either move the footer with the theme's `footer` or keep the band and tell the user that the footer text sits on it.
- Title width: set `title.w` so the title stops before the decorations on the right.
- Patterns: if the deck has several kinds of cover or section page, give each its own layout and list them in the theme's `cover` and `divider` in the order the user should number them (`variant: 1`, `2`, …). Each pattern takes `pageLayout`, `tone` (`dark`, `accent`, or `light`: how bright its background is, which sets the text and footer colors; default `dark`), and `backgroundColor` (a color role; default `INVERSE`). A layout that `extends` another inherits its areas and their content; write the area again with `"content": []` to drop it.
- A page can replace a theme decoration by writing an area of the same name, or hide it with an empty list (`"areas": {"logo": []}`).

Some decorations cannot be written with kumu's components: groups of many shapes, gradients, cropped or masked images, rotated elements, and text in a custom font. Prefer the page image: crop that part of `p-NN.png` (or export the shapes as one PNG with a transparent background) and place it as an `image`. If that does not look right, tell the user what will differ rather than approximating silently. Before writing a theme for a new kind of company deck, check on the real deck how much of it can be reproduced this way, and report the gaps.

## 4. Render a specimen and compare

Write a short deck that uses the theme (`"theme_file": "./themes/acme.json"` in its deck.json, or `"theme_name": "acme"` with `--theme-dir themes`): every cover and section pattern, and a few body pages with cards, a table, and a takeaway band.

```sh
kumu lint specimen.json --theme-dir themes --copyright "…"
kumu render specimen.json --theme-dir themes --copyright "…" --size large --out render
```

Open each `render/p-NN.webp` next to the matching `src/p-NN.png`. Check the colors, the font, the logo position and size, the title width against the decorations, and the text color on each pattern's background. lint reports colors whose contrast is too low; change the color, not the page.

## 5. Build it in Google Slides

With the user's go-ahead (the Drive folder and the deck name), build the specimen as in [google-slides.md](google-slides.md):

```sh
kumu new <Drive folder> 20261206_acme-theme specimen.json --theme-dir themes --copyright "…"
kumu thumbnails <deck> --size large --out google
```

Look at Google's images. Then give the user the theme file and its images, and either reference its path in deck.json (no extra theme flag) or pass `--theme-dir themes` to every command that looks it up by name.
