# Design principles for slides

Principles for how a page looks, for the choices that no key, theme or lint rule settles. They explain why, so that you can decide cases they do not name; a practice applied to every page without a reason becomes the kind of default they warn against. The values that follow from them (size steps, numbers, kickers, alignment) are in [visual-design.md](visual-design.md); how to look at the rendered pages is in [visual-review.md](visual-review.md).

## Contents

- [What overrides these principles](#what-overrides-these-principles)
- [Who reads the deck](#who-reads-the-deck)
- [The principles](#the-principles)
- [Diagrams, charts and labels](#diagrams-charts-and-labels)
- [Japanese text](#japanese-text)
- [Habits that read as machine-made](#habits-that-read-as-machine-made)
- [Sources](#sources)

## What overrides these principles

These are defaults, not requirements. A specific instruction wins over them:

1. The user's instruction for this deck or page (「数字は 72pt で」「全ページにキッカーを付けて」).
2. The decisions of the workspace and the brand: the theme (colors, font, cover and divider), the composer (shapes, kicker tabs, quieted warnings), and a set of sizes or a form agreed for this deck.
3. These principles and the values in [visual-design.md](visual-design.md).

When an instruction makes a page break a principle, follow the instruction. If lint warns about it, keep the warn with a `suppress` entry whose `reason` names the instruction (「ユーザーの指定で全ページにキッカーを置く」), so that the next reader sees it was chosen ([reasoned suppression](lint.md#reasoned-suppression-suppress)). Lint errors are format requirements, not taste, and stay errors. Redirecting a clear instruction toward these principles is a failure, not a fix.

## Who reads the deck

How the deck is met sets how far each principle goes.

- **Presented** (a talk, a meeting where someone speaks over the page): the page supports the speaker. One point per page, few words, larger sizes; what the speaker says needs no band or caption.
- **Read** (sent ahead, read alone, kept as a reference): the page explains itself. Denser pages, complete sentences in the body, a table or a detailed diagram where it helps; sizes stay near the body size.

Ask or infer which one the deck is before choosing density; a deck can be both, with the dense material in an Appendix.

## The principles

1. **Start from the page's one sentence, and choose the form a first-time reader gets fastest.** Write what the page says in one sentence, then think of more than one way to show it: plain `text`, `card`s in a `row`, one `stat`, `bars`, a `table`, a `flow`, a `gantt`, an image, a diagram in a `frame`. Keep the one the reader understands fastest, not the first that came to mind or the easiest to build. `kumu variants` renders alternatives side by side. Every principle below serves this one.

2. **The point survives a glance.** A reader gives a page about three seconds. Squint at the rendered page: with the details blurred, the main element, the secondary one and the groups should still show, in that order. What does not help the point in those three seconds is noise. This shows only in the images (`kumu render`), not in lint.

3. **Emphasis is relative, so give it to one place.** Something stands out only by differing from what is around it, and every added emphasis weakens the others. Decide what the reader sees first; quiet what competes with it before making it louder. A page may need no emphasis at all, and most cards keep the default surface. Lint counts accent color and `<mark>` (`layout/accent-overuse`) and decoration repeated on most pages (`structure/kicker-overuse`, `structure/takeaway-overuse`).

4. **Make things the same, or clearly different.** Things with the same role look the same; things with different roles differ clearly. A slight difference reads as a mistake: neighboring sizes differ by about 1.25× or more, or they also differ in weight or color (a card title at the body size, set bold). The same holds across pages: the same kind of element drifting between 20 and 22pt reads as a mistake, while a clearly larger size that one page uses for its point is a choice. Lint compares sizes of the same weight and color on a page and across pages (`layout/size-step`).

5. **Use the smallest difference that still works.** Rules, borders, fills and arrows support the content; make each as quiet as it can be while still clear. Color either the fill or the border of a box, not both. Do not let color carry a meaning alone; pair it with bold, an enclosure, a label or a position, so that it survives grayscale. A page rarely needs more than four colors: ground, text, the theme's main color and one emphasis.

6. **Group by space before lines.** Proximity, alignment and repetition show what belongs together; the gap between groups is wider than the gap inside one. Add a box or a rule only where space cannot show the group, and do not put cards inside cards (an enclosure that marks a boundary, such as a network around its services, is a different thing). Columns line up at their top and bottom edges (`layout/column-misalign`); a grid of lines is a `table` (`layout/line-grid`). Color groups too: things that share a fill read as one set, whether or not that was meant.

7. **Every element earns its place.** An element that would look the same on any subject is a default, and defaults are what make a deck look machine-made: a kicker above every title, a takeaway band that repeats the title, a light band of 「ポイント」 under every body, an icon on every noun, a number badge where the order means nothing, a label that restates what the layout already shows. Before adding one, ask whether a reader would misread the page without it. Lint finds some of these (`structure/kicker-overuse`, `structure/kicker-repeat`, `structure/takeaway-repeat`, `structure/panel-band-overuse`, `text/repeated-label`); the rest show in the images.

8. **Form per page, frame across pages.** Choose the body's form from what each page says. Keep the frame the same across pages: the positions of title, lead and source, the deck's set of sizes, the colors, how each component looks. The theme and the composer own the frame, so pages do not restate it. Repetition helps recognition where pages say the same kind of thing (one page per product); elsewhere the same composition on every page says "these are peers" whatever they say (`layout/monotone-pages`).

9. **Leave space on purpose.** Whitespace is the room left around the focal point, not the area left over. A page with one to three elements can scale them to the body area (a larger number, taller cards, a larger chart) instead of keeping the size a crowded page would need; a crowded page splits rather than shrinks. Lint reports space that looks left over (`layout/bottom-gap`, `layout/box-bottom-gap`, `layout/mid-gap`) and pages that hold too much (`layout/body-chars`, `layout/body-lines`).

10. **Text is readable from where it is seen.** Body text stays at 11pt or larger (`layout/min-size`) with enough contrast (`layout/contrast`). A Japanese body line reads best at about 15–25 characters; past about 40 the eye loses the next line (`layout/line-length`). Large text holds a few words on one line; a sentence at display size crowds the page (`layout/large-text-wrap`). Titles and leads stay on one line (`layout/two-lines`), and lines do not end on one or two characters (`layout/orphan-line`).

## Diagrams, charts and labels

The principles above, applied where a diagram's shapes and lines make claims of their own. The components draw the parts (`arrow` with `dash` and `num`, `flow`, `box`, `bars`, badges); what follows is what each choice tells the reader.

- **Lines that mean different things look different.** A reader takes every arrow on a page to mean the same thing unless the page shows otherwise, so when one diagram holds lines of different kinds, drawing them alike makes one claim stand in for another. Which difference you use (solid or dashed, color, direction, thickness, an enclosure) and what each one means is the page's choice, or the deck's when several pages share a diagram; what matters is that the kinds stay apart, that a legend line or a label says which is which, and that a style keeps its meaning across the deck. Each extra style is one more thing to learn, so a diagram with one kind of line needs none of this. An example of kinds worth telling apart: copying or syncing data (a copy now exists on the receiving side) and querying without copying (the data stays where it is). Drawn with the same arrow, the page says the data moves when it does not; one way to separate them is a solid arrow toward a store box on the receiving side for a copy, a dashed arrow (`"dash": true`) from the side that asks for a query, and the labels 「データを写す」「写さずに問い合わせる」. Another: fetching an authentication token, drawn in the same direction and style as the data, reads as a step of the data. Pages that compare ways of connecting data (sync, registration, federation) read better as paths between store boxes than as cards. Components the page's claim does not need belong to the page that talks about them.
- **Compared diagrams share one skeleton.** When two states or options are compared (before and after, current and proposed), the reader finds the change by what differs. Draw both with the same tiers, box positions and sizes, and change only what changes: boxes that merge or a path that gets shorter then show without a word. The same holds for pages flipped in sequence (a question and its answer, steps adding marks to one diagram): keep each component where it was, and when content grows, add it below. Keep the same thing on the same side on every page that compares the same pair, and in side-by-side columns put the same kind of component in the same tier of every column; a column missing a tier stops showing where that step happens. This is principle 4 across pages: a `spotlight` keeps the layout by construction, separate pages need it kept by hand.
- **One main direction, straight lines.** A flow reads fastest when its main path runs one way, left to right or top to bottom; what lies outside it (an owner maintaining a repository, a loop back) may run against it. A bend makes the reader ask where the line goes and why it bends, so bends pay where one box branches or several merge; kumu warns on a single bent line that does neither (`build/warning`), and placing the two boxes in one row or column lets it run straight. When the steps carry more words than fit on their lines, number the arrows (`num`) and explain the numbers in a `list` below in the line's color: the diagram stays light and a speaker can point at 「3」. When the words are short (about 10 characters), a `label` on the line saves the reader from looking back and forth. A cycle shows its direction and its return: a `flow` draws the arrow back to where it starts. For a ring, put the stages on the outline of a light `box` with `"shape": "ellipse"` in a `frame`, and draw short arrows between points `[x, y]` on the outline between stages, pointing along it; arrows joined to the stage boxes by `id` run around the outside as elbows, and straight lines between the boxes make the reader trace the circle.
- **Concrete names, marks with one job.** 「データソース」 or 「SIEM」 in a box leaves the reader to guess; the product name or the log type says it. A product's official logo (an `image`, or an Iconify `logos:` or `simple-icons:` icon) is recognized before it is read, and one set of line icons in one color tells kinds apart (people, log types). How two boxes connect (an add-on, HEC, an API) belongs to the line: write it as the arrow's `label`, not as a box between them. A logo that identifies nothing (the same mark on every card, one beside a heading) is a default by principle 7, and a diagram whose boxes are all generic may need no logos at all. Several company logos side by side look even when their visual weight matches, not their box sizes.
- **A label sits next to what it describes.** A release-stage label (`Beta`, `GA`) says something about one feature; beside that feature (an element `badge`, a `tag`) it cannot be read as the page's, while page `badges` say it of the whole page. Stages change, so check the stage against its source when writing. A row of stage labels on many features competes with the point; a list in the Appendix may carry them better. A contents page carries the chapter names and what is needed to find them; stage labels and descriptions there slow the reader and belong to the pages.
- **Enclosures and the boxes inside them.** A component inside a `box` needs room on all four sides: an edge on or just inside the enclosure's line merges with it, and the group stops reading as a group. kumu warns below 0.08 in (`build/warning`); about 0.15 in, one 11pt character, reads as a clear margin. A `code` box is already an enclosure, so a filled tag or band above it reads as a second frame stacked on the first; its `title`, or plain bold text, heads it. Side-by-side columns take headings of one form; to set one column apart, change the whole column (its fill or border), or say it in the conclusion, rather than filling one heading.
- **Charts keep their scale honest.** `bars` already puts names next to a single series, one legend row above several, grays the rest when one bar is `highlight`ed, and draws `tentative` values dashed. What is left to choose: a rate or a score on a full scale (`"max": 100`), so the length shows the share and the room left shows what is missing; a value that is not final (a month in progress, a forecast) as `tentative`, because a solid bar for a partial month reads as a real drop; and one emphasis at a time, since a `threshold` line or a `lineChart` adds marks of its own. The timeline of one run (what happened at which minute) reads better as a `gantt` with the minutes as periods than as a table. `table` draws only the horizontal rules by default; `"borders": "grid"` pays when merged cells would otherwise be ambiguous, and `zebra` guides the eye along many rows.

## Japanese text

kumu decides every line break and gives the same breaks to Google and the local images, so a break you see in `kumu render` is the break the deck gets. It breaks at BudouX phrase boundaries, keeps a number with the word after it, and keeps closing marks, opening brackets and 「・」 off the wrong end of a line. Phrase boundaries are not always good breaks: BudouX also cuts between 「に」 and a compound particle (「機能に｜よって」), and a line starting with 「よって」 reads as "therefore". A break also splits words that you emphasized, which weakens the emphasis. When a break reads badly in the image, rephrase, change the width, or put `<br>` where the line should end. A `<br>` goes at a phrase boundary: not between a word and the particle after it (「のは」「ので」「には」「によって」 stay with the line before), not between a number and its unit, and not before an opening bracket (`text/open-bracket`). The last line keeps three characters or more (`layout/orphan-line`).

Spacing follows the writing rules lint checks: a half-width space between Japanese and Latin letters or digits (`text/ja-latin-space`), none before punctuation and closing brackets, after opening brackets, or around 「・」 (`text/punct-space`), and parentheses in Japanese text are full-width （） (`text/halfwidth-paren`). Bold marks a heading or one or two words in a box; Japanese has no italics, and underline means a link.

## Habits that read as machine-made

Each is a default that appears whatever the subject. When you find one, keep it only if it helps that page, or if an instruction asks for it.

| Habit | What kumu does about it |
|---|---|
| A kicker above every title, or a kicker that repeats words of the title | `structure/kicker-overuse`, `structure/kicker-repeat` |
| A takeaway band under a title that already states the conclusion, or on most pages | `structure/takeaway-repeat`, `structure/takeaway-overuse` |
| A light band of notes under every body | `structure/panel-band-overuse` |
| The same text in several places on one page (a 「決めたこと」 label in every card, the same value in every cell) | `text/repeated-label` |
| The same grid of equal cards, or the same big-number row, on page after page | `layout/monotone-pages`; look at the contact sheet |
| Sizes that are almost the same (12 beside 11, 22 beside 20), or that drift across pages | `layout/size-step` |
| A whole sentence set at display size | `layout/large-text-wrap` |
| A wall of text in lines wider than the eye can follow | `layout/line-length`, `layout/body-chars` |
| Accent color on many things at once | `layout/accent-overuse` |
| Emoji or symbols standing in for icons; long dashes; uppercase labels (「KEY POINTS」); empty phrases (「〜を実現」「シームレス」) | `text/emoji`, `text/long-dash`, `text/caps-label`, `text/empty-phrase`, `text/hype` |
| A stripe down one side of a rounded box | `accentBar` turns a `card` square; a card written as rounded skips the bar with a build warning |
| An icon on every card that only decorates a noun; an icon in a colored tile above each heading | Look in the images; use `icon` where the mark carries meaning |
| Number badges on items whose order means nothing | Look in the images; `num` is for steps and order |
| Cards inside cards; shadows and glows; gradients and neon on dark grounds | kumu draws no shadows or gradients; keep nesting to an enclosure around peers |

## Sources

Nancy Duarte, *slide:ology* (the one idea, the glance test); Robin Williams, *The Non-Designer's Design Book* (contrast, proximity); Edward Tufte, *Visual Explanations* (the smallest effective difference); Colin Ware, *Visual Thinking for Design* and Cole Nussbaumer Knaflic, *Storytelling with Data* (pop-out and diluted emphasis); Adam Wathan and Steve Schoger, *Refactoring UI* (emphasize by de-emphasizing); and 高橋佑磨・片山なつ『伝わるデザインの基本』 (ジャンプ率).
