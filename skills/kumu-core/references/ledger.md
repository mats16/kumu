# Record and verify sources and facts

A **ledger** (`refs.json`) is one JSON file holding the **sources** (what to open to check something) and the **facts** (the claims a material makes, each pointing at its sources). It needs no slides or document, so write it while the sources are open; a deck or a document reads it later through `refs`, and its lint then checks each page or section against the facts it names.

A ledger can live in any folder. See [Research methods](research-methods.md) for starting or continuing an investigation and keeping notes alongside the ledger. [Search existing ledgers](search.md#ledger-results) to find sources used before.

## The ledger

```json
{
  "apiVersion": "refs/v1",
  "kind": "refs",
  "sources": {
    "S1": { "title": "Official benchmark", "location": "https://example.com/benchmark", "category": "official", "public": true, "checkedAt": "2026-12-09" }
  },
  "facts": {
    "F1": {
      "claim": "同じハードウェアで、集計の処理速度が最大 3.2 倍",
      "category": "number",
      "basis": { "refs": ["S1"], "quotes": { "S1": "up to 3.2x faster aggregation on the same hardware" }, "note": "Table 2" },
      "verifiedAt": "2026-12-10"
    }
  }
}
```

- Write the source's `title`, `location` and `checkedAt` while it is open. Filling them in later means opening every source again.
- **Write the whole claim in `claim`**: what, compared with what, under which conditions, and the qualifiers of the original (最大・平均・〜時点). 「3.2 倍」 alone cannot be told apart from another claim with the same number, and lint suggests facts by their claims.
- **`basis.quotes`** (optional) copies the passage of each source, keyed by source ID (only IDs in `basis.refs`). A checker sees a mismatch (a dropped qualifier, the wrong subject) before opening the source, and knows where to read when they do. A quote does not replace opening the source: a miscopied or invented quote is found only there. The ledger is not published, so quoting a non-public source is fine.
- Every key, value and category: [ledger-format.md](ledger-format.md). `kumu schema refs` prints the JSON Schema.

## Check the ledger

For [file hooks](../../kumu-slides/references/lint.md#lint-in-a-file-hook), `kumu lint "$file" --hook` skips unrelated JSON silently and always exits 0, including on execution errors.

`kumu lint refs.json` checks the file's shape and IDs, and for every fact (used by a page or not) the rules a fact decides by itself: `ref/unverified-fact`, `ref/weak-source`, `ref/sourceless-fact`, `ref/stale-source`. It needs no material.

## Verify facts: `verifiedAt`

`verifiedAt` is the date someone **opened every source in `basis.refs`** and confirmed three things: the claim's subject, number, conditions and qualifiers match the original; each quote exists in its source; the claim is no stronger than the original. Reading the quote without opening the source is not verification; leave `verifiedAt` out. Without `verifiedAt` a fact is unverified.

- **Computed facts** (`category: computed`, such as a ratio of two values) have no original for the result. Verify the inputs instead: each input value matches its source (quote each input in `basis.quotes`), the formula in `basis.note` reproduces the claim and its rounding, and the inputs share conditions (same year, currency, unit) or the claim says they do not.
- **When `verifiedAt` stops holding**: after changing a fact's `claim`, `category` or `basis`, delete its `verifiedAt` (nobody has checked the new content). After rereading a source and moving its `checkedAt` forward, the facts relying on it need checking again: lint reports `ref/unverified-fact` while `verifiedAt` is older than a basis source's `checkedAt`. kumu cannot see edits to a claim, so deleting `verifiedAt` after an edit is up to you.
- `kumu refs-dump refs.json` prints the ledger as one Markdown list for checking: each fact with its quotes under it, each source with the facts that rely on it, and the rules each fact breaks. One opening of a source covers every fact on its line. It judges nothing and exits 0. Given a deck.json or doc.md it also prints each page or section's text and the facts bound to it ([ledger-format.md](ledger-format.md#refs-dump)).

## Import selected facts

Use the IDs from one [search result](search.md#ledger-results) in the ledger that defines them. To create a new ledger from a selection:

```sh
kumu refs-merge ../pricing/refs.json --facts F1,F3 --out refs.json
```

To add findings from a different investigation, pass the complete destination first and the source of the selected facts last:

```sh
kumu refs-merge refs.json ../regions/refs.json --facts F1,F2 --rename-conflicts --out refs.json
```

Only the selected facts and their supporting sources travel from the last input. A source includes all its metadata. Check for private details before sharing. The copy retains verification dates but receives no later corrections from the original.

Independent investigations may both use `F1`. With `--rename-conflicts`, the first definition keeps its ID. Read `renamed` in stdout before binding facts: an entry with `kind: "facts"`, `from: "F1"`, `to: "F1-2"` means the incoming claim is now `F1-2`. Existing slides and documents are untouched. Renaming different versions of the same claim keeps both versions, even if one is obsolete. The default conflict error helps catch stale drafts. See [merge details](ledger-format.md#refs-merge).

## Research in parallel: one file per writer, then merge

For each authorized researcher, use the [worker.md](../../kumu-mode/worker.md#every-delegation-including-re-delegation) first-read prefix with a resolved locator before the assignment.

One ledger written by several agents at once loses edits and repeats IDs. Give each writer its own file and **assign each writer an ID prefix before they start** (`P-S1`, `P-F1` for one, `Q-S1` for another): a collision prevented costs nothing, a collision found at merge costs renaming IDs and every reference to them.

```sh
kumu refs-merge research/pricing.json research/regions.json --out refs.json
```

- The same ID with the same content becomes one entry. The same ID with different content stops and names both files, the differing keys and the facts that use the ID; nothing is written. Unreadable input also stops before writing.
- A relative `location` (`report.pdf`) is read from its own ledger's folder and rewritten to point at the same file from the output. Sources are compared after that, so two `report.pdf` in different folders are different documents. A relative path that does not exist and conversation notes are kept as text (a warning when the folders differ).
- The same document under two IDs is a warning; to keep one, fix `basis.refs` and the `quotes` keys of the facts using the other.
- **After the merge, `refs.json` is the only ledger to edit.** Verification dates and corrections go there. The partial files were drafts: editing them and merging again would lose what was written only in `refs.json`, and merging an old partial file with `refs.json` stops on the conflict instead of overwriting. To add research later, write a new partial file and merge it with the existing one: `kumu refs-merge refs.json more.json --out refs.json` (the output may be an input; it is written once, after every check passes).

## Use the ledger in a material

During Canvas work, keep the ledger separate. Check it directly with `kumu lint refs.json` and `kumu refs-dump refs.json`. Canvas has no ledger binding, so a board check cannot verify its claims.

A later deck or document can reference that same file. Bind the IDs whose claims the final wording actually makes.

- **Slides** (`deck.json`) uses `"refs": "../research/refs.json"` relative to deck.json. See [where to write `factIds`](../../kumu-slides/references/authoring.md#sources-and-facts-refs-factids-citation).
- **Docs** (`doc.md`): the same `"refs"` key, relative to doc.md. Each section lists its facts in an HTML comment right under its heading: `<!-- facts: F1 F2 -->`. See the kumu-docs skill.

Lint of the material then checks each page or section that has numbers:

- **`ref/no-facts`**: numbers without bound facts, so none of the fact rules ran there. The message lists, for each number, the facts whose claim has it (ID, full claim, source title).
- **`ref/unbacked-number`**: a number that is not in the bound facts' claims, with the same candidates.

A matching number is not a matching claim (「処理速度が 3.2 倍」 and 「売上が 3.2 倍」). Bind a candidate only when its claim's subject and conditions are what the page says; otherwise add a new fact. Claims without numbers (availability, names) cannot be found by lint; check them with `kumu refs-dump`.
