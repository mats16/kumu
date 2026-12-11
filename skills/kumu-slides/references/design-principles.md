# Design principles for slides

Principles for how a page looks, for the choices that no key, theme or lint rule settles. They explain why, so that you can decide cases they do not name; a practice applied to every page without a reason becomes the kind of default they warn against. The values that follow from them (size steps, numbers, kickers, alignment) are in [visual-design.md](visual-design.md); how to look at the rendered pages is in [visual-review.md](visual-review.md).

## Contents

- [What overrides these principles](#what-overrides-these-principles)
- [Who reads the deck](#who-reads-the-deck)
- [The principles](#the-principles)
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
