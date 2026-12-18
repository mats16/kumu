# User and project recipes

A recipe captures what a particular reader should get from a material and how the team recognizes a good result. The project workflow owns the order, approvals and file handoffs. Two audiences can use the same workflow with different recipes. Different approval routes may need their own workflow branches.

Keep personal recipes in `$KUMU_HOME/recipes/<name>/RECIPE.md` (default `~/.kumu/recipes`). Keep team rules in `<project>/recipes/<name>/RECIPE.md`. Nested names such as `explain/technical` work. Use real directories and files. Links are skipped inside a catalog.

```markdown
---
description: Explain a mechanism to engineers who will reproduce it.
targets: [slides, docs]
audience: [engineers]
per_material: true
---

Trace a real input to its output. Show a boundary case.
```

Only a nonempty description is required. Quote descriptions containing a colon and space. Optional targets and audience are lists. Use `per_material: true` for assignment-specific choices or `step: gather` or `step: build` for guidance needed at a particular stage. Omit filters for broadly applicable guidance. Keep the YAML header within 16 KiB.

- `kumu recipes list` or MCP `recipes_list` lists user headers and errors. Add `--root-dir <project>` (MCP `root`) to include a known project. Same-name IDs stay distinct. Never infer permission from a recipe or run its scripts automatically.
- `kumu recipes read project/explain/technical --root-dir <project>` or `recipes_read` with the exact ID and same root opens just that body. Record its revision (SHA-256 over parsed metadata and body) and scope. Reuse the path for relative assets.
- `kumu recipes lint` or `recipes_lint` checks headers only. A valid header does not establish that a rule applies or that its body is correct.

## Example

Example project menu from three recipe descriptions.

| File | Applies to |
|---|---|
| `peers/RECIPE.md` | Any page reporting an internal trial to colleagues, including evidence inside a decision brief. Skip if there are no trial results. |
| `method/RECIPE.md` | Engineers who need to reproduce a mechanism |
| `decision/RECIPE.md` | A reader deciding whether to adopt a change |

**peers/RECIPE.md · P7** — Show the measured result beside the limit of the experiment. “No failures in replay” leaves production behavior open. “Reliable in production” needs separate evidence. Can a colleague distinguish what was measured from what remains unknown?

**method/RECIPE.md · M3** — Trace one real input through the decision rule to the output. Include a boundary case. Can an engineer predict the result at the boundary and explain why?

**decision/RECIPE.md · D5** — Lead with the proposed decision, its strongest objection and what would change it. “The director makes the final decision” leaves the scope open. “If both checks pass, the director decides whether to expand to all sites” identifies it. Can the reader name today's decision, what becomes possible after the checks and who decides it?

A technical report for colleagues can use P7 and M3 together. A decision brief can use D5 for the recommendation, P7 for the results and M3 in a technical appendix. Naming only whole document types in the menu can hide the second and third matches. If a choice changes the conclusion, resolve it with the brief. A recipe cannot change a fact, grant access or authorize publication.

The revision labels above are examples. Use an immutable revision or retain the selected text privately. A path alone cannot identify a rule after an edit. Keep one customer's preferences in that customer's scope. Brand assets belong to a theme and reusable slide composition to a composer.

For machine-readable evaluation, [record feedback and run dreaming](feedback.md). Keep proposal review separate from material production.

## Add to the generated workflow

Adapt these passages to the team's paths. Keep selection and review in the project skill so it runs without the builder. Link to the recipes for their wording, examples and current revisions. Copying them into the workflow leaves two places to update.

**At the brief.** Follow [kumu-recipes selection](../SKILL.md#select-recipes) before planning any new material. Give writers the paths and scope of applicable recipes. On resuming, check the selected revisions and preserve the recorded versions unless a change is agreed.

**At review.** Give a fresh reader only the audience and images. Give the editor the selected recipes and brief. In the private outline, record the recipe revision, reader question and outcome for each planned page or section (clean, corrected, open or unchecked). Include what the reader could answer, any exceptions and the reason for a correction. Pages with the same evidence and outcome can share a row. Record missed selections separately. Recheck after edits.

For example, a self-review might leave this row in `outline.md`:

| Recipe | Scope | Reader question | Evidence and outcome |
|---|---|---|---|
| recipes/method/RECIPE.md · M3 | p3 | What happens at the cutoff? | Corrected. The diagram included equality by mistake. The new table shows that a request exactly at the cutoff passes. Self-review. |

Keep independent answers separate from a writer's self-review. Record unrelated changes such as spacing fixes outside the row. The [feedback review guide](dreaming.md) uses these observations independently of drafting.
