# The ledger format (refs/v1)

`kumu schema refs` prints the JSON Schema. Add `"$schema": "./refs-v1.schema.json"` after saving it for completion in an editor; kumu ignores `$schema`.

## Contents

- File
- Sources
- Facts
- How a material reads the ledger
- Audience: `--external` and `public`
- refs-dump
- refs-merge

## File

| Key | Required | Value |
|---|---|---|
| `apiVersion` | yes | `"refs/v1"` |
| `kind` | yes | `"refs"` |
| `sources` | yes | Source ID → source (may be empty) |
| `facts` | no | Fact ID → fact |

IDs start with an ASCII letter or digit and contain only ASCII letters, digits, `_` and `-`. Unknown keys stop with the nearest name. Old names stop with the new one: `references` → `sources`, `status` → `verifiedAt`, `references/v1` → `refs/v1`.

## Sources

| Key | Value |
|---|---|
| `title` | Required. A nonempty single line |
| `location` | Where to open the source to check it, one line: an HTTP(S) URL, an app link (`dahlia://meetings/…`), a file path (absolute, `~/`, `file://`, or relative to the ledger's folder), or who said it in which conversation. A value starting with `http:` or `https:` must be a valid URL. Never drawn on a page |
| `note` | What the source is for. Never drawn |
| `category` | `official`, `article`, `internal`, `meeting`, `chat`, `data` or `oral` |
| `public` | `true` when the source is public and anyone may see it (official docs, published articles). Omitted means not public. See [Audience](#audience---external-and-public) |
| `checkedAt` | The real `YYYY-MM-DD` date the source was read |
| `updatedAt` | The source's own last update, `YYYY-MM-DD` |

A source with `checkedAt` older than 14 days (from today), or older than its `updatedAt`, is stale for facts of category `availability` and `number` (`ref/stale-source`).

## Facts

| Key | Value |
|---|---|
| `claim` | Required. The whole claim: subject, comparison, conditions and the original's qualifiers |
| `category` | Required. `availability`, `computed`, `number`, `customer`, `name` or `hypothesis` |
| `basis.refs` | Required in `basis`. Nonempty array of source IDs (unknown IDs stop) |
| `basis.quotes` | Source ID → the passage of that source, copied as is. Keys must be in `basis.refs` |
| `basis.note` | How the sources were read: the section or table, the calculation |
| `verifiedAt` | `YYYY-MM-DD`, the date every basis source was opened and the claim confirmed (see [Verify facts](ledger.md#verify-facts-verifiedat)) |

- A fact never points at another fact. A computed fact lists the sources its inputs rely on and writes the calculation in `basis.note`: `{"claim": "約 8 倍（$10,565 ÷ $1,339）", "category": "computed", "basis": {"refs": ["S4"], "quotes": {"S4": "$10,565 … $1,339"}, "note": "2 つの値の比"}}`.
- A `hypothesis` has no `basis` and nothing to check against, so it is not linted for verification; the page has to read as a hypothesis.

Rules decided by a fact alone (in `kumu lint refs.json` and in every page or section that binds the fact):

| Rule | When |
|---|---|
| `ref/unverified-fact` | No `verifiedAt`, or `verifiedAt` older than the `checkedAt` of a basis source (the source was reread after the check). Not for `hypothesis` |
| `ref/weak-source` | An `availability`, `number` or `name` fact whose sources are all `article`, `meeting`, `chat` or `oral` |
| `ref/sourceless-fact` | No `basis`, and not a `hypothesis` |
| `ref/stale-source` | A basis source is stale (above) |

## How a material reads the ledger

Canvas can have a [separate research ledger](ledger.md#use-the-ledger-in-a-material). Only Slides and Docs read a ledger through `refs`.

- `deck.json` or `doc.json` names one ledger file: `"refs": "refs.json"`, relative to that file (in memory, relative to `fs.cwd()`). A folder is not accepted. The compiler reads only that file; it does not search for ledgers.
- Slides links facts through [`factIds` on `page` and `blank`](../../kumu-slides/references/authoring.md#sources-and-facts-refs-factids-citation). Nested decks do not inherit the outer deck's `refs` (name the same ledger in the inner deck.json). A Docs section lists its facts in `<!-- facts: F1 F2 -->` right under its heading (kumu-docs).
- Lint checks exactly the bound facts on each page or section, compares the page's numbers with their claims (`ref/unbacked-number`), and reports pages or sections with numbers and no binding (`ref/no-facts`). Numbers in the rendered source line and notes are not compared. Both messages list candidates: for each number, up to three facts whose claim contains it (ID, full claim, source titles), and how many more.
- `live` watches the ledger as an input.

## Audience: `--external` and `public`

`kumu lint --external` checks a material as external-facing (Slides and Docs); without it, lint is internal-facing. The audience is chosen per invocation; there is no setting in config.json, deck.json, doc.json or the environment. In external-facing material, a link anywhere on a page or in a section to the HTTP(S) `location` of a source that is not `public: true` is an error (`ref/nonpublic-source`). Google documents match by file ID; other links ignore `#…` and a trailing `/`. Text without a link is not matched. This checks declared metadata offline; it does not change file permissions or verify source contents.

## refs-dump

`kumu refs-dump <refs.json|deck.json|doc.json>` prints one Markdown dump for a checker:

- **Facts**: one line each with `claim`, `category`, `verifiedAt`, `basis` (source IDs), `basis.note`, the pages or sections that bind it, and `lint` (the rules above, with the stale or reread source IDs); then one line per quote, `Quote from S1: "…"`.
- **Sources**: one line each with `location` (an autolink when it has a scheme), the other values written, `note`, the facts that list it and the pages or sections relying on them.
- **Pages** (deck.json): each page's JSON as written, without `apiVersion` and `kind`, notes included. A spotlight page shows its own JSON, then the base page that holds `factIds` and `citation`. `--pages 3,5` keeps those pages and the facts and sources they reach.
- **Sections** (doc.json): each section's text with the facts bound to it.
- Given only the ledger, the page column is left out.

It does not load fonts, render diagrams or call Google. For doc.json it also checks local image files while reading the Markdown, including [shared images](shared-images.md#reference-the-same-file). It judges nothing and exits 0 for valid input; `kumu lint` gives the checks and their exit code. Nested decks' ledgers are listed together; the same ID defined differently in two of them stops the command.

## refs-merge

`kumu refs-merge <ledger>… --out <file> [--facts F1,F2] [--rename-conflicts]`:

- `--facts` accepts one comma-separated list of fact IDs. Pass one input to extract from it, or two to keep the first in full and select from the second. All inputs are validated before filtering. Unknown IDs stop the merge. Only sources in the selected facts’ `basis.refs` are imported from the filtered ledger.
- Inputs are read in order; the first occurrence of each ID keeps its place.
- Same ID, same content (after resolving `location`): one entry. Different: by default stop, naming the ID, both files, the differing keys and the facts in the later file that use a source ID. Nothing is written.
- `--rename-conflicts` reuses a matching suffixed entry unless another incoming entry matches that ID and keeps it. New assignments use suffixes `-2`, `-3`, … and skip original input IDs. The merge rewrites `basis.refs` and `basis.quotes` keys before comparing facts.
- **Expanding a selection can change a fact's ID even when its claim is unchanged.** Suppose the first import maps source `S` to `S-2`. If the expanded selection also includes a source named `S-2` with the same metadata, it keeps `S-2` so the two sources can carry distinct quotes. In this example, `S` now maps to `S-3`. A fact citing `S` can appear twice, once for each citation.
- Check `renamed` in the JSON result before linking facts. Each entry gives `{file, kind, from, to}` with `kind` equal to `sources` or `facts`. Free text and material files are unchanged.
- `location`: URLs and absolute, `~/` and `file://` paths are kept; a relative path that exists from the input ledger's folder is rewritten relative to the output's folder; anything else is kept as text, with a warning when it looks like a path and the folders differ.
- Warnings (stderr, and `warnings` in the JSON on stdout): the same document (the same URL or Google file ID, or the same local file) under different IDs, and relative paths kept as text.
- `--out` may be one of the inputs. With either option, use a new path or the real path of the first unfiltered input. A symbolic link as the output would replace the link itself and is rejected. The file is written once, atomically, after every check passes.
