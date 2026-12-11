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

## File kinds

| `kind` | Contents |
|---|---|
| `deck` | `name` (the deck's name), at most one of `theme` (inline), `theme_name` (name), `theme_file` (path), `pages` (paths of page files in order; another deck.json can go in too) |
| `page` | One page. `type` picks the page type (omit it for a body page) |
| `element` | A file with a single element (one component written as JSON). Use it to try rendering one component |

- Start every file with `"apiVersion": "slides/v1"` and `kind`. Colors are role names (`ACCENT`, `INVERSE`); any other color name stops with the list of role names. Unknown keys and types stop with the nearest name and the list of allowed ones.
- For completion in an editor, save `kumu schema > slides-v1.schema.json` and add `"$schema": "./slides-v1.schema.json"` at the top of a file. kumu ignores `$schema` when it builds.
- If the workspace builds with a composer (`--composer sharp` or `--composer <path>`, made with the `kumu-slides-composers` skill), pass the same `--composer` to every compiling command (`lint`, `requests`, `render`, `html`, `variants`, `live`, `new`, `plan`, `build`, `compare`, and `schema`; not `pages`, `thumbnails` or `inspect`), and read any components it adds with `kumu schema --brief --composer <path>`. Elements of those components are written like any other `type`.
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
- `title`: the page's conclusion. Keep it to one line (lint warns at two lines).
- `lead`: one sentence that supports the title. Also one line.
- `badges`: labels at the top right that describe the page itself, such as its release stage (`Beta`) or handling (`Confidential`): `[{"text": "Beta", "backgroundColor": "STAGE_PREVIEW"}]`. A confidentiality mark goes here on each page it applies to; the deck `name` does not add one to the footer. See [components.md](components.md#badges).
- `body`: list of components, placed top to bottom. Normally omit `shape` on boxes and let the active composer (`default`, `sharp`, or a custom composer) decide.
- `takeaway`: conclusion in a dark band at the bottom. Normally write `"text"` or `{"text": …, "subtitle": …}` and let the composer decide the shape. Leave it out if it only repeats the title.
- `source`: source line (markup). Visible links let readers verify numbers. Claims tie to the ledger through `factIds`, not through the source line. See [reference and fact ledgers](#reference-and-fact-ledgers).
- `pageLayout`: `image-left` or `image-right` reserves one side for an image (put `{"image": [{"type": "image", …}]}` in `areas`). `background` lays an image over the whole page.

Per-page overrides and composer expansion targets (normally omitted on everyday pages; use only when one page needs to break the active composer's default, or as the output of a composer's `expand`): object `kicker` (`{"text", "num", "placement": "title" | "corner"}`), `badgePlacement` (`"slot" | "corner"`), and `shape` on `takeaway`, `stat`, `code`, and `gantt` — see [components.md](components.md).

## Choosing components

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
| Architecture diagram | Give `box` or `card` an `id` and connect them with `arrow` `from`/`to`. Place them with `row`, `stack`, `grid`; write `x`/`y` in a `frame` only when nothing else works |
| An attached label on a card or image | The element’s `badge`: one filled label; automatic placement and contrast, fixed size |
| Small tags (GA, Preview, etc.) with their own place in the body | `tag`: independent layout slot, adjustable text styling and size |
| A label for the whole page (its release stage, audience or handling) | the page's `badges` |

When unsure, put `card`s in a `row`. Fewer components on a page get the point across better than an elaborate diagram.

## When to use spotlight pages

A spotlight page shows a page again with everything except the components in `focus` darkened. Decide from what it does and what it costs, not from a list of occasions. Keys and placement: [components.md](components.md#spotlight).

What it does:

- It pulls the eye to one place on a page full of things. Cues that point at the essential part of a complex display help an audience new to it understand (Mayer's signaling principle).
- It keeps the context. The rest of the page stays visible, darkened, so the audience sees where the part sits in the whole.
- It points without a laser pointer, which people at the back of a large room, online viewers and recordings cannot see.
- On a series of spotlights of one base page, the layout stays put and only the lit area moves, so the audience can follow an order and see where they are in it.

What it costs, and when it stops working:

- An item stands out only when the things around it look alike (the isolation effect). Each further spotlight in a deck weakens all of them, and it is the strongest emphasis kumu has.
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
- The page is 16:9 (13.333 × 7.5 in). If the body is likely to exceed 8 lines (lint's `layout/body-lines`), split the page.
- Text sizes: components start at the 11pt body size. Which larger sizes read as steps (14, 20, 32, 48pt and up) and where `fontSize` can be written: [visual-design.md](visual-design.md#text-sizes).
- `frame` requires `h`; components inside it are placed by `x`/`y` (in, from the frame's top left). Use it only inside diagrams.

## Markup

Works in text keys (`text`, table cells, `source`, etc.).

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
- Pick a built-in theme with `theme` in `deck.json`:
  - `navy` (default): dark navy cover and dividers, light body pages, red accent. Study sessions, technical explanations, proposals
  - `white`: white body pages, near-black cover and dividers. Decks unrelated to a company, or when you want a white look
  - `blue`: white pages, dark blue cover, orange highlights. Bright-looking proposals and explanations for customers

## Images and icons

- `src` of `image`:
  - A path relative to the page JSON (`assets/arch.png`)
  - `asset:gcp/bigquery.png`: looked up in the folders passed with `--assets <folder>` (repeatable). For images reused across decks, such as logos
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
- Give large numbers a unit, and add `source` to pages with numbers.
- Empty phrases and hype such as 「〜を実現」「シームレス」「革新的」 are warns. Say what changes and how.
- Keep text at 11pt or larger (9pt inside a filled shape such as a Gantt bar). Do not shrink `fontSize` to fit text.

## Common mistakes

The messages in the first column are what the CLI prints (in Japanese).

| Symptom | Fix |
|---|---|
| Stops with `apiVersion がない` | Start every file with `"apiVersion": "slides/v1"` and `kind` |
| Stops with `知らないキー foo（近いもの: …。書けるもの: …）` | Use the suggested key or one from the list. Each component allows different keys (`row` does not take `h`, etc.) |
| `backgroundColor: "NAVY" は書けない（色の名前（TEXT・BACKGROUND・INVERSE・…））` | A name that is not a role, or a 6-digit value, was written. Use one of the listed role names |
| `画像がない: <path>` | `src` is relative to the page JSON's folder. For `asset:`, pass `--assets` |
| `画像の縦横の比が分からないので h を書く` | Write `w` and `h` for URL images |
| A dashed gray square appears in the image | Wrong icon name, or an image that cannot be read. Check the name on Iconify |
| The title wraps to two lines | Shorten the statement; move details to `lead` or the body |
| Body text overflows (`layout/text-overlap`, `layout/text-overflow`) | Cut text or split the page. Do not cram it in by lowering `fontSize` |

## Reference and fact ledgers

A ledger is its own file, `references.json` (`apiVersion: "references/v1"`,
`kind: "references"`), holding `references` (sources) and `facts` (claims). It
does not need a deck: it can be written while sources are being read, before any
page exists, and a deck reads it through `references_file`. Write it as JSON;
kumu has no command that adds entries. `kumu lint references.json` checks the
ledger on its own: the file's shape and IDs, and the rules each fact decides by
itself (`ref/unverified-fact`, `ref/weak-source`, `ref/sourceless-fact`,
`ref/stale-source`) for every fact, whether a page uses it or not
([lint.md](lint.md#reference-and-fact-checks)). In command names, `refs` is
short for the whole `references/v1` ledger, both sources and facts, as in the
`ref/*` rules: `kumu refs-dump` (one deck's ledger and pages, for checking) and
`kumu refs-search` (the ledgers under folders, to find sources used before).

```json
{
  "apiVersion": "references/v1",
  "kind": "references",
  "references": {
    "S1": {
      "title": "Official benchmark",
      "location": "https://example.com/benchmark",
      "category": "official",
      "public": true,
      "checkedAt": "2026-12-09"
    }
  },
  "facts": {
    "F1": {
      "claim": "3.2 倍",
      "category": "number",
      "basis": { "refs": ["S1"], "note": "Table 2, same hardware" },
      "status": "verified"
    }
  }
}
```

What recording sources as they are read gives and costs:

- The title, `location` and `checkedAt` are written while the source is open. Filling
  them in at the end means opening each source again.
- Pages then point at facts by ID (`factIds: ["F1"]`), so a fact is checked
  once however many pages use it.
- The ledger is one file. Writers that edit it at the same time (parallel
  research agents, for example) can pick the same next ID or overwrite each
  other's edits. IDs are free-form, so each writer can use its own prefix
  (`A1`, `B1`), or one writer can merge what the others found.

`deck.json` reads the ledger with `"references_file": "references.json"`, a
nonempty path relative to the deck file (or `fs.cwd()` for an in-memory deck).
The compiler reads only explicitly supplied files; it does not search parent
folders for a ledger. A deck can instead define the same `references` and
`facts` maps inline. That keeps a one-file deck self-contained, but the ledger
then exists only inside that deck. `references_file` cannot appear alongside
either inline map, even an empty one. `kumu schema --brief` lists the keys.

`results.json`, a page of a deck that reads the ledger above:

```json
{
  "apiVersion": "slides/v1",
  "kind": "page",
  "title": "処理速度は 3.2 倍",
  "factIds": ["F1"],
  "source": "[Official benchmark](https://example.com/benchmark)（同一条件での比較）",
  "body": []
}
```

The ledger and the page split the work. `factIds` ties the page to the claims
it makes, and through them to their sources; it draws nothing. What the source
line says is the page's own `source`, a markup string like any other text, so
one page can name the section it used or omit a source the ledger keeps for
checking only. A page with `factIds` belongs to a deck with a ledger; to check
one such page alone, make a one-page deck with the same ledger.

`kumu lint --external` checks the material as **external-facing**, including
nested pages. Omitting the flag selects internal-facing checks. The audience is
chosen for each invocation; config.json and deck.json have no `external` setting,
and there is no environment setting.
`references.S1.public: true` means the **source is public and anyone may see
it** (official docs, published articles). A customer's meeting notes or an
internal document is not public, whatever the audience of this deck. Omission
reads as not public. In external-facing material, a link anywhere on a page (the
source line or the body) to the HTTP(S) `location` of a source that is not
public is an error (`ref/nonpublic-source`); Google documents match
by file ID, other links ignore `#…` and a trailing `/`. Text without a link is
not matched, since readers cannot open it. This is an offline check of declared
metadata; it does not change file permissions, publish material, or verify source
contents.

Reference IDs and fact IDs start with an ASCII letter or digit and contain only
ASCII letters, digits, `_`, and `-`. Source titles are nonempty single lines;
`location` is an optional single line saying where to open the source to check
it: an HTTP(S) URL, an app link (`dahlia://meetings/…`), a file path, or who said
it in which conversation. `location` is never drawn automatically: the page
writes its visible links in `source`. The external-facing check compares those
links with HTTP(S) `location` values in the ledger. A value starting with
`http:` or `https:` must be a valid URL. `note` is a string that is never drawn
(what the source is for); `kumu refs-dump` shows `location` and `note` to the
checker. `category` is optional for sources and accepts
`official`, `article`, `internal`, `meeting`, `chat`, `data`, or `oral`.
`checkedAt` and `updatedAt` are optional real `YYYY-MM-DD` dates.

Each fact has a nonempty `claim` and a required `category`: `availability`,
`computed`, `number`, `customer`, `name`, or `hypothesis`. `basis` holds what
backs it: `refs`, a nonempty array of source IDs (unknown IDs stop compilation),
and an optional `note`, one string saying how the sources were read (the section
or table, the calculation). A fact never points at another fact: a computed fact
lists the sources its inputs rely on and writes the calculation in
`basis.note`, for example
`{"claim": "約 8 倍（$10,565 ÷ $1,339）", "category": "computed", "basis": {"refs": ["S4"], "note": "F52 の 2 つの値の比"}}`.
This costs two checks: marking a computed fact `verified` says nothing about its
inputs, and a page that lists only the computed fact in `factIds` gets no lint on
the inputs; list both on the page when the inputs matter. `status` is `unverified` (default), `checked`, or
`verified`; changing the status records the author's check, without fetching or
verifying the source automatically. A `hypothesis` has no `basis` and no source
to check it against, so its status is not linted; the page has to read as a
hypothesis.

Page `factIds` is a nonempty array. Fact lint checks exactly those facts.
Number matching excludes rendered source titles and notes, and uses only those
facts' claims; omitting `factIds` compares numbers against the entire fact map but skips the
four fact checks described in [lint.md](lint.md).

A ledger file needs the `references` map (it may be empty); `facts` is
optional. Parent and nested decks
can each specify the same `references_file`; nested decks see only their own
ledger, with no inheritance of IDs. The external audience applies across nested decks. `live` watches the ledger as an input. An
inline source that no fact lists in `basis.refs` produces a warning; a ledger file
does not, so a source can be recorded before the facts that use it are written.

### Checking facts against sources (`kumu refs-dump`)

`kumu refs-dump deck.json [--pages 3,5]` prints one Markdown dump for a checker to
read: the ledger and the pages side by side, so the checker does not have to
open every page file and trace IDs by hand. It reads only the JSON (no fonts,
images or Google), so it is fast. It does not open the sources and does not
judge whether a source supports a claim or whether a page says what its facts
say; that is the reader's work. It exits 0 whatever the ledger holds (use
`kumu lint` for the checks and their exit code).

- **Facts**: one line per fact with `claim`, `category`, `status` (omission
  reads as `unverified`), `basis` (the source IDs), `basis.note`, `pages`
  (pages that list the fact in `factIds`) and `lint`: the rules
  decided by the fact alone (`ref/weak-source`, `ref/unverified-fact`,
  `ref/sourceless-fact`, `ref/stale-source` with the stale source IDs).
- **Sources**: one line per source with its `location` (an autolink when it has
  a scheme), its other ledger values (only the keys written), `note`, `facts`
  (facts that list it in `basis.refs`) and `pages` (pages whose facts rely on it; what the
  source line says is not read). One opening of a source covers every fact on
  its line.
- **Pages**: each page's JSON as written (without `apiVersion` and `kind`),
  including `speakerNotes` and `authorNotes`. A spotlight page shows its own
  JSON (`text`, notes) and then the base page it covers, which holds the
  `factIds` and `source`.

Page rules (`ref/unbacked-number`, `ref/nonpublic-source`, `ref/no-source`) need the laid-out text and stay in
`kumu lint`. `--pages` keeps those pages, the facts in their `factIds` and the
sources in those facts' `basis.refs`; without it the dump lists the whole
ledger of every deck, including facts no page uses (`pages: なし`) and a parent
deck's ledger. Nested decks' ledgers are merged by ID; the same ID defined
differently in two ledgers stops the command. Page IDs are checked as the build
checks them: a wrong type or an ID the page's ledger lacks stops the command.

### Finding sources and facts used before (`kumu refs-search`)

`kumu refs-search <words> <folder|ledger>…` prints one Markdown list of the
sources and facts in every ledger under the given folders: files with
`apiVersion: references/v1`, and `deck.json` files that write `references` or
`facts` inline. It reads only the ledgers, not pages or documents, so a word
missing from the output may still appear in a page's text (`grep` finds that).
Folders starting with `.` and `node_modules` are skipped; at least one folder or
ledger is required. Overlapping paths and explicit symlink aliases count each
ledger once, using its first path in the output.

- **Matching**: an entry matches when it contains every space-separated word,
  ignoring case and full-width/half-width differences. Sources are matched on
  ID, `title`, `location`, `note` and `category`; facts on ID, `claim`,
  `category`, `status` and `basis.note`.
- **Sources**: one line per document. Entries with the same `scheme://…` URL in `location` are
  merged (Google Docs, Slides and Drive URLs by file ID, so `/edit` and
  `#slide=` do not split them; other URLs ignore the `#` part and a trailing `/`). Entries naming
  the same local file are merged too: an absolute path, a `~/` path or a `file://` URL (whether or
  not the file still exists), or a relative path that exists from the ledger's folder (symbolic
  links resolved). Entries without
  a `location` are never merged. Other locations (relative paths that do not exist from the ledger's folder, opaque URIs, or
  conversation notes such as `Interview: weekly sync`) are merged only within the same ledger, since equal text in another
  ledger can refer to a different source. When one entry matches, the whole document's line is shown, so a renamed newer entry is not missed. The line shows the values of the entry with the
  newest `checkedAt`, and `in` lists every ledger and ID that holds it, newest
  `checkedAt` first. Lines are ordered by newest `checkedAt`.
- **Facts**: one line per fact with `claim`, `category`, `status`, `basis` (the
  source IDs and titles), `basis.note` and `in`, ordered by the newest
  `checkedAt` of their sources. Facts are not merged: the same claim in two
  ledgers shows twice.
- **Unreadable ledgers** are skipped and listed at the end with the error;
  `kumu lint <file>` shows where to fix them.

It exits 0 when nothing matches. A broad word over a large workspace still
prints every match; narrowing with a second word, a URL or a file ID shortens
the list.
