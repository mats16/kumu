# Sizes, numbers, kickers and alignment

What a visual choice on a page does and what it costs, for the choices lint cannot make for you. The values follow from [design-principles.md](design-principles.md), and an instruction from the user, the theme or the composer overrides them the same way. The rules lint counts are in [lint.md](lint.md); how to look at the rendered pages is in [visual-review.md](visual-review.md).

## Contents

- [Text sizes](#text-sizes)
- [Numbers](#numbers)
- [Kickers, takeaway bands and labels](#kickers-takeaway-bands-and-labels)
- [Alignment and boxes](#alignment-and-boxes)

## Text sizes

The frame of a body page has fixed sizes: title 24pt (shrunk toward 18pt when it is long), lead 12pt, kicker 11pt bold, source 11pt, footer 9pt, page badges 10pt. Body components start at the body size, 11pt: `text`, `table`, `list`, `gantt`, and `card` (its title is bold at the body size). A larger size reads as a step only when it is clearly larger than its neighbor. Steps relative to the body size:

| Step | Ratio | At 11pt | What it holds |
|---|---|---|---|
| Body | 1× | 11 | Body text, table cells, text in a dense figure, card titles on a dense page (they differ from the body by weight only; the default) |
| Supporting heading | about 1.25× | 14 | Card titles on a page with room for them (`titleFontSize`) |
| Short claim | about 1.8× | 20 | A short claim, the titles of a few large cards, the key label in a figure |
| Number | about 3× | 32 | A number (the `stat` default) |
| Focal point | 4–5× | 48 and up | The one number or word that is the whole page's point |

- Neighboring steps differ by 1.25× or more. 12pt beside 11pt, 22pt beside 20pt or 54pt beside 48pt reads as a mistake, not as a step: make them the same, or move one a full step.
- Two or three sizes on a page are usually enough. A reference table or a dense diagram can stay at the body size throughout.
- A page with few elements can raise its cards to a 14pt body and 20pt titles; a dense page stays near the body size. A larger size fits fewer characters on a line, about `width (in) × 72 ÷ size (pt)` full-width characters (20pt on a 4.7 in card fits about 17), so keep large text to a few words, and do not make it restate the title or the lead.
- Across pages, the same kind of element on the same kind of page takes the same size. Sizes drift when each page picks its own: in two test decks written page by page, stat numbers ranged from 48 to 96pt and card titles from 20 to 22pt. Choosing the deck's set before writing pages (for example 「主役の数字 48pt」「要素の少ないページのカードの見出し 20pt」「密度の高いページのカードの見出しは本文と同じ」) and giving the same set to every sub-agent that writes pages keeps them together. A page that uses a clearly larger size on purpose for its point is not drift.
- Text below 11pt gets `layout/min-size`, except inside a filled shape (Gantt bars, labels in a figure), where 9pt passes. Supporting text there is either the body size or 2pt smaller; 1pt smaller makes no visible step.
- Where sizes are written: `fontSize` on `text`, `tag`, `code`, `table`, `bars`, flow nodes and `stat` (the number; the unit is half of it); `fontSize` and `titleFontSize` on `card` (set them on every card in a row, which keeps the cards the same size); `{20:…}` markup for part of a text. The page `title`, `lead` and `kicker`, `list`, `gantt`, badges and the footer have fixed sizes.

## Numbers

- `stat` makes the number large and the unit half its size in one frame, so their baselines align, with `caption` (what it counts) right below. A number without its unit (「16」 instead of 「16 モデル」) leaves the reader guessing what it counts (`text/number-unit`).
- In a deck meant to be read, 32–40pt is enough for a large number. 48pt and up is for the page's single focal number.
- A column of numbers, each beside a description of a different line count, looks jagged: the vertical center of each description shifts row by row. For a breakdown (55 = 16 + 39), give each part its own `stat` or card, and state the total in the lead.

## Kickers, takeaway bands and labels

- A `kicker` is a line of decoration above the title. It carries information when it names the chapter in a deck with two or more chapters, or a role the layout cannot show (「Appendix」「参考」). A kicker that names a role the layout already shows (「数字で見る」 above `stat`s, 「比べる」 above a comparison table), or that rephrases the title in fewer words, adds a line and says nothing, and the same decoration on most pages reads as a template default. `structure/kicker-overuse` counts the kickers that are not chapter names.
- The [gallery](../examples/gallery/) pages carry a kicker that names the component they show (`card`, `stat`); it labels the specimen and is not part of the pattern to copy.
- `takeaway` states a conclusion in a dark band at the bottom. Below a title or lead that already states it, the band says the same thing twice (`structure/takeaway-repeat`); on most pages it stops standing out (`structure/takeaway-overuse`). It adds something when the page asks for a decision or a next step that the title does not say.
- A light band below the body (a `PANEL` `text` headed 「注意」「だから」) costs the same way: what the body or the speaker can say does not need a band (`structure/panel-band-overuse`).
- Labels that restate what the layout already shows double the text: 「ポイント」 or 「概要」 tags on a box, 「3 つの特長」 above three cards, a line under each card title that repeats it, a `subtitle` under a stat that rephrases its `caption`. The words the layout cannot carry stay: the title, a chart's data name and unit, the source line, release-stage badges, and what an arrow means written on it.

## Alignment and boxes

- Columns side by side line up when the top and bottom edges of their boxes match. A small heading in only one column pushes that column's boxes down; put it in every column or in none. Columns of the same form (a card over a code box in each of three columns) line up tier by tier in a `grid` (`columns` set to the number of columns, items in tier order), which makes each row the same height; `stack`s inside a `row` do not. A hand-written `h` next to a component that sizes itself rarely matches it exactly (`layout/column-misalign` reports a shift of 0.03–1.0 in).
- A box fits its content. A tall box with little text leaves its lower part empty (`layout/box-bottom-gap`). In a `row`, every box takes the height of the fullest one; that is not reported.
- A sparse page leaves space below the body (`layout/bottom-gap`). Stretching the boxes to fill it makes the boxes look empty instead; adding content, merging the page with a neighbor, or raising the text one step fills it with something.
- Alignment follows the role: descriptive text is left-aligned; short step names, diagram nodes and groups of numbers are centered. Peer boxes in one row share one alignment; one box aligned differently from its neighbors looks wrong.
- A small heading that moves to another topic below a figure reads as part of the figure unless space (0.3 in or more) separates them and the heading is at least 3pt larger than the bold labels inside the figure.
- A grid drawn with lines is hard to keep aligned and to edit; `table` (or `gantt` for periods) draws the grid itself (`layout/line-grid`).
