# Local TypeScript workflows

Manage runs through the local kumu MCP server. Clients with the same KUMU_HOME share saved runs. Open Workflows in the Live picker or a preview to see the dependency graph, details and history for runs in that folder and below. A person can approve or reject a gate and allow a retry there. Live cannot start runs, claim work or execute commands.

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
- `workflow_decide` takes `runId`, `step`, current `revision`, `action` and a nonempty `note`. At an approval step wait for a decision in Live or ask the user in conversation and record their explicit decision with `approve` or `reject`. Check the latest status before submitting. Include their reason in the note. The tool records the decision and cannot independently authenticate the speaker.
- Use `retry` to allow one more attempt on a failed or paused step. For an abandoned claim, stop the worker and inspect partial writes before using `release`. Release does not terminate processes.

## Write a workflow

An array runs in order. `parallel` opens independent branches and waits for all of them. `when` applies a condition to a step or a whole branch. A branch can be an array or the result of a TypeScript function. The [slide example](../examples/slides.workflow.ts) uses the helpers supplied by the MCP server. A module with a local npm installation can import them directly.

```ts
import { workflow, agent, command, approval, parallel, when, revise } from "@mats16/kumu/workflow";

export default workflow("Page review", [
  agent("draft", "Write deck.json and report pageCount.", {
    files: ["deck.json"], output: { pageCount: "number" },
  }),
  parallel(
    command("lint", ["kumu", "lint", "deck.json"], { on: { failure: revise("draft") } }),
    when({ "draft.pageCount": { gt: 20 } }, agent("chapters", "Check chapter order.")),
  ),
  approval("accept", "Accept this version?", { on: { reject: revise("draft") } }),
]);
```

Each step has a unique ID. Agent and approval steps take a prompt. Commands take an argument array. The optional third argument holds checks and outcomes.

- `files` requires regular files inside the material directory. `output` declares strings, numbers or booleans for agent work. Submit values such as `{"pageCount":22}` with `workflow_complete`.
- `results` lists successful agent outcomes. `on` maps additional outcomes to `revise("ancestor")`, `retry()`, `pause()`, `fail()` or `complete()`. With neither option the result is `done`. Commands use `success` and `failure`. Approvals use `approve` and `reject`. Failure and rejection stop their branch unless mapped to another action.
- `when({ plan: "slides" }, slides, document)` selects a route from the result of an earlier step. The third argument is optional. A list such as `{ request: ["new", "majorFix"] }` matches any listed value. Multiple fields must all match. Use `"step.field"` for an output, with an exact value, `{ gt: 20 }` or `{ lte: 10 }`. A missing value does not match. Both the selected and skipped paths appear in Live.
- A return resets the target and all descendants including their outputs and agent claims. Independent branches keep their work. The return waits for affected commands to finish. A retry resets only its step. `maxVisits` defaults to three attempts per step across returns. A further attempt pauses for a decision.

## Declare dependencies in any order

For a DAG, put the nodes in one `parallel` block. Add edges with `dependsOn`. These dependencies are in addition to any preceding sequence. The loader rejects cycles, missing steps, invalid return targets and conditions on unrelated steps.

```ts
import { workflow, parallel, agent } from "@mats16/kumu/workflow";

export default workflow("Independent checks", parallel(
  agent("deliver", "Report findings.", { dependsOn: ["facts", "layout"] }),
  agent("facts", "Verify claims."),
  agent("layout", "Inspect page images."),
));
```

## Desk Tools example

[deck-flow](../examples/deck-flow.workflow.ts) adapts the [Desk Tools process](../examples/deck-workflow.md). Choose `new` at request for new work. Start another run for a question or revision. At plan, submit `slides` with the total pageCount including dividers or `document` with zero. Slides use a short plan through ten pages, trials above twenty unless still valid, and optional split writing above thirty. A document skips trials and split writing. Plan and whole-material reviews each run alongside a source pass. The agent supplies evidence and review findings. The engine tracks dependencies and runs declared checks. No step automatically delegates, publishes or replies to comments.
