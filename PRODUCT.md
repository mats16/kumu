# kumu

## Users

AI agents are the main users of kumu's CLI, library and authoring skills. They write materials that people inspect and share. Repository contributors maintain the compilers, rendering, themes, composers and validation.

## Product Purpose

Create office documents declaratively: slides from `slides/v1` JSON and documents from a `docs/v1` manifest plus Markdown body files. Make the inputs reviewable and let authors inspect local output before building in Google Slides or Google Docs.

## Positioning

kumu combines declarative source files, structured diagnostics, local page rendering and Google output. Slides compile into a `SceneDeck`; documents compile into `DocumentIR` and paginate into a scene for local preview. A theme supplies brand assets and geometry; a composer supplies reusable Slides composition rules. The renderer draws a scene, while the Google encoder translates it into API requests. These are separate responsibilities.

## Operating Context

The product includes a CLI, a Node library and browser entries for compiling and displaying slides. It also ships standalone CLI binaries. Authoring skills describe the workflow and current input formats; the compiler reads explicitly supplied inputs rather than discovering project context itself.

For ordinary materials, agents reuse the project's chosen theme and, for Slides, composer. An existing `DESIGN.md` can inform their creation or an explicit update. It is upstream context, not a second implementation of those definitions. Docs uses document themes, not Slides composers.

## Capabilities and Constraints

- Slides can be linted and rendered locally, displayed in a self-contained HTML viewer, and built in Google Slides. Documents can be checked and previewed locally and built in Google Docs.
- Layout and line wrapping use font metrics. Only supported fonts are accepted; visual review still matters, including checking Google output when that workflow is requested.
- Compiler, viewer and Google integration have distinct package boundaries; a browser viewer can display a scene without importing the compiler.
- Google rebuilds have consequences: replacing Slides pages can lose comment anchors; rebuilding Docs replaces its body. Existing edit guards and explicit force decisions are part of the authoring contract.
- Before version 1.0.0, backward compatibility is not required. The project no longer follows the old Python implementation in ai-desktools.
- Support and limits are defined by the current schema, authoring skills and implementation. Do not infer feature support from another office product or invent benchmark, adoption or customer claims.

## Brand Commitments

Use the lowercase name **kumu**. Keep theme, composer, component, element, layout, renderer and encoder distinct; their definitions and package responsibilities are recorded in the repository. Japanese writing conventions belong to the authoring skills rather than a separate product-specific style guide.

## Evidence on Hand

- [README.md](README.md): product overview, public entries and distribution.
- [AGENTS.md](AGENTS.md): package responsibilities and development invariants.
- [Authoring skills](skills/): the source for Slides, Docs and composer workflows and terminology.
- [Agent-first design](docs/agent-first.md): naming, errors, skill boundaries and behavioral validation.
- [Rendering design](docs/rendering.md): line wrapping, font metrics and the local/Google rendering boundary.
- [Comparison methodology](docs/compare.md): saved references, measurements and limits of differential checks; not a general performance benchmark.
- [Architecture deck](docs/architecture/deck.json) and its [source references](docs/architecture/references.json): an example built with this repository.
- [Slide schema fixture](fixtures/slides/schema.json) and the [document compiler](packages/docs-core/README.md): inspectable format/compiler evidence.

These sources support technical explanations. This record provides no verified customer count, general performance benchmark, testimonial or third-party endorsement. Read the underlying source before citing a specific claim and check whether its content and link may be shared with the intended audience.

## Product Principles

- Keep the declarative inputs inspectable and separate content from reusable visual definitions.
- Make names and diagnostics explicit enough for an agent to choose the right input and repair a mistake.
- Validate locally and inspect the rendered result; a successful command alone does not establish visual quality.
- Preserve boundaries between authoring context, compilation, rendering and external writes.
