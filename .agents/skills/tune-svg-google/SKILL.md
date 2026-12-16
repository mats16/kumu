---
name: tune-svg-google
description: Tune HTML slides, local WebP and SVG rendering against Google Slides. Measure direct DOM screenshots and saved Google images, isolate layout and rendering differences and verify each change. Use for visible rendering differences, unexpected compare results or changes to fixtures/compare/expected.json.
---

# Match HTML, WebP and SVG to Google Slides

Read [comparison methods and current values](../../../docs/compare.md) and [line layout, fonts and calibration](../../../docs/rendering.md) first. This guide covers the order of operations and common pitfalls.

## Setup

- Compare offline against `fixtures/compare/<sample>/{small,medium,large}`. The five calibration sets are parity, samples, parity-white, parity-blue and parity-layouts. See the input table in compare.md.
- Choose values using **large (1600×900)** images. Google's sharpening affects medium images. Use small and medium to check for regressions.
- Use Bun 1.4.5 and run `bun install` first if the worktree lacks dependencies.

## HTML slides

Read [HTML architecture](../../../docs/html-slides.md). Choose the comparison by output.

- Viewer, Live and standalone HTML build isolated DOM in `packages/viewer/src/html-slide.ts`. The Node compiler in `packages/slides-html/src` computes text breaks, placement, theme and resolved styles. Only the screenshot check below needs Chrome.
- WebP uses the same layout through SceneDeck, SVG, resvg and compression. `compare --browser` rasterizes **SVG** in Chrome, even for HTML input. Its browser result cannot measure the HTML viewer. `pixels.gslides` also excludes WebP compression.
- Google receives editable text, tables and shapes plus rasterized decorations. Match the source, CSS, assets, fonts, branding and compiler revision used to publish the reference. A Grid-based deck from the earlier Chrome compiler can have different wraps and card heights. Diagnose stale references before changing constants.

Use the current [two-page specimen](../../../fixtures/html/example.html) or an isolated reproduction. Run from the repository root. Keep the reference directory separate from the local output. Supply the matching saved Google directory as `REF`. To obtain it from an existing matching deck, use the read-only command below with its ID. For a new test deck follow step 5 and use a disposable source copy with no destination metadata. Never apply changes to the original deck.

```sh
src=fixtures/html/example.html
work=$(mktemp -d)
cli=(bun packages/cli/src/cli.ts)
brand=(--copyright "© Example")
# With a matching Google presentation, fetch once. Skip these two lines for offline use.
"${cli[@]}" compare "$src" --presentation "${PID:?set the test presentation ID}" --size large --text --out "$work/ref" "${brand[@]}" > "$work/remote.json"
REF="$work/ref/google/large"

# Repeat with a fresh output directory per candidate.
out=$(mktemp -d "$work/trial.XXXXXX")
"${cli[@]}" compare "$src" --google "${REF:?set the saved large directory}" --text --out "$out" "${brand[@]}" > "$out/scene.json"
"${cli[@]}" html "$src" --out "$out" "${brand[@]}"
"${cli[@]}" render "$src" --size large --out "$out" "${brand[@]}"
bun packages/cli/tools/compare_html.ts "$out" "$REF" > "$out/dom.jsonl"
```

The [helper](../../../packages/cli/tools/compare_html.ts) opens a locally generated viewer, waits for fonts and images and saves `html-p-NN.png`. Use only a trusted generated viewer. Each JSON line gives mismatch fractions for `htmlGoogle`, `htmlWebp` and `webpGoogle` using the shared tolerance. Compare per page and inspect the images. A difference of 0.003 is 0.3% of pixels under that metric. Repeat at medium with matching images and omit `--text`. Check small with the regular scene comparison only. Google may deliver 200 × 112 while local WebP uses 200 × 113.

- When just HTML drifts, inspect computed styles inside the shadow root, font loading and inherited defaults. Check table column widths, text baselines, line height and margins. Keep the style allowlist restrictive. Regenerate the viewer with `bun tools/gen_web.ts` after browser code changes **before** producing the next standalone file.
- When both local paths diverge from Google, check structure and `--text` first. Verify measured wraps and authored breaks, 1280 × 720 CSS pixels to 960 × 540 points, and native table insets. Changes affecting Google requests require a fresh matching reference. Keep previously published decks and JSON page hashes intact.
- For DOM-only changes, record before and after in docs/rendering.md. Leave the JSON calibration fixtures alone. Run `bun test packages/cli/test/html-slides.test.ts packages/slides-google/test/html-input.test.ts` and the repository checks in step 6. For shared renderer changes also run the SVG procedure below.

## 1. Measure the SVG baseline

```sh
# Sum large pixel differences by specimen.
jq -r 'to_entries[] | select(.value|type=="object") | "\(.key) \([.value[].large]|add*100|.*100|round/100)%"' fixtures/compare/expected.json
# Per-page results and Google, local and difference images in tmp/cmp/compare-p-NN.webp.
bun packages/slides-google/tools/compare_pages.ts parity --pages 4 --out tmp/cmp
# Measure wrapping, positions, scale and non-text pixel differences on large images.
bun packages/slides-google/tools/compare_pages.ts parity --text --out tmp/cmp
```

- `compare_pages.ts` uses the same theme, template and asset setup as `compare.test.ts` for each JSON sample and defaults to large. Use `kumu compare` for HTML sources.
- Inspect the three panels from left to right. They show Google, local and a faded Google image with different pixels in red. Narrow to one page with `--pages` for details.
- `--text` adds non-text difference, measured and unmeasured frames, line findings and dx/dy to each page summary. It lists `wrap`, `wrap?`, `width`, `range`, `moved`, `shrink?` and unmeasurable frames. Blue outlines identify affected frames in the image. See [line comparison](../../../docs/compare.md#line-comparison---text).
- Start with the largest differences. Check `notes` in `expected.json` for known limitations such as missing page numbers and one-pixel glyph edge differences. Leave those aside.

## 2. Identify the responsible layer

Classify red areas using the same `cause` categories as `notes`.

| Layer | Difference | Implementation | Refresh Google images? |
|---|---|---|---|
| svg | Shapes, lines, bullets, cylinder lids, image scaling | `packages/render/src/node-svg.ts` draws the comparison pixels | No |
| engine | Wrapping, baselines, spacing, table heights, line breaking, kerning | `packages/core/src/scene.ts` (`resolveTextLayout`, `wrapRuns`, `layoutParagraphs`) and `packages/core/src/font.ts` for widths | No |
| design | Element positions and sizes. A shared error produces no difference. | `packages/slides-core/src/` under `spec/`, `layout/` (`SceneBuilder`), `theme.ts` and `packages/elements/src/composers/` | Yes, see step 5 |
| google | Google-only elements such as page numbers | Record in `notes` and leave unchanged | — |

- Check text with `--text` first. Page medians of `dx` and `dy` reveal global shifts. Inset errors reverse direction between left and right alignment. `outsideText` isolates shape differences. Treat `shrink?` as provisional.
- For `wrap` or `wrap?` inspect line fitting (`FIT`, `NO_START`, kerning). With matching lines, vertical `moved` offsets suggest line height or baseline and horizontal offsets suggest insets, advances or kerning.
- Verify behavior absent from saved images, such as a new shape, on Google (step 5).

## 3. Measure one change at a time

1. Save the current `expected.json` including uncommitted edits and `notes`. Stay in the same shell.
   ```sh
   tuning_baseline=$(mktemp "${TMPDIR:-/tmp}/kumu-compare-baseline.XXXXXX")
   cp fixtures/compare/expected.json "$tuning_baseline"
   ```
2. Change one value. Try three to five candidates for numerical parameters, as in the baseline table in rendering.md. For each candidate measure every large specimen. For text changes add `--text` and record median dx/dy and line finding counts. Leave `expected.json` untouched during trials.
   ```sh
   for sample in parity samples parity-white parity-blue parity-layouts; do
     bun packages/slides-google/tools/compare_pages.ts "$sample"
   done
   ```
3. Record per-page differences and totals against `"$tuning_baseline"`. Minimize the **sum across all large specimens**. Reject improvements that regress other pages. Revert only your trial values for rejected candidates. Never restore fixtures with `git checkout`.
4. Rerun all specimens with `--size small` and `--size medium` for the chosen candidate. Compare every size and page with the original. Investigate any increase before accepting. Check regressions **without updating expectations**. The upper bound is the original expectation plus 0.2 percentage points.
   Only now inspect the `fixtures/corpus` holdout described in compare.md. Check for removed or new line differences.
   ```sh
   bun test packages/cli/test/compare.test.ts -t 'Google'
   ```
   The CLI resolves text before encoding and sends explicit `\v` breaks through `presentation/encode.ts`. See [rendering](../../../docs/rendering.md#sending-line-breaks-to-google). If breaks differ, test hypothesis H (Google's fit width is at most advances plus positive kerning) with `fixtures/fit` and `gen_kern_fit.ts`. Fixing a holdout finding retires that seed. Generate a fresh seed and build it on Google for independent verification (step 5).
   ```sh
   bun test packages/cli/test/compare.test.ts
   ```
5. Update expectations only after comparing the accepted candidate and checking regressions.
   ```sh
   KUMU_UPDATE_COMPARE=1 bun test packages/cli/test/compare.test.ts
   diff -u "$tuning_baseline" fixtures/compare/expected.json
   bun test packages/cli/test/compare.test.ts
   ```
   `diff` returns 1 for differences. Confirm only accepted measurements changed and existing edits and `notes` survived. Update mode assigns values before testing them, so run again without the flag. Keep the backup through final verification.

## 4. Check SVG rendering paths

- For JSON specimens compare the SDK renderer and the exported viewer using the same scene. Check `packages/core/test/scene.test.ts` for line layout and `packages/cli/test/scene.test.ts` for parity. Changes to pinned Google lines indicate divergence.
- For viewer dependencies including `@kumu/core/scene`, `node-svg.ts`, `renderer.ts`, `viewer.ts`, `webfonts.ts` and `html-entry.ts`, run `bun tools/gen_web.ts` to regenerate bundles. Scene code enters through node-svg and renderer. Verify with `bun test packages/cli/test/web-gen.test.ts`.
- Use `compare --browser "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"` or `compare_pages.ts --browser`. `drift` measures Chrome width minus engine width in pt independently of edge smoothing. `pixels.browser` compares Chrome with resvg. `pixels.gslides` compares Google with resvg and remains the primary metric.
- For browser-only differences hold engine and scene breaks, widths and positions fixed. Adjust `DomGlyphs` in `webfonts.ts`, CSS or `renderer.ts`. Changes to shared `node-svg.ts` must preserve or improve `pixels.gslides`.
- Chrome/resvg differences alone cannot assign fault. Investigate known resvg scaling artifacts such as rough icons in `raster.ts`.

## 5. Refresh Google references when needed

Design changes and new specimens can invalidate Google requests (`fixtures/slides/`) and saved images.

1. Regenerate `fixtures/slides/` with `KUMU_WRITE_FIXTURES=1 bun test` and run `bun test` again. Explain the change in the PR.
2. Rebuild the specimen on Google and refresh images. See [integration checks](../../../docs/live-check.md) and [remaining work](../../../docs/compare.md#remaining-work). This writes to Drive. **Confirm authorization and the dedicated test folder with the user before writing.**
   For an HTML source use the [CLI comparison](../../../docs/compare.md#reproduce-a-comparison). For a JSON specimen use the internal `googleReference` API with the matching test presentation ID. Verify the specimen and revision before replacing saved references.
   Fetch small, medium and large into `fixtures/compare/<sample>/<size>`. Keep `presentation.json` only in medium.

## 6. Record results

- Record resolved and remaining differences by owner (`svg`, `google`, `engine`) in `expected.json` under `notes`. `KUMU_UPDATE_COMPARE` preserves notes.
- Record the selected value and all measured candidates in docs/rendering.md. Update ranges and medians by specimen in docs/compare.md. Include the date and the large image size.
- Explain the measured reason in one short code comment, for example that 0.02 minimized the large Google image difference.
- Finish with `bun test` and `bunx tsc --noEmit -p .`.

## Constraints

- Do not adjust Google requests to match saved images. That can change the actual deck while both outputs still agree. Fix local rendering.
- Never choose values from small or medium scores.
- Do not edit `expected.json` numbers manually or widen `tolerance` or the 0.2 percentage point allowance to make tests pass.
- Keep `checkFonts` failures for missing fonts. Keep Chrome punctuation compression disabled (`text-spacing-trim`).
- Limit a PR to a single discrepancy in one layer.
