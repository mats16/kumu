# Autonomous slide production

[Autonomous deck](../skills/kumu-flow-builder/examples/autonomous-deck.workflow.json) is a local slide workflow with independent AI reviews. See [saved runs](../skills/kumu-flow-builder/references/runs.md) for setup. Choose the model and effort in the host. For Claude Code, a starting instruction is “Propose a brief for this request. Once I confirm, run autonomous-deck through local delivery. Use the permitted material folder and independent AI reviewers.” Attach the request and available records. Installing the example, granting tools and setting spending limits belong to the host.

Use the [brief and pilot instructions](../skills/kumu-flow-builder/references/autonomous-deck.md) to confirm a working hypothesis with the user before starting every production run. The host agent owns this exchange. Calling the MCP tool directly bypasses it. During the run, replace unresolved business decisions with explicit conditions or options. A lead can approve a slide that asks for a decision. It cannot make that business decision.

The example follows [recipe selection](../skills/kumu-recipes/SKILL.md#select-recipes) before planning. Record why each selected recipe applies, its scope and its revision. Give the editor access to the selected recipes and the original exchanges so they can find unanswered commitments. Withhold those cues and the intended questions from the reader until the unaided reading is saved. Updating the bundled example does not replace installed copies or the graph of an active run.

## Where to spend a review

- Approve the argument before drafting. Record what a reader must recover and a plausible wrong answer. Check thresholds on both sides including equality. A review interval can differ from the measurement window.
- Approve reusable visual choices before propagation. A pilot earns its cost when a layout repeats or a graphic can change the answer. Keep it in the deck. A pilot cannot catch overlap on a different page.
- Inspect the integrated deck before paying for a fresh reader. Run the evidence and layout checks, open every image, then read across chapter boundaries. Shared style edits can affect distant pages.
- Have a reader reconstruct the answer before showing the evidence. Check sources separately. A beautiful chart can make an unsupported comparison more persuasive. Repeat only after a material change or misreading. Never count the author's repair or a lint rerun as an independent round.
- Stop after two reader rounds. Deliver only a verified version. On failure save an unapproved draft and the exact blocker in the active step. A failed step does not run the final record step. These are agent instructions. The [engine](workflow.md) enforces dependencies and dispatch completion.

## Small matched trial

One synthetic Japanese briefing per condition, Claude Opus 5.5 medium through T3's Claude provider. The six-page prompt asked a department meeting to decide what to do with an AI support pilot. Headings covered the recommendation, scope, speed, quality, alternatives and conditions. The three-page version combined the two metrics and kept the decision and conditions. Each writer received the same palette, heading geometry and input records. The trial omitted the ledger and publication. Late checks followed the complete draft. Early checks included lint, render and AI self-approval of a data page before writing the rest.

| Pages | Writers and timing | Elapsed seconds | Sum of run seconds | Reader observation |
| --- | --- | ---: | ---: | --- |
| 3 | One, late | 145 | 145 | A number wrapped away from its context. Wide table columns separated labels from values. |
| 3 | One, early on p2 | 163 | 163 | Preferred opening. The stop rule shared the positive accent. |
| 6 | One, late | 163 | 163 | Preferred threshold chart. The label crowded the value and implied a rule already in force. |
| 6 | One, early on p4 | 156 | 156 | Pilot exposed ineffective number sizing. Other pages still needed overlap fixes. |
| 6 | Two concurrent groups of three, early on p3 and p4 | 144 | 272 | Inconsistent decimal precision, an orphaned phrase and an unsupported weekly denominator window. |

Elapsed time spans the first run start to the last completion, including startup and reporting. The sum approximates occupied agent time. It does not measure tokens or billing. Integration and independent review are extra. All five assembled decks passed local lint without errors. One split writer exceeded the requested single repair pass. The short pilot writer reported skipping a final image recheck on p2. Treat these as observed runs with deviations. The split also changed the pilot count. One reader per length saw anonymous images together, so preferences and recalled details may transfer between versions.

Reproduction key. March had 32 repeat contacts in 800 cases and a 50-minute median first response. April had 36 in 600 and 35 minutes with different case mix. A four-week East-only May proposal capped at JPY 600,000 calls for weekly checks and stopping above 5%. Exactly 5% does not trigger it. The aggregation window is unspecified. April's 6% is historical. A separate AI plan review questioned unconditional continuation and the denominator. In a separate Codex trial the reader inferred weekly aggregation. After a correction a fresh reader of the affected pages recovered the missing window and strict boundary.

## Matched 24-page trial

A second Japanese brief asked executives to decide whether to expand sorting assistance. Ten fresh Opus 5.5 medium writers received the same synthetic records, six four-page chapters, fixed page assignments, CSS and three illustrated examples. Each writer saved a draft, ran local checks, inspected renders and attempted one batch of repairs. Some made additional repairs. The writing comparison excluded source ledgers and publication. A separate integrated run below restored the ledger.

| Assignment | First start to last finish | Sum of writer seconds | Local merge, lint and render | Main issue after assembly |
| --- | ---: | ---: | ---: | --- |
| 1 × 24 | 230 s | 230 s | 1.31 s | A rule summary dropped the inclusive boundary. A difference appeared under an unrelated column. |
| 3 × 8 | 159 s | 429 s | 1.33 s | A stop summary contradicted the detail. The timeline omitted the final week's check. |
| 6 × 4 | 163 s | 604 s | 1.46 s | Zero errors and zero processed items were confused across chapters. One writer supplied unscoped CSS. |

Provider timestamps include staggered launches and reporting. The three groups overlapped. The longest individual four-page run took 126 s versus 147 s for eight pages. Six launches took longer to start. The local column times only the successful assembly commands and excludes human or agent coordination, CSS isolation, independent review and repair. Summed run time is a workload proxy. The provider did not expose billing or token usage. Never add these columns to estimate cost.

Three fresh readers each inspected one anonymous deck. All recovered the main decision and numbers. One separate visual reviewer compared the same eight pages across versions. The single author was preferred on pages 1, 5, 21 and 24, the four-page groups on 11, 13 and 22 and the eight-page groups on 17. These are specific preferences from one reader. The visually preferred page 21 still invented a cost. Each assembled deck had zero lint errors and material issues.

Default to a single owner for coherence and cost. When time matters, consider three independent chapters around eight pages each. At this size the extra writers beyond three bought no elapsed-time advantage in this host. The trials establish no crossover at 21 pages. Count independent chapters remaining after the pilot and reserve time for the merge. Avoid splitting a tightly linked argument, even in a long deck.

### Retesting the failure

All three versions filled in missing cancellation costs as zero or no additional expense. An unchanged four-page repeat did so again (120 s). Two new assignments combined evidence classification by option, a dense table pilot, supported table syntax and a check on the final observation period. Both correctly marked cancellation cost as unknown (four pages 188 s, eight pages 189 s). One writer used the repository entry directly after a CLI mismatch. This tests the bundle of changes. It cannot isolate the effect of each instruction. Use the extra checks on risky tables and reuse the result across writers.

A separate six-page diagnostic compared a clean example with deliberately modified pages. Lint flagged low contrast. A blind image reader caught a bad percentage, reversed bar lengths, conflicting equality rules and poor contrast. A text reader with the original record resolved the equality rule, caught the percentage and identified a mean substituted for a median. Moving two panels together did not obscure the text and was not counted as a material failure. These are selected cases, not detection rates.

### Integration check

The revised MCP run reused the three eight-page drafts with a new ledger and separate plan, evidence, pilot and final reviews. A reader found equal-length bars showing 40 and 50 seconds on separate pages. Giving both plots a common scale made 40 seconds the same length on each page. The source reviewer distinguished the overall spending cap from its allocation and a proposed final check from the stated schedule. The delivery check compares the approved source, CSS, ledger and all 24 images with the local export inputs.

## Testing the stopping rule

After the six-page comparison, the lead accepted a conditional recommendation and revised the preferred draft. A second Opus reader recovered the unspecified window but found the headline could still refer to either of two options. That draft remained an experiment. Two passes limit spend and do not guarantee approval.

A separate synthetic inspection brief left page count and structure open. It reversed the threshold test to “at least 2%” and supplied falling defect counts with rising rates. An Opus author selected three pages. A separate MCP run reused that draft and ledger. The lead checked quotes and calculations, requested parallel plan and evidence reviews, and piloted the comparison page. An image-only reader questioned the feasibility of checking post-shipment defects each day. The lead made deferral an explicit recommendation pending a measurement rule. The second round used new readers. This exercises the workflow with mixed models and reusable material. Its timing is outside the matched writing comparison.

## How many pages to pilot

In seven additional Opus 5.5 medium runs, each author produced one complete deck, saved the first full draft, inspected renders and revised the work. The 12-page task compared two factories, with monthly results, different weekly stop rules, a zero-volume exception and an unknown cancellation cost. The 21-page task repeated one service report with a long label and zero change on p17. Layout constraints and inputs were fixed within each task. Authors chose their own implementation.

| Pages | Instruction | Actual pilot IDs | Elapsed seconds | Sections changed after first full draft |
| ---: | --- | --- | ---: | ---: |
| 12 | Full draft first | None | 187 | 9 |
| 12 | Three contrasting risks | 3, 7, 8 | 294 | 7 |
| 12 | One with an explicit test and affected IDs | 8 | 331 | 8 |
| 12 | Three with explicit tests and affected IDs | 6, 8, 11 | 280 | 4 |
| 21 | Full draft first | None | 124 | 21 |
| 21 | Hardest instance | 17 | 130 | 0 |
| 21 | Three instances | 1, 17, 19 | 127 | 0 |

Times use provider start and finish timestamps. Runs overlapped. Count changed HTML sections, excluding shared styles and work before the first full draft. A single padding change can touch 21 sections. These counts measure editing breadth, not defects. Pilot sections survived into the first full draft. All seven final drafts passed compilation and local lint with warnings. All 63 service rows matched the supplied values and signed changes.

A separate text check preferred the explicit three-page version. The fastest author treated a budget cap as a maximum loss. A visual reader comparing pages 3, 4, 7, 8, 9 and 11 preferred the single pilot for its clear branches and large figures. A generic three-page pilot still yielded an ambiguous arrow. One observation per condition cannot rank expected time or separate selection, instructions and author variation. None measures billing.

Two fresh Opus planning sessions applied the old and revised prompts to eight cases. Adding one ordinary row to a 20-page report changed the old selection from one to three. The revised prompt kept p17, skipped a proven 32-page template and chose three distinct tests for a seven-page deck. With four competing risks it deferred a long table. Require a named check for overflow cases. In six synthetic intake scenarios, a fixed questionnaire repeated known details and inference alone guessed the training audience. Selective clarification raised three consequential forks involving the requested action, disclosure and learner experience. This tested agent behavior without measuring user satisfaction.

## Repeatability and the production default

Treat pilot count, writer count and review limits as separate working assumptions. The current example defaults to three reusable sections for mixed decks. Inspect decks of up to three pages directly. Reduce to one on a uniform deck only when a single actual example covers the material extremes. Record why. The 21-page split below was an earlier experiment. Confirm the proposed audience, decision, evidence boundaries and visual direction with the user before launch. After launch the lead owns the decisions. A confirmed hypothesis can still be wrong.

### Selection tests

Five fresh Opus 5.5 medium sessions ranked the same 16 synthetic outlines in shuffled order. The prompts explicitly identified difficult instances. The same set of IDs was chosen in 15 of 16 cases across all five runs. One changed-type case varied between one and two picks. To isolate the page budget, truncate the same rankings at each proposed limit. Exclude the single-page case from piloting. Count hits against 27 preselected candidate pages across 16 outlines, including four candidates in a case with a three-page cap.

| Selection on the same rankings | Total pilot pages across five runs | Candidate hits out of 135 |
| --- | ---: | ---: |
| Always one | 75 | 65 |
| Always two | 150 | 105 |
| Always three | 225 | 130 |
| One below 12, three from 12 | 185 | 115 |
| One below 16, three from 16 | 165 | 100 |
| One below 21, three from 21 | 135 | 90 |
| One below 25, three from 25 | 105 | 75 |
| Author selects zero to three | 131 | 130 |

This simulation favors instructions that match the case design. The prompts supplied strong clues, the cases repeat and the same evaluator chose the target IDs. Hits measure coverage of named examples only. They cannot predict defects, actual time or quality.

For eight less specific outlines, three new sessions per prompt picked IDs directly. Count an outline as stable only if all three sessions agreed, ignoring order. Count actual selections even when an agent missed the instruction.

| Prompt | Same count out of eight | Same set out of eight |
| --- | ---: | ---: |
| Risk only | 6 | 3 |
| Fixed one or three at 21 | 7 | 6 |
| Both rules without clear precedence | 5 | 4 |
| First matching rule wins | 7 | 6 |

Two fixed-count sessions skipped the branch report because names were missing. Two ordered-rule sessions counted a subset of the 32-page update as one pilot. The final wording explicitly counts all pages, asks for the expected and actual counts and ranks a decision mechanism ahead of its summary. On eight fresh synthetic cases spanning 1, 8, 19, 20, 21, 22, 28 and 30 pages, all three sessions matched the expected counts (0, 3, 1, 1, 3, 1, 0, 3) and agreed on the sets. These cases make the input completeness relatively explicit. This checks instruction following. No optimum threshold or real-world error rate follows from it.

### Repeated production

Six more fresh Opus 5.5 medium sessions wrote the same 12-page factory briefing with identical instructions except for the required count. Runs overlapped. Exclude the original exploratory trial from these repeats.

| Pilots | Selected IDs | Seconds | Sections changed after full draft |
| ---: | --- | ---: | ---: |
| 1 | 8 | 290 | 7 |
| 1 | 8 | 272 | 8 |
| 1 | 9 | 229 | 4 |
| 3 | 4, 7, 8 | 224 | 5 |
| 3 | 8, 6, 7 | 279 | 8 |
| 3 | 7, 8, 11 | 253 | 5 |

The ranges overlap. One table changed between pilot and first draft. A separate reader comparing six rendered pages per deck placed two three-pilot drafts first, followed by a one-pilot draft. Another reader found an unsupported inference in the one-pilot table version that stopping one factory implied the other continued. A three-pilot version implied costs were known despite missing labor costs. All six passed final lint with warnings. The production comparison covers one subject and two forced counts. It cannot establish that one selection policy wins across decks. The original 24-page parallelism trial and review caps remain exploratory.

A fresh Claude session presented a proposed brief and withheld launch on an open-ended production request. A separate test using simulated agreement ran the revised graph through MCP and Live. It adapted a 21-branch report with complete source rows, enlarged the service label, piloted the longest row and checked all 21 pages, signed differences and exported order. The production confirmation is an agent instruction, outside the MCP state machine.

## Three pilots and inspection timing

The default is a hedge against missing a distinct pattern. It has not won consistently on speed or visual quality. For an outline with missing inputs, reassess the provisional choices against real copy before approving them. Ask the plan reviewer which omission could change the decision. Using the existing plan review avoids a separate launch solely to rank pages.

Three fresh Opus 5.5 medium sessions per policy each selected pages for the same 12 synthetic outlines. Both policies agreed internally on the selected set in 11 of 12 cases, ignoring order. The three-page default matched counts in all 12. All three sessions initially missed the exception flow or a long label on the field task. On an unchanged six-page plain-text deck the default still spent three pilot slots. The earlier rule spent none. This is a known cost of the simpler default.

Two of those outlines became new Japanese production tasks. The service case combined weekly stop conditions with monthly rates. The field guide had overlapping error codes, a long location name and a submission branch. Ten independent Opus 5.5 medium writers each got the same source and CSS within their task. A separate Opus critic reviewed both candidate sets in one 31-second run after seeing the actual source. Writers received the chosen IDs. All conditions ended with a full-deck check. Ledgers, publication and independent final review were outside the timed writing runs.

| Checkpoint before the full check | Service, 7 pages | Field, 10 pages | Lint calls, service / field | Image views, service / field |
| --- | ---: | ---: | ---: | ---: |
| None | 162 s | 186 s | 7 / 6 | 11 / 16 |
| Every page | 415 s | 544 s | 32 / 35 | 26 / 42 |
| One pilot (5 in both) | 212 s | 235 s | 7 / 10 | 16 / 20 |
| Three pilots (2,4,5 and 2,5,7) | 186 s | 273 s | 6 / 10 | 16 / 26 |
| Critic's three (5,6,7 and 4,6,10) | 251 s | 282 s | 9 / 12 | 15 / 19 |

Provider elapsed times include reporting and concurrent load. Counts are author reports. Some authors skipped rechecking a changed image or made extra repairs. All ten final files were separately linted and rendered successfully with warnings. One blinded comparison per topic used text, overviews and selected details. The one-pilot service deck ranked first for both comprehension and presentation. The ordinary three-pilot field guide ranked first for practical use. The critic's field guide ranked first visually yet added unsupported operating instructions. Every-page inspection still missed a misleading continuation condition and an arrow suggesting submission before checking counts. Each cell is one observation. No universal ranking or billing estimate follows.

For a tool-only comparison, build the same 12-page source in growing prefixes. Lint the current file and render just the new pages. Across three runs, median summed command times were 9.07 seconds for single pages, 2.29 for groups of four and 0.99 for one batch. This excludes image reading, model work and repairs. Claude Code's optional edit hook can surface early diagnostics, but shell writes can bypass it. Use explicit lint at pilot, chapter and integration checkpoints. Inspect a risky new layout before propagating it.

### Overview versus detail

A separate copy of the 12-page deck contained five deliberate problems. Two readers saw only numbered sheets of nine and three thumbnails. Both caught a duplicate and a palette change, and both missed equal-length bars labeled 50 and 40 seconds. Individual-image readers caught the bar issue. Lint flagged the fixed color but did not establish the chart's meaning. Check order, rhythm and repeated elements across the whole sequence, then inspect each page at reading size and verify chart geometry and decision boundaries.

A follow-up compared five grids at a fixed width of 1,140 pixels. Two fresh Opus 5.5 medium sessions per grid viewed the same 12 pages and a 24-page deck with three duplicates and one swapped pair. The second session reversed deck order. Of 18 possible detections per grid, readers reported 15 for 2 × 2, 18 for 2 × 3, 11 for 3 × 3, 14 for 3 × 4 and 11 for 4 × 4. Two columns used about 2.2 times as many pixels as three. The three-column grids used equal total pixels, with five sheets for three rows and three sheets for four rows. These repeated observations on two decks measure neither false positives nor billed cost. Keep [view sizes](../skills/kumu-slides/references/visual-review.md#choosing-an-overview-size) adjustable.

An integrated MCP test reused the service draft. Plan critique substituted the weekday/weekend comparison for the summary. The lead checked the other charts together, inspected the seven-page overview and read the individual renders. The source reviewer found that a rate above the threshold could coincide with a missing weekend denominator. The lead clarified that case, regenerated the overview, reopened the changed page and neighbors and obtained a second reading before delivery.
