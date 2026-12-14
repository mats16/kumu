# Project recipes

A recipe captures what a particular reader should get from a material and how the team recognizes a good result. The project workflow owns the order, approvals and file handoffs. Two audiences can use the same workflow with different recipes. Different approval routes may need their own workflow branches.

Keep recipes in the project. The CLI does not discover them. A few directly linked files work for a small set. A longer menu costs less to read if an index describes each choice in the team's words. Reuse existing paths. Make the base directory explicit in the project skill so a writer starting in a page folder can find the files.

## Example

A project could keep the following menu in `recipes/index.md` and the text of each recipe in the named file.

| File | Applies to |
|---|---|
| `peers.md` | Any page reporting an internal trial to colleagues, including evidence inside a decision brief. Skip if there are no trial results. |
| `method.md` | Engineers who need to reproduce a mechanism |
| `decision.md` | A reader deciding whether to adopt a change |

**peers.md · P7** — Show the measured result beside the limit of the experiment. “No failures in replay” leaves production behavior open. “Reliable in production” needs separate evidence. Can a colleague distinguish what was measured from what remains unknown?

**method.md · M3** — Trace one real input through the decision rule to the output. Include a boundary case. Can an engineer predict the result at the boundary and explain why?

**decision.md · D5** — Lead with the proposed decision, its strongest objection and what would change it. “The director makes the final decision” leaves the scope open. “If both checks pass, the director decides whether to expand to all sites” identifies it. Can the reader name today's decision, what becomes possible after the checks and who decides it?

A technical report for colleagues can use P7 and M3 together. A decision brief can use D5 for the recommendation, P7 for the results and M3 in a technical appendix. Naming only whole document types in the menu can hide the second and third matches. If a choice changes the conclusion, resolve it with the brief. A recipe cannot change a fact, grant access or authorize publication.

The revision labels above are examples. Use an immutable revision or retain the selected text privately. A path alone cannot identify a rule after an edit. Keep one customer's preferences in that customer's scope. Brand assets belong to a theme and reusable slide composition to a composer.

## Add to the generated workflow

Adapt these passages to the team's paths. Keep selection and review in the project skill so it runs without the builder. Link to the recipes for their wording, examples and current revisions. Copying them into the workflow leaves two places to update.

**At the brief.** Open `recipes/index.md` at the project root. Select by audience, task and format. Open the chosen recipes and give writers their paths. Before drafting, put each path, revision, scope and reader question in the outline. Resolve conflicts for the affected pages. On resuming, check that the versions still match. Keep the recorded version unless a change is agreed.

**At review.** Give a fresh reader the brief and images before showing recipes or expected answers. For each applicable recipe, add one short row to the private outline after review. Give its revision, the page or section checked, what the reader can answer from it, and the outcome (clean, corrected, open or unchecked). Record a missed selection separately. Count clean only after checking. Keep exceptions and the reason for a correction with the row. Recheck after edits.

For example, a self-review might leave this row in `outline.md`:

| Recipe | Scope | Reader question | Evidence and outcome |
|---|---|---|---|
| recipes/method.md · M3 | p3 | What happens at the cutoff? | Corrected. The diagram included equality by mistake. The new table shows that a request exactly at the cutoff passes. Self-review. |

Keep independent answers separate from a writer's self-review. Record unrelated changes such as spacing fixes outside the row. The [feedback review template](../examples/review-feedback.md) uses these observations independently of drafting.
