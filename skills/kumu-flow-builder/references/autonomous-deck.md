# Starting an autonomous deck

Use [the example](../examples/autonomous-deck.workflow.json) with [saved runs](runs.md). Check that the host can read the permitted material, render locally and delegate an independent reading. Reserve review time before promising a page count.

## Before workflow_start

For every production assignment, including “use your judgment”, propose a short brief in the user's language and **wait for explicit confirmation before calling workflow_start**. A rough request is enough to form a hypothesis. Review only the permitted context needed to propose it. Do not draft slides, dispatch workers or start the run while waiting.

State the reader and their knowledge, the question and intended action, the likely conclusion or competing hypotheses, the supporting material and any disclosure limits. Propose the medium, time or page range and visual approach. Respect explicit deadlines, model and cost limits. Flag the assumption most likely to change the result. Offer one concrete correction path. For example:

> I propose a five-minute projection for plant managers deciding whether to extend the trial. I’ll use the internal monthly report and compare speed and defects side by side. My working hypothesis is a conditional extension, pending a check of the stopping rule. Should I proceed on that basis, or is this a progress update without an approval request?

If the user changes the premise, reflect the change and confirm the revised brief unless their reply already authorizes that version. Silence, a timeout or general discretion cannot approve it. Reuse explicit confirmation of the same brief when resuming. Confirmation authorizes the direction only. Recheck the hypothesis against evidence and revise the conclusion if needed. Never infer permission to publish or use restricted data.

Only an explicitly designated test may use a simulated brief. Label it as a test in the journal. Keep this distinction outside the running graph.

After launch all gates are AI decisions. Journal the selected route, evidence and residual issues at each step. Register each assignment before sending it. Record what the lead accepted or rejected when closing it.

## Giving a checkable pilot instruction

Have the lead select real sections and write the test before styling them. For example, “In the pilot, build p8 to test the stopping rule. A reader must distinguish stopping above 2.5% from stopping at or above 2%. Ask what happens at equality. Open the render. Record what the reader actually answered. Apply the verified wording to p1, p9 and p12. Check all three after merge.” Normally include two other real sections in the same pilot batch, such as the narrowest comparison and a table with long exceptions. Check the most consequential omission against the source before approving the set. Keep a list of uncovered cases even when three pilots are used.

Treat a changed font, projection size, theme, label range or new exception as a reason to re-evaluate prior evidence. A template that passed with short labels says little about the longest real cell. A successful sample still needs a check in its final context. On resume, check the saved version and observed results before inferring that the gate passed.

## Reviewing the integrated sequence

Use a fresh render directory for the deck. Follow [the visual review guide](../../kumu-slides/references/visual-review.md#choosing-an-overview-size) to group the current images and compare pages across group boundaries. Log the ranges, repeated pages, unexpected changes of emphasis or alignment and anything needing a closer look.

Open each full image next. Compare repeated scales side by side and read the smallest condition aloud in context. After edits, `kumu render slides.html --out render --changed` refreshes the full page list. Use both `rendered` and `unchanged` in numeric page order, excluding stale files. Rebuild affected overview groups and inspect changed pages and neighbors. Recheck all affected pages after a shared change. Keep the overview separate from the images supplied to a fresh reader.
