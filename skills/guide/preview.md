# Check and share a preview

Run these commands in the folder containing [your deck](slides.md). Use a separate output folder for each project.

```sh
kumu lint deck.json
kumu render deck.json --out slides-images --changed
kumu html deck.json --out slides-web
```

| Result | What to check |
|---|---|
| Lint JSON | Read the rule, page and message. Fix errors in the source and rerun lint. Review warnings individually. |
| WebP pages | Open each image at reading size. Check line breaks, labels, contrast and the direction of arrows. `--changed` skips unchanged pages on subsequent runs. |
| HTML | Open `slides-web/index.html` to navigate the deck. Check the file for sensitive content before sharing it. |

If a font or icon cannot be loaded, allow the initial download or populate the cache under `KUMU_HOME`. A local slide may still wrap differently on Google. [Check the saved version](google.md) when that is the deliverable.

## Review while editing

```sh
kumu live deck.json
```

The local preview follows saved changes. Substitute `doc.json` or `canvas.json` to review other formats. Run `kumu live` without a filename to open the picker. The default chat uses Claude and can edit files or run commands. For a separate agent, [feedback mode](../kumu-slides/references/live.md) queues instructions for that agent to retrieve.

See the [lint reference](../kumu-slides/references/lint.md) and [visual checklist](../kumu-slides/references/visual-review.md).
