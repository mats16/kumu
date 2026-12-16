# Check and share a preview

Run these commands in the folder containing [your deck](slides.md). Use a separate output folder for each project.

```sh
kumu lint slides.html
kumu render slides.html --out slides-images --changed
kumu html slides.html --out slides-web
```

| Result | What to check |
|---|---|
| Lint JSON | Read the rule, page and message. Fix errors in the source and rerun lint. Review warnings individually. |
| WebP pages | Open each image at reading size. Check line breaks, labels, contrast and the direction of arrows. `--changed` skips unchanged pages on subsequent runs. |
| HTML | Open `slides-web/index.html` to navigate the deck. Check the file for sensitive content before sharing it. |

If a font or icon cannot be loaded, allow the initial download or populate the cache under `KUMU_HOME`. A local slide may still wrap differently on Google. [Check the saved version](google.md) when that is the deliverable.

## Review while editing

```sh
kumu live slides.html
```

The local preview follows saved changes. Substitute `doc.md` or `canvas.json` to review other formats. Run `kumu live` without a filename to open the picker. The default chat uses Claude and can edit files or run commands. For HTML, `--feedback` disables chat and provides no instruction queue. Google Slides publishing remains available. Creating a presentation saves its ID in the HTML. Only Canvas queues instructions. To chat with your current Claude Code session, see [Claude Code Channels](../kumu-core/references/live.md#claude-code-channels).

See the [lint reference](../kumu-slides/references/lint.md) and [visual checklist](../kumu-slides/references/visual-review.md).
