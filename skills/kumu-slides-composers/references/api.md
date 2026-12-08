# The composer API

`import { defineComposer, QUIET_RULES, type Composer, type Component, type ElementJson, type BuiltinElementJson, type ExpandContext, type PageChrome, type PageExpandContext, type Chapter, type PageType } from "@mats16/kumu/compile";`

- `Composer`: the whole module (`name`, `extends`, `quiet`, `components`, `page`).
- `Component`: one entry of `components` (`schema`, `expand`).
- `ElementJson`: one element as written in the page JSON (`{ type: string, … }`). `components.*.expand` receives one and returns one.
- `BuiltinElementJson`: an `ElementJson` made of built-in components only, with their keys and value types. Add `satisfies BuiltinElementJson` to an element that `expand` writes new, so `tsc` stops a misspelled key (`fontSzie`) or a wrong value. Leave it off an element that keeps keys for the composer it extends.
- `PageChrome`: the page-level chrome keys that `page.expand` receives and returns (`kicker`, `takeaway`, `badges`, `badgePlacement`, `pageLayout`). Page content (`type`, `title`, `lead`, `body`, `areas`, `source`, `speakerNotes`, `authorNotes`) is never passed.
- `PageExpandContext`: `ExpandContext` plus `pageType` (`"page" | "cover" | "divider" | "blank"`).

```ts
defineComposer({
  name: "acme",                       // recorded on Google decks (appProperties kumu_slide_composer)
  extends: "sharp",                   // a built-in composer name ("default" | "sharp") or another Composer; omitted means "default"
  quiet: ["slides-visual-024"],       // built-in warnings this composer reverses on purpose (parent's quiet is inherited)
  components: {
    card: { expand: (e) => ({ fontSize: 12, ...e }) }, // override a default on top of sharp
    callout: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", text: e.text, backgroundColor: "PANEL" }) satisfies BuiltinElementJson },
  },
  page: {
    expand: (p, ctx) => (ctx.pageType === "page" ? { badgePlacement: "slot", ...p } : p),
  },
});
```

`defineComposer` checks the composer and returns it unchanged. A plain object works too; kumu checks it when it loads.

- `name` starts with an ASCII letter or digit, contains only ASCII letters, digits, `.`, `_`, `-`, and is at most 64 characters. Custom composers cannot use the built-in names `default` or `sharp`; inherit them with `extends` and choose a distinct name.
- Component type names start with a lowercase ASCII letter and contain only ASCII letters, digits and `-` (`info-box` or `infoBox`, never `info_box`).

## Built-in composers

- `default` (the default when omitted): leaves every key as written.
- `sharp`: fills `"shape": "rectangle"` on `card`, `tag`, `stat`, `code`, `gantt`, filled `box`/`text`, `flow` nodes, and `takeaway`; on body pages (`pageType === "page"`), defaults `kicker` to corner placement with the chapter number (`"00"` before the first divider or when its number is blank). Blank string kickers omit `text`; explicit structured `text`, `num`, or `placement: "title"` are preserved. On every page with `badges`, defaults `badgePlacement` to `"corner"`; silences `slides-visual-018`.

Built-in composers follow the same page-hash stability contract as `default`: because Google Slides stores only the composer's name (`kumu_slide_composer`), released built-in defaults are kept stable so existing decks do not rebuild unexpectedly.

## Loading

- CLI: `--composer <name|path>` (or `KUMU_COMPOSER`) on every command that compiles (`schema`, `lint`, `requests`, `render`, `html`, `serve`, `new`, `plan`, `build`, `compare`; `pages`, `thumbnails` and `inspect` stop if you pass it, but ignore `KUMU_COMPOSER`). It takes a built-in name (`default`, `sharp`) or the path of a module that has the composer as `export default` (or `export const composer`). A typed `.ts` file works as is (Node 24 strips the types, Bun reads it directly); `.mjs` and `.js` work too. Without it, decks build with `default`.
- Library: `compileDeck(deckJson, { copyright, composer })` (`@mats16/kumu/compile` in the browser, `@mats16/kumu` on Node) takes a built-in name such as `"sharp"` or a `Composer` object. Import a custom module yourself and pass its object; module paths are a CLI input.
- `deck.json` cannot name a composer. It is chosen only by the caller (CLI or API), so opening a deck never runs code that came with it.
- An element file (`"kind": "element"`) is JSON to draw: pass it where `deck.json` goes (`kumu render part.json --composer ./composer.ts --out render`), never as `--composer`. Passing any `.json` file to `--composer` stops immediately with a message explaining it takes a `.ts`/`.mjs`/`.js` module (neither PHP's `composer.json` nor slide JSON).

## Execution order and inheritance

kumu runs loading and composing in two passes:

1. **Pass 1 (Load):** read every JSON file, expand nested decks, resolve `spotlight` `base` references, and collect source maps without running any composer.
2. **Pass 2 (Compose):** walk the finalized page list in order, advancing `ctx.chapter` only on `type: "divider"` pages, and expand each page:
   - `page.expand` (child → parent along `extends`; skipped for standalone `kind: "element"` files)
   - `components.expand` (child → parent, on `body`, `areas`, and theme `areas.*.content` of the resulting `pageLayout`)
   - role-color conversion (`fromRoleColors`) and full `SPEC_PAGE` validation

Built-in composers (`default`, `sharp`) only fill keys that are absent (`{ key: default, ...e }`). When a custom composer follows the same pattern, priority is: **page JSON > child composer > parent composer > kumu default**. A custom composer may also overwrite or normalize values intentionally.

## `page.expand(p, ctx)`

- Receives an isolated copy (`structuredClone`) containing only the `PageChrome` keys (`kicker`, `takeaway`, `badges`, `badgePlacement`, `pageLayout`) present on the page. Mutating it never affects the page's `title`, `body`, or original input object.
- Must return an object whose keys are a subset of `PageChrome`. Returning a non-object or any other key (`type`, `title`, `body`, …) stops immediately with the composer's name and page location.
- The return value replaces the chrome, rather than merging into it. Return `{ badgePlacement: "slot", ...p }` to fill a default while preserving the page's other keys and explicit placement; returning only `{ badgePlacement: "slot" }` removes its `kicker`, `takeaway`, `badges`, and `pageLayout` before the parent composer runs.
- `kicker` and `takeaway` are passed in their original form (string or object). A nonblank string can be normalized to `{ text: … }` before filling object keys. With `sharp`, empty or whitespace-only kicker strings mean a number-only tab: leave those strings for the parent, or omit `text` from the returned kicker object. A structured kicker's `text`, when present, must be nonblank. The Acme example fills a kicker only when the whole value is absent, preserving every explicit form.
- Target keys that `page.expand` commonly returns:
  - `kicker`: `{ text?: string, num?: string, placement?: "title" | "corner" }` (body pages only; `cover` keeps a string `kicker`). `placement: "corner"` draws a top-left corner tab (`0.34 in` tall: `ACCENT` box for `num`, `INVERSE` box for `text`).
  - `takeaway`: `{ text: string, subtitle?: string, shape?: "rectangle" | "round-rectangle" }`.
  - `badges`: a list of `{ text: string, backgroundColor?: <color role> }`.
  - `badgePlacement`: `"slot"` (default, theme `badgeSlot`, rounded, `0.26 in` tall) or `"corner"` (top-right corner `y=0`, right-aligned to page edge, square, `0.34 in` tall).
  - `pageLayout`: the name of a layout in the active theme.
- Runs only on `kind: "page"` (`page`, `cover`, `divider`, `blank`); never on standalone `kind: "element"` files.

## How `components.*.expand(e, ctx)` runs

- Receives an element as written in the page JSON (color roles, camelCase keys) and returns an element, or a tree of them, made of built-in components. What it returns is checked against the built-in schema.
- Target `shape` keys available on built-in boxes: `card`, `tag`, `box`, `text`, `flow` nodes (`"rectangle" | "round-rectangle" | "pill"`, etc.), plus `stat`, `code`, and `gantt` (`"rectangle" | "round-rectangle"`).
- Runs once per element, before layout. Measuring and placing both see the result, so defaults that change height (font size) are safe.
- What it returns goes through the composer again, so parts inside it get their defaults too. Within one rewrite, each type's `expand` runs once: returning the same type hands it to the composer it extends, and finally to the built-in component. A loop (`card` → `callout` → `card`) therefore ends.
- `x`, `y`, `w`, `h` that the returned top element does not set are copied from the input. A value the top element sets wins.
- The input `id` is preserved: if it is absent from the returned tree, it replaces any id on the top element. If it appears once in the tree, that element keeps it.
- `id: e.id` on one part inside the tree makes it the arrow target, and the top does not get the id. Writing the same id on two parts stops with an error. Built-in arrows connect only to `card`, `box`, `tag`, `stat`, and `text` with a fill or border; another part with the id takes straight arrows only.
- When spreading the input onto a wrapper, remove its id first (`({ id, ...e }) => …`) and put `id` on the target child only. Otherwise the wrapper and child both carry the original id. Consume any component-specific keys before spreading onto a different built-in type too.
- Rewritten: elements in a page's `body`, in `areas`, in theme `areas.*.content`, and in the `items` of `row`, `grid`, `stack`, `frame` (and in a new component's `elements` key once its `expand` puts them there). The `items` of `card` and `list` and table cells are values of their element, rewritten by that component's `expand`.
- Elements the user wrote keep their own location in errors even after `expand` moves them.

## `schema`

New components need `schema: { required: {key: type}, optional: {key: type} }`. `id`, `x`, `y`, `w`, `h` are added for you; `raw` is not allowed. On a built-in component, `schema.optional` adds keys; `expand` must remove them (a key left after rewriting stops with an error). A composer that extends another may wrap its component without repeating its schema.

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

`npx kumu schema --composer ./composer.ts` (JSON Schema, for editor completion) and `npx kumu schema --brief --composer ./composer.ts` include the new components and added keys.

## `ctx`

| Name | Value |
|---|---|
| `ctx.loc` | where the element or page is in the JSON (`p3.json.body[0]`, `p3.json`) |
| `ctx.theme.cornerRadius` | corner radius in inches (the theme's `cornerRadius`) |
| `ctx.theme.colors` | color role → 6-digit hex without `#`. Read these values to choose a role (for example by brightness); returned JSON still uses role names, never these hex values. |
| `ctx.chapter` | preceding divider `{ num, title }` or `null` before the first divider. On a divider itself, that divider. A `spotlight` inherits its `base` page's chapter if the base is in the deck, else `null`; it never advances the deck's chapter progression. A standalone page has no preceding divider. |
| `ctx.pageType` | (`PageExpandContext` only) `"page" | "cover" | "divider" | "blank"` |
| `ctx.warn(message)` | a build warning (`json/build`) prefixed with the element or page location |

There is no function to measure or place: write what you want as the returned JSON.

## `quiet`

`QUIET_RULES` lists the ids that can be silenced: `slides-visual-018` (a filled box made square) and `slides-visual-024` (stacks of the same shape whose rows do not line up). Other warnings and lint findings stay. A composer inherits all `quiet` ids from the composer in `extends`.

## Errors

Every error, warning, lint finding and viewer location (`origin`, `data-kumu-path`) points at the page JSON. For a part that `expand` made, it points at the element that made it and names the place inside: `p2.json.body[0]（panel を書き換えた部品の items[0]）（text）.fontSize: -1 は書けない`. An exception thrown in `expand` or `page.expand` stops with the composer's name and location.

Loading `--composer` explains the common failures: a JSON file passed instead of a module (PHP `composer.json` or slide JSON), TypeScript syntax Node cannot strip (`enum`, `namespace`), and `@mats16/kumu` not installed where `composer.ts` is. A misspelled option (`--composr`) stops as an unknown option instead of building without the composer.

## Google Slides

`build` records the composer's name in the deck's `appProperties` (`kumu_slide_composer`; a deck without it is treated as `default`).

- Building with a different composer stops unless `--force` is given, and with `--force` it must build every page (no page files), so old and new pages are never mixed.
- `plan` prints `composer: {from, to}` when the composer would change.
- If a change stops halfway, the deck keeps a marker (`!<new name>`) and every build stops until a full `--force` build finishes.
- Only the name is recorded. Changing what a composer draws under the same name rebuilds the changed pages as usual.

## What a composer cannot do

- Write Slides requests or SVG directly, or use Slides features kumu does not support yet.
- Change theme assets (brand colors, fonts, page layout coordinates) or page content (`title`, `body`, `areas`, `speakerNotes`) from `page.expand`.
- Choose a layout from the width it will get (`expand` runs before layout and does not know it).
- Replace the automatic layout.
