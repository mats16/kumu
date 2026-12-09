# lint: what it checks and how to read it

`kumu lint` builds the deck into the same shape Google returns (presentations.get) and checks the rules below against it. It returns its findings as JSON.

```sh
kumu lint deck.json --copyright "…"                                   # the json and layout layers, plus build warnings (json/build)
kumu lint deck.json --copyright "…" --presentation <Google Slides URL>   # also the google layer, against the saved deck
```

It exits with 1 when any displayed finding has `severity: "error"`. With `--pages`, it still checks the whole deck (cover, divider, chapter and title-count rules need every page), but displays only the selected pages and whole-deck findings (`page: 0`). Errors on other pages are counted in one line on stderr. The JSON adds `pages` only when a selection is given; `--brief` prints one finding per line. Run once without `--pages` before handing the deck back. `kumu html` and `kumu serve` show the same findings for each page in the viewer's checks panel (the ⋮ menu or the C key).

## The three layers

| Layer | Decided by | Checked on |
|---|---|---|
| `json` | the JSON's text and structure (writing rules, a period in a title, the source line, the font name, cover and divider order). Independent of drawing | local and Google |
| `layout` | the lines kumu decided and where the elements are (minimum text size, contrast, overflow, overlap, arrow positions, line counts) | local and Google |
| `google` | the state of the saved deck (pages and elements added on screen, text edited on screen, unused layouts and placeholders, the theme mark) | Google only |

- `layout` reads line and position data, not images. It finds breakage that local and Google share (text overflowing a filled box, text running into the text below), which `compare` cannot see because both images are the same.
- The CLI decides lines with the same font files `render` and `html` draw with, so `layout` findings match the images.

## A finding

```json
{"rule": "json/head-period", "layer": "json", "severity": "error", "page": 1,
 "message": "見出しに句点がある「取り込みを 1 本の流れにする。」。句点を消す",
 "where": "02-flow.json.title"}
```

- `page` counts from 1; `0` is a finding about the whole deck. With `--presentation`, page numbers follow the saved deck, including build warnings for reordered or duplicated pages. A build warning whose source page has no unique match is shown as a whole-deck finding, with its local `sourcePage` preserved.
- `message` says what is wrong, quotes the text (「…」), and says how to fix it in the JSON.
- `where` is the place to fix in the page JSON (`02-flow.json.body[1].items[0]`). For a deck in Google it points at the local element the saved page matched. `path` is the same place as a JSON Pointer (`/body/1/items/0`), and `file` is the page file it came from.
- `estimate: true` means the finding comes from predicted glyph widths and line heights. Confirm it in the rendered image.
- The same shape also carries findings that are not lint rules: JSON that cannot be built (`json/spec`, returned by `compileDeck` instead of throwing), something that could not be drawn (`layout/render`), and, from the viewer, a font the browser cannot use (`layout/font-missing`) or a line drawn more than 0.5 pt wider than its frame (`layout/width-drift`).

Rule ids never change once released, so they are safe to match on.

## The rules

| Finding | Layer | Rule |
|---|---|---|
| Emoji, long dash, leftover placeholder, stub page (error) | json | `json/emoji` `json/long-dash` `json/leftover` `json/stub-page` (notes are checked too) |
| Empty phrases, hype, an all-caps English label, missing space between Japanese and Latin text, spaces around punctuation, 要確認 or TBD left in, a confidential mark, です・ます on a slide | json | `json/empty-phrase` `json/hype` `json/caps-label` `json/ja-latin-space` `json/punct-space` `json/tbd` `json/confidential` `json/desu-masu` (a confidential mark in the page [`badges`](components.md#badges) or the copyright footer is reported once for the deck with the pages) |
| A period in a title, a title ending in 「ください・します」 (error) | json | `json/head-period` `json/head-polite` |
| Too many titles that state a claim, mixed periods in bullets, numbers without a source line, a source line without a link, a link to a page not meant for people | json | `json/head-claims` `json/bullet-period` `json/no-source` `json/source-link` `json/feed-link` |
| A full-width opening bracket at the start of a line after a manual break, a large number without a unit | json | `json/open-bracket` `json/number-unit` |
| A font other than Noto Sans JP, Japanese in the monospace font (error) | json | `json/font` `json/mono-ja` (on a Google deck, also a font changed on screen) |
| The first page is not a cover, more than 12 pages without a divider, a chapter with only one page | json | `json/no-cover` `json/no-divider` `json/short-chapter` |
| Body text over 300 characters on a slide, a takeaway band that repeats the title, takeaway bands on too many body pages | json | `json/body-chars` `json/takeaway-repeat` `json/takeaway-overuse` |
| A warning while building, including an element `badge` on a card or image without a border | json | `json/build` |
| A line break given to Google that is not verified to line up (an unmeasured font, characters drawn in another font, an unbreakable run wider than its frame) | layout | `layout/wrap-unverified` (table cells too) |
| Text below 11 pt, a copyright footer below 9 pt (error) | layout | `layout/min-size` `layout/copyright-size` |
| A pair of colors below the contrast threshold | layout | `layout/contrast` (once per page and color pair) |
| Less than one character of space between a filled box's edge and its text | layout | `layout/pad` |
| A horizontal arrow off the vertical center of the boxes it joins, an arrow between rows of boxes too close to one of them | layout | `layout/arrow-mid` `layout/axis-near` |
| Text predicted to run out of its frame into the text below, body text over 8 lines, a title or lead on 2 lines, a wrapped paragraph ending in 1–2 characters | layout | `layout/text-over` `layout/body-lines` `layout/two-lines` `layout/orphan-line` (table cells too) |
| A large vertical gap in the middle of the body, too many accent-colored elements or `<mark>` spans on one page, too many consecutive pages with the same layout | layout | `layout/mid-gap` `layout/accent-overuse` `layout/monotone-pages` |
| Text overflowing its filled box, an element off the page | layout | `layout/text-overflow` `layout/off-page` |
| Text on an image whose color falls inside the range of grounds the image can show under the overlay | layout | `layout/text-on-image` (outside that range, `layout/contrast` checks it against the nearer end) |
| A page or element added on screen, text edited on screen, a layout or placeholder build does not use, a missing or unreadable theme mark | google | `google/added-page` `google/added-element` `google/edited-text` `google/layout` `google/placeholder` `google/theme-mark` |

`layout/orphan-line` uses automatic wrapping as evidence. For compiler-inserted breaks, it keeps the rendered line boundaries and uses the original paragraphs only to distinguish authored breaks from automatic ones. This provenance is used only while the current element or table cell still matches the encoded source text, wrapping styles, and width. A local build warning remains attributed to the source when the Google text has changed. It does not guess whether an existing break was automatic from the line widths. `layout/monotone-pages` compares the visible body elements' kinds, positions, and sizes exactly; small geometry changes can therefore break a run, and unknown elements or rotated/sheared pages are excluded. Takeaway rules use the compiled source locations; a presentation without that provenance is not classified by the band's color and position alone.

### Reference and fact checks

These checks use the explicit ledger and page associations described in
[authoring.md](authoring.md#reference-and-fact-ledgers). They do not fetch source
contents. Google-only lint without the local deck has no ledger metadata and
skips these rules.

| Rule | Severity | Meaning and repair |
|---|---|---|
| `json/internal-source` | error | External-facing material visibly cites a source whose `external` is false or omitted. Choose a shareable source or hide the entry. |
| `json/unbacked-number` | warn | A statistical number in non-code content (excluding rendered citations) is absent from the applicable facts' `claim` fields. Register the claim and associate the page with its facts. Matching normalizes NFKC, valid thousands separators, and trailing fractional zeros; it does not accept approximate values. |
| `json/missing-fact-source` | warn | A fact in `factIds` has backing sources but none is associated with the page. Add at least one representative source per fact, visibly or hidden. For external-facing material only explicitly shareable backing sources count. A markup-string `source` skips this association check. |
| `json/weak-source` | warn | A dependent product fact (`availability`, `number`, `name`) has only `article`, `meeting`, `chat`, or `oral` sources. Add official information or primary data. An omitted source category is not treated as weak. |
| `json/unverified-fact` | warn | A dependent fact is `unverified`, including omitted status. Check it against its sources and update `status`. |
| `json/sourceless-fact` | warn | A dependent non-hypothesis fact has neither `sources` nor `derivedFrom`. Add backing or identify it as a hypothesis. |
| `json/stale-source` | warn | A source for a dependent `availability` or `number` fact changed after it was checked, or was checked more than 14 days ago. Recheck the source and update the claim and `checkedAt`. |

The last five rules require page `factIds` and consider its derivation closure;
they do not audit unused ledger facts. Multiple findings of the same rule are
aggregated per page. Source associations do not require showing every backing
source. External-facing pages with numbers and no visible source still receive
`json/no-source`, including pages backed only by internal or hidden sources.

CLI `lint`, `html`, and `serve` supply the current local date for the 14-day
check. Library HTML generation omits that elapsed-time check, keeping the same
input deterministic; `updatedAt > checkedAt` still applies. Missing dates are
not guessed.
