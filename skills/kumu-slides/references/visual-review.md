# Looking at the rendered WebP

`render` turns the HTML into SVG and draws it to WebP. lint reads line and position data, but whether a page reads well and gets its point across shows only in the images.

## Contents

- Render
- Order of review
- [Choosing an overview size](#choosing-an-overview-size)
- [Reading the page](#reading-the-page)
- Per-page checklist
- Whole-deck checklist
- lint layout diagnostics and fixes
- After fixing

## Render

```sh
kumu render slides.html --copyright "…" --out render                          # all pages, 800×450
kumu render slides.html --copyright "…" --pages 3,5 --size large --out render  # chosen pages at 1600×900
```

- Check overall layout and spacing at 800×450. Check line breaks, small text and table contents with `--size large`.
- File names such as `p-01.webp` are the position in the deck, not the section ID. Match them through the order of `section[data-slide]` elements in `slides.html`.

For a deck review, render without `--pages`. Build the page list from the successful result’s `rendered` and `unchanged` paths together, sorted by page number. Exclude `removed`. A directory listing may include deleted slides. Use this same list for the overview, individual checks, reviewer handoff and image hashes. A targeted `--pages` result covers only the requested pages. Refresh the full list after edits with an unrestricted render (`--changed` can reuse unchanged pages).

## Order of review

1. Set lint diagnostics aside for the first look. For a deck, [view the sequence in groups](#choosing-an-overview-size) and mark pages that stand out.
2. Open every page one at a time and go through the per-page checklist below, judging against [design-principles.md](design-principles.md). Write down what you find with the page number; do not fix it yet.
3. When you reach the end, go through the whole-deck checklist.
4. Merge your visual notes with `kumu lint` findings (confirming any `estimate: true` layout warnings against the images), fix everything in the HTML, then rerun lint and `render --pages` for the pages you changed.

## Choosing an overview size

Group current renders in page order on numbered contact sheets, or open consecutive thumbnails together. Keep page numbers visible. Choose a view for the question at hand. These are starting points, and one overview size usually suffices.

| What to check | Suggested view (columns × rows) | What to look for |
| --- | --- | --- |
| Visual consistency | 6 pages (2 × 3) | Compare title positions, margins, color roles and the most prominent element on each page. |
| Structure of a long deck | 12 pages (3 × 4) | Trace section changes and pacing. Look for missing or repeated pages and long runs of similar layouts. |
| Content and detail | One page at reading size | Open every page. Check wording, line breaks, chart proportions, units and exceptions. Enlarge dense areas. |

Use fewer columns if headings or alignment are hard to compare. View the last page of each group beside the first of the next. A shift in emphasis may be intentional. Check it against the message before making layouts uniform.

## Reading the page

- **First impression.** From the image alone, summarize the point in one sentence. Covering the title or substituting a neutral topic in a working copy reveals what the body emphasizes. What looks like a unit? Which difference stands out? Does the eye go to the highest value when the point is the largest change?
- **Compare the claim with the example.** Read the heading and lead as one claim. Cover them and describe what the body actually demonstrates. Do the roles, commands and conditions still support the claim? A valid diagram can illustrate the wrong proposal. Identify the visible cue, likely misreading and smallest correction.
- **Reconstruct the relationships.** With the image in view, name what each boundary means and trace a connection from end to end. Which words or marks establish who uses, operates or hosts something? Can you distinguish a request from an existing capability?
- **Look for a plausible wrong answer.** Did a crossing look like a junction, two neighboring problems like cause and effect, an unknown like “none,” or two aligned lists like matched pairs? What remains genuinely open? For a rule, try the boundary itself and a case just beyond it. For a comparison, check the labels, values and qualifications.
- **Test the composition.** Imagine changing one relationship while keeping every participant. Which part of the image would have to change? If the answer is only a word, would a different grouping make the difference easier to find? Conversely, does moving independent items change the apparent story? [Examples of this reasoning](design-principles.md#inventing-a-composition).
- **Across languages.** Ask the same question of each version. Check the actor, comparison period, units, uncertainty and exceptions. Read each title alone. Does “only” or 「だけ」 still restrict the same action as in the body? Could one version answer a question the other leaves open? Look for a missing negative, a split unit or an untranslated source label.

[Worked examples with answer keys](reading-examples.md) separate first impressions from answers to specific questions. A fresh reader seeing just one version can give an unaided summary before seeing the question. Asking directly first reveals what to look for. Record what the reader got right or missed separately from which design they liked. A model reading a render can flag ambiguity. Human comprehension or reading speed needs a test with people.

## Per-page checklist

- **Message**: on a result page the body supports the exact claim in the title. On a reference page the reader can find and apply the rule.
- **Title and lead**: each fits on one line.
- **Clipping and overflow**: no text sticks out of a box, card or the page. No text overlaps other text or shapes.
- **Line breaks**: no break in the middle of a word, between a number and its unit, inside an emphasized phrase, or before a particle (「機能に｜よって」). The last line is not just 1–2 characters (`layout/orphan-line` predicts this, and you still confirm line breaks in the image). Fixes: [Japanese text](design-principles.md#japanese-text).
- **Space**: whitespace separates groups and leaves the focal point easy to find. An empty band between a label and its figure may make them look unrelated.
- **Density.** At normal size, find an entry point and follow one real case to its answer. Try the exception or the route in the other direction. Is it easy to jump to a neighboring line or lose a qualification? What would a reader have to memorize if this page were split? See [Reading a dense page](design-principles.md#reading-a-dense-page).
- **Sizes**: the smallest label the answer depends on is legible at the intended size. Check hierarchy and consistency across similar pages against [visual design](visual-design.md#text-sizes).
- **Emphasis**: does the most prominent mark support the message? Can you still distinguish the alternatives by labels, position or shape without relying on hue? A page can work without an accent.
- **Diagrams.** Do boundaries, spacing and similar marks support the intended groups? Follow each important path through turns and crossings. Do the endpoints, verbs and arrowheads agree? Can someone distinguish a shared service from separate copies or a proposed link from a current one? Do step numbers imply a real order, and does a release-stage label sit beside its feature? See [What a diagram implies](design-principles.md#what-a-diagram-implies).
- **Images and icons**: no dashed gray squares (a wrong icon name or an unreadable image). Text on top of images is readable.
- **Numbers**: they have units, and the page has a source line at the bottom. Chart values match the numbers in the text.
- **Tables**: column widths fit the contents, and no cell has a single character wrapped to the next line.

## Whole-deck checklist

- Page 1 is the cover, and a long deck has a divider for each chapter.
- Reading only the titles in order, the story holds together.
- Titles with the same job read consistently. A lookup heading can differ from a finding.
- A change in form has a reason, such as switching from the trend to an exact lookup.
- In a comparison, can someone distinguish a real change from a box that merely moved? When the view changes scale, can they find the same part again? Do line styles, labels and colors retain their meaning?
- Does repetition help someone find the same role again, or give unrelated messages the appearance of being peers?
- Kickers and takeaway bands appear only on the pages that need them, not on every page.

## lint layout diagnostics and fixes

Diagnostics with `estimate: true` are predictions. Confirm in the image that the page is really broken before fixing.

| Diagnostic | Fix |
|---|---|
| `layout/two-lines` (title or lead on two lines) | Shorten the statement; move details to `lead` or the body |
| `layout/body-lines` (one shape estimated to contain over 8 lines of body text after wrapping) | Look for repeated explanations or a separate question that can stand alone. Keep the terms of a comparison visible together |
| `layout/text-overlap`, `layout/text-overflow` (text overflows) | Shorten the text, widen the container or increase its height. |
| `layout/min-size` (under 11pt) | Set `font-size` to at least 15px for 11pt text. |
| `layout/contrast` (text and background too close) | Choose contrasting CSS `color` and `background` values. |
| `layout/text-on-image` (text on an image is hard to read) | Move text off the image or put it on a solid background. |
| `layout/off-page` (outside the page) | Check `left`, `top`, `width` and `height` against the 1280 × 720 page. |
| `html/row-height`, `html/row-icon` | Check the one box that differs in a top-aligned row of three or more. Compare icon insets and whether text begins below or beside the icon. |
| `html/source-overlap` | Shorten or move the box above the source row, even if it clears the visible source text. |
| `html/arrow-mid`, `html/arrow-clearance` | Check straight connectors more than 2px off center and lines within 6px of boxes. Use [data-arrow](html-slides.md#diagram-boxes-and-arrows) for automatic routing. |
| `layout/arrow-mid`, `layout/axis-near` (arrows out of place) | Align the endpoints with their intended targets. |
| `layout/box-padding` (text too close to the edge of a filled box) | Increase `padding` or shorten the text |
| `layout/orphan-line` (1–2 characters alone on the last line) | Rephrase the sentence, insert `<br>` at a natural break or widen the column. |
| `layout/mid-gap` (large empty band in the middle of the body) | Group related blocks closer together or remove a redundant conclusion. |
| `layout/accent-overuse` (4+ accent-colored spots on one page) | Reserve the accent color for one or two focal points. |
| `layout/bottom-gap` (1.0 in or more empty below the body) | Check whether the main element is undersized or misplaced. Try larger type or a centered last row. Space around a clear focal point can be intentional |
| `layout/box-bottom-gap` (a filled box much taller than its content) | Reduce excessive `height` or `min-height`. |
| `layout/column-misalign` (box edges of neighboring columns slightly apart) | Align the tops and widths of corresponding blocks with shared classes. |
| `layout/line-grid` (a grid drawn with lines) | Use an HTML table for aligned rows and columns. |
| `layout/size-step` (sizes less than 1.25× apart) | Make them the same, move one a full step ([visual-design.md](visual-design.md#text-sizes)), or also change the weight or color. Across pages, give the same role one size |
| `layout/line-length`, `layout/large-text-wrap` (lines too long, large text wrapping) | Narrow the text block or split it into separate columns. Keep large text short. |
| `text/repeated-label`, `structure/kicker-repeat` (the same words repeated) | Say it once: move a repeated cell value into the column or row heading, and drop a kicker that repeats the title |
| `layout/monotone-pages` (3+ identical box layouts or 4+ identical body layouts in a row) | The check compares element kinds, positions and sizes. Keep the repeated layout if the pages invite comparison. Otherwise reconsider which relationships each body should show |

## After fixing

- Re-render every affected page with `render --pages` and inspect it. Refresh affected groups and compare their neighbors. After reordering, rebuild the overview in the new order. Rerun lint on the whole deck.
- If a problem remains even though the HTML follows the docs (a lint false positive, a broken automatic layout or color), see [reporting-issues.md](reporting-issues.md).
- When handing back to the user, briefly say which pages you checked, what you fixed, and which warns you left and why. You may also give them `view/index.html` from `kumu html slides.html --copyright "…" --out view` so they can page through it themselves.
