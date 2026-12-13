# Adding a component or setting

Google Slides is the reference for SVG and HTML. First check whether a [custom composer](../skills/kumu-slides-composers/SKILL.md) can express the change. Combinations of existing elements and changes to defaults can usually stay in a composer without new Google measurements. Add support to kumu for new JSON settings, previously unused Slides attributes or behavior that depends on available width.

## Who controls the geometry?

[ElementLayout](../packages/slides-core/src/spec/element-layout.ts) and the individual [element modules](../packages/slides-core/src/spec/elements/) calculate the position and size of every component without explicit coordinates. They stack the body, line up cards and route arrows. Google and SVG share those bounds. Slides provides no automatic layout and reading back a table omits the height of expanded rows ([comparison notes](compare.md)). Calculate the bounds before sending requests.

Google controls native details such as table row growth, dash spacing, actual text wrapping and Sheets charts. Send the type and contents without specifying inner coordinates. Reproduce the result in SVG.

| Change | Example | Google verification |
|---|---|---|
| Combine existing shapes, text, arrows, tables or images | New card arrangement | Check the allowance for text estimates. The SVG renderer often needs no changes. |
| Delegate internal layout to Google | Table or chart | Observe Google's rendering and reproduce it in `node-svg.ts`. |
| Use a new Slides attribute or request | New line style | Render on Google at least once. |

[measure.ts](../packages/slides-core/src/measure.ts) estimates the bounds of text-dependent elements such as cards and tables. Allow for measurement error when placing elements below them.

Canvas shares input notation and validation. Register supported types separately in the [Canvas schema](../packages/canvas-core/src/schema.ts) and size the boxes in [compile-node.ts](../packages/canvas-core/src/compile-node.ts). Adding a Slides component leaves Canvas unchanged.

## Implementation and verification

1. Define the input. The [shared schema](../packages/elements/src/spec/schema.ts) contains `SPEC_EL`, `SPEC_THEME`, `TABLE_CELL` and `LIST_ITEM`. The [slide schema](../packages/slides-core/src/spec/schema.ts) contains `SPEC_PAGE` and `SPEC_DECK`. Use camelCase keys, kebab-case enum values such as `round-rectangle` and named color roles. Reuse names like `fontSize` and `borderColor` consistently. Fonts and strokes use points, lengths use inches. Add new shared types to `SPEC_TYPE` and slide-specific types to `SLIDE_TYPES`. Each `SchemaType` in `@kumu/core/schema` combines validation, error description, JSON Schema and compact name. Use `color` for role names and test `ACCENT` with [role-colors.test.ts](../packages/slides-google/test/role-colors.test.ts). [spec.test.ts](../packages/slides-google/test/spec.test.ts) compares `specSchema()` with `fixtures/slides/schema.json` and `specBrief()` with `brief` in `fixtures/spec/misc.json`.
2. Resolve and place the component. Implement `check…`, `measure…` and `place…` in its element module and emit calls to `SceneBuilder`. Declare new arguments in [draw.ts](../packages/slides-core/src/spec/draw.ts). Derive JSON types from `SPEC_EL` (`BuiltinElement` in `composer.ts`, normalized `SpecElement` in `@kumu/elements/spec/types`). Register the component in `check`, `measure` and `placeInner` in `spec/element-layout.ts`. Trace settings through [page loading](../packages/slides-core/src/spec/read-pages.ts), [chapters and composition](../packages/slides-core/src/spec/compose-deck.ts), [page placement](../packages/slides-core/src/spec/layout-page.ts) and [theme validation](../packages/slides-core/src/theme.ts) to each consumer.
3. Create a `SceneNode` in points in [element-builder.ts](../packages/slides-core/src/layout/element-builder.ts). Add missing kinds or attributes to [the scene types](../packages/core/src/scene.ts).
4. Generate requests in [encode.ts](../packages/slides-google/src/presentation/encode.ts). [simulate.ts](../packages/slides-google/src/presentation/simulate.ts) models `presentations.get` for lint and compare. It silently skips unknown request types. Ensure `simulatePresentation()` retains every required value.
5. Draw in [node-svg.ts](../packages/render/src/node-svg.ts). Read attributes used by saved presentations in [decode.ts](../packages/slides-google/src/presentation/decode.ts). Match Google's native rendering. Run `bun tools/gen_web.ts` after rendering changes.
6. Append a page to `fixtures/parity/deck.json` to keep existing reference page numbers stable. Update the parity hash checks in [google.test.ts](../packages/slides-google/test/google.test.ts) and the expected page count in [live.test.ts](../packages/cli/test/live.test.ts). Preserve the existing Python-derived hashes and test new notation separately.
7. Build in a dedicated test Drive folder and calibrate with `kumu compare … --presentation <presentation>`. See [compare](compare.md) and [live checks](live-check.md).
8. Use `googleReference(pid, { size, out: "fixtures/compare/parity/<size>" })` to refresh all small and medium images and `medium/presentation.json` from the same presentation. Adding images alone causes page count mismatches. Omit the identical small JSON. Run `KUMU_UPDATE_COMPARE=1 bun test packages/cli/test/compare.test.ts` to refresh `expected.json`. Check that font availability allowed rendering tests to run. Record remaining differences in `notes` by cause (`svg`, `google` or `engine`). Subsequent regression tests run offline.

A new optional key should leave pages that omit it unchanged. If defaults, schema or layout change expected results, run `KUMU_WRITE_FIXTURES=1 bun test`, rerun `bun test` and explain the fixture changes in the PR.
