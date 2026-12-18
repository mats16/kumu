---
name: kumu-flow-deck
description: >-
  Plan, produce or revise the team's executive meeting deck or briefing document
  (「経営会議の資料を作って」). For isolated formatting fixes use the format skill directly.
---

# Desk Tools deck-workflow for kumu

Before planning any new material, follow [kumu-recipes selection](../../kumu-recipes/SKILL.md#select-recipes), including the required header check.

Follow this file for one deck or document. It adapts the [Desk Tools production steps](https://github.com/mats16/ai-desktools/tree/8e992597016922517535c2452d57b70ff595c789/skills/deck-workflow) to local kumu files. It needs `kumu-core` and `kumu-slides` or `kumu-docs`. No Desk Tools scripts, workspace services or automatic Drive writes are assumed.

The lead owns the outline, ledger, source file and final integration. Record decisions, current version, open findings and the next step in the material's `outline.md`. On resuming, check this record against the current files. The user's choices override this example.

## Steps for a new assignment

Count all planned slides, including cover and dividers. These are the Desk Tools thresholds. A short plan still gets reviewed.

| Total | Step 5 | Step 6 | Step 7 |
|---|---|---|---|
| 1–10 | Brief and short plan | Skip | Lead writes all |
| 11–20 | Page outline | Skip | Lead writes all |
| 21–30 | Page outline | Three body pages | Lead writes the rest |
| 31 or more | Page outline | Three body pages | Lead may split the rest if there are two useful assignments |
| Document | Brief and plan, section outline for a long document | Skip | One writer |

Use a full outline at any size if the purpose is unclear. Give independent reviews to fresh readers without the author's conversation. Use subagents only where allowed. If unavailable, keep writing with one author and label separate checks as self-review. If independence is required, wait for a reviewer. A human gate always waits for acceptance of the version shown. Silence, a successful command and a reviewer's findings cannot substitute for that approval.

## 1–4. Prepare the evidence

1. Open or create one folder for this material. Read the request, existing work, local instructions and delivery constraints. Protect previous edits.
2. Read related materials and audience history available to this project. Record decisions and rejected directions that a new reader needs.
3. Find reusable internal work within the allowed inputs. Note the source and page of each reuse and check its current applicability.
4. Open the original records for this audience. With `kumu-core`, log sources and candidate claims in `refs.json`. Separate measurements, proposals, assumptions and unknowns. Reconcile conflicting versions. Before verification, locate each quote as a continuous passage and reproduce calculations from inputs with matching periods and units. Run `kumu lint refs.json` and resolve errors.

## 5. Agree on the brief and review the plan

Record the **material type, audience, audience's question and what they should be able to do afterwards** together. Resolve these from the request. Ask only for missing decisions essential to the result. Include the brief in the plan review. Record language, theme, applicable team rules and plan reviewer. For slides read both design references required by `kumu-slides` before planning.

Write the plan from the table above. Each detailed row names the heading and main claim, how to show it, fact IDs and any uncertainty. Read the headings in order. Check the strongest alternative on the same criteria as the recommendation.

- **Plan review at every size.** Review once and correct the plan in place. By default a fresh AI reader compares the original request and plan, without the conversation or raw research. Ask for missing answers, unsupported jumps and unrequested detours. The lead verifies and incorporates findings. For human review, show the plan to the user instead and wait before any drafting. An outline-only task ends with the reviewed plan.
- **First source pass.** At the same time, have a separate reader check the ledger against originals. Record disagreements by fact ID. This check can overlap drafting. Apply verified corrections wherever the fact appears, including notes. Keep unresolved claims qualified or out of the material.

After the plan check and any requested human approval, continue through delivery without additional human pauses by default. Collect discretionary changes to agreed claims, order or scope for the final report. If an approved premise fails, return to its decision before relying on it.

## 6. Test three pages when the workflow calls for it

The lead picks three actual body pages with different risks, such as a diagram, a table and the densest explanation. Exclude covers and dividers. If fewer qualify, use all eligible pages and record why. If the user requires a particular count or form that the plan cannot supply, ask for a substitution or waiver at step 5 and wait. Write the trial sections in outline order in `slides.html` with the shared CSS. Keep the full plan in the outline. Lint, render and inspect those pages.

Give a fresh reader the images and relevant evidence. Ask first for defects that would spread to other pages. The lead checks the report against the trial version. Use one trial review. Apply verified fixes without another trial review.

Separate findings into deck-wide conventions, rules for a particular form, and one-page fixes. Record shared wording, units, sizes and exceptions in the outline. Apply shared fixes to the trial sections **before assigning pages**. Reuse those sections in the final deck. Verify changes in the full render. Copy the common frame without forcing every page into a trial layout.

## 7. Write and integrate

Use kumu-docs for doc.md with YAML front matter and fact bindings. Use kumu-slides for slides.html, one section per page. Link the ledger with `kumu-refs`, bind each section with `data-facts` and record the same IDs in the outline.

When splitting is both useful and permitted, group the remaining pages by chapter or related diagrams. Keep one diagram family with one writer. Give each writer the request, outline version, shared conventions, fixed terms and values, relevant evidence, corrected examples and **exclusive filenames**. A writer's brief can read as follows.

> Draft sections for p12–p16 in a separate HTML file with the shared CSS. Check the design references, lint and render this draft. Return the sections and review findings to the writer assembling slides.html.

Wait for all assignments. Reassign missing work or finish it locally. Check each planned page appears exactly once, including the trials, and assemble `slides.html` in outline order. Compare repeated terms, units, numbers and components across assignments against the recorded conventions.

## 8. Check the whole version

Use `slides.html` or `doc.md` for `<source>`. Check wording against the team's rules in the authored text. Run `kumu lint <source>` with the delivery settings and `--external` for an external audience. Fix errors and review each warning. Render with `kumu render <source> --out render` in this material's folder. Inspect the sequence for drift. Open every page image on the first pass and follow the revision scope below on later passes. Read `kumu pages slides.html --brief` or the document's headings in order.

## 9. Review and repair

Start a whole-material review and the **second source pass** together on the same version. Record hashes of inputs and rendered pages. On revisions recheck changed pages, affected references, all uses of changed facts and unresolved findings. Shared styling changes require a full visual pass. Recheck the entire material when the story changes or coverage is uncertain. Verify the hashes again before delivery. Keep review findings separate from edits.

- Give the reader the brief and images first. Ask what the reader would do, why and what is uncertain. Read arrows, table rows and highlights as sentences. Check whether a necessary condition looks like an automatic decision or an inference looks like a recorded fact. Check the visible material without relying on private notes.
- Compare `kumu refs-dump slides.html` for slides or `kumu refs-dump doc.md` for documents against the originals, including claims missing from the ledger. For existing work without a ledger, compare the Markdown or slide HTML directly with available sources and flag unverifiable claims. Check units, dates, exceptions and derived numbers across pages. Resolve the first pass's open discrepancies.

Verify findings before changing the source. Repeat the wording and lint checks, render again and inspect each fix. Check all pages again if pagination moved. Repeat with a fresh reader only for changes to order, page count, splits or moved content, a new heading, lead or form beyond the suggested fix, or substantive doubts. Stop after at most three whole-material rounds including the first. Record unresolved suggestions without requiring a clean verdict. Undo a fix that made things worse. Report remaining defects and any pending checks. A round limit does not pass a failed gate.

## 10–11. Deliver and close

10. Recheck changed or stale evidence. Return the requested local files (`kumu html <source> --out view` for HTML). Write to Google only on explicit request, following the format skill's destination and saved-output checks. Verify the delivered version contains the checked text. Report paths or URLs, trial choices, review findings and fixes by round, outstanding checks and questions together. Keep internal notes private.
11. Record the delivered version and decide which corrections belong to this material, the team's workflow or neither. Retain editable sources and decisions for future changes. Clean up only disposable files created for this run.

## After delivery

Start with the current version and the user's request. Classify comments by the same rules. Reading feedback does not authorize replies, resolution, monitoring or another write to Google.

| Request | Resume and stop |
|---|---|
| Question or review only | Check the evidence or run the requested review. Report without editing. |
| Typo or appearance only | Edit the affected source, lint and inspect changed renders. No full review. |
| Number, claim or diagram meaning | Recheck evidence, derived values and all uses. Review the affected pages once and check the whole sequence if order or totals changed. |
| New story or changes to more than half the material | Revise the outline and repeat from plan review. Reuse valid trials when the forms are unchanged. |
| New audience, purpose or format | Reconfirm the changed brief in step 5, then replan. |
