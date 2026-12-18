---
name: kumu-flow-research-to-delivery
description: >-
  Turn research findings into a source-backed decision memo or presentation
  (「調査結果を意思決定用の資料にまとめて」). Research alone and individual page edits are outside this workflow.
---

# Research to delivery

Before planning any new material, follow [kumu-recipes selection](../../kumu-recipes/SKILL.md#select-recipes), including the required header check.

Use this workflow for a source-backed slide deck or document. It adapts the outline, source and whole-deck reviews in [Desk Tools](https://github.com/mats16/ai-desktools/tree/main/skills/deck-workflow). Use the kumu CLI with `kumu-core` and either `kumu-slides` or `kumu-docs`.

**Where to start**

- New assignment or changed audience → step 1. For a question about existing work, check the source and answer without editing.
- Review an existing draft → step 4. Report findings without changing the draft unless asked to fix them.
- Correction → resume at the earliest affected step. A changed figure goes back to evidence in step 2, including derived values and every use. A typo goes to step 3. Keep unaffected decisions and user edits.
- After a pause, read the material's `outline.md` for the request, decisions, approvals and open findings. Check the current files before relying on an earlier review.

**Who reviews the outline and finished work?** When independent review is available and authorized, give a fresh reader the original request and the artifacts named at each review, without coaching them on the expected answer. Ask for discrepancies with locations and evidence. Otherwise do a separate pass and record it as self-review. If independent review is required, wait for it. The author verifies findings and records fixes or open questions in `outline.md`.

## 1. Frame the assignment

Read the request and available materials. In `outline.md` in the material's folder, record the format, reader, question and what the reader should be able to do afterwards. Include the requested scope, language, delivery target and any point where the user wants to review work. Use answers already given. If a missing answer would change the argument, propose one and ask before drafting.

## 2. Build the evidence and outline

Open the allowed sources. With `kumu-core`, record claims and their conditions in `refs.json`. Resolve disagreements against the originals. Keep proposals and unknowns distinct from findings. Before marking a fact verified, locate each quote as a continuous passage in the original and reproduce any calculation from its inputs. Run `kumu lint refs.json` and resolve errors.

For slides, read the two design references required by `kumu-slides` before planning the pages. Write one row per page or section in the outline.

| Heading the reader sees | What the reader can conclude | Evidence or open question | How to show it |
|---|---|---|---|
| Only the coastal route fits the deadline | The inland route is cheaper but arrives late | F3, F5, F8 | Compare arrival and cost against the same deadline |

**Outline review.** Give the reader the proposed headings first. Can they answer the original question? Check missing answers, unsupported jumps and unrequested detours against the outline and ledger. For a recommendation, test the strongest alternative against the same criteria. Resolve findings before drafting. For an outline-only request, return it here. If approval is required, show the revised outline and wait for acceptance of that version before writing pages or body text.

## 3. Draft from the reviewed outline

For slides with repeated layouts, render representative body pages first, including a demanding example. Fix problems that would spread and record shared conventions in the outline. For a short deck of distinct pages, draft them together. Use `kumu-slides` to write `slides.html` with one section per page. For a document use `kumu-docs` to write `doc.md` with YAML front matter. Docs supports ledger bindings. For slides use `kumu-refs` and `data-facts`.

## 4. Check what the reader gets

Use the current `slides.html` or `doc.md` in place of `<source>`. Keep the same build settings through delivery. For review only, use the available brief and supporting files, report proposed fixes without editing, and stop after this step.

- **Evidence.** Compare `kumu refs-dump slides.html` for slides or `kumu refs-dump doc.md` for documents with the originals. For existing work without a ledger, compare the Markdown or slide HTML directly with available sources and flag unverifiable claims. Check the wording, units and qualifiers, including claims without numbers. Reverify changed facts with `kumu-core`. Remove or qualify unsupported claims. Check that readers can distinguish an inference from a fact on the page itself, without seeing private notes.
- **Argument.** Read `kumu pages slides.html --brief` for slides, or the headings and opening sentences for a document. Compare with the reviewed outline if available. Does each conclusion follow? Can the reader answer the question and take the next step?
- **Presentation.** Run `kumu lint <source>` (add `--external` for an external audience). Resolve errors and examine warnings. Render with `kumu render <source> --out render` in a directory unique to this material. Open every page image. Check what stands out, where readers could draw the wrong inference and whether terminology and visual conventions hold across pages.

**Final review.** Give the reader the current page images first. Ask for their answer, supporting evidence and remaining uncertainty. Compare with the request and any available brief, outline and ledger.

For each decision, write down what the image tells the reader will happen. Read arrows, table rows and highlighted options as sentences and check them against the original source. For example, “eligible only with a permit” leaves the decision open. An arrow from “has a permit” to “approved” promises more. Record the inferred outcome and its support or correction in the review findings.

When editing, fix confirmed discrepancies in the source files, then repeat the affected checks, lint the whole material again and inspect the new renders. If the evidence cannot settle a decision, state what is missing. If the approved argument changes, return to outline review.

## 5. Deliver the checked version

Return the requested local files. For a readable local copy, `kumu html <source> --out view` produces `view/index.html`. Only write to Google on explicit request, following the format skill's destination checks and saved-output review. A previous delivery does not authorize a new write. Keep review notes and the ledger internal. Report the path or URL, what was verified, remaining warnings and open decisions.
