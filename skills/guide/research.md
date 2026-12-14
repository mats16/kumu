# Reuse research and images

Search from the folder containing your materials. The results are JSON with file paths and excerpts. The second command limits the search to source and fact ledgers.

```sh
kumu search "orders" --root-dir .
kumu search "orders" --kind refs --root-dir .
```

## Keep evidence with the source

A [ledger](../kumu-core/references/ledger.md) records sources and facts in `refs.json`. A board can hold open questions. Before turning one into a claim, check its wording against the original and record the evidence. A matching fact ID alone cannot establish accuracy.

- For a deck, add `"refs": "refs.json"` to the manifest and `"factIds": ["F1"]` to the relevant content page.
- For a document, use the same manifest field and put `<!-- facts: F1 -->` under the relevant heading.

Replace `F1` with a real ID from the [ledger format](../kumu-core/references/ledger-format.md). Keep the ledger available when moving the project.

## Reuse a logo

Check `~/.kumu/assets` or `$KUMU_HOME/assets` before fetching an image. A file at `assets/team/logo.png` under that home can be referenced as `asset:team/logo.png`. A collaborator needs the same asset or a copy bundled with the project and referenced by a relative path. See [shared images](../kumu-core/references/shared-images.md) and [search options](../kumu-core/references/search.md).
