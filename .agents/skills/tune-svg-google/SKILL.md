---
name: tune-svg-google
description: Tune local SVG rendering against Google Slides. Measure saved Google images in fixtures/compare, identify the responsible layer, change one value at a time and record the result. Use for visible rendering differences, unexpected compare results or changes to fixtures/compare/expected.json.
---

# Match local SVG to Google Slides

Read [comparison methods and current values](../../../docs/compare.md) and [line layout, fonts and calibration](../../../docs/rendering.md) first. This guide covers the order of operations and common pitfalls.

## Setup

- Compare offline against `fixtures/compare/<sample>/{small,medium,large}`. The five calibration sets are parity, samples, parity-white, parity-blue and parity-layouts. See the input table in compare.md.
- Choose values using **large (1600×900)** images. Google's sharpening affects medium images. Use small and medium to check for regressions.
- Use Bun 1.4.5 and run `bun install` first if the worktree lacks dependencies.

## 1. Measure the baseline

```sh
# Sum large pixel differences by specimen.
jq -r 'to_entries[] | select(.value|type=="object") | "\(.key) \([.value[].large]|add*100|.*100|round/100)%"' fixtures/compare/expected.json
# Per-page results and Google, local and difference images in tmp/cmp/compare-p-NN.webp.
bun packages/slides-google/tools/compare_pages.ts parity --pages 4 --out tmp/cmp
# Measure wrapping, positions, scale and non-text pixel differences on large images.
bun packages/slides-google/tools/compare_pages.ts parity --text --out tmp/cmp
```

- `compare_pages.ts` uses the same theme, template and asset setup as `compare.test.ts` for each sample and defaults to large. `kumu compare --google` lacks a theme override for the white and blue specimens.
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
   The CLI sends explicit `\v` breaks through `breakLines` in `prepare-deck.ts` and `presentation/encode.ts`. See [rendering](../../../docs/rendering.md#sending-line-breaks-to-google). If breaks differ, test hypothesis H (Google's fit width is at most advances plus positive kerning) with `fixtures/fit` and `gen_kern_fit.ts`. Fixing a holdout finding retires that seed. Generate a fresh seed and build it on Google for independent verification (step 5).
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

## 4. Check all three local paths

- The CLI, `createRenderer` and `index.html` must render the same SVG from a scene. Check `packages/core/test/scene.test.ts` for line layout and `packages/cli/test/scene.test.ts` for parity. Changes to pinned Google lines indicate divergence.
- For viewer dependencies including `@kumu/core/scene`, `node-svg.ts`, `renderer.ts`, `viewer.ts`, `webfonts.ts` and `html-entry.ts`, run `bun tools/gen_web.ts` to regenerate bundles. Scene code enters through node-svg and renderer. Verify with `bun test packages/cli/test/web-gen.test.ts`.
- Use `compare --browser "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"` or `compare_pages.ts --browser`. `drift` measures Chrome width minus engine width in pt independently of edge smoothing. `pixels.browser` compares Chrome with resvg. `pixels.gslides` compares Google with resvg and remains the primary metric.
- For browser-only differences hold engine and scene breaks, widths and positions fixed. Adjust `DomGlyphs` in `webfonts.ts`, CSS or `renderer.ts`. Changes to shared `node-svg.ts` must preserve or improve `pixels.gslides`.
- Chrome/resvg differences alone cannot assign fault. Investigate known resvg scaling artifacts such as rough icons in `raster.ts`.

## 5. Refresh Google references when needed

Design changes and new specimens can invalidate Google requests (`fixtures/slides/`) and saved images.

1. Regenerate `fixtures/slides/` with `KUMU_WRITE_FIXTURES=1 bun test` and run `bun test` again. Explain the change in the PR.
2. Rebuild the specimen on Google and refresh images. See [integration checks](../../../docs/live-check.md) and [remaining work](../../../docs/compare.md#remaining-work). This writes to Drive. **Confirm authorization and the dedicated test folder with the user before writing.**
   ```sh
   kumu compare fixtures/parity/deck.json --presentation <deck-id> --size large --out cmp …  # Saves to cmp/google/large
   ```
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
