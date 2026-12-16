# Named page layouts

This document records implementation decisions for `pageLayouts`. Update the [theme](../skills/kumu-slides-composers/references/themes.md) and [component](../skills/kumu-slides-composers/references/components.md) references when keys or defaults change.

Public JSON calls a section divider `divider`. Internal names and theme markers use `section`. `themeLayoutNames` translates them when loading a theme.

On December 6, 2026, kumu retired Google templates. `kumu new` starts from a blank PPTX. Cover and divider content goes in the layout's `content` area. Theme entries `cover` and `divider` define patterns with `pageLayout`, `tone` and `backgroundColor`. This removed the `ai-deck-factory layout=…` marker, pattern width `w`, `measured()` and `alignDecor`.

## Implementation as of December 3, 2026

Adding named layouts, footers, areas, backgrounds and image fit preserved requests, `local.json` and page hashes for decks omitting the new keys. Tests passed without `KUMU_WRITE_FIXTURES`. Changes affected the allowed-key error in one `fixtures/spec/cases.json` case, the brief in `misc.json`, the unknown theme key message and `fixtures/slides/schema.json` (originally Python's `schema.json`).

- [layouts.ts](../packages/elements/src/layouts.ts) defines and validates theme layouts and footers. [page-layout.ts](../packages/slides-core/src/layout/page-layout.ts) places them and reports warnings. Consumers include `theme.ts` (`state.layouts`, markers, `numberPlace`, `numberReqs`), `layout/scene-builder.ts` (layout, fit and background), `spec/layout-page.ts` (body, areas and background), `lint.ts`, `presentation/simulate.ts`, `page-svg.ts` and `google/build.ts`.
- Tests include [layouts.test.ts](../packages/slides-google/test/layouts.test.ts), `google.test.ts` (cover image reuse, resending and page ownership), `template.test.ts` (pattern layout and page number box) and `role-colors.test.ts`.
- The ten-page specimen `fixtures/parity/deck_layouts.json` uses `fixtures/parity/themes/layouts.json` and color bands under `fixtures/parity/img/`. Google references live in `fixtures/compare/parity-layouts` ([comparison](compare.md)).

## Implementation details

- `cover.speaker` defaults to `{x: 0.6, y: 6.25}`, 12 pt, title color and title width unless overridden. In inches, `image-left` places the image at `{0, 0, 6.667, 6.95}` and text at x 7.067 with width 5.663. `image-right` uses `{6.667, 0, 6.667, 6.95}` and text at x 0.6 with width 5.663.
- Overlapping footer items and layouts crossing the footer rule produce build warnings (`json/build`, page 0). There is no standalone theme lint.
- Resolved output includes `pageLayout` and `background` only when specified. Background images use resolved paths. Area elements enter `els` at `<page>.areas.<name>[i]`.
- On dark body pages, `TONES.dark` supplies the cover colors for title, kicker, lead and footer. Body components retain their own colors.

## Google measurements on December 3, 2026

The temporary template and deck folder was moved to trash after testing.

- `fit: cover` crop offsets matched local calculations within 0.0001. Google may return explicit zero offsets such as `leftOffset: 0` where local output omits them.
- `SEND_TO_BACK` places the background and translucent rectangles below the page number in the specified order. After replacement, `sourceUrl` matches the URL given to `replaceImage`. A second build changing only the cover reused the real image and transferred only a placeholder.
- Google returns a 3,000,000 EMU square for page numbers with a four-decimal scale. A height of 256032 EMU becomes 255900. Position checks allow a 0.0005 in difference.
- Four extra bytes after the first PNG chunk made a placeholder unreadable to Google despite successful local decoding. Tests check chunk order.
- Pixel differences ranged from 0.59–2.22% at medium and 0.14–0.62% at large. Geometry differences came from Google trimming contain boxes to the image aspect ratio and rounding the page number box.
