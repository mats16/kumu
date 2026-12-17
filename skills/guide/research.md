# Reuse research and images

Search from the folder containing your materials. The results are JSON with file paths and excerpts. The second command limits the search to source and fact ledgers.

```sh
kumu search "orders" --root-dir .
kumu search "orders" --kind refs --root-dir .
```

## Keep evidence with the source

A [ledger](../kumu-core/references/ledger.md) records sources and facts in `refs.json`. A board can hold open questions. Before turning one into a claim, check its wording against the original and record the evidence. A matching fact ID alone cannot establish accuracy.

- For a presentation, link the ledger with `kumu-refs`, bind sections with `data-facts`, check `kumu refs-dump slides.html` and add visible citations.
- For documents, set `refs: refs.json` in front matter and put `<!-- facts: F1 -->` below the relevant heading.

Replace `F1` with a real ID from the [ledger format](../kumu-core/references/ledger-format.md). Keep the ledger available when moving the project.

## Reuse a logo

For slides, copy the [shared image](../kumu-core/references/shared-images.md) under the HTML directory and use its relative path.
