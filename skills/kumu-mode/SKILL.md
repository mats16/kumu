---
name: kumu-mode
description: >-
  Turn notes, research or an existing deck into a presentation. Use for 「スライドを作って」「提案資料の構成案」「顧客向けに作り直して」「前回のスライド作成の続き」. Choose a purpose-specific playbook. For critique alone use kumu-review; for JSON and CSS mechanics use kumu-slides.
---

# Kumu mode

Before any authorized delegation, open [worker.md](worker.md#every-delegation-including-re-delegation). Start every child prompt with its first-read line and a resolved absolute path or accessible MCP URI, even with `kumu-agent`. Apply this also to nested assignments. Never pass inherited context to a blind reader.

**Choose the experiment by the question, not page count.** If the reader task is fixed and the uncertainty is how to show it, open [kumu-prototype](../kumu-prototype/SKILL.md) before drawing. Test distinct visual hypotheses. For competing answers to the same open brief or storyline use [kumu-arena](../kumu-arena/SKILL.md). When both are needed, prototype once and pass the renders to Arena for judging, not a second generation round. Reuse settled decisions. Comparing products is not itself a design fork. Help, review-only, rehearsal and export requests do not start generation.

Honor [setup-kumu](../setup-kumu/SKILL.md#arena-preferences) preferences: `adaptive` by default, `explicit` only on request, `off` skips contests. Without delegation permission compare locally and disclose self-judgment. Record the decision, actual candidates, judgment and verification privately; do not present imagined alternatives as tested.

For a usage question, open [kumu-help](../kumu-help/SKILL.md) and answer without starting production. For installation, diagnostics or model preferences, use [setup-kumu](../setup-kumu/SKILL.md). With no task, ask what the user wants to make or check.

Read the complete request. Choose by the result the audience needs, not by a keyword or the format of the input. Open the matching playbook before deciding the structure. Use the host task list for substantial work. Read linked skills at the decision they affect; do not load the entire catalog.

**Scope wins.** A brief alone ends with [kumu-brief](../kumu-brief/SKILL.md). For an outline only, use the relevant purpose below and stop after [storytelling](../kumu-storytelling/SKILL.md), before writing slides. Review, rehearsal and export do not authorize source edits. Never infer publication or sharing permission.

**For a deck, keep drafting, review and delivery separate.** Put these checkpoints in the task list before writing. After the first complete render, open [kumu-review](../kumu-review/SKILL.md) and collect findings before editing again. Then apply the [delivery checks](playbooks/delivery.md) to the final version. A successful export is not a review.

| Requested result | Playbook |
|---|---|
| Synthesize notes, investigate a question, or make a general deck | [Research to deck](playbooks/research-to-deck.md) |
| Persuade someone to approve a change | [Proposal](playbooks/proposal.md) |
| Teach a concept or explain a mechanism | [Explanation](playbooks/explanation.md) |
| Select among alternatives | [Comparison](playbooks/comparison.md) |
| Prepare a short leadership decision | [Executive brief](playbooks/executive-brief.md) |
| Report progress or results | [Report](playbooks/report.md) |
| Guide participants through a task | [Workshop](playbooks/workshop.md) |
| Adapt an existing deck to a different audience or purpose | [Rebuild](playbooks/rebuild.md) |
| Correct, translate or apply comments within an existing brief | [Revision](playbooks/revision.md) |
| Check an artifact without changing it | [Review](playbooks/review.md) |
| Practice the talk or prepare Q&A | [Rehearsal](playbooks/rehearsal.md) |
| Export or publish an existing result | [Delivery](playbooks/delivery.md) |
| Resume interrupted work | [Pickup](playbooks/pickup.md) |

For mixed tasks, start with the requested output. A board used as evidence for a proposal is still a proposal. Use the comparison criteria inside it if needed, without starting another production pass. For a supplied business brief, reuse the approved question, evidence and limits; do not assume access to another plugin.

## Rules across playbooks

- Before planning new material follow [recipe selection](../kumu-recipes/SKILL.md#select-recipes) once, then [recover the brief](../kumu-brief/SKILL.md). Reuse prior answers. An audience or purpose change requires a fresh selection. No-match and unavailable are different outcomes.
- Ask together only for missing decisions that change the answer, audience, scope or permissions. Offer a proposed interpretation. Proceed on reversible details. Respect explicit outline or pilot approval stops; silence is not approval. A request for a deck defaults to a local source, not a remote write.
- Keep working notes, private sources, review findings and recipe IDs outside the deliverable, including speaker notes. For longer work keep a private outline with decisions, stable page IDs, evidence pointers, unresolved questions and next action. Resume from actual files and current evidence, not a checked box.
- Work directly by default. If delegation is requested and available, respect confirmed host model and effort preferences for research, authoring and review. A preference does not authorize delegation. Give each owner a bounded question or distinct draft and only the relevant context. Withhold the answer key for a blind reader. One editor integrates into `deck.json`. Verify results yourself. Never present a self-check as independent review.
- When a check fails, return to the earliest wrong decision: brief, evidence, wording or layout. Recheck dependent pages. After two unsuccessful correction rounds on the same issue, report the draft, evidence and blocker instead of repeating or publishing.
- For a requested retrospective, use [kumu-reflect](../kumu-reflect/SKILL.md) after delivery. Do not silently update recipes.
