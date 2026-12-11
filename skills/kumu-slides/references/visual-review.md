# Looking at the rendered WebP

`render` turns the JSON into SVG and draws it to WebP. lint reads line and position data, but whether a page reads well and gets its point across shows only in the images.

## Contents

- Render
- Order of review
- Per-page checklist
- Whole-deck checklist
- lint layout diagnostics and fixes
- After fixing

## Render

```sh
kumu render deck.json --copyright "…" --out render                          # all pages, 800×450
kumu render deck.json --copyright "…" --pages 3,5 --size large --out render  # chosen pages at 1600×900
```

- Check overall layout and spacing at 800×450. Check line breaks, small text and table contents with `--size large`.
- File names such as `p-01.webp` are the position in the deck, not the page file name. Match them through the order of `pages` in `deck.json`.

## Order of review

1. Look at the rendered images before reading `kumu lint` output. Reading lint diagnostics first anchors attention on mechanical findings and makes it easy to miss higher-level design issues (unclear message, weak visual hierarchy, awkward pacing, or monotonous rhythm) that only show up in the images.
2. Open every page one at a time and go through the per-page checklist below, judging against [design-principles.md](design-principles.md). Write down what you find with the page number; do not fix it yet.
3. When you reach the end, go through the whole-deck checklist.
4. Merge your visual notes with `kumu lint` findings (confirming any `estimate: true` layout warnings against the images), fix everything in the JSON, then rerun lint and `render --pages` for the pages you changed.

## Per-page checklist

- **Gets the point across**: reading only the title tells you what the page says. The body backs it up.
- **Title and lead**: each fits on one line.
- **Clipping and overflow**: no text sticks out of a box, card or the page. No text overlaps other text or shapes.
- **Line breaks**: no break in the middle of a word, between a number and its unit, inside an emphasized phrase, or before a particle (「機能に｜よって」). The last line is not just 1–2 characters (`layout/orphan-line` predicts this, and you still confirm line breaks in the image). Fixes: [Japanese text](design-principles.md#japanese-text).
- **Space**: no large empty area, such as an empty lower half or everything pushed to one side. If a page is sparse, add content or merge it with a neighboring page rather than enlarging components.
- **Crowding**: not so many components that the text looks small. If there are too many, split the page.
- **Sizes**: larger text is clearly larger than its neighbors (about 1.25× or more), and the same kind of element has the same size as on similar pages. The steps are in [visual-design.md](visual-design.md#text-sizes).
- **Emphasis**: the accent color (`<mark>emphasis</mark>`, `highlight`, red numbers) appears in 1–2 places per page. Too many and nothing stands out.
- **Diagrams**: arrows point the right way and connect to the boxes they should. Step numbers follow the order. Lines of different kinds (for example copying data and querying it) look different and the page says which is which; the main flow runs one way; boxes say concrete names; a release-stage label sits beside its feature ([Diagrams, charts and labels](design-principles.md#diagrams-charts-and-labels)).
- **Images and icons**: no dashed gray squares (a wrong icon name or an unreadable image). Text on top of images is readable.
- **Numbers**: they have units, and the page has a source line at the bottom. Chart values match the numbers in the text.
- **Tables**: column widths fit the contents, and no cell has a single character wrapped to the next line.

## Whole-deck checklist

- Page 1 is the cover, and a long deck has a divider for each chapter.
- Reading only the titles in order, the story holds together.
- Titles are consistent in ending and length (not a jumble of full statements and noun phrases).
- The same kind of content uses the same component (not cards on one page and bullets on another).
- Pages that compare the same two things keep them on the same sides, and a before-and-after pair keeps one skeleton, so only what changed moves.
- Not too many similar pages in a row.
- Kickers and takeaway bands appear only on the pages that need them, not on every page.

## lint layout diagnostics and fixes

Diagnostics with `estimate: true` are predictions. Confirm in the image that the page is really broken before fixing.

| Diagnostic | Fix |
|---|---|
| `layout/two-lines` (title or lead on two lines) | Shorten the statement; move details to `lead` or the body |
| `layout/body-lines` (body over 8 lines) | Cut text or split the page |
| `layout/text-overlap`, `layout/text-overflow` (text overflows) | Cut text. Widen the text-heavy component with the `row`'s `itemRatios`. Do not cram it in by lowering `fontSize` |
| `layout/min-size` (under 11pt) | Set `fontSize` to 11 or more. If it no longer fits, cut text |
| `layout/contrast` (text and background too close) | Remove the text color and let the `backgroundColor` decide it. Use a different role for the background, such as `PANEL` or `INVERSE` |
| `layout/text-on-image` (text on an image is hard to read) | Make the `overlay` of `background` stronger, or move the text off the image |
| `layout/off-page` (outside the page) | Check `x`, `y`, `w`, `h` in the `frame` |
| `layout/arrow-mid`, `layout/axis-near` (arrows out of place) | Connect both ends of the arrow by `id`, and lay boxes out with `arrows: true` on a `row` |
| `layout/box-padding` (text too close to the edge of a filled box) | Increase `padding` or shorten the text |
| `layout/orphan-line` (1–2 characters alone on the last line) | Rephrase the sentence, add `<br>` at a natural break, or widen the table column with `columnRatios` |
| `layout/mid-gap` (large empty band in the middle of the body) | Add missing content, set `valign: "middle"` on the last `row`, or drop `takeaway` if it leaves the middle hollow |
| `layout/accent-overuse` (4+ accent-colored spots on one page) | Keep accent color and `<mark>` on the 1–2 focal points and return the rest to default colors |
| `layout/bottom-gap` (1.0 in or more empty below the body) | Add content, merge the page with a neighbor, or raise the text one step ([visual-design.md](visual-design.md#text-sizes)). Do not stretch boxes to fill the space |
| `layout/box-bottom-gap` (a filled box much taller than its content) | Remove or lower the `h` or `rowHeight` that made it tall. Space below the body after shrinking is fine |
| `layout/column-misalign` (box edges of neighboring columns slightly apart) | Put a small heading in every column or none; for columns of the same form, use a `grid` in tier order instead of `stack`s in a `row`; remove hand-written `h` |
| `layout/line-grid` (a grid drawn with lines) | Use a `table`, or a `gantt` for periods |
| `layout/size-step` (sizes less than 1.25× apart) | Make them the same, move one a full step ([visual-design.md](visual-design.md#text-sizes)), or also change the weight or color. Across pages, give the same role one size |
| `layout/line-length`, `layout/large-text-wrap` (lines too long, large text wrapping) | Split the text into columns with a `row` or narrow `w`; keep large text to a few words and put the explanation below it at the body size |
| `text/repeated-label`, `structure/kicker-repeat` (the same words repeated) | Say it once: move a repeated cell value into the column or row heading, and drop a kicker that repeats the title |
| `layout/monotone-pages` (3+ identical box layouts or 4+ identical body layouts in a row) | Break up the sequence by matching each page's content to a different component (`table`, `stat`, `bars`, `list`, diagram, or plain `text`); the check compares element kinds, positions, and sizes |

## After fixing

- Re-render only the pages you fixed with `render --pages` and look at them. Rerun lint on the whole deck.
- If a problem remains even though the JSON follows the docs (a lint false positive, a broken automatic layout or color), see [reporting-issues.md](reporting-issues.md).
- When handing back to the user, briefly say which pages you checked, what you fixed, and which warns you left and why. You may also give them `view/index.html` from `kumu html deck.json --copyright "…" --out view` so they can page through it themselves.
