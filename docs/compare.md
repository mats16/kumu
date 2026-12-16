# Comparing local rendering with Google Slides (#5)

`compare` draws the local SVG at each Google image's dimensions and compares pixels without rescaling. It compares element positions and sizes in presentations.get and local JSON in points. Both tolerances are relative to page width and height, defaulting to 0.25% (2.4 pt at 960 pt or 2 px at medium's 800 px).

[google/reference.ts](../packages/slides-google/src/google/reference.ts) fetches images and structure. [compare/reference.ts](../packages/slides-google/src/compare/reference.ts) reads saved data into the same `Reference`. In [compare/](../packages/slides-google/src/compare/), `compare.ts` coordinates rendering and reporting, `structure.ts` compares positions and sizes, `pixels.ts` handles pixels and `text-lines.ts` measures lines.

For HTML sources, `--browser` measures Chrome rendering the intermediate SVG. The standalone viewer renders DOM instead. The [HTML calibration](rendering.md#direct-html-viewer-calibration-2026-12-16) and [tuning skill](../.agents/skills/tune-svg-google/SKILL.md) cover separate comparisons of DOM, encoded WebP and Google images.

## Reproduce a comparison

```sh
# Use the same slides.html, CSS and brand settings used to build the presentation.
kumu compare slides.html --presentation "$PID" --size medium --out cmp
# Reuse its saved thumbnails and optional presentation.json offline.
kumu compare slides.html --google cmp/google/medium --out cmp
# Draw the same SVG in headless Chrome.
kumu compare slides.html --google cmp/google/medium --out cmp --browser "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
# Measure line breaks, positions, scale and non-text pixels at large size only.
kumu compare slides.html --presentation "$PID" --size large --text --out cmp
```

For saved JSON calibration specimens, use the internal comparison tool. It loads the matching theme and assets from [compare_samples.ts](../tools/compare_samples.ts) and reads the saved Google images offline.

```sh
bun packages/slides-google/tools/compare_pages.ts parity --pages 4 --out tmp/cmp
```

Each page on stdout has `pixels` and `structure`. `pixels.gslides` compares Google with resvg. `--browser` adds `pixels.browser` for Chrome vs resvg on the same SVG and `drift` for the largest line width difference between Chrome and the engine in pt. `--out` writes `compare-p-NN.webp` with Google, local, optional browser and a faded Google image with differing Google/resvg pixels in red. The prefix protects `p-NN.webp` references even in the same directory.

The internal `@kumu/slides-google` API passes `googleReference(pid, { size, out })` or `readReference(dir)` to `compare({ scene: loaded.deck.scene, presentation: presentationOf(loaded) }, ref, { fonts, resolveImage })`. Pixel checks use the shipping `scene` and structural checks use the expected Google `presentation`. `build` → `googleReference` → `compare` calls Google. `readReference` → `compare` works offline.

Cache hits require the same deck, revision and size. Fetch only missing pages. For read-only access without Slides `revisionId`, use Drive `version`. Even partial refreshes discard obsolete pages. An unknown or changing revision stops a fetch before saving. Serialize fetches to the same destination. Prefer lossless PNG over WebP and reject missing requested pages.

Viewer tokens need `https://www.googleapis.com/auth/drive.metadata.readonly` or a broader Drive scope alongside Slides read access to read Drive versions. Standard ADC setup includes Drive access.

Both `--presentation` and `--google` compile the local HTML with its source theme. The reference supplies the images and geometry.

## Interpreting reports

- Count pixels with no matching color within the distance tolerance in either direction. Allow 24 per channel and disregard one-pixel edge shifts. Small highlights major placement differences. Medium and larger expose wrapping.
- Match generated elements by numeric offset from the page ID, preserving gaps for deleted elements and tolerating changed deck-wide numbering. For late-numbered objects such as footers, require a unique type, position and size match within tolerance. Report ambiguous objects separately on each side. Match custom IDs literally and handle page numbers separately. Sum column widths and row heights for tables. `cause` suggests where to investigate. `google` covers inherited placeholders, page numbers and Google-only elements. `engine` covers shared calculations such as table row heights.
- Report `off-page` per output because a shared failure produces no difference. [Layout lint](lint.md) checks overlap and clipping.

## Calibration priorities

Optimize `pixels.gslides` against Google. For browser-only deviations, hold engine and scene breaks, widths and positions fixed. Correct `DomGlyphs` in `webfonts.ts`, CSS or `renderer.ts`. Both Chrome and resvg use `page-svg.ts`, so verify `pixels.gslides` after changing it.

`drift` identifies the largest signed difference in pt between Chrome's measured line width and the engine's width, independent of edge antialiasing. Matching widths alone cannot establish full visual parity.

`pixels.browser` measures disagreement without assigning fault. For example, rough resvg downsizing of 512 px icons belongs in `raster.ts`. The red panel always compares Google with resvg. Inspect the central resvg and Chrome panels alongside `drift`.

## Chrome and resvg (2026-12-10)

We measured all 21 parity pages at the saved Google dimensions on macOS 26.7.3 arm64 with Bun 1.4.5 and Chrome 158.0.8127.108. `COMPARE_OPTIONS` and `COMPARE_SOURCES.parity` supplied fonts and inputs. Chrome drew the shared SVG and embedded TTF at device scale 1. Distance tolerance was 0.25% of width and height rounded up, color tolerance 24 per channel. Reproduce with `compare_pages.ts parity --size <size> --browser <Chrome>`.

| Size | Chrome vs resvg range | Median | Mean |
|---|---|---|---|
| small (200×112) | 0.66–2.51% | 1.08% | 1.23% |
| medium (800×450) | 0.21–0.77% | 0.46% | 0.46% |
| large (1600×900) | 0.09–0.32% | 0.17% | 0.18% |

Absolute `drift` reached just 0.04 pt across sizes. Even with matching widths, p8 pixel differences were 2.51%, 0.77% and 0.23% from small to large. Page 15 with images and icons measured 2.12%, 0.61% and 0.28%. These measurements separate width and pixel differences without attributing full-page differences to antialiasing or image scaling.

Controls placed a single object on a white page without fonts. Percentages use **the entire page** as denominator.

| Control | small | medium | large |
|---|---|---|---|
| Black square (200×200 pt) | 0.00% | 0.00% | 0.00% |
| Black circle (200×200 pt) | 0.11% | 0.01% | 0.00% |
| 512×512 PNG reduced to 48×48 pt (`fixtures/assets/gcp/bigquery.png`) | 0.19% | 0.05% | 0.02% |

Objects started at (100, 100) pt without outlines. Circle edges and image scaling alone produced larger differences at smaller sizes. A reported 0.00% allows distance and color tolerance and rounding to four decimal places.

One environment and specimen cannot establish pass thresholds. Focus on large, using `drift` for widths and `pixels.browser` for visible differences. `compare --browser` checks static SVG only. Viewer relayout and interactions need separate tests. No new Google fetches, fixture updates or tuning took place. Untracked `tmp/browser-vs-local-20261210/` held per-line JSON and images.

## Line comparison (`--text`)

`--text` or `compare(…, { text: true })` measures line breaks, positions and scale independently of single-pixel glyph edge differences (#41). It leaves default pixel metrics and expectations unchanged. Check images and pixels for legibility and broken glyphs.

- Extract ink from each image independently against a text-free `bareSvg`. Select components consistent with a blend of text and background colors and remove shape edges, borders and vertical rules. Join nearby dots, strokes and bodies by horizontal overlap and vertical distance. Group vertically overlapping glyphs into lines, attaching superscripts and punctuation by horizontal proximity and total line height. Strikethrough pixels can connect strokes but are excluded from measurement. Compare line count, width, ink centroid and vertical spread per shape or cell without imposing local positions on Google. Reject measurements when local segmentation disagrees with actual lines, centroids leave the corresponding line, or bands or ink quantities differ too much. Even matching counts and centroids cannot prove perfect segmentation.
- `PageReport.text` contains `frames` (count), `lines` (matched measurements), `unmeasured` (frames with reasons), `findings` and median centroid offsets `dx` and `dy` in pt, Google minus local. Group offsets by START, CENTER and END because horizontal inset shifts reverse direction. Both findings and unmeasured entries identify the one-based `frame` even for identical text.
- `text.lines` uses one-based `frame` and `line`, a frame text prefix and `align`. `local` and `google` contain measured edges `x0`, `y0`, `x1`, `y1` and ink centroids `cx`, `cy` in page points. `dx`, `dy` and `dw` record signed centroid and width differences even below threshold. Keep single-line `width` cases. Exclude ambiguous wrapping or correspondence, `range` and unmeasurable frames. Retain suspected shrinkage but omit its scale-dependent offsets from page medians.
- `pixels.outsideText` and `outsideArea` give the difference rate and area fraction after masking candidate text and matching underlines and strikethroughs, expanded by the pixel tolerance. This isolates differences such as card borders. Below-tolerance shifts remain invisible. Borders matching decoration width, position and color can be masked too. Different edge smoothing prevents an exact zero target.
- `--out` draws blue borders around frames with line differences.

| Finding | Condition | Likely `cause` |
|---|---|---|
| `wrap` | Line counts differ. Estimate scale for uniform text and report unknown scale for mixed sizes. | Engine wrapping (`FIT`, `NO_START`, kerning) or automatic shrinking |
| `wrap?` | Equal line counts with opposing width shifts over 0.5 em and unchanged total width, suggesting text moved between lines | Engine |
| `width` | Equal counts and a difference over 0.5 em outside `wrap?` | Glyph metrics, kerning or mismatched reference text |
| `range` | Ink touches the search boundary or reaches the cutoff at the adjacent frame | Engine overflow or specimen placement |
| `moved` | At unit scale, either centroid offset exceeds 0.5 pt | SVG insets, baseline or advances |
| `shrink?` | Uniform size, vertical ink scale `s` differs from 1 by more than `max(0.05, 1 / lineHeightPx)` and width ratio agrees. Also report spacing and ink ratios. | Possible Google autoshrink. Verify with a known shrunk specimen before assigning a fix. |

Unmeasurable frames include overlapping text lines, inseparable backgrounds such as fine stripes and ink ratios below 0.6 or above 1.6 (possible color mismatch or non-text pixels). Skip position checks at non-unit scales because shrinking also changes spacing.

### Large image results (2026-12-04)

- Of 1,390 frames, 11 were unmeasurable. Nine had overlapping chevron text on parity p6 and white and blue p5. Two had inconsistent local segmentation (parity p7 “9.9%” and samples p8 “16 models”). No `wrap`, `wrap?` or `shrink?` findings. One `width` on parity-layouts p1 came from an older title with an extra “second run” suffix.
- `moved` flagged 132 frames, 38 over 1 pt and four over 2 pt. Examples include vertical shifts for numbers at least 32 pt (“01”, +1.2 pt) and the sources line on samples p8 (dx +4.1 pt). The [table height fix](rendering.md#tables-bullets-and-cylinders-large) removed −2 to −3 pt shifts on parity and samples p10. Before the fix, 147 frames moved, 53 over 1 pt and 13 over 2 pt. The 0.5 pt threshold exceeds page-wide offsets (left dy about −0.22 pt, center and right dx +0.1 to +0.3 pt).
- `outsideText` ranged from 0.00 to 0.72% of unmasked area, median 0.16%.
- Temporarily restoring `TEXT_X` to 7.2 shifted median parity dx to −0.23 to −0.51 pt on the left and +0.40 to +0.70 pt on the right. At 6.79 the ranges were −0.14 to +0.31 and +0.01 to +0.28 pt. The 0.41 pt inset change was measurable. Varying `FIT` by ±3 pt triggered `wrap?` for English and Japanese on parity p20. The then-current value near −0.07 pt produced the same lines as zero.
- For 20 large parity pages, runtime rose from 1.8 to 6.1 seconds (about 0.2 seconds per page for bare rendering and ink extraction). `textLines()` alone took about 0.43 seconds to compare 24 dense English lines with themselves in a single 1600×900 frame at 11 pt Noto Sans JP.

Line reports stay out of `expected.json`. `--text` rejects small images with too few pixels per line and medium images with sharpening artifacts. Subtle reductions near 0.97 scale can escape detection. No controlled Google autoshrink specimen has validated `shrink?` against Slides API `fontScale` and `lineSpacingReduction`.

## Google recalibration (2026-12-08)

We rebuilt five specimens (69 pages) with `new` in a [dedicated My Drive folder](https://drive.google.com/drive/folders/1IPbg6ur0VKuf6A8Z8QANMCkazpln2-Do). Temporary white and blue sources specified their themes explicitly. We used the original `© Example｜Internal Only` footer, fetched lossless PNGs and revisions for all three sizes and compared the shipping `SceneDeck → page-svg.ts` path at unchanged tolerances of 0.25% distance and 24 color.

| Specimen | small range (median) | medium range (median) | large range (median) |
|---|---|---|---|
| parity (21 pages) | 0.47–11.10% (3.51%) | 0.53–3.10% (1.54%) | 0.08–0.70% (0.32%) |
| samples (22 pages) | 0.19–9.46% (2.40%) | 0.25–3.11% (1.50%) | 0.04–0.61% (0.30%) |
| parity-white (8 pages) | 0.92–8.12% (3.36%) | 0.55–3.06% (1.57%) | 0.08–0.61% (0.38%) |
| parity-blue (8 pages) | 0.60–6.09% (2.88%) | 0.25–1.64% (1.28%) | 0.08–0.63% (0.32%) |
| parity-layouts (10 pages) | 0.75–4.37% (2.95%) | 0.48–1.66% (1.13%) | 0.08–0.41% (0.20%) |

Across large images the mean was 0.313%, median 0.31% and maximum 0.70%. `--text` measured 1,537 lines with zero `wrap`, `wrap?`, `width`, `range` or `shrink?` findings, 128 `moved` frames and 16 unmeasurable frames. Refreshing parity-layouts p1 removed the title mismatch. Visual inspection of the largest difference (parity p15) showed text and icon edges and shape boundaries.

Of [five baseline corrections](rendering.md#google-recalibration-2026-12-08), the existing 2% minimized differences. Alternatives worsened 54–60 pages. We retained 2% for small and medium too. Across all 207 page-size pairs no pixel difference increased between old and new references. Lower differences reflect refreshed references rather than a rendering improvement.

The separate `presentations.get` → `fromGooglePresentation` path averaged 0.294% with a maximum of 0.65% over 69 large pages. It did not resolve inherited placeholder font sizes and paragraph styles. Of 73 unmeasurable frames, 60 were page numbers. Keep these results separate from the declarative source path.

`tmp/calibration-20261208/` held fetched images, line JSON, comparison images and candidates (`google/`, `fresh-baseline-all-sizes/`, `decode/`, `candidate-*/`). Five decks and the two-page background specimen remained in the folder. Existing `fixtures/compare`, expectations and notes stayed unchanged for regression tests. We ran the holdout corpus only after selecting values and did not rebuild it on Google.

## Component badges (2026-12-10)

We built four pages each for the [standard composer](https://docs.google.com/presentation/d/1l2B_kJrO_WRSPF35Qlo2xbQaE8x5engyA8B5l5bCI44/edit) and [sharp](https://docs.google.com/presentation/d/14nbWp_p16eKqCBYGl78PnmSyStzmzcUZ9enGt5_izbU/edit) in the existing test folder and updated all three image sizes and geometry expectations. Visual checks covered badges spanning borders, white on red, outlined badges on dark fills, vertical stacks, image areas and spotlights.

| Specimen | small range | medium range | large range |
|---|---|---|---|
| element-badges | 0.94–7.29% | 0.38–2.22% | 0.04–0.50% |
| element-badges-sharp | 1.07–7.84% | 0.38–2.18% | 0.04–0.45% |

Large images showed no wrapping, width or shrinking differences. In each composer only one body line in a normal card exceeded the threshold (horizontal +0.52 pt, vertical −0.22 pt). Measurable badges stayed within 0.5 pt. We inspected four standard and five sharp frames visually where the spotlight obscured ink separation. Contain images now anchor badges to visible edges computed from image dimensions. Spotlight margins include badge bounds. Google checks covered landscape and portrait images with `margin: 0.02`. Shared renderer constants stayed unchanged.

Google reduced p1's 3.5×2 in contain frame to a centered 2×2 in frame (x +54 pt, w −108 pt) and similarly adjusted p4 to image aspect ratios. Visible images and badges matched. Only Google's page-number placeholders differed on p2 and p3. We saved three PNG sizes and medium geometry in `fixtures/compare/element-badges{,-sharp}/` and updated only these two specimens' expectations. Other references and tolerances stayed fixed.

## Reference fixtures

`fixtures/compare/` holds lossless Google PNGs at small, medium and large and geometry in `medium/presentation.json` with temporary image URLs removed. `packages/cli/test/compare.test.ts` checks all pages offline against `fixtures/compare/expected.json`.

The original Google images came from copies of `template <theme> --from-base` on 2026-12-03. `new` uses the same blank pptx. The template command was removed on 2026-12-06.

| Name | Input | Theme |
|---|---|---|
| `parity` | `fixtures/parity/deck.json` (21 pages) | navy |
| `samples` | `fixtures/samples/deck.json` (22 pages) | navy |
| `parity-white` and `parity-blue` | `fixtures/parity/deck_themes.json` (8 pages, no explicit theme) | white and blue |
| `parity-layouts` | `fixtures/parity/deck_layouts.json` (10 pages covering layouts, footer, areas, backgrounds and fit) | `fixtures/parity/themes/layouts.json` |
| `badges` | `fixtures/parity/deck_badges.json` (3 pages with top-right badges on a body page, cover and spotlight) | navy |
| `element-badges` and `element-badges-sharp` | `fixtures/parity/deck_element_badges.json` (4 pages each covering badges, image areas, spotlight and contain) | navy |

Earlier versions appended the deck suffix `｜Internal Only` to the footer. `compare.test.ts` reproduces that footer with `© Example｜Internal Only`. The `badges` deck built on 2026-12-07 uses `© Example`. On samples p7, applying list `markColor` to numbered circles explains the documented color difference in `expected.json`.

Saved decks use a 0.1 in radius, matching the product default. `tools/compare_samples.ts` pins the capture radius per deck so future defaults cannot change the comparison. Both element badge sets were recaptured at the current radius. Tolerances stayed unchanged.

We retired the five-page `parity-template` specimen of company cover and divider decorations when template-based builds ended on 2026-12-06.

On 2026-12-03 we rebuilt all three sizes with separate backgrounds and rectangular text frames. Only cylinders (parity p4 and p14–16, white and blue p4) and chevrons (samples p3, CHEVRON and HOME_PLATE) changed visually. Previously Google inset the text according to the shape, such as below a cylinder lid. Overlaid text frames now match local positions. Other image files were identical.

On 2026-12-06 we refreshed just the Gantt pages (parity p13, samples p15 and p19) from `new`, including all sizes and the corresponding `medium/presentation.json` pages. Accounting for empty header cells shifted bars, milestones and today's line down (#29).

That day we also measured wrapped English words and final cell line height, rebuilt parity-blue p6 and refreshed its images and geometry. Two other pages with different Gantt headers and bodies confirmed table and overlay alignment on Google (#29).

- Reject pixel differences more than 0.2 percentage points above the expected value per page and size. After improvements run `KUMU_UPDATE_COMPARE=1 bun test packages/cli/test/compare.test.ts` to refresh numbers while retaining `notes`.
- Reject any structural difference from expectations, including improvements, until reviewed and refreshed.
- Record visible differences in `notes` by likely owner (`svg`, `google`, `engine`). Shared notes belong at the top level.

Historical pixel difference ranges with medians in parentheses follow.

| Specimen | small | medium | large |
|---|---|---|---|
| parity (20 pages) | 0.48–10.72% (3.33%) | 0.53–3.07% (1.60%) | 0.08–0.70% (0.35%) |
| samples (22 pages) | 0.20–9.80% (2.40%) | 0.26–3.08% (1.50%) | 0.05–0.63% (0.30%) |
| parity-white (8 pages) | 0.92–7.72% (3.35%) | 0.55–3.01% (1.61%) | 0.08–0.48% (0.42%) |
| parity-blue (8 pages) | 0.60–5.66% (2.83%) | 0.25–1.59% (1.28%) | 0.08–0.51% (0.33%) |
| parity-layouts (10 pages) | 0.75–5.21% (2.96%) | 0.49–2.14% (1.14%) | 0.09–0.53% (0.21%) |

On 2026-12-04 excluding final line spacing from cell height reduced sums over six specimens at large from 23.05% to 22.34%, medium from 108.90% to 108.75% and small from 245.38% to 245.31%. Only parity and samples p10 changed, improving at every size. The preceding [horizontal inset calibration](rendering.md#horizontal-text-insets-2026-12-03-large) on 2026-12-03 reduced large from 27.67% to 23.05% and medium from 116.24% to 108.90%. Small rose from 243.28% to 245.38%, with increases within 0.14% on 29 pages. Earlier large-image work covered table row heights, bullets, cylinder lids and line spacing.

## Differential testing with a holdout corpus

Calibration specimens alone cannot demonstrate wrapping on unseen text. Keep the corpus out of value selection in tune-svg-google. Check it only after choosing values. A seed used to diagnose and fix a difference loses holdout status. Generate fresh seeds for the next independent check.

`gen_corpus.ts` and `gen_fit.ts` require `--out` pointing to an empty or nonexistent directory. Both reject existing contents before writing. Regenerate elsewhere and replace only the necessary files. Confirm that saved images cover every built page.

- `bun packages/slides-google/tools/gen_corpus.ts --seed <N> --out fixtures/corpus/<N>` produces 21 pages of 4×4 frames (336 total) per seed. Random choices cover 9–24 pt, bold, alignment, line spacing, fill, monospace, Latin, katakana, Japanese, mixed text and numbers. For Latin, katakana and mixed frames, 60% fall within ±1.5 pt of an engine break. `frames.json` records conditions and signed `margin` in pt to a changed break, negative for narrowing and positive for widening. Remeasurement on 2026-12-04 matched repeated text by occurrence.
- On 2026-12-04 two 63-page `new` attempts timed out after about eight seconds on a 5.4 MB page batchUpdate. Splitting into 21 pages (1.8 MB) succeeded.
- Google images and geometry from `template navy --from-base` on 2026-12-04 went to `fixtures/compare/corpus/<N>/large`. Seeds 1–3 exposed the four engine issues below. Seeds 4–6 held out data for the corrected engine.
- `compare.test.ts` uses `--text` to compare non-`moved` findings and unmeasurable frames (page, frame, type and text prefix) with `fixtures/compare/corpus/expected.json`. Additions and removals both fail. Refresh intentional changes with `KUMU_UPDATE_COMPARE=1`. The same tests cover `fixtures/fit` and `fixtures/compare/fit` used for [line fitting](rendering.md). Total runtime was about 50 seconds.

On 2026-12-04, 992 of 1,008 frames from seeds 1–3 were measurable. Visual inspection of 25 `wrap`, `wrap?` and `width` differences confirmed 22 real differences and three measurement errors.

- Four long Latin words needed to start on the next line before splitting. Google produced “private / throughpu / t” where local output had “private thr / oughput”. The engine now follows Google.
- Two currency cases required keeping ¥ with the next number, as in “cost per month / ¥480,000”.
- One bold Cascadia Mono case required regular weight to match Google.
- Fifteen differences within 1 pt of a break went in both directions. A single margin could not fix them. `fixtures/fit` measurements led to the earlier 0.83 kerning factor in [rendering.md](rendering.md).
- Two trailing commas (“dashboard,” and “build,”) fell outside the line band. A detached kana stroke overlapped its body by only one pixel. Each produced a spurious extra Google line. `bands` in `compare/text-lines.ts` now joins bands up to 1.25 times glyph height with overlap as small as 0.1 em.

The following table records the corrected predictor on holdout seeds 4–6 (2026-12-04). We fixed repeated-text matching and recomputed margins without changing saved sources or Google images. Because seeds 1–3 were also remeasured, old per-margin comparisons are unavailable.

| Distance to engine break (`margin`) | Seeds 4–6 |
|---|---|
| Over 3 pt | 0 / 692 |
| 1–3 pt | 0 / 132 |
| 0.5–1 pt | 0 / 87 |
| Within 0.5 pt | 17 / 88 (17 / 55 within 0.3 pt) |

On 2026-12-05 the CLI began [sending explicit breaks](rendering.md#sending-line-breaks-to-google). Rebuilding seeds 1–6 (126 pages) and fit (27 pages) with `\v` and refreshing large images yielded zero `wrap` and `wrap?` differences. Only unmeasurable frames and a spurious `width` on seed 5 p1 remained.

Visual checks of the previous predictor's 18 findings on seeds 4–6 confirmed 17 real differences and the seed 5 p1 segmentation error. Every real difference lay within 0.3 pt of a break, with Google wrapping both earlier and later. This matched the residual fit error (8 of 396 frames), which required exact Google metrics to resolve.

## Reference size

Calibrate at large (1600×900). Google's downsampling accounted for most medium (800×450) differences across 41 parity, white, blue and template pages with distance tolerance 0.25% at both sizes.

| Comparison | Median pixel difference |
|---|---|
| Google medium vs local medium | 1.82% |
| Google medium vs half-size Google large | 1.27% |
| Local medium vs half-size local large | 0.33% |
| Both large images at half size | 0.58% |
| Google large vs local large | 0.51% |

- Google sharpens medium images, producing dark glyph outlines without moving text. Local layout changes cannot remove this difference.
- Large differences (0.51%) closely matched halving both large images (0.58%). Medium exaggerated differences on monospace-heavy parity p8 and p17.
- PNG compression kept large files to about 1.2 times medium size. Comparison took about 3.5 times longer (5.5 seconds for 20 parity pages).

In this run only Google's SLIDE_NUMBER placeholders differed structurally (53 across specimens, down from 2,404 differences before rebuilding). Positions, sizes and API table heights matched. Even for rows expanded during rendering, `rowHeight` retained the unexpanded value. Inspect rendered row heights and connector lines through pixel differences.

### Main differences in `expected.json` notes

- SVG glyph shapes and weights differ by about one pixel across pages. #6 aligned baselines. Local output omits page numbers.
- SVG differences include link underlines on parity and samples p10, connector tips and icon color on parity p17. resvg produces rough edges when shrinking 512 px icons. Browsers and Google smooth them.
- Google inherits page-number placeholders from layouts. `presentation/simulate.ts` omits them.

- [Large-image calibration](rendering.md) aligned table expansion, bullet diameter and position, undarkened cylinder lids and line spacing below text.
- #18 implemented `RIGHT_TRIANGLE`, previously rendered as a rectangle in company template decorations.
- #18 also aligned small kana and prolonged sound mark restrictions, kerning and fit on parity p19 and p20. See [rendering.md](rendering.md).

## Remaining work

- After rebuilding a specimen or changing a theme, refresh images with `googleReference(pid, { size, out: "fixtures/compare/<name>/<size>" })`. Remove duplicate small and large `presentation.json` files when identical to medium.
- Rough resvg scaling of 512 px icons remains visible in local raster output and comparisons. Browsers are unaffected.
