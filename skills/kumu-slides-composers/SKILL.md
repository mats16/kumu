---
name: kumu-slides-composers
description: >-
  Develop a typed composer.ts module for Canvas or an application using the kumu JSON library. Use for defineComposer, component schemas and expansion rules. HTML presentations use CSS and belong to kumu-slides.
---

# Develop a library composer

[The composer API](references/api.md) defines the expansion rules and constraints. The [typed example](examples/acme/composer.ts) extends a built-in composer. Install the matching `@mats16/kumu` and TypeScript in the host application and check with `npx tsc -p examples/acme/tsconfig.json`.

For Canvas see [board authoring](../kumu-canvas/SKILL.md). For applications pass the composer object to `compileDeck` and inspect the result with the [viewer](../kumu-slides/references/frontend.md). [Components](references/components.md), [themes](references/themes.md) and the gallery describe library data. The slide CLI accepts HTML only and does not run these modules.
