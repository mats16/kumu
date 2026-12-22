# Deliver only what was requested

Before handing off a deck, reconcile the [review](../../kumu-review/SKILL.md) with the actual final files. Reuse valid evidence rather than repeating work. For targeted edits limit checks to affected pages and dependencies. Do not change source on an export-only request.

- Match the original request to the delivered pages, notes, format and decision. For a timebox, give a per-section allocation and total, distinguishing an estimate from a measured run.
- Check consequential claims against originals, including notes and summary tables. Recompute decisive figures. For linked evidence check `kumu refs-dump deck.json`. Resolve or report each material finding.
- Run final lint and render. After any edit run `kumu render deck.json --out render/review --changed` in the same dedicated review directory without a page filter. Reopen every changed image, including the cover. Count unchanged images only if previously inspected. Compare coverage with `kumu pages deck.json --brief`; recheck order after structural changes. Regenerate stale exports.
- Report review type, final image coverage, substantive fixes and unresolved checks briefly. If a material check is blocked, label the local draft and do not publish. Never infer independent review from separate passes by the author.

## Outputs
- Return the editable `deck.json` path and identify required page files, CSS, images and any local ledger. For a portable viewer use `kumu html deck.json --out view/deck` in a separate output directory. Inspect the exported content for unintended disclosure. Do not send the working directory or private ledger to the audience.
- Only on an explicit Google request follow [Google Slides](../../kumu-slides/references/google-slides.md). Confirm the exact destination and scope. Use `new` for a new deck, `plan` before `apply` for updates. Stop on unexpected changes or manual edits. Check saved pages and thumbnails separately; local rendering does not verify Google. Publishing does not authorize changing sharing settings.
- Lead with the result and path or verified URL. State the answer, checks actually run, material limitations and remaining decisions. Keep recipe outcomes private per [selection and handoff](../../kumu-recipes/references/recipes.md#selection-and-handoff). For requested feedback recording use [feedback](../../kumu-recipes/references/feedback.md); do not change recipes without approval.
