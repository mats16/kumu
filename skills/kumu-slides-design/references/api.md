# The design API

`import { defineDesign, QUIET_RULES, type Design, type DesignElement, type DesignNode, type ExpandContext } from "@mats16/kumu/compile";`

```ts
defineDesign({
  name: "acme",                       // recorded on Google decks (appProperties dslides_design)
  extends: "default",                 // a preset name or another design; omitted means "default"
  quiet: ["slides-visual-018"],       // built-in warnings this design reverses on purpose
  elements: {
    box: { expand: (e, ctx) => ({ shape: "rectangle", ...e }) },                      // change a built-in component
    callout: { schema: { required: { text: "md" } }, expand: (e) => ({ ...e, type: "text", fill: "PANEL" }) }, // a new one
  },
});
```

`defineDesign` checks the design and returns it unchanged. A plain object works too; kumu checks it when it loads.

## How expand runs

- `expand(e, ctx)` receives a component as written in the page JSON (color roles, camelCase keys) and returns a component, or a tree of them, made of built-in types. What it returns is checked against the built-in schema.
- It runs once per component, before layout. Measuring and placing both see the result, so defaults that change the height (font size) are safe.
- What it returns goes through the design again, so parts inside it get the design's defaults too. Within one rewrite, each type's `expand` runs once: returning the same type hands it to the design it extends, and finally to the built-in component. A loop (`card` → `callout` → `card`) therefore ends.
- `x`, `y`, `w`, `h` that the returned top component does not set are copied from the input. A value the top component sets wins.
- The input `id` is preserved: if it is absent from the returned tree, it replaces any id on the top component. If it appears once in the tree, that component keeps it.
- `id: e.id` on one part inside the tree makes it the arrow target, and the top does not get the id. Writing the same id on two parts stops with an error. Built-in arrows connect only to `card`, `box`, `tag`, `stat`, and `text` with a fill or border; another part with the id takes straight arrows only.
- Rewritten: components in a page's `body`, in `areas`, and in the `items` of `row`, `grid`, `stack`, `frame` (and in a new component's `kids` key once its `expand` puts them there). The `items` of `card` and `list` and table cells are values of their component, rewritten by that component's `expand`.
- Components the user wrote keep their own location in errors even after `expand` moves them.

## schema

New components need `schema: { required: {key: type}, optional: {key: type} }`. `id`, `x`, `y`, `w`, `h` are added for you; `raw` is not allowed. On a built-in component, `schema.optional` adds keys; `expand` must remove them (a key left after rewriting stops with an error). A design that extends another may wrap that design's component without repeating its schema.

For built-in components, inherited `schema.optional` keys are combined; the child wins when a key appears in both. A custom component schema supplied by the child replaces the entire inherited schema.

| Type | Value |
|---|---|
| `s` | string |
| `md` | string with markup (`**bold**`, `{24:big}`, `[link](url)`, `<br>`) |
| `sn` | string or number |
| `n` / `p` / `f` | number ≥ 0 / number > 0 / any number |
| `i` / `pi` | integer / integer ≥ 1 |
| `b` | true or false |
| `c` | a color role (`ACCENT`, `PANEL`, …) |
| `kids` | one or more components |
| `strs` | list of strings |
| `["a", "b"]` | one of these values |

`npx kumu schema --design ./design.ts` (JSON Schema, for editor completion) and `npx kumu schema --brief --design ./design.ts` include the new components and added keys.

## ctx

| Name | Value |
|---|---|
| `ctx.loc` | where the component is in the page JSON (`p3.json.body[0]`) |
| `ctx.theme.cornerRadius` | corner radius in inches (the theme's `cornerRadius`) |
| `ctx.theme.colors` | color role → 6-digit hex without `#` |
| `ctx.warn(message)` | a build warning (json/build) prefixed with the component's location |

There is no function to measure or place: write what you want as the returned JSON.

## quiet

`QUIET_RULES` lists the ids that can be silenced: `slides-visual-018` (a filled box made square) and `slides-visual-024` (stacks of the same shape whose rows do not line up). Other warnings and lint findings stay.

## Errors

Every error, warning, lint finding and viewer `odPath` points at the page JSON. For a part the design made, it points at the component that made it and names the place inside: `p2.json.body[0]（panel を書き換えた部品の items[0]）（text）.fontSize: -1 は書けない`. An exception thrown in `expand` stops with the design's name and the component's location.

Loading `--design` explains the two common failures: TypeScript syntax Node cannot strip (`enum`, `namespace`), and `@mats16/kumu` not installed where design.ts is.

## Google Slides

`build` records the design name in the deck's appProperties (`dslides_design`; a deck without it was built with `default`).

- Building with a different design stops unless `--force` is given, and with `--force` it must build every page (no page files), so old and new pages are never mixed.
- `plan` prints `design: {from, to}` when the design would change.
- If a design change stops halfway, the deck keeps a marker (`!<new name>`) and every build stops until a full `--force` build finishes.
- Only the name is recorded. Changing what a design draws under the same name rebuilds the changed pages as usual.

## What a design cannot do

- Anything the page JSON cannot say (the code block or takeaway band shape, values only `raw` can set).
- Write Slides requests or SVG, or use Slides features kumu does not use yet.
- Choose a layout from the width it will get (`expand` runs before layout and does not know it).
- Replace the automatic layout.
