---
name: kumu-arena
description: >-
  Compare credible ways to explain the same material: argument, order, recurring layout, slide, chart or diagram. Use for 「構成案を競わせて」「この図を3案で比較」 and unresolved design decisions during kumu-mode. Not for product comparisons, routine edits or reviewing one draft.
---

# Arena: choose one design decision

For every authorized creator or judge first follow [worker.md](../kumu-mode/worker.md#every-delegation-including-re-delegation). Prefix each assignment with the resolved first-read instruction. This shared prefix is separate from the identical candidate brief.

If the task specifies different visual approaches or asks to discover which representation works, start with [kumu-prototype](../kumu-prototype/SKILL.md). When specimens already exist, freeze the criteria, check the supplied artifacts and go directly to [judging](#cross-judge-and-pick). Do not regenerate them or apply the default runner count. Reserve fan-out for the same open question given independently to each creator.

Use the [confirmed policy](../setup-kumu/SKILL.md#arena-preferences) and current request. Under `adaptive`, compare when at least two sound designs differ in what a reader notices, understands or can decide. A small diagram can qualify; twenty repetitions of an approved pattern do not. Stop at the requested artifact: an outline contest produces no slides. Never start another Arena inside a candidate or judge.

## Frame

Name the fork, audience, reader task and output. Freeze the brief, evidence, limits, applicable recipes, adjacent context and acceptance constraints. Keep the original as a control if available. Before generating, privately set 3–6 observable criteria and a tie-breaker. Examples: can the reader reconstruct the decision, trace the exception, compare on a common scale or distinguish a forecast from a measurement? Exclude unsupported claims, disclosure, broken links, missing conditions and unreadable outputs even if popular.

## Fan out

Use the requested or configured number of new candidates (default 3, 2–8). Give each the **same task**, source material and constraints. Only the isolated output location and runner identity may differ. Withhold the scoring key, other attempts, your preferred design and suggested formats. Do not count color swaps or automatic CLI variants as independent solutions.

With explicit delegation permission use fresh parallel contexts, separate writable directories and approved runner models. No worker may edit the original or publish. Otherwise draft concrete alternatives locally under the same contract, label them single-author, and never claim independence. Record actual model, effort, failures and elapsed time. Respect model pins, delay and spend limits; report missing candidates. With fewer than two viable entries, report insufficient choice rather than a win.

## Compare the right artifact

- **Story or chapter order:** use [storytelling](../kumu-storytelling/SKILL.md). Compare complete sequences of conclusion titles, supporting facts and transitions. Test whether the ask follows without verbal repair. Preserve unresolved evidence gaps and the outline approval stop.
- **Recurring design:** use [design](../kumu-design/SKILL.md). Render the same real cases, including a dense example, for each candidate. Compare consistency and failure cases. Reuse the winner rather than rerunning per page.
- **Page, component or graphic:** use [slides/v1](../kumu-slides/SKILL.md). Keep page paths, links, facts, qualifiers, notes, theme and build settings fixed unless they are the decision. In isolated copies run `kumu pages deck.json --brief`, `kumu lint deck.json --brief` and `kumu render deck.json --out preview`. Inspect the returned images, not just the JSON. A missing render is unjudged.

For a common page or element target, reuse `kumu variants deck.json --target p03.json --candidates candidates.json --out comparison` with the actual relative page path (append a JSON Pointer such as `#/body/0` for one element). The input array contains `{"label":"X","value":...}` entries with the complete replacement JSON value. Keep the original and inspect the comparison and lint. Never use a viewer as editable source.

## Cross-judge and pick

For a prototype handoff, score the original and supplied designs against the same reader task before consulting the creators' predictions. Then check which predictions survived. Keep the hypothesis record private until the independent reading is complete. A different visual approach need not beat the original.

Shuffle neutral labels, including the control. When authorized, have a fresh judge from a different approved vendor than the coordinator evaluate all entries without provenance or other scores. A separate blind [reader](../kumu-reader-review/SKILL.md) gets only the worker prefix, reader role, audience and ordered images. Keep the rubric and brief with the judge, never the reader. For outline contests use a title-sequence judge instead. A same-vendor judge is not cross-vendor; disclose same-family or self-review. Never silently substitute a provider. Exclude self-votes.

The coordinator independently grades every candidate against the same rubric before opening the judge's verdict. Reconcile disagreements with visible evidence, not votes. Check [claims](../kumu-fact-check/SKILL.md) and numbers against originals. If approaches converge, keep the simplest sound option; do not force novelty. If they answer different questions, resolve the ambiguity and retry at most once within budget. Prefer the original on a tie. If none pass, report the blockers.

## Graft and verify

Borrow only a named improvement that fixes a weakness of the winner. Judge the hybrid against the unchanged base, including any new trade-off. Revert to the base if it does not improve. Stop after one synthesis round. Return the choice, reasons, alternatives, limitations and actual checks. For comparison-only requests leave the source untouched.

For authorized creation integrate the result into the working draft. For an authorized revision recheck the source and dependencies first; use the [variants manifest](../kumu-slides/SKILL.md) for a matching target or edit only the intended files. Never overwrite concurrent changes. Check the final outline for omissions or rerun full lint and render, inspect affected images and verify neighboring pages before [delivery](../kumu-mode/playbooks/delivery.md). Selection does not authorize publication.
