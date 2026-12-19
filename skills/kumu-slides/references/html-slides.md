# HTML slides

HTML and CSS are the source. No Chrome or CDP is required. The first use of a font can download it into the local cache. The viewer displays isolated HTML with resolved styles. WebP previews and editable Google Slides use the same layout and line breaks. Fonts and antialiasing can still differ.

Kumu applies [base.css](../examples/html/base.css) automatically, including the navy palette, typography, layout and footer. Use it as a reference. Save this as `slides.html` in UTF-8.

```html
<!doctype html>
<html lang="en">
<head>
  <title>June service expansion</title>
</head>
<body>
  <section data-slide id="opening" class="dark cover">
    <header>
      <p class="context">Operations briefing · June 1</p>
      <h1>June service expansion</h1>
      <p class="lead">Daily routes will serve six regions, up from four</p>
    </header>
    <p class="meta">Transit Planning · Alex Morgan</p>
  </section>
  <section data-slide id="coverage">
    <h1>Two more regions gain daily service in June</h1>
    <p class="lead">Coverage rises from four regions to six.</p>
    <article class="card"><h2>June 3</h2><p>North loop</p></article>
    <article class="card right"><h2>June 17</h2><p>South loop</p></article>
    <p class="row">All six regions will have daily service by June 17.</p>
    <p class="src"><a href="#opening">June service expansion</a></p>
    <aside data-notes>Explain the definition of a region.</aside>
  </section>
</body>
</html>
```

```sh
kumu pages slides.html --brief
kumu lint slides.html --brief
kumu render slides.html --out render/coverage --size medium --changed
kumu live slides.html
kumu html slides.html --out view/coverage
```

Live displays the HTML and reloads saved edits. Click a block, image or table cell to open chat with its source location. The buttons before the selection switch to a containing element, such as an entire card. A link navigates instead. Clear the selection to address the slide. With `--feedback`, HTML has no chat or feedback queue. Google Slides publishing remains available. The `html` command writes a standalone viewer. Keep its directory separate from the source.

## CSS themes

Use the same theme for the pilot and every chapter. The [working example](../examples/html/slides.html) links `blue.css` directly and uses [visual hierarchy](visual-design.md#visual-hierarchy) to separate the title, context and speaker from the route schedule. Copy [blue.css](../examples/html/blue.css) or [white.css](../examples/html/white.css) beside the HTML and link it in the head, or write only the differences in your own file. For example, link `<link rel="stylesheet" href="red.css">` and put this in `red.css`:

```css
:root {
  --accent: #DC2626;
  --heading: #991B1B;
  --title-font-size: 36px;
  --body-font-size: 22px;
  --content-left: 48px;
  --body-top: 190px;
}
.card { padding: 36px; }
```

Kumu loads the base and optional built-in palette first. Local rules override them even with simpler selectors. Within linked sheets and style blocks, selector specificity wins, then document order. Inline styles take precedence. Use `--content-left` and `--content-width` for the main content area. Titles, covers, dividers and the right card have their own positions. Check wrapping and clearance after changing sizes.

| Purpose | Markup |
|---|---|
| Page frame | `section[data-slide]` with an optional `dark` class. Add `cover` or `divider` for a title page or section break. |
| Common positions | Direct children `h1`, `.lead`, `.src` for heading, lead and source. On a divider, put just the number (e.g. `01`) in `.chapter`, followed by a one-line `h1` and an optional `.lead`. |
| Cover | Group optional `.context` (date or audience), one `h1` and optional `.lead` inside `header` so the subtitle follows wrapped titles. Use a separate `.meta` for the organization and speaker. Omit unknown details. |
| Main content | Choose a full-width `.body` (e.g. `<table class="body">`, `<pre class="body">`), a `.result` with an `h2` and context, or paired `.card` and `.card.right` blocks. |
| Closing line | `.row` for an optional takeaway below short content. Check clearance after wrapping. |

Use standard text for the title and speaker. Reserve the cover accent for context and subtitle. Keep shared themes free of logos. Use `.result` only for a body page with a prominent finding.

The slide uses fixed coordinates. The body options share space. Choose one, or set page-specific positions for a custom figure. Keep repeated rules and brand overrides in the same theme file. For instance, append `:root { --accent: #006657; --corner-radius: 12px }`. For a single exception use a page ID such as `#coverage .lead`. Avoid rebuilding shared styles per assignment.

Live watches local UTF-8 stylesheets under the HTML directory. External URLs, CSS resource URLs, imports and web font declarations are unsupported. On `html` and `body`, use only `lang`, `id`, `class` and `style`. Set theme properties on `:root` so every page shares one Google Slides master.

- Use `--background`, `--inverse`, `--panel`, `--inverse-accent`, `--inverse-block`, `--accent-2`, `--accent-text`, `--stage-preview`, `--muted`, `--stage-oss` and `--accent` for master colors. The last maps to the Slides hyperlink slot. A literal with the same value stays fixed. Use opaque sRGB colors.
- `--text`, `--rule`, `--accent-soft`, `--on-stage`, `--decoration`, `--heading`, `--card`, `--on-accent` and `--on-inverse-muted` set additional colors. The footer and page number are generated by kumu. A dark page uses the inverse footer treatment.
- `--font-body` and `--font-mono` each take a single supported family. Use the body family for editable paragraphs and the mono family for code. `--corner-radius` takes a length. Other custom properties can define your own layout, spacing and component styles.

## Diagram boxes and arrows

Put editable text inside the filled or bordered HTML block it belongs to. Google Slides groups the box and its contents, except when the block contains a native table. Separate, absolutely positioned siblings stay separate. Keep the bottom of each box above the top of the direct child `.src` (651px by default). CSS positions the source independently.

```html
<div id="draft" style="position:absolute;left:60px;top:200px;width:300px;height:100px;padding:24px;align-content:center;line-height:1.2;background:var(--panel)">Draft</div>
<div id="review" style="position:absolute;left:480px;top:200px;width:300px;height:100px;padding:24px;align-content:center;line-height:1.2;background:var(--panel)">Review</div>
<div data-arrow="draft review" style="color:var(--accent)"></div>
```

Use `align-content: center` on a label with direct text and optional inline formatting. It centers the lines vertically inside the padding when `height` or `min-height` leaves room. For a single line, `line-height: 1.2` reduces extra space below the letters. Use `text-align: center` independently for horizontal alignment. Omit `align-content` or use `start` for top alignment. Keep containers with multiple paragraphs in normal vertical flow.

Use an empty direct child `div` with two box IDs in travel order. Kumu recomputes the path when compiling the HTML. It prefers the centers of facing edges, leaves an 8px end gap and can bend around other boxes. Leave room for the turns. The arrow exports as one PNG. Moving a box in Google Slides will not move its arrow. Check labels and other arrows visually.

For intentional offsets, use SVG. Kumu leaves SVG coordinates intact. Lint checks horizontal and vertical segments in simple SVG lines, polylines and open absolute M/L/H/V subpaths. It assumes the default `preserveAspectRatio="xMidYMid meet"` (implicit or explicit). Check nested SVGs, other aspect ratios, transforms, curves, closed paths and arrowheads visually. Decorative lines can trigger warnings.

## Generated footer

kumu supplies the copyright text and numbers pages from page 2. Keep both out of the slide markup. Set their appearance once in the theme CSS on `:root`.

Each prefix (`--copyright-` and `--page-number-`) accepts `left`, `top`, `width`, `height` and `font-size` in px, plus `color` and `dark-color` for light and dark backgrounds. Coordinates locate the text box on the 1280 × 720 page. Copyright aligns left and numbers align right. Height defaults to 1.2 times the font size when sizing or positioning the box. Leave space for the copyright box's internal padding (about 10 px on each side).

```css
:root {
  --copyright-top: 680px;
  --copyright-font-size: 14px;
  --page-number-left: 1100px;
  --page-number-width: 120px;
  --page-number-color: var(--heading);
  --page-number-dark-color: var(--on-inverse-muted);
}
```

The presets share the copyright's top, font size and colors with the number until overridden. The base positions both at 688px from the top even if an older stylesheet omits footer variables. Check footer clearance before syncing existing decks.

## What survives conversion

- Each top-level `section[data-slide]` needs a unique, stable ID using letters, numbers, underscores, dots or hyphens. Use unique IDs on persistent elements too. Put notes in a direct child `aside[data-notes]`. Use the shared layout and scope exceptions by page ID. Each page is measured separately.
- The page is 1280 × 720 px. A 24 px label becomes 18 pt. Keep the page background solid. Put a border on a child. Leave space for the generated footer.
- The base positions the common blocks listed above. For other direct children, set `position: absolute`, `left`, `top`, `width` and either `height` or `min-height`. Sizes include padding and borders. Missing coordinates or sizes produce a layout warning. Use pixels, or a percentage for width. A fixed height must contain the content. Inside each part, use ordinary vertical blocks with pixel padding and margins. Only [icon cards](#icon-cards) support `display:flex`. Grid, nested absolute positioning and transforms are unsupported.
- Use flat CSS rules with class, ID, tag, child or descendant selectors, `:root` and `[data-slide]`. Inline declarations override those rules. Use simple `var(--name)` references without fallback arguments. Avoid at-rules, nesting and `!important`. The supported CSS subset is smaller than browser CSS.
- Use spaces for indentation in `pre` and `white-space: pre-wrap`. Tabs in preserved text are rejected.
- Headings, paragraphs, unordered lists, bold, italic, underline, strikethrough, code and links stay editable. Use inline content inside `li`. The item width includes the marker and its left margin. Text starts 48px from the content edge, or 1.5 times the largest font size in the item if larger. Wrapped lines align with the text. Set line spacing with `ul { line-height: 1.5 }` (125% in Slides) or a fixed height such as `36px`. Set the extra gap between items separately with `li { margin-bottom: 12px }` (9 pt in Slides). A plain `ul` exports as one Google Slides text box with a bullet per item. Items with separate backgrounds, borders or different text widths stay in separate boxes. Set explicit sizes for headings. Set line height on the paragraph or cell. Inline formatting takes individual font properties such as `font-size` and `font-weight`. A unitless line height scales with the font. With a fixed pixel line height, split lines of different maximum font sizes into separate paragraphs. Use `br` for a hard break and `aside data-notes` for notes. The layout engine uses font metrics and BudouX for Japanese. Wrap bare text in a paragraph when mixing it with blocks. Links can point to a slide ID, HTTPS, HTTP or mailto.
- Use rectangular tables with equal columns and unmerged cells. Row groups, rows and cells accept solid fills. Extra table height is shared equally between rows. Cells use fixed insets and do not accept custom padding or borders. Other blocks accept solid fills, uniform solid borders and a single corner radius. Put local PNG or JPEG files below the HTML directory. Give images and SVG explicit dimensions. Simple SVG geometry and two-color linear gradients at multiples of 90 degrees export as PNG. Keep text outside SVG so it stays editable. Scripts, event handlers, remote images and arbitrary subtree rasterization are unsupported.

## Icons

Use an [Iconify](https://icon-sets.iconify.design/) name in `data-icon` on a block image. Omit `src`. Set width and height as for other images. Omit `color` on single-color icons by default. They inherit the standard text color of the card or slide, including on dark pages. Set an explicit icon color only for a meaningful distinction such as the active step. Use `alt=""` for decoration. Without `alt`, the icon name becomes the alternative text.

```html
<img data-icon="tabler:database" alt="Database"
     style="position:absolute;left:64px;top:180px;width:48px;height:48px">
```

Live loads SVG from Iconify in the browser. WebP and standalone HTML use cached PNGs from wsrv.nl and need network access on a cache miss. If an icon cannot be fetched, WebP rendering warns on stderr and draws a placeholder. Standalone HTML export stops on a missing icon and embeds all icons for offline viewing. Google Slides imports each icon as an image.

### Icon cards

Use `display:flex` on a card with exactly two children, an `img` with `data-icon` followed by a text block. Set the horizontal `gap` in pixels (default 0). The text wraps in the remaining width. Put padding on the card. Set the default alignment on the card and override only the icon when needed. A filled or bordered card exports as one group.

```html
<div class="card" style="display:flex;gap:16px;align-items:center;line-height:1.2">
  <img data-icon="tabler:database" alt="" width="40" height="40">
  <p>Central storage</p>
</div>
<div class="card right" style="display:flex;gap:16px;align-items:center">
  <img data-icon="tabler:database" alt="" width="40" height="40" style="align-self:flex-start">
  <div>
    <h2>Central storage</h2>
    <p>All teams query the same records.</p>
  </div>
</div>
```

- Keep `align-items:center` (default) for balanced space above and below the text, even for several lines. Use `align-items:flex-start` to align the tops of neighboring cards with different amounts of text.
- On `img[data-icon]`, `align-self:flex-start` aligns the icon center with the first line of the text or heading. Use it to mark the start of a longer label while keeping the text centered. Leave enough padding-free space for a large icon. Its top stops at the inner edge of the card.
- `align-self:center` centers the icon against the whole text block. Omit `align-self` to follow the card setting. Only the icon accepts this override. Neither setting switches with line count.
- Use one `p` or a `div` containing headings and paragraphs. Leave text height automatic. Keep margins and vertical padding off the two direct children. Use margins between paragraphs inside the text block.

## Google Slides

A standalone HTML file is enough for local checks, Live and publishing. The optional head below sets the deck name, Drive description and theme. Omit the description to preserve an existing one. The optional `kumu-theme` selects a built-in palette. Use a stylesheet link for CSS.

```html
<head>
  <title>Coverage</title>
  <meta name="description" content="Regional coverage in June">
  <meta name="kumu-theme" content="navy">
</head>
```

Check `kumu requests slides.html` locally. For authorized publication, `kumu new <Drive-folder> <YYYYMMDD_name> slides.html` adds `<meta name="kumu-google-file-id" content="ID">` in the head. Use only a file ID, never a URL. Copying a linked HTML file also copies its destination. Remove the tag before creating an independent presentation. Check `kumu plan slides.html` before `kumu apply slides.html`. See [Google Slides](google-slides.md) for permissions and comment protection. Browser upgrades can change page hashes and replacement can detach comments.

Use one HTML file per deck.

[Local search](../../kumu-core/references/search.md) indexes slide titles and body text. Scene lint checks geometry, contrast and text. The browser compiler, composers, variants and lint suppressions are unavailable for HTML.

## Link a research ledger

Use `<meta name="kumu-refs" content="refs.json">` in the head to link one [ledger](../../kumu-core/references/ledger.md) inside the HTML directory. Set `data-facts="F1 F2"` on a slide section to bind distinct space-separated fact IDs. Omit the attribute on pages without claims. These bindings do not draw citations. Write the visible sources and links separately. `kumu lint slides.html` checks the linked claims. `kumu refs-dump slides.html` prints page text, notes and evidence for comparison.
