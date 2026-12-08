# Docs Google adapter

This package encodes `DocumentIR` into Google Docs requests, checks the built document (Google fonts, fidelity and skeleton), exports PDF/Word and adapts the local Mermaid CLI. It depends on `@kumu/docs-core`, `@kumu/core` and `@kumu/google`; it does not depend on the local renderer. Commands are orchestrated in `packages/cli`.

Usage is maintained in [kumu-docs](../../skills/kumu-docs/SKILL.md). Logical blocks and Google requests are pinned in `fixtures/docs/expected/`; request fixtures remain unchanged during the architecture migration. Real integration checks are opt-in: see [live checks](../../docs/live-check.md).
