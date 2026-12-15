# Local TypeScript workflows

Manage runs through the local kumu MCP server. Clients with the same KUMU_HOME share saved runs. The Live picker and previews offer a read-only Workflows page with the dependency graph, step details and history.

## Start a run

A trusted definition is a regular file named `<name>.workflow.ts` in `$KUMU_HOME/workflows` (default `~/.kumu/workflows`). Use letters, numbers, hyphens and underscores for the name. From the installed kumu-flow-builder folder, copy a reviewed [slide example](../examples/slides.workflow.ts) or [deck-flow](../examples/deck-flow.workflow.ts) there. The examples receive their helpers from kumu at runtime.

Review the module and its imports before installing it. They execute with the shared MCP host's local privileges. Use erasable TypeScript. Check the commands and material directory before starting. Command arguments and output appear in history, so keep secrets out of both.

Call `workflow_start` with the installed name and material directory.

```json
{ "name": "deck-flow", "directory": "/work/material" }
```

The directory defaults to the client working directory. The run saves the validated graph. Changes to the entry file affect future starts. Restart the shared host to reload changed imports. Executables, input files and scripts called by commands can still change during a run.

## Work on ready steps

- `workflow_list` accepts an optional `directory`. `workflow_status` takes `runId`. Read `graph.steps`, `states`, `ready` and `history`.
- `workflow_claim` takes `runId` and `step`. Separate workers can claim different ready steps. For agent work, keep the returned `claim`, follow the prompt using the CLI, then submit `workflow_complete` with `runId`, `step`, `claim`, `result`, optional `output` object and optional `note`. Stale claims cannot submit. Coordinate file edits separately.
- Claiming a command immediately executes its fixed argument array in the run directory without a shell. The program name `kumu` selects this installation. Exit zero yields `success`. Errors, timeout (30 seconds), output overflow (1 MiB per stream) or failed verification yield `failure`. Inspect history before retrying side effects. No scheduler starts commands automatically.
- `workflow_decide` takes `runId`, `step`, current `revision`, `action` and a nonempty `note`. At an approval step ask the user in conversation and record their explicit decision with `approve` or `reject`. Include their reason in the note. The tool records the decision and cannot independently authenticate the speaker.
- Use `retry` to allow one more attempt on a failed or paused step. For an abandoned claim, stop the worker and inspect partial writes before using `release`. Release does not terminate processes.

## Write a graph

Import from `@mats16/kumu/workflow` with the npm package installed, or export a factory receiving the same helpers as in the [slide example](../examples/slides.workflow.ts).

```ts
import { defineWorkflow, agent, command, approval, fileExists, gt, revise } from "@mats16/kumu/workflow";

export default defineWorkflow({
  name: "Page review",
  steps: {
    accept: approval({ dependsOn: ["lint", "longReview"], prompt: "Accept this version?", on: { reject: revise("draft") } }),
    draft: agent({ prompt: "Write deck.json and report pageCount.", output: { pageCount: "number" }, verify: [fileExists("deck.json")] }),
    lint: command({ dependsOn: ["draft"], run: ["kumu", "lint", "deck.json"], on: { failure: revise("draft") } }),
    longReview: agent({ dependsOn: ["draft"], when: gt("draft.pageCount", 20), prompt: "Check the chapter sequence." }),
  },
});
```

- Step order is immaterial. Dependencies form a DAG. All parents must complete or skip. A false condition skips the step and satisfies its dependency. Repeat the guard downstream when the whole branch should skip.
- Submit declared outputs as strings, numbers or booleans, e.g. `{"pageCount":22}`. Combine `eq("step.result", "done")`, `gt("step.field", 20)`, `all(...)`, `any(...)` and `not(...)` over ancestors. Missing values compare false. Conditions are serializable expressions.
- Agent results are the keys of `on`, defaulting to `done`. Use `complete()`, `retry()`, `pause()`, `fail()` or `revise("ancestor")`. Commands default to completing on success and failing on failure. Approvals default to completing on approve and failing on reject. File checks require regular files inside the root.
- A return resets the target and its descendants, including their outputs and outstanding agent claims. It preserves independent branches and history. Wait for affected commands to finish. A retry resets only that step. `maxVisits` defaults to three attempts per step across returns. A further attempt pauses for a decision.

## Desk Tools example

[deck-flow](../examples/deck-flow.workflow.ts) adapts the [Desk Tools process](../examples/deck-workflow.md). Choose `new` at request for new work. Start another run for a question or revision. At plan, submit `slides` with the total pageCount including dividers or `document` with zero. Slides use a short plan through ten pages, trials above twenty unless still valid, and optional split writing above thirty. A document skips trials and split writing. Plan and whole-material reviews each run alongside a source pass. The agent supplies evidence and review findings. The engine tracks dependencies and runs declared checks. No step automatically delegates, publishes or replies to comments.
