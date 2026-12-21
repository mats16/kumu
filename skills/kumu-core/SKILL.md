---
name: kumu-core
description: >-
  Research a question on its own, update earlier findings, or reuse evidence across kumu Canvas, Slides and Docs. Use for choosing information sources, recording or verifying sources and claims in refs.json (refs/v1), merging parallel research, finding earlier work with kumu search, saving and reusing external images, or carrying research from a board into slides or a document. Handles 「資料は作らずに調べて」「前の調査を更新して」「出典を控えて」「数字を出典と照らして」「前の資料を探して」「ロゴを使い回して」「調べながら図に整理して」. Board, page and document authoring belong to kumu-canvas, kumu-slides and kumu-docs.
---

# Research and shared images for kumu

Research can start before a file exists and continue while you sketch a board. Images and evidence can each be reused independently.

| Task | What to read |
|---|---|
| Start or update research, with or without a deliverable | [Research methods](references/research-methods.md) covers finding earlier evidence, opening or creating a working folder, checking originals and saving reusable findings. |
| Record recipe corrections or compare revisions | [Feedback and dreaming](../kumu-recipes/references/feedback.md). Use `kumu feedback stats` in the intended scope. |
| Find user and team guidance | [Recipes](../kumu-recipes/references/recipes.md). `kumu recipes list` reads headers only. Include a known project with `--root-dir <project>`. Read only selected IDs with `kumu recipes read <id>` and the same root. |
| Choose where to look and what to cite | [Information sources](references/information-sources.md) explains how to assess evidence across tools, trace claims to originals and record sources. |
| Connect an agent to Live | [Shared Live and MCP](references/live.md) covers Claude Code Channels, stdio, Streamable HTTP, preview reuse and feedback tools. |
| Find or save a logo, photo or diagram | [Shared images](references/shared-images.md) before reuse or download. Search `~/.kumu/assets` (`$KUMU_HOME/assets` if set) first. Reuse a suitable file or save the new one there. |
| Record sources and claims, verify evidence or merge parallel research | [Source and fact ledgers](references/ledger.md). The [ledger format](references/ledger-format.md) gives every key and check. |
| Find earlier boards, decks, documents or ledgers | [Local search](references/search.md) covers `kumu search`, `--kind refs`, indexing and the dictionary. Search image files directly in the assets folder. |

## From a board to slides or a document

- **Canvas.** Keep the research in a separate `refs.json` while organizing ideas in [kumu-canvas](../kumu-canvas/SKILL.md). Canvas accepts neither `refs` nor `factIds`. Check the ledger independently with `kumu lint refs.json` and inspect it with `kumu refs-dump refs.json`.
- **Handoff.** Keep the ledger path and relevant fact IDs with the findings. Compare the final claim with its evidence, including any qualifiers lost in short board labels. A working hypothesis on a board may still need verification. For a figure supporting a claim, record its original source so a reviewer can check it in context.
- **Slides or Docs.** Point `deck.json` or `doc.md` at the same ledger with `"refs": "../research/refs.json"` relative to the manifest. Bind only the facts the final wording uses. In [Slides](../kumu-slides/references/authoring.md#sources-and-facts-refs-factids-citation), only `page` and `blank` accept `"factIds": ["F1"]`. A spotlight uses its base page's facts. In [Docs](../kumu-docs/references/document.md), put `<!-- facts: F1 -->` directly under the relevant heading. The board and slides can both use `asset:acme/logo-color.png`. Docs uses `acme/logo-color.png`.

If `kumu --version` is unavailable, see [installation](../kumu-slides/references/install.md).
