---
name: kumu-prototype
description: >-
  Test distinct visual hypotheses with real slides/v1 specimens before choosing how to explain a slide, chart, diagram or recurring layout. Use for 「見せ方を試作」「表以外の案も見たい」「図と表を比べて」. For independent answers to the same open brief use kumu-arena.
---

# Prototype a reading task

Use this when a visual choice needs an experiment. A pilot checks whether one chosen design works; a prototype tests competing ways to read the same facts. Do not generate alternatives for a settled template, mechanical correction, critique or outline-only request.

Before defining hypotheses or building alternatives, check the [active contest policy](../setup-kumu/SKILL.md#arena-preferences). Automatic prototypes are allowed only under `adaptive`. Under `explicit` or `off`, use one design unless the user explicitly requests local mockups; `off` still forbids Arena. An ordinary deck request does not request alternatives.

## Define the test before drawing

Identify the audience, decision and the mistake to prevent. Use the approved brief and [recipe selection](../kumu-recipes/SKILL.md#select-recipes) for new material. For an existing deck, run `kumu pages deck.json --brief` and identify the actual page path and target. Keep the original as a control. Freeze the facts, decision scope, units, qualifications, links, fact IDs, notes, theme and build settings. Check the source and ledger, not just the current page: do not propagate a known error.

Write a short private record for each hypothesis: **what changes → what the reader should be able to do → what visible result would disprove it**. Respect the requested number of new designs; otherwise start with two. Vary the reading operation, not just decoration. For example, test whether tracing a path reveals a missed exception better than comparing states, or whether a shared scale exposes a gap faster than a lookup table. Use [design](../kumu-design/SKILL.md) to choose the trade-off, not a fixed list of layouts.

## Build the smallest real specimens

Before assigning any authorized creator or reader, use the [worker.md](../kumu-mode/worker.md#every-delegation-including-re-delegation) first-read prefix with a resolved locator. Only the creator gets the hypothesis; a blind reader must not see it.

Use [kumu-slides](../kumu-slides/SKILL.md) with actual copy, numbers and constraints. For a repeated pattern test the same difficult example in each design. Work in disposable copies, never the linked original. Keep the baseline and each replacement as editable JSON. With authorized parallel work, give each creator a different hypothesis and isolated output path. Otherwise work locally. Do not launch another contest from a candidate.

For one target, use `kumu variants` with explicit replacements, not automatic styling. From an isolated deck copy, substituting the real target path:

```sh
kumu variants deck.json --target summary.json --candidates candidates.json --out comparison
```

`candidates.json` is an array of 1–8 objects with `label` and the complete replacement `value`. The original is already included. For multi-page experiments use separate deck copies. In each copy run `kumu lint deck.json --brief` and `kumu render deck.json --out preview` and **open the returned images**, including the control. Check the reading task at presentation size. Reject missing evidence, distorted scales, clipping and unrendered options. If the variants converge, retry only the missing contrast once within budget; do not count cosmetic changes as different hypotheses.

## Decide or hand off

Compare each render with the frozen information, not just the competing designs. Check units, denominators, strict boundaries and missing labels. When a chart hides a value, verify an adjacent label carries it and its period or repair the chart. Inspect all options at the same size. Do not favor a novel encoding over a more accurate original.

Record the image path, observed difference and cost of each approach. Separate what is visible from claims about actual reader speed or comprehension. If asked only for options, return the previews, comparison and editable paths, then stop. For a recommendation, pass the existing artifacts, control and reader task directly to [Arena judging](../kumu-arena/SKILL.md#cross-judge-and-pick). Skip fan-out. This is a directed experiment, not independent same-prompt generation. Respect the [contest policy](../setup-kumu/SKILL.md#arena-preferences); when a contest is disabled, report the local trade-offs without launching one. No automatic adoption or publication.
