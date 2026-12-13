# Google Slides, Drive and browser integration checks (#4)

This record covers behavior beyond fixtures and mock APIs. The original run used only the distributable 17-page `fixtures/parity/` deck in a dedicated test folder.

## Shared renderer verification (2026-12-08)

With permission, we created a [test folder](https://drive.google.com/drive/folders/1IPbg6ur0VKuf6A8Z8QANMCkazpln2-Do) under My Drive and exercised the real APIs.

- Slides passed all 11 tests using `KUMU_TEST_DRIVE_FOLDER_ID=<folder-id> bun test packages/cli/test/live.test.ts`. Coverage included creation, incremental updates, notes, comments, manual changes, concurrent edits, failure cleanup, large PNGs and code imports.
- Docs passed both tests using the same variable and `bun test packages/docs-google/test/live.test.ts`. Coverage included creation, text matching, unchanged builds, covers, lists, quotes, tables, code and images.
- For a [two-page background specimen](https://docs.google.com/presentation/d/1Ty8N0L-UYZktqwkTcThJ-MwvNmDa_MfWz1lRQha_DtM/edit), we compared `presentations.get` → `fromGooglePresentation` → shared SVG with Google's large PNGs. Pixel differences were 0.00% for the background alone and 0.08% with text in two positioned placeholders. The square image stretched across the page. Only `packages/slides-google/test/decode.test.ts` covered omission of unpositioned placeholders because Google returned none.
- On a temporary copy we sent the `stretchedPictureFill` request from `fromGooglePresentation` → `resolveTextLayout` → `encodeGoogleSlides` to Google. Switching to a solid background and restoring the image reproduced every pixel of the original 1600×900 Google PNG. We confirmed `trashed: true` for the copy (`tmp/calibration-20261208/native-background-roundtrip.json`).
- The tests trashed temporary decks and documents. The Drive API confirmed six remaining decks, five for comparison and one for backgrounds.

## Environment (2026-12-03)

| Item | Value |
|---|---|
| TypeScript | `main` at 969bc08 plus the fixes below |
| Python | ai-desktools 8e99259, `skills/build-slides/scripts/`, read-only, as used to export `fixtures/python/` |
| Runtime | macOS 26.7, Bun 1.2.20, Python 3.11 |
| Browser | Chrome 158 via chrome-devtools |
| Google | gcloud ADC (`authorized_user`). Python required the same quota project in `desk.toml` under `[google] quota_project` to avoid a Drive 403. |

## Reproduction

### Opt-in Google tests

```sh
KUMU_TEST_DRIVE_FOLDER_ID=<test-folder-id> bun test packages/cli/test/live.test.ts
KUMU_TEST_DRIVE_FOLDER_ID=<test-folder-id> bun test packages/docs-google/test/live.test.ts
```

Supply just the destination folder ID from `https://drive.google.com/drive/folders/<ID>`. There is no fallback to the Drive root.

Without `KUMU_TEST_DRIVE_FOLDER_ID`, `bun test` and public CI skip Google calls and require no credentials or Google writes. The tests take about 90 seconds, build from scratch and trash the resulting decks. They verify the following behavior.

1. `new` builds 21 pages in a blank deck and leaves no temporary image files in `tmp_images` under My Drive.
2. With unchanged inputs, `plan` schedules no rebuild.
3. Editing one page and another page's notes rebuilds only the first page, preserves unaffected IDs and notes, and updates Drive's `kumu_slide_revision` app property.
4. Unresolved comments stop all writes.
5. A subsequent edit (adding a shape through the API) blocks updates, appears in `plan` under `screen` and allows rebuilding with `--force`.
6. The theme, page and note batch updates each use `writeControl.requiredRevisionId` from the preceding response.
7. An edit between theme and page updates stops the page write with `does not match the latest revision`, prevents the notes write and blocks the next `apply`.
8. On an unreadable image URL, `new` trashes the new deck and cleans up temporary files.
9. `thumbnails --size large --lossless` writes 1600×900 PNGs.
10. Google receives inline code, selected lines from files and JSON. Edits outside a selected range cause no change. Edits inside it rebuild just that page.

### Historical manual comparison with Python (2026-12-03)

Python parity ceased to be a goal on 2026-12-04. The commands and results below describe that revision only. Page hashes and appProperties keys have changed since then. A Python deck may now require rebuilding. For decks containing only old keys, copy manual edits back to the source first because `apply` skips the on-screen edit check.

Place `desk.toml` in the Python workspace and set `DESK_CONFIG=` to bypass `~/.desk.toml`.

```toml
[brand]
copyright = "© Example"
company = "Example"

[drive]
desk = "<test-folder-id>"

[google]
quota_project = "<ADC quota_project_id>"
```

```sh
S=<ai-desktools>/skills/build-slides/scripts
B=(--copyright "© Example" --company Example --assets $PWD/fixtures/assets)
# Templates
bun packages/cli/src/slides.ts template navy --from-base --folder <folder> "${B[@]}"
(cd <workspace> && DESK_CONFIG= python3 -I $S/template.py navy --from-base)
# Build the specimen. For Python, copy fixtures/parity into build/ first.
bun packages/cli/src/slides.ts new <TS-template> <folder> 20261203_parity-ts fixtures/parity/deck.json "${B[@]}"
(cd <workspace>/build && DESK_CONFIG= python3 -I $S/build_slides.py new <folder> 20261203_parity-py --theme navy)
# Compare presentations.get and Google images.
bun tools/live_compare.ts <Python-deck> <TS-deck> --out /tmp/compare
# Plan each deck using the other implementation.
bun packages/cli/src/slides.ts plan <Python-deck> fixtures/parity/deck.json "${B[@]}"
(cd <workspace>/build && DESK_CONFIG= python3 -I $S/build_slides.py plan <TS-deck>)
```

`tools/live_compare.ts` normalizes ID definitions and references (including list keys), top-level presentationId, revisionId and title, and temporary image URLs. It compares values and individual pixels, preserving accessibility titles, body text, notes and external links. The specimen hashes in `packages/slides-google/test/google.test.ts` came from Python in the same workspace. As in `tools/export_google.py`, set `B.new_run = lambda: "r0"`, then call `B.deck_context`, `B.load_make`, `B.phrase_prefetch`, `B.Deck`, `B.resolved` and `B.pages_of`. Since 2026-12-03, `fixtures/slides/parity.json` stores hashes from TypeScript.

#### Update the Python deck with TypeScript

Run from the repository root with exclusive access to the Python test deck, using `B` and the absolute `S` from above. Edit only the page 6 title and page 5 notes in a temporary copy of `fixtures/parity/`.

```sh
PY_DECK="<Python test deck ID>"
PY_BUILD="<absolute path to the Python test build folder>"
CHECK=$(mktemp -d /tmp/kumu-parity-update.XXXXXX)
cp -R fixtures/parity/. "$CHECK/"

snapshot() {
  bun --eval '
    import { request, SLIDES, DRIVE } from "./packages/slides-google/src/google/request.ts";
    import { noteText, revision, STAMP } from "./packages/slides-google/src/google/notes.ts";
    const pid = process.argv[1];
    const p = await request("GET", `${SLIDES}/${pid}?fields=slides(objectId,slideProperties(notesPage))`);
    const f = await request("GET", `${DRIVE}/files/${pid}?fields=appProperties&supportsAllDrives=true`);
    console.log(JSON.stringify({ stamp: f.appProperties?.[STAMP], revision: await revision(pid),
      slides: p.slides.map(s => ({ id: s.objectId, notes: noteText(s) })) }));
  ' "$PY_DECK"
}
snapshot > "$CHECK/before.json"

bun --eval '
  import { readFileSync, writeFileSync } from "node:fs";
  import { join } from "node:path";
  for (const [file, edit] of [
    ["cards.json", p => { p.title += " (updated)"; }],
    ["markup.json", p => { p.speakerNotes = "Changed notes only."; }],
  ]) {
    const path = join(process.argv[1], file), p = JSON.parse(readFileSync(path, "utf8"));
    edit(p); writeFileSync(path, JSON.stringify(p));
  }
' "$CHECK"
bun packages/cli/src/slides.ts build "$PY_DECK" "$CHECK/deck.json" "${B[@]}" > "$CHECK/result.json"
snapshot > "$CHECK/after.json"

bun --eval '
  import assert from "node:assert/strict";
  import { readFileSync } from "node:fs";
  import { join } from "node:path";
  const read = name => JSON.parse(readFileSync(join(process.argv[1], name), "utf8"));
  const a = read("before.json"), b = read("after.json"), r = read("result.json");
  assert.deepEqual(r.rebuilt, [6]); assert.deepEqual(r.notes_rewritten, [5]);
  assert.equal(a.slides.length, 17); assert.equal(b.slides.length, 17);
  for (let i = 0; i < 17; i++) {
    if (i === 5) assert.notEqual(a.slides[i].id, b.slides[i].id);
    else assert.equal(a.slides[i].id, b.slides[i].id);
    if (i === 4) assert.equal(b.slides[i].notes, "Changed notes only.");
    else assert.equal(a.slides[i].notes, b.slides[i].notes);
  }
  assert.ok(a.stamp); assert.equal(a.stamp, a.revision);
  assert.ok(b.stamp); assert.equal(b.stamp, b.revision); assert.notEqual(a.stamp, b.stamp);
  console.log("Rebuilt p6, updated p5 notes, preserved other IDs and notes, updated stamp");
' "$CHECK"

# Apply the same edits to the Python test source and inspect the updated deck.
cp "$CHECK/cards.json" "$CHECK/markup.json" "$PY_BUILD/"
(cd "$PY_BUILD" && DESK_CONFIG= python3 -I "$S/build_slides.py" plan "$PY_DECK")
```

Python's final `plan` returned no rebuilds. TypeScript returned `rebuilt: [6]` and `notes_rewritten: [5]`. The new stamp matched the current Drive revision. `$CHECK` retained snapshots and edited sources. Trash the test deck and template after checking.

### Manual browser checks

```sh
bun packages/cli/src/slides.ts html fixtures/parity/deck.json --out /tmp/view "${B[@]}"   # file:///tmp/view/index.html
bun packages/cli/src/slides.ts live /tmp/parity/deck.json --port 8765 "${B[@]}"  # Edit a copy in the open slideshow.
```

To simulate a missing font, copy fonts into an isolated `KUMU_HOME` under `cache/fonts`, replace one with a corrupt file and regenerate the HTML.

## Results

### Python and TypeScript

| Check | Result |
|---|---|
| Build requests without Google | All 4,892 values matched |
| `template navy --from-base` | Six identical pages, zero pixel difference, matching Drive name, description, properties and stamp |
| `new` | Zero pixel difference on all 17 pages. Only the page 3 ID differed (fix 1 below). |
| TypeScript `plan` on the Python deck | All 17 pages retained after the fix |
| TypeScript `build` with changed page 6 title and page 5 notes | Only page 6 rebuilt and page 5 notes rewritten. All other IDs and notes retained. Stamp advanced. |
| Python `plan` after the TypeScript update | No rebuilds |
| `build` after one theme change (GA) | Both updated GA in the master and rebuilt only page 7 (358 requests). Only Google-assigned notes ID numbers differed. Zero pixel difference. |
| Unresolved comments | Both stopped with the same message |
| Failed `new` batch update | Both trashed the copy, deleted temporary files and identified `requests[42].createImage` |

### Google behavior

- The last Drive `revisions` ID advanced immediately after an API batch update. `guard` correctly recognized the build.
- Adding or deleting comments left the stamped revision unchanged. Removing comments allowed rebuilding.
- Failed batch updates applied no changes. Failed `build` on an existing deck preserved page IDs, notes and stamps.
- Sending a stale revision after a concurrent edit returned 400 `INVALID_ARGUMENT` with “The required revision ID '...' does not match the latest revision.”

### Browser

| Check | Result |
|---|---|
| Open `index.html` via `file://` | Rendered 17 pages and loaded embedded Noto Sans JP and Cascadia Mono at 400 and 700 without console errors |
| Navigation | Left, Right, Home and End stopped at the edges. Opening or changing the URL to `#p8` selected page 8. |
| Notes | N toggled page-specific notes with an empty state |
| Full screen | F toggled full screen |
| Missing font | Only pages using the unreadable font (page 8, monospace) reported missing Cascadia Mono 400 |
| Strict CSP | Blocked external images, inline scripts and styles |
| `live` | Editing JSON refreshed the current page in place. Invalid JSON returned HTTP 500 with a message. Fixing it restored the view. |

## Fixes from this run

1. **Bullet indent hashes** (`packages/slides-google/src/google/pyjson.ts`). Python kept `pt(size * 1.3)` and `pt(size / 2)` as floats. JavaScript serialized the latter as `7` for 14 pt bullets, while Python wrote `7.0`. That changed the hash and rebuilt unchanged Python pages. Serializing `indentStart` and `indentFirstLine` magnitudes as floats fixed it. No fixtures used an even bullet size. **Decks built by TypeScript before this fix rebuilt affected pages once on the next build.**
2. **API errors** (`packages/cli/src/slides.ts`). Reporting just status, URL and response body removed the Bun stack trace and matched Python.

## Limits of the evidence

- After the run we fixed structural comparisons that erased ID-like text and element titles. Only offline regression tests covered the fix. Image comparison was unchanged.
- Python and TypeScript were compared on Google only with navy. White and blue matched `fixtures/python/` values and were included in [local vs Google comparisons](compare.md).
- This run did not measure local SVG vs Google. See [#5](compare.md) for measurement and #6 for tuning.
- Like Python, `build` rejected theme name changes in deck.json and directed users to `new`.
- For third-party themes with no local file, #11 matched Python defaults and left the master alone. Only mock API tests (`compat.test.ts`) covered this.
- Only mock tests covered concurrent edits between completing the build and writing the stamp.
- API batch updates simulated manual edits. Drive revision timing for human edits in a browser was unverified.

## Additional card edge check (2026-12-04)

On a copy of the My Drive reference deck we retained 20 pages and added `card_edges.json` as page 21 (116 requests). Visual and structural checks covered left and top bars, color, numbers, dark backgrounds and item spacing. Card and bar positions and sizes matched. Only Google's page-number placeholder differed. Refreshing small, medium and large references left all 20 previous pages unchanged. New page pixel differences were 3.53%, 1.23% and 0.17% respectively.

A full rebuild from a blank template timed out during external image transfer. The CLI trashed the failed copy. The results above came from updating a copy of the existing reference deck.
