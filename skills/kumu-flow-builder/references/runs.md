# Saved workflows

A local `<name>.workflow.json` contains the JSON body of Omnigent's `POST /v1/workflows`. The same definition can run locally through kumu MCP without an Omnigent account. Clients sharing KUMU_HOME share stored runs.

## Define the work

```json
{
  "name": "Review a proposal",
  "description": "Prepare an evidence-backed proposal for owner approval. Use for “Draft a proposal from these findings”. Skip proofreading and research-only requests.",
  "steps": [
    {"id": "draft", "name": "Write the proposal", "goal": "Summarize the options and costs."},
    {"id": "evidence", "name": "Check evidence", "goal": "Verify the estimates independently."},
    {"id": "review", "name": "Review", "depends_on": ["draft", "evidence"],
     "goal": "Have an independent AI reader check the proposal. Apply local corrections here. Show the final version to the owner and wait for their decision via needs_input."}
  ]
}
```

- Use only `name`, `description` and `steps`. Names are single lines up to 80 characters. A nonempty description can contain up to 2,000 characters. Omnigent may apply a smaller storage limit. Empty or omitted steps describe a draft. A runnable plan has 1–100 steps and fits in 32 KiB after normalization.
- Each step has a unique `id` and a display `name`. IDs start with a lowercase ASCII letter or digit and use lowercase letters, digits, hyphens and underscores, up to 64 characters. Display names can use Japanese.
- `depends_on` lists prerequisite IDs and defaults to an empty array. Only these edges determine order. Independent steps can run in parallel. Forward references and multiple final steps work. Duplicate dependencies, missing IDs and cycles fail validation.
- `goal` is optional Markdown and can be null. Describe actions, conditions, expected files, commands, independent reviews, human decisions and reasons to reopen earlier work here. When a condition does not apply, explain why in the completion text. Set model and effort in the execution environment.
- One agent manages the run and writes the journal. Reviewers advise it. Kumu does not execute commands or check artifacts automatically. A goal alone cannot require or prove human approval. Keep authorization for external actions in the execution environment and obtain explicit permission before publishing.

## Write the discovery description

An agent choosing among workflows sees the title and description before it reads the steps. Start with the result and the situation that calls for it. Include one or two short requests in the user's language, including a plausible vague request. Name the closest task that should go elsewhere. Compare neighboring workflows and make the deciding difference explicit.

| User request | Expected choice | Deciding detail |
|---|---|---|
| 「紹介資料を作って」 | autonomous-deck | New presentation from a brief, with AI review after brief confirmation |
| 「このスライドをレビューして承認に回して」 | slides | Check the deck and wait for human signoff |
| 「このスライドの誤字だけ直して」 | Neither | A local edit needs no production workflow |

Keep any condition that must be known **before** `workflow_start` in the description, such as confirming a brief or requiring a particular input. The first step runs too late for that decision. Put commands, retries, file names and review logistics in the relevant step goals. Avoid copying the same procedure into the description.

The workflow accepts up to 2,000 code points in `description`. MCP collapses whitespace in `name — description` and exposes only the first 1,024 Unicode code points, including the title and separator. Aim to fit the entire description there. A valid workflow can still lose its distinguishing condition in the published list.

## Start a run

Install a reviewed regular file under `$KUMU_HOME/workflows` (default `~/.kumu/workflows`). The filename stem uses letters, digits, hyphens and underscores. Examples include [release notes](../examples/release-notes.workflow.json), [slide review](../examples/slides.workflow.json) and [autonomous deck production](../examples/autonomous-deck.workflow.json).

Connect `kumu mcp` using the same KUMU_HOME. Live chat connects automatically when the workflows directory exists. A runnable `release-notes.workflow.json` appears as `skill://kumu/release-notes/SKILL.md`. Use 1–64 lowercase letters or digits separated by single hyphens for discovery. Other valid filenames remain available by name through `workflow_validate` and `workflow_start`.

[Verify discovery](#verify-discovery) for a new or edited definition. Read the matching SKILL.md before starting. MCP supplies the workflow definition for discovery. Before running it, make the skills named in its steps available to the agent. For the bundled examples, install the matching skills with `kumu skills` or the kumu plugin and verify the agent can read `kumu-recipes/SKILL.md#select-recipes` and the referenced material skills.

Call `workflow_schema` with `{}` for the JSON Schema. Inspect the installed definition with `workflow_validate` and `{"name":"release-notes"}`. Generate a fresh UUID once per logical run with a UUID generator such as `crypto.randomUUID()`. Save it before calling `workflow_start`.

```json
{"name":"release-notes","runId":"019b45aa-8b32-7d47-9c26-bd5392d20082"}
```

Reuse your UUID on retries, including after a lost response. Repeating the same start returns the saved state with `reused: true`, even after completion or cancellation. A changed workflow, working directory or resolved definition conflicts. Use `workflow_status` to resume the saved snapshot after definition edits.

Optional `directory` selects an existing working directory and defaults to the client's working directory. Independent runs may share it. Files are shared too. Use separate locations for concurrent writers targeting the same filenames.

## Run and revise

- `workflow_list` lists runs in an optional directory and below, including ready steps and steps needing attention. `workflow_status` takes `runId` and returns the graph, revision and current states. Use `journal_read` for history. Live shows the same runs under Workflows.
- Use `journal_write_status` with `runId`, `step` and `status`. Omit `step` only for a single-step run. Choose a ready step from `workflow_start` or `workflow_status`. The same agent can start independent branches.
- `started` returns the task, an integer `attempt`, prior decision or reason in `text`, latest working note and prerequisite results in `dependencies`. Optional start text describes the work.
- From any MCP connection sharing the same KUMU_HOME, send that `attempt` and nonblank `text` with `done`, `needs_input` or `failed`. Record the outcome and file locations, a question or a concrete blocker. Only `done` unlocks dependents. The receipt includes `next`, all currently ready IDs. An empty list can mean active work or a wait. Check `workflow_status`.
- Correct ordinary findings in the active step. Only reopen when a completed premise or result needs to change and downstream work must be invalidated. Stop affected work and release each started descendant with workflow_decide before reopening. Send `started` on the done step with current `revision` and the reason in `text`. Descendant results and questions remain in history. Files and independent branches stay in place. Recheck affected work. If reopening returns `failed` without an attempt, inspect the loop and resolve its cause before explicit retry.
- For `needs_input`, show the question and relevant version and wait for an explicit response through Live or chat. Continue independent work. For chat, record the response using `workflow_decide` with `action` set to `answer`. If the answer requires earlier changes, reopen the affected step before resuming. Otherwise send `started` on the newly ready step to resume with the answer. A reply does not complete the step.
- `workflow_decide` takes `runId`, `step`, current `revision`, `action` and nonempty `text`. Other actions are `retry` after failure and `release` after interrupted work has stopped. Live also accepts answers, retries and releases after confirmation.
- `workflow_cancel` takes `runId`, current `revision` and a reason in `text`. Stop and release active steps before cancelling. Files and history remain. When no step is ready, inspect the current states and wait for outstanding work or input. Stop at completion or cancellation.

## Coordinate reviews and recover interrupted work

- Resume with the saved run ID. Check `attention`, `ready` and `active` in `workflow_status`. Match active IDs to goals in `graph.steps`, then check `states` for reasons, notes and dependency results. For a started step, `visits` is the current attempt number. Reconnect and continue the same work without releasing it. Keep the original attempt on delayed reports.
- Give independent readers the same version and request without the author conversation. They return findings only. Verify their suggestions, record decisions and check fixes in place. State what warrants another round and how to stop. A suggestion alone never requires a new attempt. Use `failed` for an actual blocker and `needs_input` for a necessary human decision.
- For long tasks use step notes to record completed work, files, pending findings and the next safe action. While a step is started, `startedAt` and `updatedAt` show the current attempt start and latest reported activity in ISO 8601. Its most recent working note appears in `lastNote` with `at` and `body`. A note may come from any collaborator. Check the timestamp and journal before reusing it.
- After a disconnect the agent may still be editing. Confirm it has stopped before using `release`. Include the reason and next action. A release invalidates the old attempt, leaves files in place and makes the step ready. The next `started` returns the decision in `text`, the latest working note if present and prerequisite results. Check the actual files before repeating work. For a lost response read the current state and journal first.

## Delegate work inside an active step

Connections sharing KUMU_HOME trust each other. Any of them can register assignments and report results for the current attempt. Kumu tracks results. The agent host launches the workers and controls permissions. Give parallel writers separate paths and merge their files yourself. Kumu does not lock files.

1. Call `journal_write_dispatch` for each assignment with `runId`, `step`, `attempt`, a distinct `name` and a `task` describing the scope and outputs. Save the returned `id` as `dispatchId`. Launch each worker through the host. For direct reporting, pass the worker the original `runId`, `step`, `attempt` and `dispatchId`. Choose one reporter per assignment, either the worker or the coordinator. No graph edits are needed.
2. Call `journal_write_dispatch_result` with the same run, step and attempt, the `dispatchId`, `status` and `text`. Report `done` for a returned result, including critical reviews. Report `failed` for a launch or execution failure. Name, task and result text each take 1–4096 UTF-8 bytes after trimming. For longer results save the report and send a summary with its path.
3. Read `states[step].dispatches` in `workflow_status` after an interruption or a lost response. Retry a failed assignment by dispatching the same name and using its new ID. Successful siblings remain current. A new review round needs a distinct name.
4. Verify outputs and summarize the merged result in the parent step. All registered assignments must succeed before `done` or `needs_input`. If blocked, stop outstanding workers before failing or releasing the step. This cancels pending records only. A new step attempt starts with no assignments. Prior entries remain in the journal.

## Read and write the journal

Final step reports return `{id, position, next}`. Notes return `{id, position}`. The ID identifies one journal entry. Positions start at zero for each run. Use `workflow_status` for a current revision before answering or reopening a step.

- `journal_write_note` takes `runId`, a Markdown `body` and an optional `step` ID. Omit the step for a run-wide note. The trimmed body must contain 1–4096 UTF-8 bytes. Each call appends a separate entry without changing the attempt, step status or revision.
- `journal_read` takes `runId`. Filter by `step` or `kind` (`plan`, `status`, `note`, `dispatch`, `dispatch_result`), or combine both. The newest page appears in chronological order. Set `limit` from 1 to 100 (default 50). Pass `page.next_cursor` as `cursor` to read older entries while `page.has_more` is true.
- The initial plan records the saved definition. A status carries `{status, text}`. A note carries `{body}`. Answers, retries, releases and cancellations are notes with an `action` label. Reopening leaves earlier reports visible in history. Check current states before relying on them.

For example, the agent can append this note to the release notes run with `journal_write_note`.

```json
{"runId":"019b45aa-8b32-7d47-9c26-bd5392d20082","step":"issues","body":"Release tag verified.\n\nSee changes.md for the two deferred fixes."}
```


## Verify discovery

1. Use the same KUMU_HOME as the intended client, or a temporary home with reviewed copies for a trial. Refresh the catalog after edits. Reconnect to refresh server instructions.
2. Inspect `resources/list` and `resources/read` for `skill://kumu/<name>/SKILL.md`. With the MCP Skills extension, inspect `skills/list` and `skills/get` frontmatter. Check the actual published description for the intended result, distinguishing requests, exclusions and any pre-start condition. Use `workflow_validate` to inspect the full definition separately.
3. For a selection check, compare a short matching request and a near miss against the visible catalog. For a live trial use separate fresh sessions, with no workflow name or hint in either prompt. Record which skill was read, whether the agent chose it and whether it waited for required confirmation. Stop before consequential actions. If both prompts select the same workflow incorrectly, narrow the description and repeat.
4. Report catalog visibility, a walkthrough and observed host behavior separately. Listing a skill does not prove automatic selection. If you cannot test the target host, say so.
