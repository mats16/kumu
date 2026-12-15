# Local JSON workflows

Manage runs through the local kumu MCP server. Clients with the same KUMU_HOME share saved runs. Open Workflows in the Live picker or a preview to see the dependency graph, details and history for runs in that folder and below. A person can approve or reject a gate and allow a retry there. Live cannot start runs, claim work or execute commands.

## Start a run

A trusted definition is a regular file named `<name>.workflow.json` in `$KUMU_HOME/workflows` (default `~/.kumu/workflows`). Use letters, numbers, hyphens and underscores for the name. From the installed kumu-flow-builder folder, copy a reviewed [release notes example](../examples/release-notes.workflow.json), [slide example](../examples/slides.workflow.json) or [deck-flow](../examples/deck-flow.workflow.json) there. For the slide example also copy [its instructions directory](../examples/instructions/review-slides.md) alongside the definition, preserving the relative path.

Call `workflow_schema` with `{}` for the JSON Schema. Use `workflow_validate` with `{"name":"deck-flow"}` to check the installed definition, its dependencies and its Markdown instructions. Validation returns the expanded graph without creating a run or executing commands. Review the instructions, command arguments and working directory. Commands run with the local host's privileges when claimed. Arguments and output appear in history, so keep secrets out of both.

Call `workflow_start` with the installed name and material directory.

```json
{ "name": "deck-flow", "directory": "/work/material" }
```

The directory defaults to the client working directory. The run saves the validated graph. Edits to JSON and referenced Markdown apply only to future starts. Executables, input files and scripts called by commands can still change during a run.

## Work on ready steps

- `workflow_list` accepts an optional `directory`. `workflow_status` takes `runId`. Read `graph.steps`, `states`, `ready` and `history`.
- `workflow_claim` takes `runId` and `step`. Separate workers can claim different ready steps. For agent work, keep the returned `claim`, follow the prompt using the CLI, then submit `workflow_complete` with `runId`, `step`, `claim`, `result`, optional `output` object and optional `note`. Stale claims cannot submit. Coordinate file edits separately.
- Claiming a command immediately executes its fixed argument array in the run directory without a shell. The program name `kumu` selects this installation. Exit zero yields `success`. Errors, timeout (30 seconds), output overflow (1 MiB per stream) or failed verification yield `failure`. Only the direct process is killed on timeout. Descendants can keep writing after failure or revision. Use commands that wait for their workers and check for remaining work before retrying side effects. No scheduler starts commands automatically.
- `workflow_decide` takes `runId`, `step`, current `revision`, `action` and a nonempty `note`. At an approval step wait for a decision in Live or ask the user in conversation and record their explicit decision with `approve` or `reject`. Check the latest status before submitting. Include their reason in the note. The tool records the decision and cannot independently authenticate the speaker.
- Use `retry` to allow one more attempt on a failed or paused step. For an abandoned claim, stop the worker and inspect partial writes before using `release`. Release does not terminate processes.

## Write a workflow

Use a JSON object with a name and steps. Choose an array for an ordered sequence or an object keyed by step ID for a DAG in any order. No slides, Google account or Live session are required.

### Ordered steps

```json
{
  "name": "Change review",
  "steps": [
    {
      "group": "Preparation",
      "steps": [
        {"id": "Draft change", "agent": "Write the change.", "files": ["change.md"]},
        {"parallel": [
          {"id": "Run tests", "command": ["npm", "test"], "on": {"failure": {"revise": "Draft change"}}},
          {"id": "Assess risk", "agent": "Assess risk.", "results": ["low", "high"]}
        ]}
      ]
    },
    {
      "id": "Sign off",
      "when": {"Assess risk": "high"},
      "approval": "Accept this change?",
      "on": {"reject": {"revise": "Draft change"}}
    }
  ]
}
```

- An array runs in order. `parallel` takes independent branches. A branch can be a step, a sequence, a conditional, a named group or another parallel block. The next step waits for all branches to complete or be skipped.
- Use `group` to name a sequence in Live. Groups have no independent execution state. The graph counts completed steps out of applicable steps. Expand or collapse the group to inspect its steps. Nested names appear as a path.
- A step's `when` applies only to that step. A skipped predecessor satisfies ordering. To guard all effects, use a conditional such as `{"when":{"Assess risk":"high"},"then":[{"id":"Audit","agent":"Audit the change."}]}`. An optional `else` accepts a step, a sequence or a nested branch. The sequence resumes after either branch.
- Each condition reads an ancestor's successful result by ID or a typed output by `"ID.field"`. All fields must match. Use an exact value, a list of alternatives, `{"gt":20}` or `{"lte":10}`. A missing output does not match.

### Dependencies in any order

```json
{
  "name": "Independent checks",
  "steps": {
    "Accept notes": {
      "approval": "Accept the notes?",
      "dependsOn": ["Write notes", "Verify issues"],
      "on": {"reject": {"revise": "Write notes"}}
    },
    "Write notes": {"group": "Preparation", "agent": "Write the notes.", "files": ["changes.md"]},
    "Verify issues": {"group": "Preparation", "agent": "Verify the issues."}
  }
}
```

The keys are IDs. Steps without dependencies start ready. Here a rejection reopens `Write notes` and `Accept notes` while `Verify issues` stays complete. Specify dependencies for all data read by a step. Return to a common ancestor to repeat both branches. In this form set `group` on individual steps. See [release notes](../examples/release-notes.workflow.json) for an executable check.

### Step contracts

- Step IDs and group names begin with a letter, including Japanese. Use up to 64 letters, combining marks, digits, hyphens, underscores and single spaces between words. Match case and spaces exactly. Periods separate IDs and fields. Result names and output keys start with an ASCII letter and use ASCII letters, digits, underscores and hyphens only (64 characters maximum). Avoid Object prototype names.
- Choose exactly one of `agent` (instruction), `approval` (human question) and `command` (nonempty argument array). `files` requires regular files inside the run directory when a step succeeds.
- Use inline text or `"agent": {"instruction": "instructions/review-slides.md"}`. A Markdown path is relative to the workflow file. Keep it inside the workflows directory. An instruction file must be nonempty. See [slides](../examples/slides.workflow.json).
- Agent success defaults to `done`. Set `results` to replace it with named successes. Use `"output": {"pageCount":"number"}` for typed values returned with success, such as `{"pageCount":22}`. Types are `string`, `number` and `boolean`.
- `on` maps exceptions to `{"revise":"Ancestor ID"}`, `"retry"`, `"pause"` or `"fail"`. For agents, keep these names distinct from success results. Commands succeed with `success` and handle `failure`. Approvals succeed with `approve` and handle `reject`. Unhandled failures and rejections stop that branch.
- Revision clears the target and all its descendants, including outputs and agent claims. It waits for the affected direct processes to finish. Returning to a skipped step pauses with a diagnostic. A retry repeats its own step. `maxVisits` defaults to three attempts per step across returns. Further attempts pause for a decision.

## Desk Tools slide example

[deck-flow](../examples/deck-flow.workflow.json) adapts the slide path of the [Desk Tools process](../examples/deck-workflow.md). Choose `new` at `Classify request` for a new deck. Start another run for a question or revision. At `Count slides`, submit `done` with the total `pageCount` including dividers. Use a short plan through ten slides, trials above twenty unless still valid, and optional split writing above thirty. Outline and full-deck reviews each run alongside a source check. No step automatically delegates, publishes or replies to comments.
