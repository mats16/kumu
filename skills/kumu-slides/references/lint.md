# lint: what it checks and how to read it

`kumu lint` builds the deck into the same shape Google returns (presentations.get) and checks the rules below against it. It returns its findings as JSON.

```sh
kumu lint deck.json --copyright "…"                                   # the json and layout layers, plus build warnings (build/warning)
kumu lint deck.json --copyright "…" --presentation <Google Slides URL>   # also the google layer, against the saved deck
kumu lint deck.json --copyright "…" --no-suppress                     # ignore suppress entries and show every finding
```

It exits with 1 when any displayed finding has `severity: "error"`. With `--pages`, it still checks the whole deck (cover, divider, chapter and title-count rules need every page), but displays only the selected pages and whole-deck findings (`page: 0`). Errors on other pages are counted in one line on stderr. The JSON adds `pages` only when a selection is given, and always returns both `diagnostics` and `suppressed`; `--brief` prints one finding per line and appends suppressed findings with their reasons. Run once without `--pages` before handing the deck back. `kumu html` shows the same findings and suppressed entries for each page in the viewer's checks panel (the ⋮ menu or the C key); `kumu live` shows the page's findings in its side panel and a count on each page in the page list.

## Lint in a file hook

`kumu lint "$file" --hook` takes one path and always exits 0. It keeps findings on stdout and execution errors on stderr. The exit code no longer tells you whether lint ran or passed.

Pass the owning slide file to lint a standalone `.html` deck. Live chat runs the hook on the owning deck when Claude edits the HTML source or its local CSS, including through symbolic links.

A filename pattern such as `*.json` also matches unrelated files. The hook silently skips valid JSON unless its top-level `apiVersion` is a string starting with `slides/`, `docs/`, `canvas/`, `refs/` or the retired `references/` prefix. This also skips a kumu source with a missing or non-string version. The hook skips standalone `slides/v1` and `docs/v1` files with `kind: "theme"`. Lint the source that uses the theme to check it in context. Malformed JSON and unsupported kumu versions still produce an error message. For Markdown, the hook checks documents marked with `apiVersion: docs/v1` in YAML front matter. Plain Markdown is skipped.

The Claude Code plugin includes a [PostToolUse hook](https://code.claude.com/docs/en/hooks#add-context-for-claude). After Write, Edit or MultiEdit changes a `.json` or `.md` file, the hook runs `kumu lint "$file" --hook --brief` and returns findings and execution errors to Claude as `additionalContext`. Clean and unrelated files stay quiet. Edits made through shell commands or other programs do not trigger it. The hook uses `node` and `kumu` on PATH. It skips the check if the CLI is missing or predates `--hook`. It installs nothing.

The Claude Agent SDK in `kumu live` checks JSON edits made through the same tools. In a Docs preview it also checks edits to the open document, including edits through its symlink target. Run lint separately for other Markdown documents. It runs the CLI that started live. No separate plugin install is needed. For a page in the active deck, live runs lint on the deck with its build options and uses `--pages` to show findings for the affected pages and the deck as a whole. This preserves the page's reference ledger and theme. Live checks other JSON files individually. A standalone page with `factIds` needs its owning deck to resolve them. Neither hook forces a correction or rolls back an edit.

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
{"rule": "structure/head-period", "layer": "json", "severity": "error", "page": 1,
 "message": "Title contains a period: \"取り込みを 1 本の流れにする。\". Remove the period",
 "where": "02-flow.json.title"}
```

- `rule` uses a semantic category prefix (`text/`, `structure/`, `ref/`, `layout/`, `build/`, `google/`) shared across Slides and Docs; the evaluation layer is carried separately in `layer`.
- `page` counts from 1; `0` is a finding about the whole deck. With `--presentation`, page numbers follow the saved deck, including build warnings for reordered or duplicated pages. A build warning whose source page has no unique match is shown as a whole-deck finding, with its local `sourcePage` preserved.
- `message` says what is wrong, quotes the source text, and says how to fix it in the JSON. Table text wrapping and line-length messages include the one-based row and column; a merged cell uses its top-left position.
- `where` is the place to fix in the page JSON (`02-flow.json.body[1].items[0]`). For a deck in Google it points at the local element the saved page matched. `path` is the same place as a JSON Pointer (`/body/1/items/0`), and `file` is the page file it came from.
- `estimate: true` means the finding comes from predicted glyph widths and line heights. Confirm it in the rendered image.
- The same shape also carries findings that are not lint rules: JSON that cannot be built (`build/spec-error`, returned by `compileDeck` instead of throwing), something that could not be drawn (`layout/render-warning`), and, from the viewer, a font the browser cannot use (`layout/font-missing`) or a line drawn more than 0.5 pt wider than its frame (`layout/width-drift`).

## Reasoned suppression (`suppress`)

A `deck.json` or any page JSON (`page`, `cover`, `divider`, `spotlight`, `blank`) may carry a `suppress` array to record intentional `warn` exceptions with a required `reason`:

```json
"suppress": [
  {
    "rule": "structure/no-divider",
    "reason": "スポットライト目次で章の区切りを示しているため扉ページを置かない"
  },
  {
    "rule": "text/ja-latin-space",
    "match": "AIエージェント",
    "reason": "製品名の公式表記に合わせる"
  }
]
```

- **Scope:** A `deck.json` entry applies to whole-deck findings (`page: 0`) and every page in that deck (a nested deck's `suppress` applies to its own pages and source diagnostics). A page entry applies to that page; a `spotlight` page inherits its `base` page's `suppress` and may add its own. Multiple spotlights using the same base share the inherited entry's usage, even when the base is absent from the page list. Editing `suppress` does not change page hashes or trigger rebuilds.
- **Fields:** `rule` (required, must be a known suppressible `warn` rule id), `reason` (required, nonempty string), and `match` (optional nonempty substring matched against the finding's `message` or `where` to narrow the exception). Matching quoted source text avoids depending on the wording of English diagnostics.
- **Hard limits:** Unknown rule ids stop at schema validation with the nearest rule id. `severity: "error"` rules, `build/unused-suppress`, and the browser-only `layout/render-warning`, `layout/font-missing`, and `layout/width-drift` diagnostics cannot be suppressed and stop validation. Browser diagnostics are evaluated after lint and have no suppression policy at runtime.
- **No silent hiding:** Every suppressed finding is moved from `diagnostics` to `suppressed` with its `reason` and `scope`, and is shown in JSON output, `--brief`, and the HTML viewer's checks panel. Pass `--no-suppress` to ignore all `suppress` entries for a strict check.
- **Stale entries:** A `suppress` entry that matches no finding produces a `build/unused-suppress` warning (entries for unrun layers, such as `google/*` rules during local-only lint, are not flagged as unused).
- **Trade-off:** Prefer fixing the underlying issue; a broad deck-level `suppress` without `match` hides future regressions of the same rule on other pages.

## The rules

| Finding | Layer | Rule |
|---|---|---|
| Emoji, long dash, leftover placeholder, stub page (error) | json | `text/emoji` `text/long-dash` `text/leftover` `text/stub-page` (notes are checked too) |
| Empty phrases, hype, an all-caps English label, missing space between Japanese and Latin text, spaces around punctuation (including 「・」), 要確認 or TBD left in, a confidential mark, です・ます on a slide | json | `text/empty-phrase` `text/hype` `text/caps-label` `text/ja-latin-space` `text/punct-space` `text/tbd` `text/confidential` `text/desu-masu` (a confidential mark in the page [`badges`](components.md#badges) or the copyright footer is reported once for the deck with the pages) |
| A full-width opening bracket at the start of a line after a manual break, a half-width parenthesis in Japanese text (touching or enclosing Japanese; one right after a word, as in `len(x)`, is not counted), a large number without a unit | json | `text/open-bracket` `text/halfwidth-paren` `text/number-unit` |
| A period in a title, a title ending in 「ください・します」 (error) | json | `structure/head-period` `structure/head-polite` |
| Too many titles that state a claim, mixed periods in bullets | json | `structure/head-claims` `structure/bullet-period` |
| The first page is not a cover, more than 12 pages without a divider, a chapter with only one page | json | `structure/no-cover` `structure/no-divider` `structure/short-chapter` |
| Numbers without a source line (`citation`), a source line without a link, a link to a page not meant for people | json | `ref/no-citation` `ref/citation-link` `ref/feed-link` |
| A font other than Noto Sans JP, Japanese in the monospace font (error) | json | `layout/font` `layout/mono-ja` (on a Google deck, also a font changed on screen) |
| Fixed colors grouped per page, custom corner radii and approximated CSS | layout | `html/fixed-color` `html/corner-radius` `html/style` |
| Rasterized SVG and gradient decorations, off-page boxes, overlapping text lines and footer collisions | layout | `html/raster` `html/off-page` `html/text-overlap` `html/footer-overlap` |
| A warning while building, including an element `badge` on a card or image without a border | json | `build/warning` |
| A `suppress` entry that matched no finding (not suppressible) | json | `build/unused-suppress` |
| Body text over 300 characters on a slide, a takeaway band that repeats the title or lead, takeaway bands on too many body pages | json | `layout/body-chars` `structure/takeaway-repeat` `structure/takeaway-overuse` |
| A kicker whose words appear in the title, the same text (4 or more characters) in 3 or more places on one page (table cells included) | json | `structure/kicker-repeat` `text/repeated-label` |
| Kickers on 3 or more body pages and more than half of them, not counting chapter names (the same text on 2 or more pages, numbered series such as 「取り決め 1」「取り決め 2」, words of a divider) and 「Appendix」「参考」「付録」 | json | `structure/kicker-overuse` |
| A line break given to Google that is not verified to line up (an unmeasured font, characters drawn in another font, an unbreakable run wider than its frame) | layout | `layout/wrap-unverified` (table cells too) |
| Text below 11 pt (below 9 pt inside a filled shape), a copyright footer below 9 pt (error) | layout | `layout/min-size` `layout/copyright-size` |
| A pair of colors below the contrast threshold | layout | `layout/contrast` (once per page and color pair) |
| Less than one character of space between a filled box's edge and its text | layout | `layout/box-padding` |
| A horizontal arrow off the vertical center of the boxes it joins, an arrow between rows of boxes too close to one of them | layout | `layout/arrow-mid` `layout/axis-near` |
| Text predicted to run out of its frame into the text below, one shape estimated to contain over 8 lines of body text after wrapping, a title or lead on 2 lines, a wrapped paragraph ending in 1–2 characters | layout | `layout/text-overlap` `layout/body-lines` `layout/two-lines` `layout/orphan-line` (table cells too) |
| A large vertical gap in the middle of the body, too many accent-colored elements or `<mark>` spans on one page, too many consecutive pages with the same layout | layout | `layout/mid-gap` `layout/accent-overuse` `layout/monotone-pages` |
| 1.0 in or more empty below the body (down to the takeaway band or the bottom of the body area; content centered top to bottom is not counted, and a gap above the band that `layout/mid-gap` reports is not repeated), 0.6 in or more of a filled box below its content (boxes a `row` or `grid` stretched to a fuller neighbor are not counted) | layout | `layout/bottom-gap` `layout/box-bottom-gap` |
| Top or bottom edges of boxes in neighboring columns 0.03–1.0 in apart (flow nodes are not counted), 3 or more vertical lines without arrowheads with the same top and length | layout | `layout/column-misalign` `layout/line-grid` |
| Light bands across the bottom of the body on 3 or more body pages and more than half of them | layout | `structure/panel-band-overuse` |
| Text of the same rendered weight and color in explicit sizes less than 1.25× apart, on one page or across pages (`page: 0`; unresolved inherited sizes and pairs whose smaller size is 12 pt or less are not compared, because built-in components put 12 pt next to 11 pt). Short labels and number markers participate in the same comparison; intentional differences can use reasoned suppression | layout | `layout/size-step` |
| A wrapped body paragraph with a line over 40 full-width characters, text of 20 pt or more on 2 lines or more | layout | `layout/line-length` `layout/large-text-wrap` |
| Text overflowing its filled box, an element off the page | layout | `layout/text-overflow` `layout/off-page` |
| Text on an image whose color falls inside the range of grounds the image can show under the overlay | layout | `layout/text-on-image` (outside that range, `layout/contrast` checks it against the nearer end) |
| A page or element added on screen, text edited on screen, a layout or placeholder kumu does not use, a missing or unreadable theme mark | google | `google/added-page` `google/added-element` `google/edited-text` `google/layout` `google/placeholder` `google/theme-mark` |

For [HTML input](html-slides.md), `kumu lint slides.html --brief` gives file and line locations. JSON output includes half-open UTF-16 source ranges where known. A page-level warning can point to the section. A grouped color warning points to the first affected element. Text overlap checks use the computed line boxes. Whitespace within a line may still be included.

`layout/orphan-line` uses automatic wrapping as evidence. For matching HTML text and table cells it uses the shared layout engine's automatic breaks. For compiler-inserted breaks, it keeps the rendered line boundaries and uses the original paragraphs only to distinguish authored breaks from automatic ones. This provenance is used only while the current element or table cell still matches the encoded source text, wrapping styles, and width. A local build warning remains attributed to the source when the Google text has changed. It does not guess whether an existing break was automatic from the line widths. `layout/monotone-pages` compares the visible body elements' kinds, positions, and sizes exactly; small geometry changes can therefore break a run, and unknown elements or rotated/sheared pages are excluded. Takeaway rules use the compiled source locations; a presentation without that provenance is not classified by the band's color and position alone.

### Reference and fact checks

These checks use the ledger named by the deck's `refs` and the pages' `factIds`
(the ledger format and `verifiedAt` are in [kumu-core](../../kumu-core/references/ledger.md)). They do not
fetch source contents. A deck without `refs` gets none of them. Google-only lint
without the local deck has no ledger metadata and skips these rules.

| Rule | Severity | Meaning and repair |
|---|---|---|
| `ref/nonpublic-source` | error | External-facing material links (source line or body) to the HTTP(S) `location` of a source whose `public` is false or omitted. Link a public source instead, or remove the link. |
| `ref/no-facts` | warn | A page with a statistical number has no `factIds`, so none of the fact rules below ran on it. The message lists, for each number, the ledger facts whose claim contains it (ID, full claim, source titles). Add the fact whose subject and conditions match the page to `factIds`; if none does, register a new fact. |
| `ref/unbacked-number` | warn | A statistical number in non-code content (excluding rendered citations) is absent from the claims of the facts in `factIds`. The message lists the other facts whose claim contains the number, as above; the same number in another claim is not the same claim. Matching normalizes NFKC, valid thousands separators, and trailing fractional zeros; it does not accept approximate values. |
| `ref/weak-source` | warn | A product fact in `factIds` (`availability`, `number`, `name`) has only `article`, `meeting`, `chat`, or `oral` sources in `basis.refs`. Add official information or primary data. An omitted source category is not treated as weak. |
| `ref/unverified-fact` | warn | A non-hypothesis fact in `factIds` has no `verifiedAt`, or its `verifiedAt` is older than the `checkedAt` of a source in `basis.refs` (the source was reread after the check). Open every source, check the claim and quotes, and write the date in `verifiedAt`. |
| `ref/sourceless-fact` | warn | A non-hypothesis fact in `factIds` has no `basis`. Add `basis.refs` or identify it as a hypothesis. |
| `ref/stale-source` | warn | A source in `basis.refs` of an `availability` or `number` fact in `factIds` changed after it was checked, or was checked more than 14 days ago. Recheck the source, update the claim and `checkedAt`, then verify again. |

Saved Google pages without a unique local match still have their links checked
against all supplied page ledgers. They receive no fact checks, since their
`factIds` cannot be attributed to a local page.

In a deck lint the last four rules require page `factIds` and check exactly
those facts; they do not audit unused ledger facts. `kumu lint
refs.json` lints a ledger file on its own: it validates the file (exit 2
with the place to fix) and reports `ref/weak-source`, `ref/unverified-fact`,
`ref/sourceless-fact` and `ref/stale-source` for every fact, used by a page or
not, one finding per fact and rule, as whole-file findings (`page: 0`, shown as
`ledger` in `--brief`) with `where` set to `<file>.facts.<ID>`. It accepts `--brief`; the deck options
(`--presentation`, `--pages`, `--external`, `--no-suppress`) stop it, and the
page rules need a deck. In a deck lint, multiple findings of the same rule are
aggregated per page. What the source line (`citation`) says is the page's choice: no rule
requires it to name a fact's sources, but a page with numbers and no source line
receives `ref/no-citation`.

CLI `lint`, `html`, and `live` supply the current local date for the 14-day
check. Library HTML generation omits that elapsed-time check, keeping the same
input deterministic; `updatedAt > checkedAt` still applies. Missing dates are
not guessed.
