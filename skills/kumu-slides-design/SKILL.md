---
name: kumu-slides-design
description: >-
  Create or change a kumu design - a typed TypeScript module (design.ts) that rewrites slide JSON components into kumu's built-in ones before layout, so a team can change defaults (square boxes, a larger body font) or add its own components (a callout, a panel) without changing kumu itself. Check it with tsc and a specimen deck rendered locally, then hand it to the people writing pages. Use when asked to change how every deck looks or to add a company component 「既定の形を変えたい」「会社の部品を足したい」「design を作って」「design.ts を直して」, when a folder has a design.ts that calls defineDesign, or when the same JSON pattern repeats across many pages and should become one component. Writing or fixing the pages of a deck is kumu-slides, not this skill.
---

# Extending kumu with a design

A design is a TypeScript module that the kumu CLI loads with `--design ./design.ts`. For each component type it has an `expand(e)` function that returns built-in components written as page JSON. kumu runs `expand` before layout, so measuring, placing, arrows, lint, and the match between Google Slides and the local SVG work exactly as they do for built-in components.

Decide first whether the request is a design job:

| The request | Where it goes |
|---|---|
| A different default for something the JSON can already say (shape, fill, font size, gap, bold) | This skill: fill the key in `expand` |
| A reusable component made of built-in ones (a callout, a titled panel, a numbered step) | This skill: a new component type |
| One deck or one page should look different | kumu-slides: write the keys on those pages |
| Something the JSON cannot say (the shape of the code block or takeaway band, a new line style, a layout that depends on the width it is given) | kumu itself: open an issue at https://github.com/mats16/kumu/issues with the page JSON and what should change |

## Setup

Work in a folder of its own, with kumu installed in it, so the types and the CLI are the same version.

```sh
npm init -y && npm pkg set type=module
npm install -D @mats16/kumu typescript    # Node 24 or later. With Bun: bun add -d @mats16/kumu typescript
cp <this skill>/examples/acme/design.ts <this skill>/examples/acme/tsconfig.json .
npx kumu --version                         # use npx kumu (the local install) for every command below
```

- `npx kumu` runs the version the types came from. A global `kumu` from uv, pip or the standalone binary may be another version; use the local one while working on a design.
- If kumu cannot be installed in the folder, write only type imports (`import type { Design } from "@mats16/kumu/compile"` and `export default { … } satisfies Design`). Type imports are removed when the file is loaded, so the design still runs; the editor just has no types.

## Make the design

Copy this checklist and check off each step as you go.

```
- [ ] 1. Agree on the changes with the user (name, each default, each new component and its keys)
- [ ] 2. Write design.ts
- [ ] 3. npx tsc --noEmit (0 errors)
- [ ] 4. Write a specimen deck that uses every change
- [ ] 5. npx kumu schema --brief --design ./design.ts lists the new components and keys
- [ ] 6. lint and render the specimen with --design, and look at every page
- [ ] 7. Hand it over
```

### 1. Agree on the changes

Write the list down before coding: the design `name` (letters, digits, `.`, `_`, `-`; it is recorded on every Google deck built with it, so keep it stable), every default to change, and for every new component its type name, required and optional keys, and which built-in components it becomes. Ask the user about anything that changes how existing decks look.

### 2. Write design.ts

Start from [examples/acme/design.ts](examples/acme/design.ts). The rules, the key types for `schema`, `ctx`, `extends` and `quiet` are in [references/api.md](references/api.md). The ones that matter most:

- Return built-in components in page JSON form: color roles (`ACCENT`, `PANEL`), camelCase keys. Look up their keys with `npx kumu schema --brief`; do not write keys from memory.
- Change a default by filling a key the page did not write: `(e) => ({ shape: "rectangle", ...e })`. The page's own value still wins.
- Keys a design adds (`tone`) are used up inside `expand`. Destructure them out: `({ tone, ...e }) => …`.
- `id`, `x`, `y`, `w`, `h` move to the top of what you return by themselves. To choose which part an arrow connects to, put `id: e.id` on that part. Never write a fixed id.
- Keep `expand` pure: the same input gives the same output.
- Node loads `.ts` by removing the types only: no `enum`, `namespace` or constructor parameter properties (use a union type or `as const`), and import other files with their extension (`./parts.ts`). The example tsconfig turns these into tsc errors.

### 3. Type-check

```sh
npx tsc --noEmit
```

### 4. Write a specimen deck

Next to design.ts, write a deck that shows every change: a cover, one page per changed default (with one component that writes the key itself, to show the page still wins), and one page per new component (every tone or variant, inside a `row` and a `frame` if it will be used there, and joined by an arrow if arrows should connect to it). [examples/acme/](examples/acme/) is a complete one.

### 5. Check the schema

```sh
npx kumu schema --brief --design ./design.ts
```

The section `## design の部品` must list every new component and every key the design adds. This is the reference the page writers (and kumu-slides) read.

### 6. Lint and look

```sh
npx kumu lint deck.json --copyright "…" --design ./design.ts
npx kumu render deck.json --copyright "…" --design ./design.ts --out render
npx kumu render 01-defaults.json --copyright "…" --design ./design.ts --out defaults-design
npx kumu render 01-defaults.json --copyright "…" --out defaults-original
```

- Ask the user for the copyright notice; do not guess it.
- Fix every `severity: "error"`. Errors inside a component the design made point at the page's component, and say where inside it: `p2.json.body[0]（panel を書き換えた部品の items[0]）（text）.fontSize: …`.
- Open every image. Compare defaults-design with defaults-original: only the intended defaults should differ. Use a page containing only built-in components for this comparison (`01-defaults.json` in the specimen); pages with custom components need the design to render.
- If a built-in warning contradicts the design on purpose (square boxes and `slides-visual-018`), add its id to `quiet`. Do not silence anything else.

### 7. Hand it over

Tell the user, and anyone writing pages with kumu-slides:

- Pass the same `--design ./design.ts` to every kumu command for decks that use it (`lint`, `render`, `html`, `serve`, `new`, `plan`, `build`, `compare`).
- `npx kumu schema --brief --design ./design.ts` lists the components to write.
- Google Slides records the design name. Rebuilding a deck that was built with another design (or with none) stops, because every page is rebuilt and comments lose their anchors. Only with the user's agreement, rebuild all pages with `--force` (selecting page files is refused). Do not do this on your own.
- After changing what a design draws, rebuild decks with the same command; changed pages are rebuilt as usual. When the design changes a lot, give it a new name so existing decks stop instead of changing quietly.

## Rules

- Never change pages to work around the design, and never change the design to fix one page. Pages are kumu-slides.
- Do not write positions (`x`, `y`) outside a `frame`, and no color values (`#FF0000`); use color roles.
- Do not use `quiet` to hide problems; only for a built-in rule the design deliberately reverses.
