---
name: kumu-fact-check
description: >-
  Audit slide claims against original sources, dates and disclosure scope. Use for 「出典と照合して」. Report only; use kumu-research to gather missing evidence.
---

# Check exactly what each page claims

Extract claims from titles, captions, diagrams, notes and implications, not just footnotes. With a linked ledger run `kumu refs-dump deck.json` and follow [fact IDs](../kumu-core/references/ledger.md) to the original evidence. A citation may support the feature but not its availability in this region or on this date.

Apply [evidence boundaries](../kumu-principle-evidence/SKILL.md). Compare scope, date, qualifiers and exceptions. Check that an external reader can use the cited source and that the claim itself is shareable. A private source is not made public by removing the link. Check notes, metadata, screenshots and export links separately.

For a trial, answer separately: did the observed result meet the stated rule, and what can be inferred for other populations or periods? Sensitivity to a single observation does not establish the required sample size. Claims of sufficiency need a sampling design and a precision or risk criterion. Check that the summary, comparison and notes keep the same limits as the detail page.

Return page ID, claim, supported / contradicted / unknown, evidence location and the narrowest accurate replacement. Keep private locators out of audience copy. Do not edit or publish. Missing evidence blocks that claim, not unrelated pages.
