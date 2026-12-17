# kumu

The CLI accepts static HTML for Slides, Markdown for Docs and JSON for Canvas. The SDK also compiles structured slide JSON. See the [CLI overview](README.md), [architecture](docs/architecture/README.md) and [package map](docs/architecture/packages.md) for the relevant entry points.

## Verification

Use Bun 1.4.5 (`.bun-version`). Other versions change the generated viewer. Install with `bun install`. For Live, `bun run dev` opens the playground with browser reloads. Restart after server changes.

Before handoff, both `bun test` and `bunx tsc --noEmit -p .` must pass. For public entry or packaging changes, also run `bun run test:node` to check the installed tarball. [Real Google checks](docs/live-check.md) are opt-in via `KUMU_TEST_DRIVE_FOLDER_ID`. Local tests do not establish Google behavior.

Regenerate affected assets before verification. Never edit generated viewer, Live or variants bundles directly.

| Change | Command |
| --- | --- |
| Rendering, viewer, scene types, UI, Live or variants screens | `bun tools/gen_web.ts` |
| Local rendering or `skills/kumu-slides-composers/examples/gallery` | `bun packages/slides-google/tools/gen_skill_gallery.ts` |
| New font in `TEXT` or `MONO` | `bun packages/render/tools/gen_fonts.ts` |
| `skills/` or `packages/slides-html/src/themes/` | `bun packages/cli/tools/gen_skills.ts` |

## Package boundaries

- Check [dependency rules](packages/cli/test/boundaries.test.ts) when moving code. Use Node APIs in the npm package. Bun-only APIs belong in tests and tools.
- Keep browser compilers free of `node:` imports. Inject `VirtualFS` (`nodeFs()` on Node, supplied files in browsers). Slides and Canvas share element notation in `elements` and own their respective layout logic.
- Keep `viewer` independent of Live, chat, server clients and compilers. Keep shared UI independent of transport and source formats. Live uses Hono RPC, type-only server imports and `tr` from `@kumu/ui`.
- Only `slides-google/src/google/` imports `@kumu/google` within that package. Keep remote metadata out of scenes and page hashes. `docs-google` must not import render. Keep `omnigent/` experiments outside the npm package.
- Pass settings, metrics, files and clients explicitly. Avoid mutable module globals. Supply author and copyright as arguments. The library ignores host settings except that Node-only `@kumu/core/home` reads `KUMU_HOME` per call for default paths. Explicit paths win.
- Count characters with `codePoints()` from `@kumu/core/py`. Slides API indexes use UTF-16. Use `roundHalfEven` for binary half-even rounding.

## User-facing changes

- AI agents are the main users. Follow [agent-first design](docs/agent-first.md) for names, options, errors and skills. Use one consistent name per concept. Reject unknown inputs with the nearest name and a fix. Use `KumuError` from `@kumu/core/errors` with `SourceOrigin` when known.
- Update the relevant English skill when inputs or outputs change. Explain choices and trade-offs. Keep usage in `skills/` and link to it from contributor docs in `docs/`.
- Generate CLI output in English regardless of locale, including help, diagnostics and agent instructions. Preserve source content, feedback and paths verbatim. Live supports English and Japanese. Write docs in English except `README.ja.md`. Write test names and code comments in Japanese. Comment only on non-obvious reasons. Mark known limits with `// shortcut: <limit>. <when to fix>`.
- For [new JSON elements or settings](docs/new-element.md), use `SPEC_TYPE` in `elements/src/spec/schema.ts` for shared fields and `SLIDE_TYPES` in `slides-core/src/spec/schema.ts` for Slides. Both use `@kumu/core/schema`. Slide pages use `slides/v1` and color role names throughout.

## Fixtures and released data

- Review unexpected differences before rewriting expected values. For intentional changes, run `KUMU_WRITE_FIXTURES=1 bun test`, inspect the diff, rerun `bun test` and explain why in the PR. Slide schema and hashes are pinned in `fixtures/slides/schema.json` and `fixtures/slides/parity.json`.
- Never rewrite `fixtures/python/` or preserve quirks solely for Python parity. Tune line breaks with [fit specimens](docs/rendering.md) in `fixtures/fit/`. Reserve `fixtures/corpus/` for [holdout evaluation](docs/compare.md).
- Before 1.0, skip compatibility aliases and migrations solely for older behavior. Document user-visible breaking changes in the [release notes](docs/release.md).
- Change page hashes or Drive `appProperties` keys only deliberately and document the impact in release notes. Changes to `indexPageRequests` normalization or released composer defaults can rebuild pages and detach comments. Renaming `kumu_slide_revision` or `kumu_doc_body` can bypass the next manual edit check. Without `kumu_doc_fonts`, Docs checks use the default fonts. Without `kumu_slide_composer`, Slides assumes the previous composer was `default`. Do not read old keys.

## Git

- Branch from `main`. Commit with `git commit -s` (Signed-off-by).
- Commit titles and PRs are in English.
- Do not commit plan files (implementation plans, `plan-*.md`). Keep a plan outside the repository; record what stays true after the change in `docs/` or the skill instead.
