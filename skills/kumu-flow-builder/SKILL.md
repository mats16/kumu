---
name: kumu-flow-builder
description: >-
  Write Omnigent-compatible JSON workflows for local tasks with dependencies and user input. Track runs through the kumu MCP server. Create, adapt or compare project workflows and audience recipes for kumu slides
  and documents, or review correction records across materials. Use for requests like
  「資料作成の手順をスキルにしたい」「月報のレシピを作りたい」「制作フローを改善したい」.
  For creating, reviewing or editing a particular deck or document, use the relevant authoring skill.
---

# Build a workflow for a team

Choose by the requested result. If it is unclear whether the user wants a review now or a reusable skill, ask which.

| Request | Result |
|---|---|
| Define, run or inspect a graph with retries and returns | [Saved local workflows](references/runs.md) with [release notes](examples/release-notes.workflow.json) or [slides](examples/slides.workflow.json). |
| Design or adapt a process | Work through the choices below. Write the project's `<name>/SKILL.md` and give an invocation. |
| Run a local slide assignment with AI approvals from start to finish | Use [autonomous-deck](examples/autonomous-deck.workflow.json) with [saved workflows](references/runs.md). Follow the [brief and pilot instructions](references/autonomous-deck.md). In production, propose the brief and wait for explicit user confirmation before workflow_start, even for a one-off run. Requires an independent AI reader and local file access. No external delivery. |
| Reproduce the ai-desktools process | For slides, one agent runs eight steps and handles AI feedback within each step in [deck-flow](examples/deck-flow.workflow.json) with [saved workflows](references/runs.md). For slides or documents, adapt [deck-workflow](examples/deck-workflow.md) into a project skill. Keep its decisions unless the user changes them. |
| Vary the writing or review by audience or purpose | Add [project recipes](references/recipes.md) to the workflow. |
| Review existing correction records and suggest improvements | Follow [review feedback](examples/review-feedback.md) now. Return findings and proposals only. Skip the design interview and create no skill. |
| Create a reusable retrospective skill | Adapt [review feedback](examples/review-feedback.md) as a separate project skill. |
| Compare versions or tune quality | Read [Comparing workflows](references/comparing-workflows.md). |
| Explicitly run a bundled example once | Follow just the selected file for this assignment. [research-to-delivery](examples/research-to-delivery.md) is the shorter, single-author alternative. Skip the workflow design interview and create no skill. Keep any assignment confirmation required by the example. |

## Design together

Design the reusable process with the user. By default, deliver a **project skill** that an agent can run without this builder. The team owns the decisions, review and handoff. A project can opt into saved runs through MCP.

Read the existing process and a representative request if available. Start with the outcome, the error the team wants to catch and a proposed sequence. Ask about the **next undecided step** in the user's language, offer a concrete choice and its cost, then wait. Use the answer to update the sequence and shape the next question. Don't send the entire table as a questionnaire or write the finished workflow while decisions are pending.

If the project already uses recipes or the team wants different treatments for different readers, read [project recipes](references/recipes.md). Keep the project's menu and connect selection to the brief and the final check. A team that also wants a retrospective can use the same private record.

For each step, ask what it produces and what must be true before the next step starts. Distinguish a check that blocks work, a review that can overlap it, and a notice that needs no reply. Show how a rejection changes the execution path. If a required input or reviewer is missing, the workflow must stop and request a decision unless the team already agreed on a fallback. Never skip a required trial because the planned pages lack the selected form.

| Decision | What to settle with the user |
|---|---|
| Start and finish | Which assignments, sources, audience and deliverables? What stays private? Which decisions recur on every run? |
| Invocation | Which request should start this skill? Which similar request should go elsewhere? Compare with existing skills. Offer automatic selection for a distinct task or explicit invocation for overlapping tasks. |
| Planning | A short brief or a page-by-page outline? At what size? Who confirms the purpose, and who reviews the plan? A fresh reader can catch omissions. Human approval blocks drafting until that version is accepted. |
| Trial pages | Skip, always try N, or try N above a chosen total? Which pages expose different risks? What carries forward, and who checks the renders? More trials can catch more kinds of errors but take longer to review. |
| Production | One writer or subagents? Decide the threshold, maximum simultaneous writers, grouping, shared inputs, file ownership, integration and fallback. Parallel work saves time but can introduce drift. Choose reviewers separately from writers. |
| Check and deliver | Which evidence must pass, who judges it, how many retries, what can proceed in parallel, and which changes invalidate approval? Decide what to do when a check stays open or delegation is unavailable. |

For example, “Your diagrams and tables use different units. Shall we try one of each before writing the rest? We can wait for you to inspect both images, or let a reviewer check them against the source table and continue. Which should block production?” If the user chooses two pages and human review, ask next about who writes the **remaining** pages after acceptance.

Show the resulting execution path, including skips, waits and returns, and confirm unresolved choices before saving. Reuse decisions already given. If the user selects a preset unchanged, supplies the choices or delegates the remaining decisions, proceed and identify any assumptions. A design interview never grants approval for a future run, delegation or publication.

## Save a project skill

Name new skills `kumu-flow-<task>` by default, for example `kumu-flow-quarterly-review` or `kumu-flow-customer-proposal`. Honor a different name or convention requested by the user. Keep an existing skill’s name when editing it unless asked to rename it. Use the full name consistently in the directory, frontmatter and invocation.

Use the project's existing skill directory for the target agent. Otherwise use `.agents/skills/<name>/SKILL.md` for Codex and pi, or `.claude/skills/<name>/SKILL.md` for Claude Code. Keep one copy, including when directories are symlinked. Update the intended project skill in place. Avoid name collisions with installed skills and leave kumu-managed copies untouched. Write a standalone Markdown guide only if explicitly requested.

The examples are complete skill templates stored under ordinary filenames so installing kumu does not register them. Start from the relevant example. Set the YAML `name` to the project skill's directory name (lowercase words separated by hyphens). Describe the team's task and its boundaries in `description` using the team's vocabulary. For example, “Prepare the quarterly executive review from the close report and minutes. For a single chart edit use kumu-slides.”

Set invocation for the **generated skill** independently of the builder. Confirm which agents will discover it. The controls below enforce explicit invocation in Codex, pi and Claude Code. Other hosts may still suggest the skill. In particular, [Gemini CLI](https://geminicli.com/docs/cli/skills/) reads both `.gemini/skills` and shared `.agents/skills` and ignores these controls. If a team needs strict manual activation on an unsupported host, explain the limitation before installing and offer to keep the instructions outside its skill directories.

- **Automatic.** Use the scoped description. Omit the two manual-only settings below. When switching to automatic selection, also remove manual-only instructions from the description and body. Preserve unrelated metadata.
- **Explicit only.** Add `disable-model-invocation: true` to the frontmatter for Claude Code and pi. For Codex set the following in `agents/openai.yaml` inside the skill. Include both controls for a shared skill. Say in the description and body that only a direct call starts it.

```yaml
policy:
  allow_implicit_invocation: false
```

## Write the workflow in SKILL.md

For a saved run, express dependencies in `depends_on` and decisions, checks and review instructions in `goal`. Link to the definition from the skill. For a prose workflow, keep routing, order, thresholds and gates in `SKILL.md`. Put long, stage-specific instructions in the skill's own `references/` only if needed. Link them at the step that uses them. The result must work without the builder or its example paths.

Separate standing requirements from instructions for today's test. “Deliver local HTML” sets the destination. It says nothing about offline fonts, team size or who may review a future run. Keep test paths, model choices and temporary restrictions out of the reusable file unless the team adopts them. Keep estimates such as “usually 12–40 slides” advisory. Only agreed limits can block progress. When adapting a preset, replace superseded gates everywhere and preserve unrelated choices.

- **Entry and finish.** Say what invokes this workflow, the inputs the author can use, the audience's question, and the requested artifact or stopping point. Distinguish a new assignment from a correction. Carry over explicit approvals, privacy limits and delivery destinations.
- **One heading per decision.** Write in execution order. Name the inputs, who does the work, what they leave for the next step, and what observable evidence lets them continue. Say where a failed check sends them. A branch needs a condition and a place to rejoin. A human approval needs the exact item to show and an explicit wait before dependent work.
- **Handoff.** A fresh reader can catch assumptions the author shares with the conversation. Give them the request and current artifacts, keep their findings separate, and specify who resolves them. Describe what happens if independent review is unavailable. Parallel authors need separate files and one owner for integration.
- **Reuse.** Refer to installed skills by name so the file travels between agents. `kumu-core` covers evidence, `kumu-slides`, `kumu-docs` and `kumu-canvas` cover authoring and checks. Keep syntax, design rules and publishing safeguards in those skills. Leave project conventions in the workflow and individual run decisions with the material.

For example, a step with a human gate could read as follows.

> **Check two trial pages.** The lead selects one diagram and one table in the outline. If either is missing, ask which page to substitute at outline approval. Render both, show the images with their units and sources, and wait for the user's approval before drafting or assigning other pages. On rejection, correct the affected pages, update the shared conventions and show the new pair.

## Try it

Check the directory name against the frontmatter and open every local link. Test the agreed request and a near miss against the visible skill descriptions. For manual-only skills, test each target host and report any automatic suggestions or unverified behavior. For example, compare “Make the quarterly executive review” with “Fix a typo in the quarterly review chart.” Narrow the trigger if both would start the full process.

For a workflow-only request, test on paper without generating example materials. Walk a realistic request through the file. Check both sides of each threshold, fewer eligible pages than N, rejection, an unavailable reviewer and a corrected figure. Verify which files the next person can open and where work stops. Fix ambiguous handoffs.

For a requested trial run, use fresh sessions in a separate working folder. Check which skills and references were actually opened and inspect the resulting files. For combined recipes, check each one on its intended page or section. A selection exercise alone can miss omissions during production. A test never grants permission to publish. Report the path, activation mode, a matching request and a near miss. Give the target agent's command (`$<name>` in Codex, `/skill:<name>` in pi, `/<name>` in Claude Code). Distinguish a walkthrough from a live selection test.
