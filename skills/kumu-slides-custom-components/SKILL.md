---
name: kumu-slides-custom-components
description: >-
  Create or change kumu custom components - a typed TypeScript module (components.ts, made with defineComponents) that changes the defaults of built-in components (square boxes, a larger body font) or adds a team's own components (a callout, a panel) for every deck built with it, without changing kumu itself. Check it with tsc and a specimen deck rendered locally, then hand it to the people writing pages. Choose this skill by the scope of the change, not by the words: use it when the change should hold for every deck from now on (「うちの資料は箱をいつも四角に」「本文はいつも 16pt」), when a team or company component should be added (「会社の callout を足したい」「部品を足したい」「部品の既定を変えたい」「custom components を作って」「components.ts を直して」), when a folder has a components.ts that calls defineComponents, or when the same JSON pattern repeats across many pages and should become one component. Not for changing one page or one deck (kumu-slides: write the keys on those pages), not for colors and fonts (the theme file), not for listing the built-in components (kumu schema --brief), and not for a look-only request such as 「デザインを変えて」.
---

# Custom components

Custom components are a TypeScript module that the kumu CLI loads with `--components ./components.ts`. For each component type it has an `expand(e)` function that receives an element (one component written as page JSON) and returns elements of built-in components. kumu runs `expand` before layout, so measuring, placing, arrows, lint, and the match between Google Slides and the local SVG work exactly as they do for built-in components.

Words used here:

| Word | Means |
|---|---|
| component | a type of part: built-in (`box`, `card`) or custom (`callout`) |
| custom components | the module that adds components and changes built-in defaults (this skill) |
| element | one part written in the page JSON (`{"type": "card", …}`). A file holding one element has `"kind": "element"` |

## Decide by scope first

| The request | Where it goes |
|---|---|
| Change this page or this deck only (「このページの箱を四角に」「この表の字を大きく」) | kumu-slides: write the keys on those pages. Do not create or change custom components |
| Change the default for every deck from now on (「うちの資料は箱をいつも四角に」) | This skill: fill the key in `expand` |
| Add a reusable team or company component (a callout, a titled panel, a numbered step) | This skill: a new component type |
| Colors, fonts, template (「ブランドの色にしたい」) | The theme file (`--theme-file`). Custom components do not set colors |
| Only says what (「箱を四角にしたい」) without saying for whom | Ask: this page only, or every deck from now on? Do not pick one and start |
| Which components exist (「使える部品を教えて」) | `kumu schema --brief` and kumu-slides references/components.md. Not this skill |
| Something the JSON cannot say (the shape of the code block or takeaway band, a new line style, a layout that depends on the width it is given) | kumu itself: open an issue at https://github.com/mats16/kumu/issues with the page JSON and what should change |

## Setup

Work in a folder of its own, with kumu installed in it, so the types and the CLI are the same version.

```sh
npm init -y && npm pkg set type=module
npm install -D @mats16/kumu typescript    # Node 24 or later. With Bun: bun add -d @mats16/kumu typescript
cp <this skill>/examples/acme/components.ts <this skill>/examples/acme/tsconfig.json .
npx kumu --version                         # use npx kumu (the local install) for every command below
```

- `npx kumu` runs the version the types came from. A global `kumu` from uv, pip or the standalone binary may be another version; use the local one while working on custom components.
- If kumu cannot be installed in the folder, write only type imports (`import type { CustomComponents } from "@mats16/kumu/compile"` and `export default { … } satisfies CustomComponents`). Type imports are removed when the file is loaded, so the module still runs; the editor just has no types.
- `expand` returns JSON, not JSX. Do not import React or write components as functions that render markup.

## Make the custom components

Copy this checklist and check off each step as you go.

```
- [ ] 1. Agree on the changes with the user (name, each default, each new component and its keys)
- [ ] 2. Write components.ts
- [ ] 3. npx tsc --noEmit (0 errors)
- [ ] 4. Write a specimen deck that uses every change
- [ ] 5. npx kumu schema --brief --components ./components.ts lists the new components and keys
- [ ] 6. lint and render the specimen with --components, and look at every page
- [ ] 7. Hand it over
```

### 1. Agree on the changes

Write the list down before coding: the `name` (letters, digits, `.`, `_`, `-`; it is recorded on every Google deck built with it, so keep it stable), every default to change, and for every new component its type name, required and optional keys, and which built-in components it becomes. Ask the user about anything that changes how existing decks look.

### 2. Write components.ts

Start from [examples/acme/components.ts](examples/acme/components.ts). The rules, the key types for `schema`, `ctx`, `extends` and `quiet` are in [references/api.md](references/api.md). The ones that matter most:

- Return built-in elements in page JSON form: color roles (`ACCENT`, `PANEL`), camelCase keys. Look up their keys with `npx kumu schema --brief`; do not write keys from memory.
- Change a default by filling a key the page did not write: `(e) => ({ shape: "rectangle", ...e })`. The page's own value still wins.
- Keys you add to a component (`tone`) are used up inside `expand`. Destructure them out: `({ tone, ...e }) => …`.
- `id`, `x`, `y`, `w`, `h` move to the top of what you return by themselves. To choose which part an arrow connects to, put `id: e.id` on that part. Never write a fixed id.
- Keep `expand` pure: the same input gives the same output.
- Node loads `.ts` by removing the types only: no `enum`, `namespace` or constructor parameter properties (use a union type or `as const`), and import other files with their extension (`./parts.ts`). The example tsconfig turns these into tsc errors.

### 3. Type-check

```sh
npx tsc --noEmit
```

### 4. Write a specimen deck

Next to components.ts, write a deck that shows every change: a cover, one page per changed default (with one element that writes the key itself, to show the page still wins), and one page per new component (every tone or variant, inside a `row` and a `frame` if it will be used there, and joined by an arrow if arrows should connect to it). [examples/acme/](examples/acme/) is a complete one.

### 5. Check the schema

```sh
npx kumu schema --brief --components ./components.ts
```

The section `## custom components の部品` must list every new component and every key you added. This is the reference the page writers (and kumu-slides) read.

### 6. Lint and look

```sh
npx kumu lint deck.json --copyright "…" --components ./components.ts
npx kumu render deck.json --copyright "…" --components ./components.ts --out render
npx kumu render 01-defaults.json --copyright "…" --components ./components.ts --out defaults-custom
npx kumu render 01-defaults.json --copyright "…" --components default --out defaults-original
```

- Ask the user for the copyright notice; do not guess it.
- `--components` takes the module, never a JSON file. The JSON to draw (a deck, a page, or an element file) goes where `deck.json` is.
- Fix every `severity: "error"`. Errors inside an element that `expand` made point at the page's element, and say where inside it: `p2.json.body[0]（panel を書き換えた部品の items[0]）（text）.fontSize: …`.
- Open every image. Compare defaults-custom with defaults-original: only the intended defaults should differ. Use a page containing only built-in components for this comparison (`01-defaults.json` in the specimen); pages with custom components need `--components` to render.
- If a built-in warning contradicts the custom components on purpose (square boxes and `slides-visual-018`), add its id to `quiet`. Do not silence anything else.

### 7. Hand it over

Tell the user, and anyone writing pages with kumu-slides:

- Pass the same `--components ./components.ts` to every compiling kumu command for decks that use it (`lint`, `requests`, `render`, `html`, `serve`, `upgrade`, `new`, `plan`, `build`, `compare`, and `schema`; `pages`, `thumbnails` and `inspect` do not take it), or set `KUMU_COMPONENTS=./components.ts` once.
- `npx kumu schema --brief --components ./components.ts` lists the components to write.
- Google Slides records the custom components' name. Rebuilding a deck that was built with other custom components (or with none) stops, because every page is rebuilt and comments lose their anchors. Only with the user's agreement, rebuild all pages with `--force` (selecting page files is refused). Do not do this on your own.
- After changing what the custom components draw, rebuild decks with the same command; changed pages are rebuilt as usual. When they change a lot, give them a new name so existing decks stop instead of changing quietly.

## Rules

- Never change pages to work around the custom components, and never change the custom components to fix one page. Pages are kumu-slides.
- Do not write positions (`x`, `y`) outside a `frame`, and no color values (`#FF0000`); use color roles.
- Do not use `quiet` to hide problems; only for a built-in rule the custom components deliberately reverse.
