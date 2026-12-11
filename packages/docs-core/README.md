# Docs core

`doc.json` and its ordered Markdown body files compile to typed `DocumentIR`. The synchronous compiler takes `VirtualFS` and an optional diagram renderer. Offline structure, text and template checks operate on this IR; image dimension resolution precedes pagination into `SceneDeck<"resolved">`. Layout checks return warnings. This package has no Node imports and depends only on `@kumu/core`.

The CLI combines this package with the shared SVG/WebP/HTML renderer. Google encoding uses `@kumu/docs-google` and preserves flow layout. Usage is in [kumu-docs](../../skills/kumu-docs/SKILL.md); layout measurements are in [docs-layout-measurements.md](../../docs/docs-layout-measurements.md).
