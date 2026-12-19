---
name: kumu-slides
description: >-
  Create, revise and review slide decks as static HTML and CSS with kumu. Use for presentations, slides.html, section[data-slide], Live previews, WebP checks, embedding a viewer, or publishing to Google Slides on request. Handles 「スライドを作って」「このページを直して」「見た目を確かめて」「Google Slides に公開して」. Unbounded boards belong to kumu-canvas. Research and shared images belong to kumu-core.
---

# Create slides with HTML and CSS

Before planning or drafting any new material, follow [kumu-recipes selection](../kumu-recipes/SKILL.md#select-recipes). The header check is required. For minor edits reuse the existing selection. Keep [feedback](../kumu-recipes/references/feedback.md) outside the deliverable.

Keep all pages in one UTF-8 `slides.html`. Each top-level `<section data-slide id="…">` is a page in source order. Keep existing IDs stable. Edit the source and linked CSS. The exported viewer is a separate file.

Read [HTML slides](references/html-slides.md) for the supported markup, CSS, themes, icons, notes and Google conversion limits. Kumu applies [base.css](examples/html/base.css) automatically. Use its layout classes first, as in the [two-page deck](examples/html/slides.html). For a different palette, link [blue.css](examples/html/blue.css), [white.css](examples/html/white.css) or a local stylesheet containing just your overrides. Scope unusual geometry to the page ID. Preserve existing styles when editing. See [installation](references/install.md) if `kumu --version` is unavailable.

## Design a page

Read [design principles](references/design-principles.md) and [visual design](references/visual-design.md) before choosing a layout. Each page measures 1280 × 720 px. The theme supplies absolute placement and sizing for common blocks. Give custom blocks the missing coordinates and dimensions. Inside a part, stack blocks vertically or use an [icon card](references/html-slides.md#icon-cards) for a horizontal icon and text pair. Shared classes keep repeated layouts consistent. Page IDs scope exceptions. Set [copyright and page number styles](references/html-slides.md#generated-footer) in the theme CSS. Leave room for the generated footer. General Flexbox layouts, Grid and scripts are unsupported.

Use the supplied material for names, claims and numbers. Put visible source lines in the HTML. Keep [research](../kumu-core/SKILL.md) in a local ledger. Link it with `kumu-refs` and bind slide sections with `data-facts`. Compare claims using `kumu refs-dump slides.html`. For external images, consult [shared images](../kumu-core/references/shared-images.md) and copy the selected PNG or JPEG under the HTML directory before referencing its relative path.

## Check the result

```sh
kumu pages slides.html --brief
kumu lint slides.html --brief
kumu render slides.html --out render/coverage --changed
```

Use a separate output directory per deck. Resolve [lint findings](references/lint.md) and open every WebP using the [visual review](references/visual-review.md). After edits, check affected pages again. A successful build cannot establish that the visual hierarchy or reading order works.

- `kumu live slides.html` watches the HTML and linked CSS. Select an element to give chat its source location. See [Live](references/live.md).
- `kumu html slides.html --out view/coverage` writes a standalone viewer. For a website, embed the generated index.html in an iframe. The [viewer SDK](references/frontend.md) also accepts precompiled scenes.
- For requested [Google Slides publication](references/google-slides.md), check `kumu requests slides.html` locally. Use `new` for a new presentation. For an existing one, verify the destination and affected pages with `plan` before `apply`. Copying a linked source retains its destination.
