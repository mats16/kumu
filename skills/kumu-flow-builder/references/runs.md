# Local TypeScript workflows

A run tracks work in one material directory. CLI and local MCP clients sharing KUMU_HOME share the run. Open Workflows in the Live picker or preview to inspect runs under that folder, select a step, review history, approve or reject a gate, or allow a retry.

## Start a run

Review the module, its imports, the material directory and the commands first. TypeScript runs with local privileges. Use erasable TypeScript syntax. From a copy installed with `kumu skills` outside node_modules, choose one example.

```sh
kumu workflow start examples/slides.workflow.ts /work/material
kumu workflow start examples/deck-flow.workflow.ts /work/material
```

The CLI evaluates the default export once and saves the validated graph. Editing the module affects future starts. The graph freezes arguments, not executables, input files or imported scripts invoked by commands. Only trust workspaces and tools you control. Commands and their output are visible in local history. Keep secrets out of arguments and logs.

For repeated starts through MCP, run `kumu workflow trust examples/slides.workflow.ts /work/material` in the CLI. This authorizes reuse of the snapshot and directory by local clients sharing KUMU_HOME. Pass the returned `definitionId` to `workflow_start`. Registration persists across restarts. MCP accepts no module paths or command overrides.

## Work on ready steps

```sh
kumu workflow list /work/material
kumu workflow status <runId>
kumu workflow claim <runId> outline
kumu workflow complete <runId> outline <claim> done '{}' 'Outline agreed'
```

- `workflow_list` accepts an optional `directory`. `workflow_status` takes `runId`. Read `graph.steps`, `states`, `ready` and `history`.
- `workflow_claim` takes `runId` and `step`. Separate workers can claim different ready steps. For agent work, keep the returned `claim`, follow the prompt using the CLI, then submit `workflow_complete` with `runId`, `step`, `claim`, `result`, optional `output` object and optional `note`. Stale claims cannot submit. Coordinate file edits separately.
- Claiming a command immediately executes its fixed argument array in the run directory without a shell. The program name `kumu` selects this installation. Exit zero yields `success`. Errors, timeout (30 seconds), output overflow (1 MiB per stream) or failed verification yield `failure`. Inspect history before retrying side effects. No scheduler starts commands automatically.
- Approval waits for a person. Live and `kumu workflow approve|reject <runId> <step> <revision> [note]` record that decision. MCP cannot submit approvals. This is a workflow convention for local users with CLI access.
- `kumu workflow retry <runId> <step> <revision>` allows one more attempt on a failed or paused step. For an abandoned claim, first stop the worker and check for partial writes. Then use `kumu workflow release <runId> <step> <revision>`. Release does not terminate processes.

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
