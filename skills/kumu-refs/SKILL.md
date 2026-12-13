---
name: kumu-refs
description: >-
  Record the sources and claims behind a material in a ledger file (refs.json, "apiVersion": "refs/v1") while researching, check the claims against the sources, merge ledgers written in parallel, and find sources used before - with the kumu CLI (kumu lint, kumu refs-dump, kumu refs-merge, kumu search --kind refs). Use when researching for slides or a document, even before any material exists 「出典を控えて」「調べて資料にする」「裏付けを確かめて」「数字を出典と照らして」「前に使った出典は」, when a folder has a JSON file with "apiVersion": "refs/v1", or when deck.json or doc.json has "refs". Writing the pages is kumu-slides; writing the document is kumu-docs.
---

# Sources and facts for materials (kumu refs)

A **ledger** (`refs.json`) is one JSON file holding the **sources** (what to open to check something) and the **facts** (the claims a material makes, each pointing at its sources). It needs no slides or document, so write it while the sources are open; a deck or a document reads it later through one key, `"refs": "<path>"`, and its lint then checks each page or section against the facts it names.

What this skill does not decide: what to research, where to search, how to word a source line on a page, and where the ledger files live. kumu reads, checks, merges and searches the ledger files it is given; **choosing their folders and how to split them (per research, per customer, per sub-agent) is the user's or the workflow's job.**

## Setup

`kumu --version` must work. If not, follow the install steps of the kumu-slides or kumu-docs skill.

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
- Every key, value and category: [references/format.md](references/format.md). `kumu schema refs` prints the JSON Schema.

## Check the ledger

For [file hooks](../kumu-slides/references/lint.md#lint-in-a-file-hook), `kumu lint "$file" --hook` skips unrelated JSON silently and always exits 0, including on execution errors.

`kumu lint refs.json` checks the file's shape and IDs, and for every fact (used by a page or not) the rules a fact decides by itself: `ref/unverified-fact`, `ref/weak-source`, `ref/sourceless-fact`, `ref/stale-source`. It needs no material.

## Verify facts: `verifiedAt`

`verifiedAt` is the date someone **opened every source in `basis.refs`** and confirmed three things: the claim's subject, number, conditions and qualifiers match the original; each quote exists in its source; the claim is no stronger than the original. Reading the quote without opening the source is not verification; leave `verifiedAt` out. Without `verifiedAt` a fact is unverified.

- **Computed facts** (`category: computed`, such as a ratio of two values) have no original for the result. Verify the inputs instead: each input value matches its source (quote each input in `basis.quotes`), the formula in `basis.note` reproduces the claim and its rounding, and the inputs share conditions (same year, currency, unit) or the claim says they do not.
- **When `verifiedAt` stops holding**: after changing a fact's `claim`, `category` or `basis`, delete its `verifiedAt` (nobody has checked the new content). After rereading a source and moving its `checkedAt` forward, the facts relying on it need checking again: lint reports `ref/unverified-fact` while `verifiedAt` is older than a basis source's `checkedAt`. kumu cannot see edits to a claim, so deleting `verifiedAt` after an edit is up to you.
- `kumu refs-dump refs.json` prints the ledger as one Markdown list for checking: each fact with its quotes under it, each source with the facts that rely on it, and the rules each fact breaks. One opening of a source covers every fact on its line. It judges nothing and exits 0. Given a deck.json or doc.json it also prints each page or section's text and the facts bound to it ([format.md](references/format.md#refs-dump)).

## Research in parallel: one file per writer, then merge

One ledger written by several agents at once loses edits and repeats IDs. Give each writer its own file and **assign each writer an ID prefix before they start** (`P-S1`, `P-F1` for one, `Q-S1` for another): a collision prevented costs nothing, a collision found at merge costs renaming IDs and every reference to them.

```sh
kumu refs-merge research/pricing.json research/regions.json --out refs.json
```

- The same ID with the same content becomes one entry. The same ID with different content stops and names both files, the differing keys and the facts that use the ID; nothing is written. Unreadable input also stops before writing.
- A relative `location` (`report.pdf`) is read from its own ledger's folder and rewritten to point at the same file from the output. Sources are compared after that, so two `report.pdf` in different folders are different documents. A relative path that does not exist and conversation notes are kept as text (a warning when the folders differ).
- The same document under two IDs is a warning; to keep one, fix `basis.refs` and the `quotes` keys of the facts using the other.
- **After the merge, `refs.json` is the only ledger to edit.** Verification dates and corrections go there. The partial files were drafts: editing them and merging again would lose what was written only in `refs.json`, and merging an old partial file with `refs.json` stops on the conflict instead of overwriting. To add research later, write a new partial file and merge it with the existing one: `kumu refs-merge refs.json more.json --out refs.json` (the output may be an input; it is written once, after every check passes).

## Use the ledger in a material

Add one key; do not copy the ledger.

- **Slides** (`deck.json`): `"refs": "../research/refs.json"`, relative to deck.json. Each page lists the facts it states in `factIds`. See the kumu-slides skill.
- **Docs** (`doc.json`): the same `"refs"` key, relative to doc.json. Each section lists its facts in an HTML comment right under its heading: `<!-- facts: F1 F2 -->`. See the kumu-docs skill.

Lint of the material then checks each page or section that has numbers:

- **`ref/no-facts`**: numbers without bound facts, so none of the fact rules ran there. The message lists, for each number, the facts whose claim has it (ID, full claim, source title).
- **`ref/unbacked-number`**: a number that is not in the bound facts' claims, with the same candidates.

A matching number is not a matching claim (「処理速度が 3.2 倍」 and 「売上が 3.2 倍」). Bind a candidate only when its claim's subject and conditions are what the page says; otherwise add a new fact. Claims without numbers (availability, names) cannot be found by lint; check them with `kumu refs-dump`.

## Search local materials

```sh
kumu search "Unity Catalog 価格" --root-dir Customers
kumu search "Unity Catalog 価格" --kind refs Customers Research
kumu index --root-dir Customers
kumu dict download
```

`kumu search` returns JSON for matching Slides, Canvas, Docs and ledger entries. `--kind refs` returns Markdown grouped by source document, with the newest record first and every ledger path and ID. It also accepts several folders or ledger files. A ledger can be reused through `refs` or merged with another ledger.

Search and the Live picker sync the local index on demand. `kumu index` runs an incremental update for scripts and hooks. The optional dictionary enables Japanese base-form matches. [Search, storage and matching rules](references/format.md#search).
