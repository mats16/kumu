# Sizes, numbers, kickers and alignment

What a visual choice on a page does and what it costs, for the choices lint cannot make for you. The values follow from [design-principles.md](design-principles.md), and an instruction from the user, the theme or the composer overrides them the same way. The rules lint counts are in [lint.md](lint.md); how to look at the rendered pages is in [visual-review.md](visual-review.md).

## Contents

- [Visual hierarchy](#visual-hierarchy)
- [Text sizes](#text-sizes)
- [Numbers](#numbers)
- [Kickers, takeaway bands and labels](#kickers-takeaway-bands-and-labels)
- [Alignment and boxes](#alignment-and-boxes)

## Visual hierarchy

Use the [gallery](../examples/gallery/deck.json) to compare different relationships in one theme.

- **One cover title.** The date, title and subtitle share a left edge and flow together. The organization and speaker sit near the bottom. Leave the upper corner open. A second large heading could be mistaken for the title.
- **Two dates of equal importance.** For a schedule, matching panels give each date the same weight. Matching left insets and heading margins put the route names on the same line across panels. If one heading wraps, the panels can still align while the names drift apart.
- **A visible hierarchy without decoration.** Imagine removing the fills, borders and icons from the rendered page. Which words still belong together? A small gap within a group and a larger gap between groups can replace a box. Keep a boundary that resolves ambiguity, such as which route belongs to which date.
- **Color with a purpose.** The title and speaker use the normal foreground. The smaller date and subtitle use the accent. The title remains dominant through size and weight. Check contrast on the actual background.

These are visual judgments. A clean lint result cannot tell whether two items deserve equal weight.

## Text sizes

The frame of a body page has fixed sizes: title 24pt (shrunk toward 18pt when it is long), lead 12pt, kicker 11pt bold, source 11pt, footer 9pt, page badges 10pt. Body components start at the body size, 11pt: `text`, `table`, `list`, `gantt`, and `card` (its title is bold at the body size). A larger size reads as a step only when it is clearly larger than its neighbor. Steps relative to the body size:

| Step | Ratio | At 11pt | What it holds |
|---|---|---|---|
| Body | 1× | 11 | Body text, table cells, text in a dense figure, card titles on a dense page (they differ from the body by weight only; the default) |
| Supporting heading | about 1.25× | 14 | Card titles on a page with room for them (`titleFontSize`) |
| Short claim | about 1.8× | 20 | A short claim, the titles of a few large cards, the key label in a figure |
| Number | about 3× | 32 | A number (the `stat` default) |
| Focal point | 4–5× | 48 and up | The one number or word that is the whole page's point |

- For explicit sizes of the same weight and color, `layout/size-step` flags neighboring sizes less than 1.25× apart when both exceed 12pt. This is a lint convention. Whether a heading stands out also depends on spacing, typeface and viewing distance.
- Two or three sizes on a page are usually enough. A reference table or a dense diagram can stay at the body size throughout.
- A page with few elements can raise its cards to a 14pt body and 20pt titles; a dense page stays near the body size. A larger size fits fewer characters on a line, about `width (in) × 72 ÷ size (pt)` full-width characters (20pt on a 4.7 in card fits about 17), so keep large text to a few words, and do not make it restate the title or the lead.
- **Cards joined by arrows.** Keep the 0.6 in gap and choose sizes for the row as a whole. For example, try `"titleFontSize": 14, "fontSize": 12`. If headings wrap awkwardly, reduce `titleFontSize` across peer cards. If the body is crowded, try `fontSize: 11`. Keep card copy at 11pt or larger. Check the rendered row at presentation size. A natural two-line heading is fine. If one card still needs room, widen it with `itemRatios` or edit the text.
- Consistent sizes for the same role across similar pages make a deliberate change stand out. A small drift from 20pt to 22pt looks accidental. A much larger number on a page about that single number can be the point.
- Text below 11pt gets `layout/min-size`, except inside a filled shape (Gantt bars, labels in a figure), where 9pt passes. A label that passes can still be hard to read from the back of a room.
- `fontSize` works on `text`, `tag`, `code`, `table`, flow nodes and `stat` (the unit is half the number size). A `card` takes `fontSize` and `titleFontSize`. A span of text can use `{20:…}` markup. The page `title`, `lead` and `kicker`, `list`, `gantt`, `bars`, badges and footer have fixed sizes.
- **Bar labels stay at 11pt.** `bars` rejects `fontSize`. Increasing `h` gives vertical bars more height at the same horizontal spacing. For horizontal bars it gives each row more room. For projected comparisons that depend on the exact numbers, a `table` with larger type, a clear heading for each period and a bold difference can be easier to read. [Compare both renders](reading-examples.md#booking-completion).

## Numbers

- `stat` makes the number large and the unit half its size in one frame, so their baselines align, with `caption` (what it counts) right below. A number without its unit (「16」 instead of 「16 モデル」) leaves the reader guessing what it counts (`text/number-unit`).
- In a deck meant to be read, 32–40pt is enough for a large number. 48pt and up is for the page's single focal number.
- A column of numbers, each beside a description of a different line count, looks jagged: the vertical center of each description shifts row by row. For a breakdown (55 = 16 + 39), give each part its own `stat` or card, and state the total in the lead.
- **Level, difference and relative change answer different questions.** A move from 60% to 75% is a gain of 15 percentage points (「15 ポイント」). Relative to 60%, the increase is 25%. “Up 15%” changes the claim. A percentage needs a clear base, such as people who started a booking. If the populations differ, the labels should make the difference visible.
- A label such as “May forecast” or 「5 月予測」 beside the values makes their status clear even without color. A gain calculated from a forecast is also projected. On a bar, `tentative` draws a dashed outline and cannot share an item with `highlight`. Sorting by projected gain or naming it in a table header keeps the distinction visible.

When branches partition a total, give each branch a count and a share of the same denominator. Reconcile rounding. If groups overlap or a funnel measures conversion from the previous stage, label that base explicitly.

## Kickers, takeaway bands and labels

- A `kicker` is a line of decoration above the title. It carries information when it names the chapter in a deck with two or more chapters, or a role the layout cannot show (「Appendix」「参考」). A kicker that names a role the layout already shows (「数字で見る」 above `stat`s, 「比べる」 above a comparison table), or that rephrases the title in fewer words, adds a line and says nothing, and the same decoration on most pages reads as a template default. `structure/kicker-overuse` counts the kickers that are not chapter names.
- `takeaway` states a conclusion in a dark band at the bottom. Below a title or lead that already states it, the band says the same thing twice (`structure/takeaway-repeat`); on most pages it stops standing out (`structure/takeaway-overuse`). It adds something when the page asks for a decision or a next step that the title does not say.
- A light band below the body (a `PANEL` `text` headed 「注意」「だから」) costs the same way: what the body or the speaker can say does not need a band (`structure/panel-band-overuse`).
- Labels that restate what the layout already shows double the text: 「ポイント」 or 「概要」 tags on a box, 「3 つの特長」 above three cards, a line under each card title that repeats it, a `subtitle` under a stat that rephrases its `caption`. The words the layout cannot carry stay: the title, a chart's data name and unit, the source line, release-stage badges, and what an arrow means written on it.

## Alignment and boxes

Alignment can suggest that two things correspond. A heading as wide as two columns can bind them together. Two separate headings keep each column independent. If the gap between groups is barely wider than the gap within one, the heading may appear to cover the next column as well. In the [repair intake example](reading-examples.md#repair-intake) the edges of the shared statements align with different pairs of teams. The words name each pair so the scope survives even when the edges are hard to see.

- Matching top and bottom edges make peer columns easy to compare. A heading in just one column can shift every comparison below it. Columns of the same form (a card over a code box in each of three columns) line up tier by tier in a `grid` (`columns` set to the number of columns, items in tier order), which makes each row the same height; `stack`s inside a `row` do not. A hand-written `h` next to a component that sizes itself rarely matches it exactly (`layout/column-misalign` reports a shift of 0.03–1.0 in).
- Leave enough room to see both the shaft and the head of each arrow. For a [row](components.md#row) with `arrows: true`, keep the default gap (0.6 in). For crowded cards, [adjust the text sizes](#text-sizes) before narrowing the gap.
- A box fits its content. A tall box with little text leaves its lower part empty (`layout/box-bottom-gap`). In a `row`, every box takes the height of the fullest one; that is not reported.
- `layout/bottom-gap` can mean a page lost its focal point or simply that the point has room. Centering a final `row` with `valign: "middle"` keeps related elements together. Making an empty box taller or adding a second message to fill the space weakens the grouping.
- A common left edge gives the eye a place to return to on each line of a paragraph. Centering a short label over a node can make the attachment clearer. A change in alignment among peers can suggest a change of role.
- A small heading that moves to another topic below a figure reads as part of the figure unless space (0.3 in or more) separates them and the heading is at least 3pt larger than the bold labels inside the figure.
- A grid drawn with lines is hard to keep aligned and to edit; `table` (or `gantt` for periods) draws the grid itself (`layout/line-grid`).
