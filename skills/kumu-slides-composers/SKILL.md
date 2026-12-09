---
name: kumu-slides-composers
description: >-
  Create or customize a reusable kumu composer.ts: change component or page defaults across decks, extend a built-in composer, or add team components such as callout and panel, including reusable composition rules derived from DESIGN.md. Type-check the module and validate a rendered specimen deck. Use for 「composer を作って」「composer.ts を直して」「sharp のままカードの字だけ大きく」「会社の callout を足したい」. Choosing or using an existing composer and editing individual decks belong to kumu-slides; brand colors, fonts and assets belong to the theme.
---

# Composers

A **composer** assembles page JSON into built-in components and page chrome (`--composer sharp` or `--composer ./composer.ts`). **Renderer** (`@mats16/kumu/viewer`) and Google Slides draw the assembled result.

kumu ships with two built-in composers:

- `default` (the default when omitted): the standard rounded boxes, title-row kickers, and theme-slot badges.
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
| Choose or use an existing composer; angular look for every deck (「うちの資料は全部角張った見た目にして」) | `kumu-slides`: pass `--composer default` (rounded), `--composer sharp` (angular), or the existing module; no new file needed |
| Change a composition default across decks (「sharp のままカードの字だけ大きく」) | `kumu-slides-composers`: override `components.*.expand` or `page.expand`, inheriting the closest composer |
| Add a reusable team or company component (a callout, a titled panel, a numbered step) | `kumu-slides-composers`: a new component type with `schema` and `expand` |
| Change this page or this deck only (「このページの箱だけ四角に」「左上に章番号を出して」 on one page) | `kumu-slides`: write the keys on those pages |
| Brand assets: colors, fonts, template, logo (「ブランドの色にして」) | The theme (`theme` / `theme_name` / `theme_file` in deck.json). A composer does not change theme assets |
| Create reusable definitions from `DESIGN.md` | Colors, fonts and page geometry go to the theme; reusable component/page rules go to `kumu-slides-composers`. Reuse existing definitions where they suffice |
| Vague or missing scope (「デザインを変えて」「箱を四角にしたい」) | Ask: this page only, or every deck from now on? Do not create a composer unasked |
| Which components exist (「使える部品を教えて」) | `kumu schema --brief` with the active composer, and `kumu-slides` `references/components.md` |

If an existing composer covers the request, continue with [kumu-slides](../kumu-slides/SKILL.md). The setup below is for authoring a module. A composer can return only what kumu's JSON supports; a new drawing or layout capability requires a change to kumu itself.

## Setup

Work in a folder of its own, with kumu installed in it, so the types and the CLI are the same version.

```sh
npm init -y && npm pkg set type=module
npm install -D @mats16/kumu typescript    # Node 24 or later. With Bun: bun add -d @mats16/kumu typescript
cp <this skill>/examples/acme/composer.ts <this skill>/examples/acme/tsconfig.json .
npx kumu --version                         # use npx kumu (the local install) for every command below
```

- `npx kumu` runs the version the types came from. A global `kumu` from uv, pip or the standalone binary may be another version; use the local one while working on a composer.
- If kumu cannot be installed in the folder, replace the runtime `defineComposer` import with `import type { Composer } from "@mats16/kumu/compile"` and export the object as `export default { … } satisfies Composer`. Type imports are removed when loaded. Use an available `kumu` instead of `npx kumu` below and record its version. Without the package's types, `tsc` cannot resolve the import: report type-checking as unverified, and validate with that CLI's `schema`, `lint`, and `render`.
- `expand` returns JSON, not JSX. Do not import React or write components as functions that render markup.

## Make a composer

Copy this checklist and check off each step as you go.

```
- [ ] 1. Define the intended changes (name, base composer in extends, each default, each new component and its keys)
- [ ] 2. Write composer.ts
- [ ] 3. npx tsc --noEmit (0 errors)
- [ ] 4. Write a specimen deck that uses every change
- [ ] 5. npx kumu schema --brief --composer ./composer.ts lists the new components and keys
- [ ] 6. lint and render the specimen with --composer, and look at every page
- [ ] 7. Hand it over
```

### 1. Define the changes

For a request to derive reusable rules from `DESIGN.md`, read the explicit path first; otherwise look in the target project root, `.agents/context/`, then `docs/` for `DESIGN.md`, `Design.md` or `design.md`. In a monorepo, fall back to the owning repository root in that order, not an unrelated project or separate repository. Missing context does not require creating it. Plain Markdown/frontmatter are both inputs; if a compact file points to `.impeccable/design.json` / `.impeccable/design-full.md`, those may supply missing details. Keep context files read-only; no Impeccable command or schema marker is required.

Map colors, fonts, page geometry and rounded-box radius to the [theme](../kumu-slides/references/themes.md#starting-from-designmd); keep role names in composer output. Map reusable shape choices, component expansion and page chrome to this module. Reuse `default`, `sharp` or an existing module when it covers the request. `sharp` also moves kickers/badges and silences `slides-visual-018`; extending `default` for square boxes alone preserves the other defaults. One-page changes belong in page JSON. A request to create a common composer from `DESIGN.md` already includes that implementation; routine choices do not need another approval.

For updates, compare the context with current definitions and identify affected decks before changing shared rules. Explain page-rebuild/comment-anchor effects (theme-only font/layout changes can also cause them). Preserve the handoff rules below for composer changes and forced rebuilds. Record the input path/revision (or date), implemented scope, substitutions and omissions in the asset README or handoff. Later ordinary decks reuse the validated module; they do not synchronize it from `DESIGN.md` on every run.

Record the `name` (stable because Google decks record it), base composer in `extends`, component/page defaults to change, and each new component's type name, keys, and built-in output. Naming constraints are in [references/api.md](references/api.md). Resolve routine choices from the request and existing module; ask only about missing decisions that change scope or existing-deck behavior.

### 2. Write composer.ts

Start from [examples/acme/composer.ts](examples/acme/composer.ts). The rules, the key types for `schema`, `page.expand`, `ctx` (including `ctx.chapter` and `ctx.pageType`), `extends` and `quiet` are in [references/api.md](references/api.md). The ones that matter most:

- Return built-in elements and `PageChrome` in page JSON form: color roles (`ACCENT`, `PANEL`), camelCase keys. Look up their keys with `npx kumu schema --brief`; do not write keys from memory.
- Change a default by filling only keys the page did not write: `(e) => ({ shape: "rectangle", ...e })` or `(p, ctx) => (ctx.pageType === "page" ? { badgePlacement: "slot", ...p } : p)`. Because child runs before parent (`extends`), this keeps the priority: page value > child composer > parent composer > kumu default.
- `page.expand` replaces the chrome object: spread `...p` to preserve keys you do not change. The Acme example adds its chapter-title kicker only when `p.kicker` is absent, leaving explicit strings and objects for the parent. With `sharp`, empty or whitespace-only kicker strings mean a number-only tab; wrapping them in `{ text: … }` creates invalid empty text.
- Keys you add to a component (`tone`) are used up inside `expand`. Destructure them out: `({ tone, ...e }) => …`.
- `id`, `x`, `y`, `w`, `h` move to the top of what you return by themselves. For an arrow target inside a wrapper, destructure `({ id, ...e })` and put `id` on that child only; spreading the original element onto the wrapper would duplicate the id. Never write a fixed id.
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
npx kumu render 01-defaults.json --copyright "…" --composer sharp --out defaults-parent
```

- Ask the user for the copyright notice; do not guess it.
- `--composer` takes a built-in name (`default`, `sharp`) or a module (`.ts`, `.mjs`, `.js`), never a JSON file (neither PHP's `composer.json` nor slide JSON). The JSON to draw goes where `deck.json` is.
- Fix every `severity: "error"`. Errors inside an element that `expand` made point at the page's element, and say where inside it: `p2.json.body[0]（panel を書き換えた部品の items[0]）（text）.fontSize: …`.
- Open every image. Compare `defaults-custom` with `defaults-parent`: only the intended overrides should differ. The example extends `sharp`; compare with the actual parent of your module. Use a page containing only built-in components (`01-defaults.json`); pages with added components need the custom composer.
- A standalone page does not inherit `deck.json`'s theme or preceding divider. Check page chrome and chapter numbers in the full specimen deck. A parent comparison of those needs a built-in-only deck with the same theme and divider order.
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
