---
name: kumu-help
description: >-
  Explain how to get started with kumu, choose a skill or playbook, customize guidance or troubleshoot a run. Use for 「kumu の使い方」「どのスキルを使う？」「どこから再開する？」. Answer without starting the work.
---

# Help someone use kumu

Infer the desired outcome from the question. If unclear, ask one question: do they need help getting set up, making something, checking it, or fixing a problem? Do not run diagnostics, create a draft, install anything or change settings for a how-to question. If the user explicitly requests work instead, switch to the matching skill and respect the requested scope.

## Find the answer

Open the relevant linked file before answering. It owns the details. A skill is an entry point, a playbook is a procedure chosen inside [kumu-mode](../kumu-mode/SKILL.md), a principle guides a judgment, and a recipe supplies personal or project context. Do not present playbooks as slash commands.

| Question | Where to look |
|---|---|
| What should I install or configure? | [setup-kumu](../setup-kumu/SKILL.md), [CLI and agent installation](../kumu-slides/references/install.md) or [MCP discovery](../kumu-core/references/live.md#read-skills-through-mcp). |
| Where do I start a presentation? | [kumu-mode](../kumu-mode/SKILL.md) and the matching playbook. For an outline only use [storytelling](../kumu-storytelling/SKILL.md). |
| Can I compare arguments or layouts before choosing? | [kumu-prototype](../kumu-prototype/SKILL.md) tests distinct visual approaches. [kumu-arena](../kumu-arena/SKILL.md) compares independent answers to one brief or judges existing prototypes. [Setup](../setup-kumu/SKILL.md#arena-preferences) controls contests. |
| Which tool handles my format? | [JSON slides](../kumu-slides/SKILL.md), [Markdown documents](../kumu-docs/SKILL.md) or [JSON boards](../kumu-canvas/SKILL.md). For team components see [composers](../kumu-slides-composers/SKILL.md). |
| How do I check a deck? | [Review](../kumu-review/SKILL.md) routes to [audience roles](../kumu-reader-review/SKILL.md), [Japanese wording](../kumu-japanese-review/SKILL.md), visual, evidence and numerical checks. [Rehearsal](../kumu-rehearse/SKILL.md) is for speaking time and objections. |
| How do I recover or export? | [Pickup](../kumu-mode/playbooks/pickup.md) for interrupted work, [lint](../kumu-slides/references/lint.md) for diagnostics, [delivery](../kumu-mode/playbooks/delivery.md) for a viewer or Google. |
| How do I keep a preference? | [Recipes](../kumu-recipes/SKILL.md) for audience guidance, [reflection](../kumu-reflect/SKILL.md) for repeated corrections, [setup](../setup-kumu/SKILL.md) for host settings. |

## Reply

Answer first, then give one copyable prompt tailored to their material and a link to the specific guide you read. Prefer the installed path or MCP resource when it matches their version. Use the host's actual spelling: standalone `$kumu-mode` in Codex, `/kumu-mode` in Claude Code, `/skill:kumu-mode` in pi; use the displayed plugin namespace when applicable, for example `/kumu:kumu-help` in Claude Code. In a shell, `kumu --help` describes the CLI; `kumu-help` and `setup-kumu` are skills, not executables.

For example, someone who wants to compare alternatives before drafting could send: “Compare both plans for the same annual workload. Show when the recommendation changes. Stop at the outline.” Do not dump the catalog unless asked.
