# Workflow definition design

The [authoring guide](../skills/kumu-flow-builder/references/runs.md) and bundled examples are the user-facing reference. This note records the decisions behind the compiler.

## One graph, two ways to specify order

A sequence gives a writer a local edit for the common case of inserting a check between two steps. A keyed dependency graph gives the same local edit for independent work with several consumers. In a diamond, changing one input to the final check should require editing only that check. Mixing implicit sequence edges and explicit dependencies in one step makes it hard to tell which dependency to remove. The compiler rejects that combination.

The compiler expands branches into dependencies and guards, then validates the full graph before creating a run. A skipped branch satisfies ordering. It never supplies a successful result. A condition on a group therefore propagates to all its members. The join after the group can run even if every member was skipped. Place any side effect that needs the guard inside the group.

A successful outcome can feed a later condition. An exception requests a transition at the step where it occurs. Combining both meanings for one result could silently erase a success path. The two sets must be disjoint. Revision invalidates the target and its descendants. A rejected draft keeps an independent source check only when the check's inputs really are independent of the draft.

## What informed the design

| Reference | Decision for local runs |
|---|---|
| [Stratum](https://github.com/smartmemory/stratum) declares outputs, postconditions and attempt limits. | Keep typed scalar outputs, file checks and bounded attempts close to each step. Use a command for domain-specific validation. No expression interpreter. |
| [WorkRail](https://github.com/EtienneBBeaulac/workrail) delivers step instructions through MCP and persists progress. | Give each task its own instruction and record its completion. Expose the graph for inspection and parallel claims. |
| [TAKT](https://github.com/nrslib/takt/blob/main/docs/workflows.md) associates conditions and next steps with agent work. | Name results explicitly. Keep exceptional transitions local. The client chooses the worker and model. |
| [AWS Step Functions Choice](https://docs.aws.amazon.com/step-functions/latest/dg/state-choice.html), [Parallel](https://docs.aws.amazon.com/step-functions/latest/dg/state-parallel.html) and [error handling](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html) separate routing, joins and retry policies. | Use structured alternatives and joins. A retry becomes claimable again. A revision reopens earlier work. There is no background scheduler. |
| [AWS CDK Step Functions](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_stepfunctions-readme.html) composes chains and joins alternatives with `afterwards()`. | Arrays express order and the continuation after a branch is the join. Named groups preserve author intent for display without adding executable states. |
| [Google Cloud Workflows](https://docs.cloud.google.com/workflows/docs/reference/syntax/parallel-steps) allows parallel branches to finish in any order. | Workers may claim independent tasks in either order. File ownership remains the author's responsibility. |
| [GitHub Actions dependencies](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idneeds) express a DAG by job ID. | Give arbitrary DAGs an ID-keyed form. Actions normally propagates skips downstream. Here the explicit guard controls skipping so alternatives can rejoin. |

## Regression boundaries

- MCP validation and startup share a JSON loader. It snapshots referenced Markdown inside the workflows directory and never imports a module. Commands remain privileged operations that require trusted definitions.
- The packaged release-notes test checks a non-slide DAG in an empty work directory, including command failure, rejection, reapproval and preservation of independent work.
- The slide tests exercise the short outline, sample slides and writer split at the 10, 20 and 30 slide boundaries. The runtime tests cover stale claims, disabled branches, verification and approval.
- Live consumes saved graphs and IDs. Changing the authoring notation leaves those snapshots intact. New definitions require the matching MCP version.
