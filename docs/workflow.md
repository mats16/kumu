# Saved workflows

The Kumu JSON loader and the experimental Omnigent YAML client share one validator in `packages/cli/src/workflow/definition.ts`. The client stays outside the npm package. The wire contract follows Omnigent's `CreateWorkflowRequest` and `WorkflowStep` in `omnigent/server/schemas.py`. See the [authoring guide](../skills/kumu-flow-builder/references/runs.md).

The validator follows the normalization rules in `omnigent/entities/session_journal.py`. It checks Unicode, IDs, unique dependencies, the complete graph and normalized plan size. A draft can be saved and validated. Starting requires a nonempty graph. Forward references and multiple terminal nodes are valid. Omnigent also applies deployment-specific storage limits when saving a description.

See [autonomous slide production](autonomous-deck.md) for the AI approval policy and trial results.

## Discovery

`live/mcp-skills.ts` exposes bundled skills and reviewed, runnable workflow definitions through the MCP Skills extension and ordinary resources. Workflow skills use the same generated text for `skill://kumu/<name>/SKILL.md`; bundled skills also expose their references and assets at relative URIs. The server advertises skill URIs at connection time and rereads installed workflow definitions for list and read requests. The client chooses when to read a skill. Reading one creates no run. See [reading skills through MCP](../skills/kumu-core/references/live.md#read-skills-through-mcp) and the [filename rules and connection instructions](../skills/kumu-flow-builder/references/runs.md#start-a-run).

## Execution

The definition is immutable during a run. The runtime owns attempts, notes and history. Following the status vocabulary of `omnigent/tools/builtins/journal.py`, only a done step satisfies dependencies. A goal can describe conditional work, verification and a reviewer. The client is responsible for following those instructions, selecting models and obtaining authorization. Kumu does not execute text, verify file contents, authenticate an approver or authorize publication.

The caller chooses the run UUID before sending the first request. SQLite's primary key makes concurrent starts idempotent even if the response is lost. A retry checks the installed name, resolved graph and canonical working directory. The journal lives in `state/workflow-journal.sqlite` under KUMU_HOME. The old preview database is left untouched.

One agent owns progress and decisions. Independent readers supply advice. Connections sharing KUMU_HOME are trusted peers. The write transaction checks the active step and its attempt number. Reconnecting leaves that attempt valid. A different branch can advance without invalidating the attempt. Answers, retries, releases and reopens check the run revision. A disconnect leaves files and state intact. After confirming the writer stopped, Live or MCP can release the attempt. Late reports fail even on the same connection after a restart.

Ordinary corrections stay inside a step. Reopening invalidates transitive descendants atomically and preserves history and lifetime attempt counts. Active descendants block reopening. The tenth direct reopen pauses the step as failed. Explicit retry clears the guard. Answers and releases consume no reopen budget. Deck-specific review limits live in the goal and are followed by the agent. The engine cannot count reviews performed outside the journal.

## Delegation

Delegation is scoped to a step attempt. Any trusted client can register assignments or report their results using the same attempt checks as status updates. Each dispatch entry ID identifies one assignment execution. Names identify logical assignments within an attempt. A retry replaces the failed assignment in the current projection and keeps both executions in history. Dispatch writes advance the revision and activity timestamp while preserving the attempt start. Completion and input waits require all assignments to succeed. Release and failure invalidate outstanding work locally. The agent host owns execution, file isolation and actual cancellation.

## Journal storage

SQLite stores current state in `runs` and immutable entries in `journal`. One immediate write transaction serializes the attempt or revision check, journal append and snapshot change. A repeated start creates no extra plan. Each entry has a UUID and a zero-based position unique within its run. The position also anchors reads of older pages while other workers append.

The initial plan has source `workflow` and version 1. Step transitions use Omnigent status content. Standalone notes never advance the run revision. For an active step, the same transaction caches its latest working note and update time for Live and handoff. The note survives release and retry. Completion and downstream invalidation clear the cached note. Timestamps describe reported activity and cannot prove a worker stopped. Local decisions use note content with the action stored separately so Live can distinguish an answer from a worker's comment. The run revision guards state changes independently of note traffic.
