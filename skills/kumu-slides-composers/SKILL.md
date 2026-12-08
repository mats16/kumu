---
name: kumu-slides-composers
description: >-
  Create, customize, or choose a kumu composer - a typed TypeScript module (composer.ts, made with defineComposer) or built-in composer (default, sharp) that defines how page JSON is composed into built-in components and page chrome (square vs. rounded boxes, corner chapter-number kicker tabs, corner badges, a larger body font, or a team's own components such as callout or panel) for every deck built with it, without changing kumu itself. Check a custom composer with tsc and a specimen deck rendered locally, then hand it to the people writing pages. Choose this skill by the scope of the change, not by the words: use it when the change is a composition rule that should hold for every deck under the same brand (「うちの資料は全部角張った見た目にして」「うちの資料は箱をいつも四角に」「sharp のままカードの字だけ大きく」「本文はいつも 16pt」), when a team or company component should be added (「会社の callout を足したい」「部品を足したい」「部品の既定を変えたい」「composer を作って」「composer.ts を直して」), when a folder has a composer.ts that calls defineComposer, or when the same JSON pattern repeats across many pages and should become one component. Not for changing one page or one deck (kumu-slides: write the keys on those pages), not for brand assets such as colors, fonts, copyright, or templates (the theme file), not for listing the built-in components (kumu schema --brief), and not for a vague request such as 「デザインを変えて」.
---

# Composers

A **composer** assembles page JSON into built-in components and page chrome (`--composer sharp` or `--composer ./composer.ts`). **Renderer** (`@mats16/kumu/viewer`) and Google Slides draw the assembled result.

kumu ships with two built-in composers:

- `default`: the standard rounded boxes, title-row kickers, and theme-slot badges.
- `sharp`: an angular look — square boxes (`card`, `tag`, `stat`, `code`, `gantt`, filled `box`/`text`, `flow` nodes, `takeaway`), top-left corner kicker tabs paired with the preceding divider's chapter number (`"00"` before the first divider), and top-right corner badges. Silences `slides-visual-018`.

A custom composer (`composer.ts`) can `extends: "sharp"` (or `"default"`, or another composer) to override just a few component or page defaults and add team/company components. Because kumu runs `expand` before layout, measuring, placing, arrows, lint, and the match between Google Slides and local SVG work identically for built-in and custom composers.

Words used here:

| Word | Means |
|---|---|
| composer | a rule set (`default`, `sharp`, or your `composer.ts`) that turns page JSON into built-in elements and page chrome |
| component | a type of part: built-in (`box`, `card`) or added by a composer (`callout`) |
| element | one part written in page JSON (`{"type": "card", …}`). A file holding one element has `"kind": "element"` |

## Theme vs. composer, and deciding by scope

Tell themes and composers apart by what changes:

- **Theme (`theme` / `theme_name` / `theme_file` in deck.json)**: assets that change when the **brand or company** changes — colors, fonts, copyright, logo cover/layouts, `cornerRadius` (when boxes are rounded), and standard `badgeSlot`.
  Shared theme folders (`--theme-dir` / `KUMU_THEME_DIR`) allow reuse by name but need the same search settings for each command. A bundled file path (`"theme_file": "./theme.json"`) travels with the deck; an inline object keeps one deck self-contained but duplicates values when reused. [Theme forms and paths](../kumu-slides/references/themes.md).
- **Composer (`--composer`)**: composition rules that can change under the **same brand** — square vs. rounded boxes, custom components, corner chapter-number kicker tabs, corner badges, and which lint warnings to silence (`quiet`).

| The request | Where it goes |
|---|---|
| Angular look for every deck (「うちの資料は全部角張った見た目にして」) | `--composer sharp` (no new file needed), or a custom composer with `extends: "sharp"` |
| Change one default on top of `sharp` (「sharp のまま、カードの字だけ大きく」) | This skill: a custom composer with `extends: "sharp"` |
| Change a default for every deck from now on (「うちの資料は箱をいつも四角に」) | This skill: fill the key in `components.*.expand` or `page.expand` |
| Add a reusable team or company component (a callout, a titled panel, a numbered step) | This skill: a new component type with `schema` and `expand` |
| Change this page or this deck only (「このページの箱だけ四角に」「左上に章番号を出して」 on one page) | `kumu-slides`: write the keys on those pages. Do not create or change a composer |
| Brand assets: colors, fonts, template, logo (「ブランドの色にして」) | The theme (`theme` / `theme_name` / `theme_file` in deck.json). A composer does not change theme assets |
| Vague or missing scope (「デザインを変えて」「箱を四角にしたい」) | Ask: this page only, or every deck from now on? Do not create a composer unasked |
| Which components exist (「使える部品を教えて」) | `kumu schema --brief` and `kumu-slides` `references/components.md`. Not this skill |
| Something the JSON cannot say (a new line style, a layout that depends on the width it is given) | kumu itself: open an issue at https://github.com/mats16/kumu/issues with the page JSON and what should change |

## Setup

Work in a folder of its own, with kumu installed in it, so the types and the CLI are the same version.

```sh
npm init -y && npm pkg set type=module
npm install -D @mats16/kumu typescript    # Node 24 or later. With Bun: bun add -d @mats16/kumu typescript
cp <this skill>/examples/acme/composer.ts <this skill>/examples/acme/tsconfig.json .
npx kumu --version                         # use npx kumu (the local install) for every command below
```

- `npx kumu` runs the version the types came from. A global `kumu` from uv, pip or the standalone binary may be another version; use the local one while working on a composer.
- If kumu cannot be installed in the folder, write only type imports (`import type { Composer } from "@mats16/kumu/compile"` and `export default { … } satisfies Composer`). Type imports are removed when the file is loaded, so the module still runs; the editor just has no types.
- `expand` returns JSON, not JSX. Do not import React or write components as functions that render markup.

## Make a composer

Copy this checklist and check off each step as you go.

```
- [ ] 1. Agree on the changes with the user (name, base composer in extends, each default, each new component and its keys)
- [ ] 2. Write composer.ts
- [ ] 3. npx tsc --noEmit (0 errors)
- [ ] 4. Write a specimen deck that uses every change
- [ ] 5. npx kumu schema --brief --composer ./composer.ts lists the new components and keys
- [ ] 6. lint and render the specimen with --composer, and look at every page
- [ ] 7. Hand it over
```

### 1. Agree on the changes

Write the list down before coding: the `name` (letters, digits, `.`, `_`, `-`; it is recorded on every Google deck built with it, so keep it stable), whether it extends `"default"`, `"sharp"`, or another composer, every component/page default to change, and for every new component its type name, required and optional keys, and which built-in components it becomes. Ask the user about anything that changes how existing decks look.

### 2. Write composer.ts

Start from [examples/acme/composer.ts](examples/acme/composer.ts). The rules, the key types for `schema`, `page.expand`, `ctx` (including `ctx.chapter` and `ctx.pageType`), `extends` and `quiet` are in [references/api.md](references/api.md). The ones that matter most:

- Return built-in elements and `PageChrome` in page JSON form: color roles (`ACCENT`, `PANEL`), camelCase keys. Look up their keys with `npx kumu schema --brief`; do not write keys from memory.
- Change a default by filling only keys the page did not write: `(e) => ({ shape: "rectangle", ...e })` or `(p, ctx) => (ctx.pageType === "page" ? { badgePlacement: "slot", ...p } : p)`. Because child runs before parent (`extends`), this keeps the priority: page value > child composer > parent composer > kumu default.
- In `page.expand`, `kicker` and `takeaway` arrive in their original form (string or object). Normalize a string to `{ text: … }` before filling missing keys.
- Keys you add to a component (`tone`) are used up inside `expand`. Destructure them out: `({ tone, ...e }) => …`.
- `id`, `x`, `y`, `w`, `h` move to the top of what you return by themselves. To choose which part an arrow connects to, put `id: e.id` on that part. Never write a fixed id.
- Keep `expand` pure: the same input and `ctx` give the same output.
- Node loads `.ts` by removing the types only: no `enum`, `namespace` or constructor parameter properties (use a union type or `as const`), and import other files with their extension (`./parts.ts`). The example tsconfig turns these into tsc errors.

### 3. Type-check

```sh
npx tsc --noEmit
```

### 4. Write a specimen deck

Next to `composer.ts`, write a deck that shows every change: a cover, a divider (if `page.expand` or `ctx.chapter` is used), one page per changed default (with one element or page setting that writes the key itself, to show the page still wins), and one page per new component (every tone or variant, inside a `row` and a `frame` if it will be used there, and joined by an arrow if arrows should connect to it). [examples/acme/](examples/acme/) is a complete one.

### 5. Check the schema

```sh
npx kumu schema --brief --composer ./composer.ts
```

The section `## composer の部品` must list every new component and every key you added. This is the reference the page writers (and `kumu-slides`) read.

### 6. Lint and look

```sh
npx kumu lint deck.json --copyright "…" --composer ./composer.ts
npx kumu render deck.json --copyright "…" --composer ./composer.ts --out render
npx kumu render 01-defaults.json --copyright "…" --composer ./composer.ts --out defaults-custom
npx kumu render 01-defaults.json --copyright "…" --composer default --out defaults-original
```

- Ask the user for the copyright notice; do not guess it.
- `--composer` takes a built-in name (`default`, `sharp`) or a module (`.ts`, `.mjs`, `.js`), never a JSON file (neither PHP's `composer.json` nor slide JSON). The JSON to draw goes where `deck.json` is.
- Fix every `severity: "error"`. Errors inside an element that `expand` made point at the page's element, and say where inside it: `p2.json.body[0]（panel を書き換えた部品の items[0]）（text）.fontSize: …`.
- Open every image. Compare `defaults-custom` with `defaults-original`: only the intended defaults should differ. Use a page containing only built-in components for this comparison (`01-defaults.json` in the specimen); pages with added components need `--composer` to render.
- If a built-in warning contradicts the composer on purpose (square boxes and `slides-visual-018`), add its id to `quiet` (extending `"sharp"` inherits `slides-visual-018` automatically). Do not silence anything else.

### 7. Hand it over

Tell the user, and anyone writing pages with `kumu-slides`:

- Pass the same `--composer sharp` or `--composer ./composer.ts` to every compiling kumu command for decks that use it (`lint`, `requests`, `render`, `html`, `serve`, `new`, `plan`, `build`, `compare`, and `schema`; `pages`, `thumbnails` and `inspect` do not take it), or set `KUMU_COMPOSER=./composer.ts` once.
- `npx kumu schema --brief --composer ./composer.ts` lists the components to write.
- Google Slides records only the composer's name (`kumu_slide_composer` in `appProperties`). Rebuilding a deck that was built with another composer stops, because every page is rebuilt and comments lose their anchors. Only with the user's agreement, rebuild all pages with `--force` (selecting page files is refused). Do not do this on your own.
- Changing what a composer draws under the same name changes page hashes and rebuilds affected pages on the next build. Keep released composers stable; when making breaking changes, give the composer a new name so existing decks stop instead of changing quietly.

## Rules

- Never change pages to work around the composer, and never change the composer to fix one page. Pages are `kumu-slides`.
- Do not write positions (`x`, `y`) outside a `frame`, and no color values (`#FF0000`); use color roles.
- Do not use `quiet` to hide problems; only for a built-in rule the composer deliberately reverses.
