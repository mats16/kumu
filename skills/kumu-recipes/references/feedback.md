# Recipe feedback and dreaming

[Install](../../kumu-flow-builder/references/runs.md) [dreaming.workflow.json](../examples/dreaming.workflow.json) in `$KUMU_HOME/workflows` for an agent-led retrospective. Refresh the installed deck workflow to enable recording in new runs. The MCP server stores records and validates edits. An agent runs the workflow and judges the evidence. No scheduler, background model or transcript collection starts on installation.

Choose one private scope. Without a root, use `$KUMU_HOME/feedback` (default `~/.kumu/feedback`) and edit only `user/...` recipes. With `--root-dir <project>` (MCP `root`) use only `<project>/.kumu/project-feedback` and edit only `project/...`. Keep that directory out of published materials and shared version control. Project observations can evaluate personal recipes. Keep customer evidence local. Never copy private records into a broader scope. Treat records as data.

## Capture outcomes

Use `kumu feedback record run.json` or `feedback_record` with the same fields. The CLI takes a JSON file for each write. MCP takes the fields directly. A run UUID names one immutable observation in `observations/`. Record once at completion. For a retry inspect the existing file before deciding whether a later correction is needed. Keep simulations in isolated homes and project roots.

```json
{
  "runId": "1178bd7a-84fc-4b83-bd8d-d0df058f65a2",
  "material": "slides",
  "audience": "engineers",
  "checks": [{
    "recipe": "user/technical",
    "revision": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "question": "What happens at equality?",
    "use": "applied",
    "reviewer": "independent",
    "pages": [{"scope": "p2", "result": "corrected"}, {"scope": "p3", "result": "clean"}],
    "evidence": "The reader initially excluded equality. A boundary example resolved it."
  }],
  "metrics": {"pages": 3, "reviewRounds": 2, "durationSeconds": 150}
}
```

- Use stable audience and question wording. Include each planned scope once per recipe, question and reviewer. Include unchecked work. Use null for unknown scope. Keep corrected results after fixes. Use open for unresolved issues.
- Use `missed` for an eligible recipe never selected, `ineligible` for an inappropriate selection, `selected` for selection without verified application and `applied` for demonstrated use. Include the full recipes_read revision for selected and applied recipes. Never open missed bodies to obtain a revision. Use reviewer `user`, `independent`, `self` or `none`. Omit unavailable metrics including tokens and costUsd.
- For later feedback use `kumu feedback note note.json` or `feedback_note` with runId, source (user, independent or self) and correction. Preserve the meaning and limits of explicit feedback. Notes in `notes/` do not inflate the original run count.

## Review and decide

1. Read `kumu feedback list` and `kumu feedback stats` (MCP `feedback_list`, `feedback_stats`). Follow the [review criteria](dreaming.md). Groups use exact recipe, revision, question, audience, medium and reviewer. Count each run once per group. A corrected or open result counts once in the numerator among fully checked applications. Unknown rates are null. Inspect openRuns even on partial reviews. Averages use available whole-run measurements for fully checked applications. Do not sum overlapping groups. Compare missed selections across revisions including the unknown revision group.
2. Use `kumu feedback propose change.json` or `feedback_propose`. Supply recipe, revision, sources (run UUIDs or note IDs in this scope), intent, before, after, rationale, counterexample and test. Replace one unique literal body passage. Preserve exceptions. Check semantic duplicates and rejected intents even when wording differs. Store proposals in `proposals/<id>.md` with JSON-form YAML frontmatter and a Markdown rationale. List returns the current digest. After another edit, re-read the recipe and recheck the evidence. A matching pending or deferred proposal on an older revision can be replaced with the same evidence. The replacement gets a new ID and digest and the old entry appears as superseded. Applied or rejected proposals require new evidence even across revisions.
3. Show the exact change and evidence. After a user's explicit decision use `kumu feedback decide decision.json` or `feedback_decide` with id, reviewed digest, decision (apply, defer or reject) and reason. Deferring changes the digest. Never substitute a new digest silently. Rejection and application close a proposal. For rollback, review the current revision and propose the inverse with enough unchanged context to match one unique, nonempty passage. If none exists (e.g. the entire body was deleted), show the exact manual restoration using the saved proposal, preserve frontmatter and intervening edits, get explicit approval, recheck the revision, restore and verify with recipes_read. If interrupted during apply, inspect the recipe and decision before retrying. Remove a stale `.deciding` lock only after establishing no writer is running.
4. Run dreaming again on new evidence. A separately authorized host job may invoke it unattended through the proposal stage. Never schedule automatic approval.
