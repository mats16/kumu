---
name: kumu-visual-review
description: >-
  Inspect rendered slides for layout, legibility, visual consistency and misleading marks. Use for 「見た目だけ確認して」. No source edits or factual sign-off.
---

# Inspect the rendered artifact

Use supplied images when available. For local JSON follow [render and inspection guidance](../kumu-slides/references/visual-review.md) in a dedicated output directory. For Google use authorized [saved thumbnails](../kumu-slides/references/google-slides.md#fetching-and-checking-googles-images). Do not substitute a local preview for a saved artifact. Keep this pass read-only with respect to the source.

For a full local check run `kumu render deck.json --out render/review`. Use the returned rendered and unchanged paths in page order, excluding removed files. Compare the overview for repeated pages, sequence and alignment, then inspect each image individually. Check endpoints, bar lengths, scales, labels, wrap, contrast and clipping at presentation size. Use larger renders for small detail. Reconcile with `kumu lint deck.json --brief` after looking.

Return artifact, pages inspected, visible evidence, severity and likely fix. Flag missing images and partial coverage. A clean overview or lint run cannot clear uninspected pages. Reinspect changed renders after the author fixes them.
