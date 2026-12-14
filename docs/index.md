# Developer guide

kumu compiles declarative sources into slides, documents and whiteboards. This guide covers the code on `main`. For authoring files or using the public library, see the [skills](../skills/) and the [viewer integration guide](../skills/kumu-slides/references/frontend.md).

## Find the right layer

- [Architecture](architecture/README.md) traces each format from source to output. The illustrated tour shows where the paths diverge.
- [Adding a component or setting](new-element.md) covers schema changes, validation, measurement and fixtures. [Named layouts](slides-layouts.md) control where a theme places content.
- [Rendering](rendering.md) explains font metrics and line breaks. For a discrepancy on Google Slides, start with [comparison reports](compare.md). For documents, check [paragraph spacing](docs-layout-measurements.md).
- [Lint implementation](lint.md) explains where findings originate. [Designing for AI agents](agent-first.md) covers naming, errors and documentation.

## Work on a checkout

Use the Bun version in [the version file](../.bun-version). From the repository root, run these checks before handing off a change.

```sh
bun install --frozen-lockfile
bun test
bunx tsc --noEmit -p .
```

For changes to public entry points or packaging, also run `bun run test:node`. The [repository instructions](../AGENTS.md) list generated assets and fixture rules. [Live checks](live-check.md) require separate Google access.

## Read with an agent

[llms.txt](https://mats16.github.io/kumu/llms.txt) lists individual Markdown pages by task. [llms-full.txt](https://mats16.github.io/kumu/llms-full.txt) contains the complete developer guide with source links. Both are built from the same revision as the HTML.
