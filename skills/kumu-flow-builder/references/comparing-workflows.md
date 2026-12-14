# Comparing two workflows

Use this when a team wants to know whether a change improves what readers get. Save both skill versions with their references and invocation settings, the cases and the decision rule before running. For a request for a comparison plan, stop there. For an actual trial, use isolated local folders and the allowed tools and budget. Avoid live delivery.

## Choose one change and a failure to look for

For example, compare writing all pages at once (A) with reviewing two different body pages before writing the rest (B). Predict fewer repeated unit errors. Keep the same final review in both. Changing the reviewer and the trial count together would only test the combination.

Use a representative brief with a known past failure. Reserve a different brief to check the change after tuning. Include a short or boundary case where the extra step should be skipped. Specify which facts, reading tasks and approvals matter in advance. Keep the answer key out of the writer's inputs.

## Run matched pairs

- Load only one version of the project skill in each fresh session. Keep its name, request, sources, prior decisions, theme, kumu and other skills, tools, permissions and review budget fixed. Keep each run's outline, ledger, sources, renders, HTML and review record separate.
- For a trigger change, try matching and near-miss requests without naming the skill. Record which skill was opened. For a change to the steps, explicitly invoke each version so a missed trigger cannot be mistaken for a quality difference.
- Compare A and B **within each model and effort**. For example, run both versions with Opus 5.5 medium, then both with GPT 6.2 Sol medium. Alternate order across repeats. One pair is a smoke test. Repeat representative cases to see variation.
- Use the same scripted answers at corresponding human gates. Record pauses, deviations, rework, elapsed time and agent use. If a gate should stop work, inspect what exists before supplying the answer. Preserve failed runs. Report when the proposed change never actually ran.

## Judge the material and the process separately

Hide the version and model behind neutral labels. Vary which side appears first. Give an independent reader the brief and rendered pages before showing the outline, sources or checks. Ask them to answer the actual question, explain the evidence and identify what remains undecided. Ask for specific defects with page numbers. For visual preference, have the intended audience choose and explain why. Avoid an aggregate AI beauty score.

Check the reader's answer against the key and original sources, then inspect the workflow record. A clean lint result cannot settle the first two rows.

| Measure | Example observation |
|---|---|
| Reader understanding | A reader treats eligibility as automatic approval because of the arrow on p4. |
| Evidence | Two claims out of twelve use an earlier period. Recompute derived figures and check each quote in the original. |
| Presentation | One unit mismatch recurs on three of eight applicable pages. Separate distinct defects from affected pages. |
| Process | The pilot passed, but writers started before the human accepted the outline. |
| Cost | Compare active minutes, waiting time, number of reviews, writer count and user interventions. Mark unavailable measurements unknown. |

Record one row per run, then summarize matched pairs with counts, ties and ranges. Keep findings tied to the artifacts. The row below is fictional.

| Case / model / repeat | Version | Step actually used | Reader answer | Errors and locations | Gate failures | Cost | Files |
|---|---|---|---|---|---|---|---|
| Quarterly review / Opus 5.5 medium / 1 | B | Two trial pages | Correctly deferred approval | p8 uses days in an hours column | None | 12 min active, 1 reviewer | B/outline.md, B/render/p-08.webp |

## Decide and retest

Agree on non-negotiable failures and acceptable extra cost before looking at results. For the trial-page example, accept B only if repeated unit errors decrease without introducing unsupported decisions, skipped approvals or excessive review time. Report split results by model or case. Keep A if the gain is unclear.

Locate the first missed opportunity. If reviewers caught the error but writers repeated it, change the handoff and inspect its application. If the error was absent from both trial pages, change the selection rule instead. Rerun the same pair, then use the reserved brief unchanged. Record the decision, limits and next question with the workflow. Keep case-specific answers out of it.
