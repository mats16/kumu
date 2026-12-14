# Lint implementation

The [Slides lint reference](../skills/kumu-slides/references/lint.md) covers `kumu lint`, its three layers, diagnostic output and the rule list. Update that table whenever a rule changes.

## Entry points

- Both the CLI and preview call [lintDeck](../packages/slides-google/src/lint-deck.ts). It matches saved pages to source pages once for both evaluation and suppression. `sceneDiagnostics` maps results back to logical IDs for the preview.
- [lint.ts](../packages/slides-google/src/lint.ts) checks pages in order, then the deck as a whole. In [lint/](../packages/slides-google/src/lint/), `page.ts` collects page data, `elements.ts` checks individual elements, `layout.ts` checks placement and `body.ts` checks body structure. `text-layout.ts` measures lines and `shapes.ts` reads geometry.
- `saved-slides.ts` matches saved slides. `diagnostics.ts` attaches source locations and applies suppressions.

## Evaluation

- `layout` examines line and position data. It can detect text overflowing a colored box or overlapping the text below even if Google and the SVG have identical pixels.
- The CLI measures glyphs with the same font files as `render` and `html`, cached in `$KUMU_HOME/cache/fonts`. Calling `lint()` without `metrics` uses estimates, including in the `lint.test.ts` fixtures.
- To detect rewritten text, `google` matches the content hash that `apply` appends to page IDs (`indexPageRequests`). As in `apply`, compute the hash from font-resolved requests with the destination layout IDs and theme. If the JSON omits the theme, inherit the destination theme. Match element IDs by their numeric offsets. For elements numbered later, such as footers, pair remaining elements with identical type, position and size, as `compare` does in `geometry.ts`.
- For duplicate content, the filename key in the saved ID disambiguates pages. An old ID without a key requires a unique hash match. If matching is ambiguous or the key differs, skip text comparison and source attribution.
- The internal `lint()` uses only unique hash matches when `local.pageNames` is absent, even for keyed IDs. Passing `pageNames` enables filename matching. The CLI always supplies it.
- A missing destination theme marker or unreadable theme file prevents reproducing the previous requests. Skip text comparison but still report missing markers, JSON issues and layout findings.

## Diagnostic fields

```ts
type Diagnostic = { rule: RuleId; layer: "json" | "layout" | "google"; severity: "error" | "warn"; page: number; message: string; objectId?: string; sourceObjectId?: string; sourcePage?: number; where?: string; path?: string; file?: string; estimate?: boolean };
```

- Write `message` in the order problem, quoted text, JSON fix (`slides/v1`). `page` holds the page number. Keep the first quote for the offending text so `where` can locate it.
- Resolve `where` from the built shape ID (`BuiltDeck.specLocs`) or the location supplied by a build warning. For a saved deck use the matched local `sourceObjectId` and `sourcePage`. `objectId` and `page` retain Google's IDs and order. Source locations thus survive replacement of all text or reordering at the destination.
- `html` and `compileDeck` add `path` and `file` without changing the display string `where`. `file` is the normalized virtual key or the absolute disk path as read, retaining symlink semantics. JSON passed by value has no file.
- `mountViewer` sends `layout/render-warning`, `layout/font-missing` and `layout/width-drift` for rendered pages to `onDiagnostics`. See [rendering](rendering.md).

## Stable IDs

Slides defines `SLIDES_RULES` in `@kumu/slides-core/lint-rules`. Docs defines `RULES` in `@kumu/docs-core/lint`. Use `<category>/<name>` (`text/`, `structure/`, `ref/`, `layout/`, `build/`, `google/`) and share an ID across products for the same meaning. `layer` records where evaluation runs. Each ID has a short `label` for display in brackets and a stable `cite` such as `slides-lint-001`.

## Suppressions

`@kumu/core/suppress` owns `validateSuppressions`, `applySuppressions` and `suppressType`.

- The `suppress` array in `deck.json`, page JSON and `doc.json` takes `{ rule, reason, match? }`. A reason must contain non-whitespace text. Reject unknown IDs with a suggestion from a matching suffix or `nearKey`. Reject suppression of errors and `build/unused-suppress`.
- Keep suppressed diagnostics in `suppressed` with `reason` and `scope` (`"deck" | "page" | "document"`). JSON, `--brief` and the HTML checks panel always show them. `--no-suppress` reports all findings in full.
- Report unmatched entries as `build/unused-suppress` warnings. Exclude layers that did not run, such as Google rules during local checks or viewer-only rules in the CLI. Suppressions never change the page hash.

## Text and sources

- The `json` layer checks emoji, long dashes, placeholders, empty phrases and spacing between Japanese and Latin text with regular expressions. Quotes include 12 characters on each side. `@kumu/core/textlint` shares rules and IDs with `packages/docs-core/src/lint.ts`.
- ai-desktools retains the yomiyasu checks for nominalizations, literal translations, metaphorical verbs and heading or bullet phrasing (deck-lint-027), plus `wording.py` (deck-lint-028). They import yomiyasu and record keep/ask/ok decisions in workspace files.
- `@kumu/core/reference-lint` checks the source and fact ledger (`ref/unbacked-number`, `ref/no-facts`, four matching rules and `ref/nonpublic-source`). Slides calls it per page and Docs per section (`docSections` in `@kumu/docs-core/sections`). Ledger export and workspace checks (`checks.py`) remain in ai-desktools. See [the ledger reference](../skills/kumu-core/references/ledger.md).

## Coverage relative to ai-desktools

These checks from `lint.py` are absent. For a new rule, register the ID, add a case to `fixtures/lint/cases.json` and update the skill table.

| Check | Layer | Rationale or remaining work |
|---|---|---|
| Availability stage wording and fill | json | Company-specific vocabulary and colors |
| Non-monospace code on navy | json | Specific to the old Python component. `code` uses monospace. |
| Dashed outline with Google's default corners | json | kumu draws corners using the theme's `cornerRadius`. |
| Red line thinner than 2 pt | json | Open. `ACCENT` defaults to 2 pt and only an explicit `borderWidth` makes it thinner. |
| Filled label, band or navy box above code (INVERSE_BLOCK) | layout | Open. `code.title` occupies the window bar. A general check could measure proximity of filled areas. See the design principles. |
| Top and bottom padding inside filled boxes (`box_pad`) | layout | Open. Scene line heights allow measurement. `layout/box-padding` checks horizontal padding. |
| 125-character limit for talks (`--talk`) | json | ai-desktools knows the presentation type. `layout/body-chars` uses 300. |
| Nested cards, icon tiles above headings, unordered numbers | layout | Open. Lint lacks component types. Architecture diagrams use cards inside frames. |
| Tight line spacing, heading margins, monotonous spacing | layout | Open. Composer defaults set spacing. |
| Breaks inside BudouX phrases, highlighted words or Japanese expressions | layout | Excluded. kumu sends explicit breaks to Google. Authors can rephrase or use `<br>` after viewing the image. |
| Distance from rendered text to box edges (`check_slides.py`, `box_pad`) | google | Open. Requires Google images. |

The [design principles](../skills/kumu-slides/references/design-principles.md#diagrams-charts-and-labels) cover visual decisions from deck-design (`slides.md`, `slides_patterns.md`) and deck-review (`prompt_slides.md`) that JSON and geometry cannot determine. These include distinguishing copy from query connections, comparison structure, flow direction, logos and connectors, availability labels, contents and chart scales. Audience-specific diagrams (slides-visual-031 and 032) depend on separating verified facts from proposals and assumptions in the author's workflow and stay in ai-desktools. Build warnings (`build/warning`) cover the 0.08 in inset inside containers (slides-visual-044, `spec/element-layout.ts`) and bent lines without a branch or join (slides-visual-043, `spec/elements/arrow.ts`).

## Tests

- Frozen inputs in `fixtures/python/<theme>/local.json` cover 22 pages in three Python-built themes. `fixtures/lint/cases.json` exercises individual rules and `chapters.json` checks covers and dividers.
- `lint.test.ts` compares pages and counts per rule and contrast color pairs against `fixtures/lint/expected/<name>.json`. For intentional changes, run `KUMU_WRITE_FIXTURES=1 bun test packages/cli/test/lint.test.ts` and explain the change in the PR.
- Line count and text bottom use scene lines with Japanese line-breaking constraints, Latin words and paragraph spacing. `layout/contrast` reports per page.
