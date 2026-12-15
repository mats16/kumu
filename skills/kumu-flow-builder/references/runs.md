# Saved local workflows

A project skill can describe the process in prose or use a saved graph to enforce its routes. The agent reads one prompt, works in the returned root with its usual CLI and skills, then reports an outcome. The engine checks declared files, runs optional local lint and chooses the next step. It does not launch agents, record human consent, inspect images or publish. An outcome named `approved` records the caller's judgment. A human gate still needs an explicit answer before reporting that outcome.

## Start and follow a run

The [slide example](../examples/slides.workflow.json) returns to the outline for a storyline issue, fixes individual pages for layout issues and retries a temporary render failure. From the installed kumu-flow-builder folder, with an existing material directory:

```sh
kumu workflow start examples/slides.workflow.json /work/material
kumu workflow list /work
kumu workflow status <runId>
kumu workflow complete <runId> 0 done "Outline agreed"
```

The directory defaults to the definition's folder. The definition is saved with the run. Editing the definition affects future starts. Copy the returned runId and revision for each completion. A stale revision means another caller already advanced the run. Read status before doing more work. A lost response can also mean the change was saved. Recheck status before repeating side effects.

[Local MCP](../../kumu-core/references/live.md) shares the same runs.

- `workflow_start` accepts `{"file":"/work/flow.json","directory":"/work/material"}`. Only JSON is read through MCP.
- `workflow_list` accepts an optional `directory` and includes subfolders. Relative paths use the stdio client's working directory. Use absolute paths over HTTP.
- `workflow_status` accepts `{"runId":"…"}` and includes the history.
- `workflow_complete` takes `{"runId":"…","revision":0,"result":"done","note":"Outline agreed"}`. Use one of the current `outcomes`. The optional note carries findings to the next step. The response includes the new step, status and revision.

Open **Workflows** in the Live picker or the preview toolbar to see runs under the picker root or the preview's folder. The page refreshes automatically. Runs and notes persist in `$KUMU_HOME/state/workflows.sqlite` across restarts. All clients sharing that home can access saved runs. Keep secrets out of prompts and notes.

## Desk Tools sample

[deck-flow.workflow.json](../examples/deck-flow.workflow.json) implements the [Desk Tools route](../examples/deck-workflow.md) for slides and documents. From the installed builder folder:

```sh
kumu workflow start examples/deck-flow.workflow.json /work/material
```

With MCP, pass the absolute path to this JSON as `file` and the existing material folder as `directory` to `workflow_start`. For a new assignment report `new` at `request`. For a follow-up start another run in the same directory and choose the change type. The agent reports the page-count band, approvals and review findings. The engine enforces the selected route, required files and local lint. Source checks can overlap other work under the agent's direction. The sample does not require Desk Tools scripts or run background reviewers itself.

## Definition

Use a name, an initial step ID and a steps object. IDs and result names start with an ASCII letter followed by letters, digits, underscores or hyphens, up to 64 characters total. Every step needs a route to a final step.

- An ordinary step has a `prompt` and either `next` (submit `done`) or `on` (map each result to a step ID). A self-transition retries the same work. Returning to another step preserves history and files.
- `files` lists files required at completion under the material directory. Existence does not prove freshness.
- A `lint` step names one local input and requires `on.success` and `on.failure`. Submit `lint`. The engine runs `kumu lint` with the completing client's settings. Exit 0 takes success, 1 takes failure with diagnostics, and execution errors leave the step unchanged.
- `maxVisits` defaults to 3 per step across the run, including the first visit. An excess visit pauses before execution. After reviewing the reason, `kumu workflow resume <runId> <revision>` grants that visit. A final step uses `{"final":true}` and ends the run immediately.

The CLI can also start a trusted local `.mjs` or `.ts` module exporting the same data as its default export. Loading the module executes code with your permissions. TypeScript needs a runtime with native support for the syntax used. For example, a module can load Markdown relative to itself at start:

```ts
import { readFileSync } from "node:fs";
const prompt = readFileSync(new URL("./review.md", import.meta.url), "utf8");
export default {
  name: "Review",
  initial: "review",
  steps: {
    review: { prompt, on: { approved: "end", revise: "fix" } },
    fix: { prompt: "Address the previous findings.", next: "review" },
    end: { final: true }
  }
};
```
