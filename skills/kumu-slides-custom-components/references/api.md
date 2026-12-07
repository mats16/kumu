# The custom components API

`import { defineComponents, QUIET_RULES, type CustomComponents, type Component, type ElementJson, type BuiltinElementJson, type ExpandContext } from "@mats16/kumu/compile";`

- `CustomComponents`: the whole module (`name`, `extends`, `quiet`, `components`).
- `Component`: one entry of `components` (`schema`, `expand`).
- `ElementJson`: one element as written in the page JSON (`{ type: string, … }`). `expand` receives one and returns one.
- `BuiltinElementJson`: an `ElementJson` made of built-in components only, with their keys and value types. Add `satisfies BuiltinElementJson` to an element that `expand` writes new, so `tsc` stops a misspelled key (`fontSzie`) or a wrong value. Leave it off an element that keeps keys for the custom components it extends.

```ts
defineComponents({
  name: "acme",                       // recorded on Google decks (appProperties kumu_components)
  extends: "default",                 // a preset name or other custom components; omitted means "default"
  quiet: ["slides-visual-018"],       // built-in warnings these custom components reverse on purpose
  components: {
    box: { expand: (e, ctx) => ({ shape: "rectangle", ...e }) },                      // change a built-in component
    callout: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", text: e.text, backgroundColor: "PANEL" }) satisfies BuiltinElementJson }, // a new one
  },
});
```

`defineComponents` checks the custom components and returns them unchanged. A plain object works too; kumu checks it when it loads.

## Loading

- CLI: `--components <name|path>` (or `KUMU_COMPONENTS`) on every command that compiles (`schema`, `lint`, `requests`, `render`, `html`, `serve`, `upgrade`, `new`, `plan`, `build`, `compare`; `pages`, `thumbnails` and `inspect` stop if you pass it, but ignore `KUMU_COMPONENTS`). It takes a preset name (only `default` today) or the path of a module that has the custom components as `export default` (or `export const components`). A typed `.ts` file works as is (Node 24 strips the types, Bun reads it directly); `.mjs` and `.js` work too. Without it, decks build with `default`.
- Library: `compileDeck(deckJson, { copyright, components })` (`@mats16/kumu/compile`) and `loadDeck(path, { copyright, components })` (`@mats16/kumu`) take the same value.
- `deck.json` cannot name custom components. They are chosen only by the caller (CLI or API), so opening a deck never runs code that came with it.
- An element file (`"kind": "element"`) is JSON to draw: pass it where `deck.json` goes (`kumu render part.json --components ./components.ts --out render`), never as `--components`.

## How expand runs

- `expand(e, ctx)` receives an element as written in the page JSON (color roles, camelCase keys) and returns an element, or a tree of them, made of built-in components. What it returns is checked against the built-in schema.
- It runs once per element, before layout. Measuring and placing both see the result, so defaults that change the height (font size) are safe.
- What it returns goes through the custom components again, so parts inside it get their defaults too. Within one rewrite, each type's `expand` runs once: returning the same type hands it to the custom components it extends, and finally to the built-in component. A loop (`card` → `callout` → `card`) therefore ends.
- `x`, `y`, `w`, `h` that the returned top element does not set are copied from the input. A value the top element sets wins.
- The input `id` is preserved: if it is absent from the returned tree, it replaces any id on the top element. If it appears once in the tree, that element keeps it.
- `id: e.id` on one part inside the tree makes it the arrow target, and the top does not get the id. Writing the same id on two parts stops with an error. Built-in arrows connect only to `card`, `box`, `tag`, `stat`, and `text` with a fill or border; another part with the id takes straight arrows only.
- Rewritten: elements in a page's `body`, in `areas`, and in the `items` of `row`, `grid`, `stack`, `frame` (and in a new component's `kids` key once its `expand` puts them there). The `items` of `card` and `list` and table cells are values of their element, rewritten by that component's `expand`.
- Elements the user wrote keep their own location in errors even after `expand` moves them.

## schema

New components need `schema: { required: {key: type}, optional: {key: type} }`. `id`, `x`, `y`, `w`, `h` are added for you; `raw` is not allowed. On a built-in component, `schema.optional` adds keys; `expand` must remove them (a key left after rewriting stops with an error). Custom components that extend others may wrap their component without repeating its schema.

For built-in components, inherited `schema.optional` keys are combined; the child wins when a key appears in both. A new component's schema supplied by the child replaces the entire inherited schema.

Pick a number type by whether `0` is allowed: a padding or gap that may be `0` is `nonNegativeNumber`; `positiveNumber` rejects `0`.

| Type | Value |
|---|---|
| `string` | string |
| `markup` | string with markup (`**bold**`, `{24:big}`, `[link](url)`, `<br>`) |
| `nonNegativeNumber` | number ≥ 0 |
| `positiveNumber` | number > 0 |
| `number` | any number, negatives too |
| `integer` | integer |
| `positiveInteger` | integer ≥ 1 |
| `boolean` | true or false |
| `color` | a color role (`ACCENT`, `PANEL`, …) |
| `elements` | one or more elements |
| `strings` | list of strings |
| `["a", "b"]` | one of these values |

Only these names are accepted; an unknown name stops with the nearest one.

`npx kumu schema --components ./components.ts` (JSON Schema, for editor completion) and `npx kumu schema --brief --components ./components.ts` include the new components and added keys.

## ctx

| Name | Value |
|---|---|
| `ctx.loc` | where the element is in the page JSON (`p3.json.body[0]`) |
| `ctx.theme.cornerRadius` | corner radius in inches (the theme's `cornerRadius`) |
| `ctx.theme.colors` | color role → 6-digit hex without `#` |
| `ctx.warn(message)` | a build warning (json/build) prefixed with the element's location |

There is no function to measure or place: write what you want as the returned JSON.

## quiet

`QUIET_RULES` lists the ids that can be silenced: `slides-visual-018` (a filled box made square) and `slides-visual-024` (stacks of the same shape whose rows do not line up). Other warnings and lint findings stay.

## Errors

Every error, warning, lint finding and viewer `odPath` points at the page JSON. For a part that `expand` made, it points at the element that made it and names the place inside: `p2.json.body[0]（panel を書き換えた部品の items[0]）（text）.fontSize: -1 は書けない`. An exception thrown in `expand` stops with the custom components' name and the element's location.

Loading `--components` explains the common failures: a JSON file passed instead of the module, TypeScript syntax Node cannot strip (`enum`, `namespace`), and `@mats16/kumu` not installed where components.ts is. A misspelled option (`--componets`) stops as an unknown option instead of building without the custom components.

## Google Slides

`build` records the custom components' name in the deck's appProperties (`kumu_components`; a deck without it was built with `default`).

- Building with different custom components stops unless `--force` is given, and with `--force` it must build every page (no page files), so old and new pages are never mixed.
- `plan` prints `components: {from, to}` when the custom components would change.
- If a change stops halfway, the deck keeps a marker (`!<new name>`) and every build stops until a full `--force` build finishes.
- Only the name is recorded. Changing what the custom components draw under the same name rebuilds the changed pages as usual.

## What custom components cannot do

- Anything the page JSON cannot say (the code block or takeaway band shape, values only `raw` can set).
- Write Slides requests or SVG, or use Slides features kumu does not use yet.
- Choose a layout from the width it will get (`expand` runs before layout and does not know it).
- Replace the automatic layout.
