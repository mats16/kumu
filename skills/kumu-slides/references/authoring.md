# Writing the JSON

Print every key with `kumu schema --brief` (quick reference) or `kumu schema` (JSON Schema). Each page type and component, with its keys, an example and a rendered image, is in [components.md](components.md). This file covers only how to choose and what is easy to get wrong.

## Contents

- File kinds
- Page types
- Choosing components
- When to use spotlight pages
- Layout and sizes
- Markup
- Colors and themes
- Images and icons
- Notes
- Writing rules (what lint checks)
- Common mistakes
- Sources and facts (`refs`, `factIds`, `citation`)

## File kinds

| `kind` | Contents |
|---|---|
| `deck` | `name` (the deck's name), `description` (optional Google Drive file description), at most one of `theme` (inline CSS), `theme_name` (name), `theme_file` (path), `pages` (paths of page files in order; another deck.json can go in too), `refs` (the ledger file, [below](#sources-and-facts-refs-factids-citation)), `remote` (the Google Slides deck that `plan` inspects and `apply` updates, `{"google": {"fileId": "<ID>"}}`; `kumu new` writes it, see [google-slides.md](google-slides.md)) |
| `page` | One page. `type` picks the page type (omit it for a body page) |
| `element` | A file with a single element (one component written as JSON). Use it to try rendering one component |

- Start every file with `"apiVersion": "slides/v1"` and `kind`. Colors are role names (`ACCENT`, `INVERSE`); any other color name stops with the list of role names. Unknown keys and types stop with the nearest name and the list of allowed ones.
- For completion in an editor, save `kumu schema > slides-v1.schema.json` and add `"$schema": "./slides-v1.schema.json"` at the top of a file. kumu ignores `$schema` when it builds.
- If the workspace builds with a composer (`--composer sharp` or `--composer <path>`, made with the `kumu-slides-composers` skill), pass the same `--composer` to every compiling command (`lint`, `requests`, `render`, `html`, `variants`, `live`, `new`, `plan`, `apply`, `compare`, and `schema`; not `pages`, `thumbnails` or `inspect`), and read any components it adds with `kumu schema --brief --composer <path>`. Elements of those components are written like any other `type`.
- Keys are camelCase (`fontSize`, `borderColor`, `headerColumn`) and choice values are kebab-case (`round-rectangle`, `home-plate`).
- Name page files so the order is clear (`01-cover.json`, `02-flow.json`). A link inside a page, `[詳細](#p05)`, points to the page in `p05.json`, so give linked pages that kind of name.

## Page types

| `type` | Used for | Required keys |
|---|---|---|
| (omitted) `page` | Body page: title, lead, body, conclusion band | `title` |
| `cover` | The cover, page 1 | `title` (`kicker` is optional: a line above the title for the audience, the event or the date) |
| `divider` | Chapter divider | `num` ("01" etc.), `title` |
| `blank` | Free page without a title (a full-page diagram, etc.) | — |
| `spotlight` | The same page again with all but some components darkened: to walk through a diagram, mark a section on the agenda, or stress one point (see "When to use spotlight pages") | `base` (page file), `focus` (ids) |

Keys of a body page:

- `kicker`: small words above the title: the chapter name in a deck with chapters, or a role the layout cannot show (「Appendix」「参考」). Kickers on most pages read as a template default (lint `structure/kicker-overuse`; see [visual-design.md](visual-design.md#kickers-takeaway-bands-and-labels)). Normally write a plain string and let the active composer decide placement and chapter numbering.
- `title`: the finding, or the question or task on a reference page. Keep it to one line (lint warns at two lines).
- `lead`: a supporting line, such as the period and population behind a rate. A qualification that changes the finding itself belongs in the finding (“projected”, 「見込み」).
- `badges`: labels at the top right that describe the page itself, such as its release stage (`Beta`) or handling (`Confidential`): `[{"text": "Beta", "backgroundColor": "STAGE_PREVIEW"}]`. A confidentiality mark goes here on each page it applies to; the deck `name` does not add one to the footer. See [components.md](components.md#badges).
- `body`: list of components, placed top to bottom. Normally omit `shape` on boxes and let the active composer (`default`, `sharp`, or a custom composer) decide.
- `takeaway`: conclusion in a dark band at the bottom. Normally write `"text"` or `{"text": …, "subtitle": …}` and let the composer decide the shape. Leave it out if it only repeats the title.
- `citation`: the source line (markup). A prefix of `Source:`, `Sources:` or `出典:` at the start of the text replaces the theme's automatic prefix. For an English page, `"citation": "Source: [Report](https://example.com/)"` keeps the label in English. Claims tie to the ledger through `factIds`, not through the source line. See [sources and facts](#sources-and-facts-refs-factids-citation).
- `pageLayout`: `image-left` or `image-right` reserves one side for an image (put `{"image": [{"type": "image", …}]}` in `areas`). `background` lays an image over the whole page.

Per-page overrides and composer expansion targets (normally omitted on everyday pages; use only when one page needs to break the active composer's default, or as the output of a composer's `expand`): object `kicker` (`{"text", "num", "placement": "title" | "corner"}`), `badgePlacement` (`"slot" | "corner"`), and `shape` on `takeaway`, `stat`, `code`, and `gantt` — see [components.md](components.md).

## Choosing components

The table gives ways to express a relationship once you know what the arrangement should make visible. [Inventing a composition](design-principles.md#inventing-a-composition) explores what a reader might infer from the same material arranged differently.

| What to show | Component |
|---|---|
| Explanatory text, bullets | `text` (paragraphs starting with `- ` become bullets) |
| Items side by side, steps, options | `card` in a `row` or `grid`. Steps: `arrows: true` on the `row`; numbers: `num`; marks: `icon` |
| Numbered list (vertical) | `list` |
| Big numbers, one each | `stat` (`value`, `unit`, `caption`) in a `row` |
| Comparing numbers, trends | `bars` (vertical for time; `horizontal: true` for rankings and long names; highlight a bar with `"highlight": true` on its item) |
| Comparing items in a table | `table` (`columnRatios` for column ratios, `headerColumn` makes column 1 a header; on by default) |
| Schedule, phases | `gantt` |
| Code, commands | `code` (with `title` it becomes a terminal window) |
| Flow that branches, merges or loops back (a → b → c with a return arrow, one box feeding two) | `flow`: write `nodes` and `edges`; no coordinates. A straight chain without branches is a `row` with `arrows: true` |
| Architecture with nested boundaries and several paths | A [`frame` with nested `group` elements and arrows](components.md#complex-architecture-in-a-frame) lets location and direction carry different meanings. The same component can participate in several paths without moving or appearing twice. |
| Membership and scope | A [`group`](components.md#group) for each boundary and its contents, or a `row` with `itemRatios` to span related columns ([overlapping groups](reading-examples.md#repair-intake)) |
| Connections | An `arrow` joins elements by `id` with `from` and `to`. A `label` names the relationship. `"arrowhead": false` leaves it undirected ([two views of a system](reading-examples.md#store-systems)) |
| Relative position | `row`, `stack` and `grid` adapt to content. A [`frame`](components.md#frame) preserves the positions that carry meaning, such as a label between two teams. The author controls the space for text and connections. |
| An attached label on a card or image | The element’s `badge`: one filled label; automatic placement and contrast, fixed size |
| Small tags (GA, Preview, etc.) with their own place in the body | `tag`: independent layout slot, adjustable text styling and size |
| A label for the whole page (its release stage, audience or handling) | the page's `badges` |

Equal cards in a row suggest peers. They keep the details of each item together. A dependency or a constraint shared by only some of those items can disappear inside the separate descriptions. A short sentence may express that relationship on its own.

## When to use spotlight pages

A spotlight page shows a page again with everything except the components in `focus` darkened. Decide from what it does and what it costs, not from a list of occasions. Keys and placement: [components.md](components.md#spotlight).

What it does:

- It makes a region stand out on a busy page. [Locating a part and understanding its role](reading-examples.md#perception-and-interpretation) are separate tasks.
- It keeps the context. The rest of the page stays visible, darkened, so the audience sees where the part sits in the whole.
- It points without a laser pointer, which people at the back of a large room, online viewers and recordings cannot see.
- On a series of spotlights of one base page, the layout stays put and only the lit area moves, so the audience can follow an order and see where they are in it.

What it costs, and when it stops working:

- Repeated spotlights can become predictable. Highlighting one endpoint of a connection also darkens the other unless it is in focus too.
- It darkens the base page's title and `takeaway` too, so it says nothing on its own; the lit part, the `text` and the speaker carry the message.
- Lighting a part of a page the audience has not looked at yet takes away the context it was meant to keep.
- It does not enlarge what stays lit. A part too small to read from the back of the room stays too small.
- Each step is one more page, and a base file can appear only once in `pages`, so a walk-through cannot end on the undarkened base page.

Before adding one, ask: does the audience need to look at one place right now, more than lighter emphasis can make them (a title that states the conclusion, `"highlight": true` on a bar, `ACCENT` on one card, a `takeaway` band)? Have they seen the whole page? Is the lit part readable at that size? If the point should stand on its own, a separate page (a `stat`, a short `text`) can work better.

Examples of uses that pay off:

1. **Walking a large audience through a diagram** (a talk at an event, a seminar, a study session). The base page first, whole; then one spotlight per step in the order the diagram reads (along its arrows, or left to right). One idea per step: one component, or a few read as one (two boxes and the arrow between them). `separate` when comparing parts far apart. When the steps pile up, the base page probably holds too much; split it. Say the closing message on the page after the last step.
2. **Stressing a point on an ordinary page.** Kept for the few points the deck must leave behind, so that it still stands out when it appears.
3. **Marking sections on an agenda.** An agenda page whose items are components with an `id` (`card`s in a `row` or `stack`), shown whole at the start, then a spotlight on the next section's item before each section. It does the job of a `divider` (do not put both at the same transition) and also shows what is done and what comes next, which pays off once there are several sections. Name the items by what each section answers (「取り込みが遅い理由」, not 「分析」).

For agenda transitions, lint infers chapter boundaries from layouts and backgrounds, so a deck over 12 pages can still receive `structure/no-divider`. When the spotlights already mark the chapter transitions, keep them and record the reason in `deck.json`'s `suppress` (see [lint.md](lint.md#reasoned-suppression-suppress)) or explain the retained advisory warning to the user.

Writing a spotlight page:

- `text` says what to look at, in one line (「ここで毎晩データレイクに集める」), not a second title. Leave it out when the spoken words are enough.
- Write in `speakerNotes` what to say during that step. The base page's notes are not copied.
- Use the same base page for a whole walk-through, so that only the lit area changes from page to page.

## Layout and sizes

- Nest `row` (horizontal), `stack` (vertical) and `grid` (`columns` columns). Spacing is `gap` (in); horizontal ratios are `itemRatios` on the `row`.
- Usually do not write width or height; components size themselves from their content. Never write `h` on `row`, `stack`, `grid`, `gantt`, `list`, `flow`, `icon`, `num`, `arrow`.
- The page is 16:9 (13.333 × 7.5 in). `layout/body-lines` warns when the estimated line count after wrapping exceeds 8 in a single shape containing body text. Two shapes with 6 lines each pass this check. Splitting a page gives text more room but can separate details the reader needs to [see together](design-principles.md#reading-a-dense-page).
- Text sizes: components start at the 11pt body size. Which larger sizes read as steps (14, 20, 32, 48pt and up) and where `fontSize` can be written: [visual-design.md](visual-design.md#text-sizes).
- A `frame` occupies one slot in the surrounding layout. Its `h` reserves space on the page. A `row` or `stack` placed inside it can still lay out its own children automatically. [From relationships to coordinates](components.md#from-relationships-to-coordinates) works through a customer example and a system with several boundaries.

## Markup

Works in text keys (`text`, table cells, `citation`, etc.).

| Syntax | Meaning |
|---|---|
| `**bold**` | Bold |
| `<mark>emphasis</mark>` | Bold in the emphasis color for the ground; no background fill |
| `{32:text}` | That text only, at 32pt |
| `[name](https://…)` | Link |
| `[name](#p12)` | Link to the page in `p12.json` |
| `<br>` | Line break inside a paragraph |
| `\n` | Paragraph break. If every paragraph starts with `- `, they become bullets |

`<mark>` can wrap bold, sizes, links, code and `<br>`, or sit inside bold and sizes. It needs nonempty content on one paragraph, without attributes or another `<mark>`. Unsupported HTML formatting tags stop with an error; the line-break tag is exactly `<br>`. In JSON, `"\\<mark>"` displays the literal tag; code spans also display markup literally. Escape `>`, `*`, backticks, brackets, braces and backslashes the same way.

Page `title`, `kicker`, `lead`, `subtitle`, `takeaway`, `speaker`, number labels, card titles (including item titles), list item titles and badges do not accept emphasis markup. `stat`, card item text with `itemPitch`, and Gantt period names, row names/notes and milestone labels accept no markup. Bar chart names, captions, units, series names and threshold labels also reject emphasis tags. Gantt bar text accepts markup. Code blocks and notes keep their literal contents.

`<mark>` is emphasis syntax; `markColor` sets the color of a list item's number or icon. Each extra emphasis competes with the other focal points on a page.

## Colors and themes

- Write colors by role: `TEXT`, `MUTED`, `ACCENT`, `ACCENT_TEXT`, `PANEL`, `CARD`, `INVERSE`, `RULE`, and so on (the full list is at the top of `schema --brief`). The theme decides the values.
- Text color follows from the `backgroundColor` and the page background. `text`, `tag` and table cells with a ground cannot take `color`; emphasize part of the text with `<mark>…</mark>`, which picks the emphasis color for that ground.
- Every key of a theme file (colors, fonts, page layouts, footer, cover and divider patterns): [themes.md](themes.md).
- Pick a built-in theme with `theme_name` in `deck.json`:
  - `navy` (default): dark navy cover and dividers, light body pages, red accent. Study sessions, technical explanations, proposals
  - `white`: white body pages, near-black cover and dividers. Decks unrelated to a company, or when you want a white look
  - `blue`: white pages, dark blue cover, orange highlights. Bright-looking proposals and explanations for customers

## Images and icons

- `src` of `image`:
  - A path relative to the page JSON (`assets/arch.png`)
  - A [shared image](../../kumu-core/references/shared-images.md) such as `asset:acme/logo-color.png`. The CLI searches `--assets`, then `KUMU_ASSETS`, then `$KUMU_HOME/assets` (default `~/.kumu/assets`)
  - `https://…`: used as is (SVG is converted to PNG). The aspect ratio is unknown, so write `w` and `h`
- Put what the image shows in `alt`.
- `borderColor` adds an outline and supplies the default color of an attached `badge`. A badge without a parent border still renders with a lint warning.
- The aspect ratio is always kept. Usually write only `w` (or nothing) and let the ratio give the height. Write both `w` and `h` when the frame is decided by the layout: `contain` (default) shows the whole image, `cover` fills the frame and crops around the center. The sizing rules are in the `image` section of [components.md](components.md).
- Icons are [Iconify](https://icon-sets.iconify.design/) names (`tabler:database`, `tabler:cloud`). Within one deck, stick to one set (such as `tabler:`).

## Notes

- `speakerNotes`: notes for the speaker (shown with the N key in the `html` viewer).
- `authorNotes`: list of strings. Notes for the author that go neither on the slide nor in the speaker notes (facts taken off the page, caveats, what the page is meant to say).

## Writing rules (what lint checks)

Following these from the start cuts down on lint round trips. The rules target Japanese text.

- Do not end a title with 「。」, or with 「〜ください」「〜します」 (error).
- Slide text does not use です・ます; state things plainly (`speakerNotes` may use any style).
- Put a half-width space between Japanese and Latin letters or digits (「3 段で回す」「lint と画像」), but not before punctuation or a closing bracket, after an opening bracket, or around 「・」. Parentheses in Japanese text are full-width (「データ（CSV）を取り込む」).
- Emoji, long dashes (——), and leftover placeholders such as `TODO` and `XXX` are errors.
- Within a bullet list, either end every item with 「。」 or none.
- Give large numbers a unit, and add `citation` (the source line) to pages with numbers.
- Empty phrases and hype such as 「〜を実現」「シームレス」「革新的」 are warns. Say what changes and how.
- Keep text at 11pt or larger (9pt inside a filled shape such as a Gantt bar). For cards, [choose heading and body sizes together](visual-design.md#text-sizes).

## Common mistakes

| Symptom | Fix |
|---|---|
| Missing `apiVersion` | Start every file with `"apiVersion": "slides/v1"` and `kind` |
| Unknown key with a suggested spelling | Use the suggested key or one from the list. Each component allows different keys (`row` does not take `h`, etc.) |
| Invalid color role such as `"NAVY"` | A name that is not a role, or a 6-digit value, was written. Use one of the listed role names |
| Image file not found | `src` is relative to the page JSON's folder. For `asset:`, check the path inside the [shared image folders](../../kumu-core/references/shared-images.md#reference-the-same-file) |
| Unknown image aspect ratio | Write `w` and `h` for URL images |
| A dashed gray square appears in the image | Wrong icon name, or an image that cannot be read. Check the name on Iconify |
| The title wraps to two lines | Shorten the statement; move details to `lead` or the body |
| Body text overflows (`layout/text-overlap`, `layout/text-overflow`) | Check [card text sizes](visual-design.md#text-sizes), shorten text or split the page |

## Sources and facts (`refs`, `factIds`, `citation`)

The ledger of sources and claims is its own file (`refs.json`, `apiVersion: "refs/v1"`), written and checked with [kumu-core](../../kumu-core/references/ledger.md), often before any page exists. A deck reads it with one key; nothing is copied into the deck:

```json
{ "apiVersion": "slides/v1", "kind": "deck", "name": "提案", "refs": "../research/refs.json", "pages": ["01-cover.json", "02-results.json"] }
```

`02-results.json`, a page that states fact `F1` of that ledger:

```json
{
  "apiVersion": "slides/v1",
  "kind": "page",
  "title": "集計の処理速度は最大 3.2 倍",
  "factIds": ["F1"],
  "citation": "[Official benchmark](https://example.com/benchmark)（同一条件での比較）",
  "body": []
}
```

- `refs` is one ledger file, relative to deck.json. Nested decks do not inherit it; name the same ledger in the inner deck.json. `live` watches the ledger.
- Only `page` (the default) and `blank` accept `factIds` and `citation`. A `spotlight` reads both from its `base` page. Omit both keys on `cover`, `divider` and the spotlight itself.
- `factIds` links claims to their sources without drawing anything. Lint checks those facts (verification, source strength and freshness) and compares the page's numbers with their claims. For `ref/no-facts`, bind a suggested fact only if its subject and conditions match the page.
- `citation` is the source line under the body, a markup string like any other text. What it says is the page's choice: it can name the section used, or leave out a source the ledger keeps only for checking. It is never drawn from the ledger.
- `kumu lint deck.json --external` checks the deck as external-facing: a link to a source that is not `public` in the ledger is an error.
- To check the claims of a deck against their sources, `kumu refs-dump deck.json [--pages 3,5]` prints the ledger next to each page's JSON. Rules and output: [lint.md](lint.md#reference-and-fact-checks) and [kumu-core](../../kumu-core/references/ledger.md).
