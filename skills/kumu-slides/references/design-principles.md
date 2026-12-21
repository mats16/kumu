# Design principles for slides

A reader can name every box and still misunderstand the system. What can they **work out from the arrangement**, and what else might that arrangement lead them to believe? The same questions apply to a customer's situation, a system diagram, a comparison or a page of text.

[Visual design](visual-design.md) covers sizes, numbers and alignment. [Visual review](visual-review.md) covers the rendered page. [Paired examples](reading-examples.md) show how the same facts support different readings.

## Contents

- [What overrides these principles](#what-overrides-these-principles)
- [Who reads the deck](#who-reads-the-deck)
- [How people read an arrangement](#how-people-read-an-arrangement)
- [Inventing a composition](#inventing-a-composition)
- [Reading a dense page](#reading-a-dense-page)
- [The principles](#the-principles)
- [Diagrams, charts and labels](#diagrams-charts-and-labels)
- [Japanese and English](#japanese-and-english)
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

The same language can serve a live talk, a handout or both. How the reader meets the page matters more for density than the language.

- **Presented.** A paragraph competes with the speaker while people read it. A short term on the part being discussed, a unit or an exception lets them follow the explanation even if they miss a word. A transcript or accessibility captions serve a separate purpose.
- **Read independently.** A reader can pause over a detailed figure or table, but cannot ask the speaker what the denominator was. A definition near the figure and a condition beside the affected value make the page self-contained.
- **Both.** A legible summary can point to detail in an appendix. A qualification that changes the conclusion stays visible on the main page. “Projected” buried in notes makes a forecast look like a result.

## How people read an arrangement

There is a difference between seeing a group, knowing what holds it together and reasoning from it. A boundary may make three services look like a unit. The caption “Operated by West” gives that unit a meaning. It still leaves open where the services run. **Perception suggests a relationship. Words and conventions specify which one.** The following are tendencies, with [evidence and limits](reading-examples.md#perception-and-interpretation).

- **Attention depends on the task.** A dark patch against a quiet background may catch the eye. Someone looking for their team may go straight to its name. A heavy outline can make a background region look like the object of interest and its contents look secondary. Emphasizing a shared destination helps locate it. It takes a traceable connection or a sentence to explain why it matters.
- **Groups emerge from relative differences.** A caption midway between two figures could belong to either. Moving it closer to one figure changes that reading without adding a mark. Similar shapes or fills can group distant items. A common boundary can bind unlike things. When spacing, similarity and enclosure disagree, readers may see different groups. A row of same-colored boxes across department boundaries could usefully identify a shared role, or undermine the only cue to ownership.
- **The eye can follow a continuous contour.** At a crossing, the smooth continuation can be easier to follow than a turn onto the intended branch. A line ending at a boundary suggests a different destination from one passing through it to a named service. A line that runs along a border can disappear into it. The difficulty depends on the route someone needs to trace.
- **Position invites inference.** Matching positions invite comparison. Even spacing and equal weight suggest peers. An ordered row can suggest time, height can suggest rank, and a central object can look like a hub. A row of symptoms opposite a row of remedies may promise a one-to-one match that nobody intended. These readings depend on context and familiar conventions. A heading can name the axis or the basis for comparison.
- **What stays visible can be consulted again.** A reader matching distant labels to marks has to remember a correspondence or keep looking it up. A nearby verb, aligned counterparts or a repeated landmark can save that search. Too many labels along a path can hide the path itself. Splitting a dense view frees space but can force someone to remember the first half while reading the second. The useful unit of detail is what someone needs to see together to answer the question.

## Inventing a composition

A useful starting point is a sentence with a verb. “The app runs at a branch,” “a central team maintains it” and “the app calls a shared service” ask the eye to do different work. A boundary labeled with the site groups apps by location. A team name beside each app lets responsibility cut across sites. Two paths meeting at one service expose a common dependency. Putting the team inside the site boundary could accidentally locate the team there.

What would change in the picture if **one fact changed**? If each branch acquired its own service, the common endpoint would split. If only responsibility changed, the paths could stay in place and the operator labels could move. The reverse question also helps. If swapping two independent branches appears to reverse a process, where did the apparent order come from? A distinction that lives entirely in a sentence can be fine. Sometimes the sentence is the clearest form.

- **An architecture can have several valid views.** “What is at each site?” makes containment useful. “Which lookups depend on the same ledger?” makes convergence useful. Drawing the ledger twice shortens lines but may suggest two ledgers. Drawing it once makes sharing visible but may take it far from its users. [The same system in two views](reading-examples.md#store-systems).
- **A customer's circumstances can overlap without forming a sequence.** The counter and call center share a request. The call center and repair shop share a constraint. Which team faces both? Placing the call center between the other two makes each pair adjacent. A common heading can span each pair on a different side of the team names. The overlap is visible without repeating a team or implying a handoff. Grouping everything by team instead keeps each interview together. [Both arrangements](reading-examples.md#repair-intake).

What if every pair of three teams shares a *different* record? No single row puts all three pairs next to one another. A triangle gives each pair a side for its label, at the cost of a less obvious reading order. If the exact wording is long, a list of records naming the affected teams makes a different trade. [From relationships to coordinates](components.md#from-relationships-to-coordinates) shows how this change in the facts can lead to a new composition in a `frame`.

## Reading a dense page

There are two different costs in a dense view. Finding a starting point among many marks takes search. Telling a small mark from its neighbors takes enough space, especially away from the point of gaze. Enlarging all the marks without changing their spacing can make them compete even more. [Research on visual crowding and search](reading-examples.md#perception-and-interpretation) helps explain the distinction.

**What has to be visible at the same time?** A reader can use one part of the page to interpret another. The structure should be recognizable at a glance even if the details need a closer look.

- **Find a case, then follow it.** On a reference page, a reader may enter through a role, find a symptom and follow that row to the question to ask. A short group heading narrows the search. A stable place for the next question makes every other row skippable. A wrapping cell or a detached note can send the eye to the answer for the next case.
- **Hold one relationship still to reveal another.** Fixed columns can identify the participants while separate rows show what travels between them. Two routes can run in opposite directions. Turning the second route around to match the first would swap the participants' positions. [Trace two routes on one page](reading-examples.md#inspection-records).
- **Let regularity reveal an exception.** In two aligned versions of a plan, the same names in the same positions let one reassignment stand out. Highlighting the changed assignment and retaining the old one gives the comparison a reference. Removing all unchanged items saves space but hides what stayed the same. A missing mark alone could also mean missing information.
- **Connect an overview to detail.** The same stage name in an overview and in a close-up gives the reader a way back. Repeating that name can be more useful than a new abbreviation. A detail view can show the internals of one service while retaining the incoming and outgoing connections that identify its place in the larger system.

If the reader has to switch between unrelated questions, separating views removes competition. If the reader has to compare two paths or apply a shared exception, separating them can move the work into memory. In a live talk, a visible landmark also gives someone who looked away a place to rejoin the explanation.

## The principles

1. **A question gives the body a purpose.** A result page can state a finding and show how to check it. A reference page can name a task. “Who shares this service?” and “Who operates it?” can have different answers, as can “Which branch has the highest rate?” and “Which gains the most?” [Compare the same figures](reading-examples.md#booking-completion).

2. **A glance and a close read reveal different things.** With the title covered, what groups or contrasts stand out? At normal size, can someone justify the conclusion and tell where it stops applying? A prominent peak can compete with a headline about a smaller change. `kumu variants` renders alternatives side by side.

3. **Emphasis is relative.** A contrast can draw attention to a relationship, such as two matching endpoints, as well as to a single object. Quieting a competing mark can do more than enlarging the target. A lookup page may benefit from several equally visible entry points. Lint counts accent color and `<mark>` (`layout/accent-overuse`) and repeated decoration (`structure/kicker-overuse`, `structure/takeaway-overuse`).

4. **Similarity suggests a shared role.** Three labels in the same style look interchangeable. A heavier fourth label can read as a heading for all three. A small change in size alone may leave its role ambiguous. A heading at body size can still stand apart through weight and spacing. The [size steps](visual-design.md#text-sizes) describe what lint measures.

5. **Use the smallest difference that still works.** Every border, fill and arrow competes for attention. A box with both a strong fill and a strong border can overpower what it contains. Hue alone can lose a distinction in grayscale or for readers who cannot tell the colors apart. A direct label, shape or position can carry the same information independently.

6. **Space carries meaning.** A wider gap separates clusters. A named enclosure adds an explicit scope, such as a network around its services. Nested enclosures suggest a hierarchy, even when all that was intended was padding. A gap in an otherwise regular arrangement can look like a missing item. “Unknown,” “not applicable” and “none” give different answers. Lint can check column edges (`layout/column-misalign`) and grids of lines (`layout/line-grid`). It cannot decide whether two things belong together.

7. **What would be lost without this mark?** A heading repeated inside every box can bury the differences. The same identifying word repeated on a diagram and in its explanation can save a search. Lint spots repeated labels and decoration. Their purpose is a [visual judgment](#habits-that-read-as-machine-made).

8. **Repetition builds expectations.** Stable positions for the title, lead and source help readers find their bearings. The theme and composer provide that frame. Repeating the body layout can also help someone compare products page by page. Giving a prerequisite and three alternatives four identical pages can make the prerequisite look like another option. Lint detects repeated layouts (`layout/monotone-pages`).

9. **Space can separate, connect or isolate.** Enlarging a single focal item may help it carry the page. Stretching a group to fill the same area may break it apart. A large gap between two routes can make each easier to follow, while a small gap can help compare matching steps. Lint reports gaps (`layout/bottom-gap`, `layout/box-bottom-gap`, `layout/mid-gap`) and density (`layout/body-chars`, `layout/body-lines`). The cost depends on what the reader needs to [see together](#reading-a-dense-page).

10. **Text is readable from where it is seen.** The [size thresholds](visual-design.md#text-sizes) (`layout/min-size`) and contrast check (`layout/contrast`) cannot predict projection distance. The smallest label needed to interpret the figure sets the limit. A long line makes the next one harder to find. `layout/line-length` checks wrapped paragraphs for lines over 40 full-width character equivalents. The comfortable length depends on the font, language and viewing conditions. Check titles and leads on one line (`layout/two-lines`), display text (`layout/large-text-wrap`) and short final lines (`layout/orphan-line`) in the image.

## Diagrams, charts and labels

### What a diagram implies

- **Preserve the meaning of a source diagram.** When reproducing it, match ownership boundaries, labels and arrow directions. Place interpretation outside the original relationships. When inferring a diagram from a case study, leave undocumented connections open.
- **Give comparable paths the same map.** Keep stages, lanes and keys stable across pages. In a request path, distinguish the service carrying the request from a policy that governs it. For an alternating conversation, show the actual messages in sequence and keep instructions for the reader outside the quotes.
- **An arrow invites a verb.** “Calls,” “copies to,” “must precede” and “may explain” are different claims. An arrow between a reported delay and manual entry can turn a possible explanation into an apparent cause. A question beside the observation leaves the cause open. A label such as “proposed” or 「仮説」 belongs with the particular change or link it qualifies. A dashed line alone could equally mean optional, planned or intermittent.
- **Direction depends on the verb.** For a query the request goes from the caller to the store. For replication a copy goes toward the destination. Drawing both alike may suggest that a query creates a stored copy. Short labels such as 「問い合わせる」「複製する」 distinguish them. A repeated distinction can also use line style (`dash`), with a key or direct labels. Every style costs a lookup until the reader learns it. Its meaning carries over to later pages.
- **A connection has endpoints.** “Via API” on the line describes how two systems communicate. A gateway in its own box adds a participant. A junction, a crossing and a line passing near another box can look alike. A continuous path helps a reader trace a sequence. A loop needs a visible return, and concurrent requests can converge from different directions. A line without an arrowhead can show an association without choosing a direction.
- **Labels have scope.** A version or release stage (`GA`, `Private Preview`) beside one feature suggests it applies there. Page `badges` extend the claim to the page. A feature-level `badge` or `tag` keeps it local. A familiar logo can identify a product, while an unfamiliar one needs its name. Repeating the same logo everywhere makes it useless for finding an item. Logos with equal visual weight can have different box sizes.
- **A comparison needs recognizable counterparts.** When two processes run horizontally, one above the other puts corresponding stages directly across the gap. Stable positions across pages make additions and removals easier to locate. If two stages merge, preserving both old boxes would hide the change. A named merge or a visible gap can explain the break in alignment. A `spotlight` keeps its base layout. Separate pages can move things accidentally.

### Drawing the relationships in Slides

- In the [Lakebase workshop examples](components.md#complex-architecture-in-a-frame), a boundary can be the destination of a connection, two aligned rows can reveal exceptions, and opposing paths can show who writes which data. A `frame` keeps each participant in one place while those relationships vary.
- A short `label` on an `arrow` saves a round trip to a legend. A numbered arrow (`num`) and a matching `list` below have more room for a long explanation but suggest an order. A `flow` places branches, joins and returns automatically. A lone bent connector without a branch or join can trigger `build/warning`. Aligning its endpoints often removes the bend.
- A ring can put stages around a light `box` with `"shape": "ellipse"` in a `frame`. Short arrows between `[x, y]` points along the outline follow the ring. Connecting stage boxes by `id` can route elbows outside it. The [component examples](components.md#diagrams) show the available connections.
- The gap between a boundary and its contents keeps their edges distinct. kumu warns below 0.08 in (`build/warning`). About 0.15 in is the width of one 11pt full-width character. A `code` box already has a boundary. Its `title` or a plain heading avoids adding a second frame.

### Comparing quantities and applying rules

- A `stat` isolates a value. `bars` show relative magnitudes. A `table` aligns exact values. A `flow` can show which conditions lead to each outcome.
- **A comparison needs a common reference.** Adjacent bars on the same baseline show a gap. Stacked bars make totals easy to compare but shift most segments off that baseline. A `table` with a difference column saves the reader a subtraction per row. A stable order helps track the same items across pages, while sorting a single page by the difference brings the ranking forward. Reordering months would break the timeline.
- **Give the eye a path across a row.** In a `table`, `zebra` helps track long rows and `"borders": "grid"` clarifies ambiguous merged cells. Each adds marks. A `gantt` with minutes as periods shows overlap and sequence in a run without making readers reconstruct them from timestamps.
- **Compare lengths on a shared scale.** Bars in one plot share a value axis. Across plots, the same unit must span the same distance in the rendered image. Even with `"max": 100` and equal box sizes, longer labels can shorten the space for horizontal bars. A `lineChart` uses its own scale in a strip above vertical bars, leaving less height for them in a fixed box.
- **Show what the numbers mean.** In `bars`, `"max": 100` shows the room left in a percentage. A change in percentage points has a different scale. A forecast or partial period needs a text label as well as `tentative` dashes. The [numbers guide](visual-design.md#numbers) shows how to keep the baseline and units visible.
- **The exception belongs where it changes the answer.** A deadline in a footer can be missed by someone who stops at the first applicable card. A branch before the available actions, a spanning table cell, or a condition on the affected row makes the scope clear. Repeating a condition on every row can obscure the one row that differs. [Compare the booking rules](reading-examples.md#booking-changes).

## Japanese and English

A language is a poor guide to how much context readers share. A Japanese talk can lead with a result and an English reference page can be dense. The same decision should be possible from either version.

| Choice | Japanese | English |
|---|---|---|
| Name the relationship | 「営業が管理する配車システム」 names the operator. 「営業が使う配車システム」 names a user. 「営業のシステム」 leaves the role open. | “Sales operates the dispatch system” and “Sales uses the dispatch system” answer different questions. “Sales system” could mean either. |
| State the finding | 「予約完了率の改善見通し」 names a topic. 「予約完了率は西店で最も伸びる見込み」 puts the measure first and keeps the forecast in the predicate. | “West has the largest projected gain in booking completion” gives the branch and comparison early. A short subject and verb in sentence case avoid a stack of nouns. |
| Make the boundary explicit | 「24 時間以上」 includes exactly 24. 「24 時間未満」 excludes it. A dropped subject is costly when the rule only covers groups. | “At least 24 hours” includes 24. “More than 24 hours” changes the rule. “Groups call” names the actor when two branches are possible. |
| Keep the restriction on the right action | 「会員だけが先行予約できる」 limits early booking. Dropping 「先行」 from the title extends the restriction to all bookings. | “Only members can book early” leaves regular booking open as a question. “Only members can book” answers it without evidence. |
| Fit the label | A break between phrases keeps particles attached. The last word can carry a negation or 「見込み」. | A long name, a value and its unit, or a phrase such as “at least” can split across lines. A wider column or shorter wording keeps them together. |

For parallel versions, the same row order, units and scope help comparison. The line breaks and column widths can differ. On one bilingual page, paired labels next to a shared value make it easy to match terms. Separate language blocks let someone read continuously in one language, at the cost of looking back and forth to match translations. [Examples and evidence](reading-examples.md#language-and-layout).

## Japanese text

kumu sends the same explicit line breaks to local rendering and Google Slides. Small rendering differences can remain (`layout/wrap-unverified`). It breaks at BudouX phrase boundaries, keeps a number with the word after it, and keeps closing marks, opening brackets and 「・」 off the wrong end of a line. Phrase boundaries are not always good breaks: BudouX also cuts between 「に」 and a compound particle (「機能に｜よって」), and a line starting with 「よって」 reads as "therefore". A break also splits words that you emphasized, which weakens the emphasis. When a break reads badly in the image, rephrase, change the width, or put `<br>` where the line should end. A `<br>` goes at a phrase boundary: not between a word and the particle after it (「のは」「ので」「には」「によって」 stay with the line before), not between a number and its unit, and not before an opening bracket (`text/open-bracket`). The last line keeps three characters or more (`layout/orphan-line`).

kumu's lint conventions include a half-width space between Japanese and Latin letters or digits (`text/ja-latin-space`), none before punctuation and closing brackets, after opening brackets, or around 「・」 (`text/punct-space`), and full-width parentheses （） in Japanese text (`text/halfwidth-paren`). Bold can distinguish a short term. Underlining can suggest a link.

## Habits that read as machine-made

Each is a default that appears whatever the subject. When you find one, keep it only if it helps that page, or if an instruction asks for it.

| Habit | What kumu does about it |
|---|---|
| A kicker above every title, or a kicker that repeats words of the title | `structure/kicker-overuse`, `structure/kicker-repeat` |
| A takeaway band under a title that already states the conclusion, or on most pages | `structure/takeaway-repeat`, `structure/takeaway-overuse` |
| A light band of notes under every body | `structure/panel-band-overuse` |
| The same text in several places on one page (a 「決めたこと」 label in every card, the same value in every cell) | `text/repeated-label` |
| The same grid of equal cards, or the same big-number row, on page after page | `layout/monotone-pages`; look at the contact sheet |
| Sizes that are almost the same (22 beside 20), or that drift across pages | `layout/size-step` |
| A whole sentence set at display size | `layout/large-text-wrap` |
| A wall of text in lines wider than the eye can follow | `layout/line-length`, `layout/body-chars` |
| Accent color on many things at once | `layout/accent-overuse` |
| Emoji or symbols standing in for icons; long dashes; uppercase labels (「KEY POINTS」); empty phrases (「〜を実現」「シームレス」) | `text/emoji`, `text/long-dash`, `text/caps-label`, `text/empty-phrase`, `text/hype` |
| A stripe down one side of a rounded box | `accentBar` turns a `card` square; a card written as rounded skips the bar with a build warning |
| An icon on every card that only decorates a noun; an icon in a colored tile above each heading | Look in the images; use `icon` where the mark carries meaning |
| Number badges on items whose order means nothing | Look in the images; `num` is for steps and order |
| Cards inside cards; shadows and glows; gradients and neon on dark grounds | kumu draws no shadows or gradients; keep nesting to an enclosure around peers |

## Sources

[Perception and interpretation](reading-examples.md#perception-and-interpretation) connects the ideas above to research on grouping, attention, search, comparison, memory and diagram reading. [Worked examples](reading-examples.md) separate design judgments from what the studies tested. The practical heuristics also draw on these books.

Nancy Duarte, *slide:ology* (the one idea, the glance test); Robin Williams, *The Non-Designer's Design Book* (contrast, proximity); Edward Tufte, *Visual Explanations* (the smallest effective difference); Colin Ware, *Visual Thinking for Design* and Cole Nussbaumer Knaflic, *Storytelling with Data* (pop-out and diluted emphasis); Adam Wathan and Steve Schoger, *Refactoring UI* (emphasize by de-emphasizing); and 高橋佑磨・片山なつ『伝わるデザインの基本』 (ジャンプ率).
