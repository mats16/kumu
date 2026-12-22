---
name: setup-kumu
description: >-
  Set up or diagnose kumu, configure author and Live defaults, or choose models and reasoning effort for presentation work. Use for 「kumu の初期設定」「導入状況を確認」「レビューのモデルを変えたい」. For advice without changes use kumu-help.
---

# Set up kumu

Start with the requested scope. A model-only change needs no install. A diagnostic request ends with findings. For first use, establish how skills are loaded and whether the user wants local slides, Live chat or Google publication. Do not require Google access for local work.

## Check the current setup

1. Identify the active host and delivery method: plugin, copied skills or [MCP resources](../kumu-core/references/live.md#read-skills-through-mcp). Confirm that the host can read [kumu-mode](../kumu-mode/SKILL.md) and a sibling skill. A plugin does not prove the CLI is installed. A missing copied skill in `doctor` does not prove a plugin is broken.
2. For CLI work, check `kumu --version` and `kumu doctor --brief`. Report blockers for the requested task separately from optional checks. Default to offline checks; online checks can refresh Google credentials and `--execute-composer` runs custom code. Obtain permission first. Do not print credentials or ask for tokens.
3. If missing, use the [installation guide](../kumu-slides/references/install.md). Offer one compatible method, showing the command and destination before installation. Avoid duplicate plugin and copied installs. For copies preview `kumu skills --dry-run` with the intended `--agent` and `--scope` or `--out`, then use the same arguments without `--dry-run` after confirmation. Preserve edited, unmanaged and retired copies. Never overwrite a conflicting `kumu` folder.

## Choose only the requested settings

- **Author and display.** `kumu configure` edits name, role, company, copyright and Live display language in `$KUMU_HOME/config.json` (default `~/.kumu/config.json`), across projects. Explain the scope before saving. In the interactive terminal Enter keeps a value, `-` clears it and Ctrl+C cancels. Do not infer identity or clear unrelated settings. For audience conventions use [recipes](../kumu-recipes/SKILL.md), not extra config keys.
- **Live chat.** Use the available model and effort choices in Live settings. Display language and reply language are distinct. These settings do not change the calling agent or create per-role assignments.
- **Agent roles.** For host model preferences, inspect the current host's supported models, effort levels and existing instructions first. If unavailable, ask for the available choices or keep inheritance. Do not guess IDs, claim entitlement from a name, or replace a previously chosen model silently.

## Select a reasoning budget

When requested, offer **light** (lower effort for routine edits), **balanced** (inherit the host default; spend more on disputed claims), or **thorough** (higher supported effort for argument and evidence review). These are planning preferences, not token caps or CLI flags. Translate them only to supported settings. Preserve explicit overrides on reruns.

Show a short table of current → proposed model and effort for research, authoring and review. Include only affected roles. For example, keep research and authoring inherited and raise review effort for disputed numbers. If the host offers only one session model, say so; do not promise role switching. Role preferences never authorize delegation, external disclosure or publication.

## Arena preferences

Apply the policy before generating any alternatives, including [Prototype](../kumu-prototype/SKILL.md). The runner count applies only to same-brief generation. Prototype uses the requested visual hypotheses (two by default); Arena judges those existing artifacts without launching more creators. Disabling contests does not prevent explicitly requested local mockups.

When configuring [Arena](../kumu-arena/SKILL.md), read any existing host preferences and show only proposed changes. Offer `adaptive` (default: material design forks), `explicit` (only requested contests) or `off`. Ask for the number of new candidates per decision (default 3, integer 2–8, excluding the original) and any total time or cost limit. Stop before exceeding it; if fewer than two candidates fit, report the skipped comparison.

For the requested count, confirm runner models and effort levels and a separate cross-judge. Prefer different model families and a judge from a different vendor than the coordinator when available and permitted. Offer inherited settings for same-model comparisons. Validate against actual host capabilities and preserve explicit pins. Never silently substitute a model. If no independent judge is possible, label the limitation. These are host instructions, not `config.json` keys; no preference grants permission to send data or launch agents.

Example session preference: “Kumu Arena: adaptive; three candidates; runners inherit the current model and effort; cross-judge from a different approved vendor if available; otherwise disclose self-review.”

## Confirm and verify

Default to the current session. For persistence, identify a supported user or project instruction file the host actually reads, show its path, scope and exact proposed diff, and wait for approval. Scope instructions to kumu tasks. Validate the choices again, preserve unrelated content and skip unchanged values. Do not edit bundled skills or add role mappings to the CLI config. If the host cannot persist the choice, return the proposed instructions without claiming they were saved.

Recheck what changed: repeat the offline diagnostic or install preview, read back the approved settings and distinguish saved preferences from observed runtime behavior. Report what is ready, any restart needed and what remains unverified. Offer a local sample via [kumu-help](../kumu-help/SKILL.md); do not start a deck or publish as a setup side effect.
