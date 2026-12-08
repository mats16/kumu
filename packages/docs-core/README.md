# Docs core

`doc.json` and its ordered Markdown body files compile to typed `DocumentIR`. The synchronous compiler takes `VirtualFS` and an optional diagram renderer. Offline structure, text and template checks operate on this IR; image dimension resolution precedes pagination into `SceneDeck<"resolved">`. Layout checks return warnings. This package has no Node imports and depends only on `@kumu/core`.

The CLI combines this package with the shared SVG/WebP/HTML renderer. Google encoding uses `@kumu/docs-google` and preserves flow layout. Usage is in [kumu-docs](../../skills/kumu-docs/SKILL.md); design and measurements are in [the plan](../../docs/plan-docs-architecture.md) and [layout measurements](../../docs/docs-layout-measurements.md).
