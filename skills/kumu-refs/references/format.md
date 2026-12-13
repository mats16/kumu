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
- Search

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
| `verifiedAt` | `YYYY-MM-DD`, the date every basis source was opened and the claim confirmed (definition in the SKILL.md) |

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

- `deck.json` or `doc.json` names one ledger file: `"refs": "refs.json"`, relative to that file (in memory, relative to `fs.cwd()`). A folder is not accepted. The compiler reads only that file; it does not search for ledgers.
- Slides: a page lists its facts in `factIds`; nested decks do not inherit the outer deck's `refs` (name the same ledger in the inner deck.json). Docs: a section lists its facts in `<!-- facts: F1 F2 -->` right under its heading (kumu-docs).
- Lint checks exactly the bound facts on each page or section, compares the page's numbers with their claims (`ref/unbacked-number`), and reports pages or sections with numbers and no binding (`ref/no-facts`). Numbers in the rendered source line and notes are not compared. Both messages list candidates: for each number, up to three facts whose claim contains it (ID, full claim, source titles), and how many more.
- `live` watches the ledger as an input.

## Audience: `--external` and `public`

`kumu lint --external` checks a material as external-facing (Slides and Docs); without it, lint is internal-facing. The audience is chosen per invocation; there is no setting in config.json, deck.json, doc.json or the environment. In external-facing material, a link anywhere on a page or in a section to the HTTP(S) `location` of a source that is not `public: true` is an error (`ref/nonpublic-source`). Google documents match by file ID; other links ignore `#…` and a trailing `/`. Text without a link is not matched. This checks declared metadata offline; it does not change file permissions or verify source contents.

## refs-dump

`kumu refs-dump <refs.json|deck.json|doc.json>` prints one Markdown dump for a checker:

- **Facts**: one line each with `claim`, `category`, `verifiedAt`, `basis` (source IDs), `basis.note`, the pages or sections that bind it, and `lint` (the rules above, with the stale or reread source IDs); then one line per quote, `S1 の原文: "…"`.
- **Sources**: one line each with `location` (an autolink when it has a scheme), the other values written, `note`, the facts that list it and the pages or sections relying on them.
- **Pages** (deck.json): each page's JSON as written, without `apiVersion` and `kind`, notes included. A spotlight page shows its own JSON, then the base page that holds `factIds` and `citation`. `--pages 3,5` keeps those pages and the facts and sources they reach.
- **Sections** (doc.json): each section's text with the facts bound to it.
- Given only the ledger, the page column is left out.

It does not load fonts, render diagrams or call Google. For doc.json it also checks local image files while reading the Markdown; images outside the source folder need `--assets`. It judges nothing and exits 0 for valid input; `kumu lint` gives the checks and their exit code. Nested decks' ledgers are listed together; the same ID defined differently in two of them stops the command.

## refs-merge

`kumu refs-merge <ledger>… --out <file>`:

- Inputs are read in order; the first occurrence of each ID keeps its place.
- Same ID, same content (after resolving `location`): one entry. Different: stop, naming the ID, both files, the differing keys and the facts in the later file that use a source ID. Nothing is written.
- `location`: URLs and absolute, `~/` and `file://` paths are kept; a relative path that exists from the input ledger's folder is rewritten relative to the output's folder; anything else is kept as text, with a warning when it looks like a path and the folders differ.
- Warnings (stderr, and `warnings` in the JSON on stdout): the same document (the same URL or Google file ID, or the same local file) under different IDs, and relative paths kept as text.
- `--out` may be one of the inputs. The file is written once, atomically, after every check passes.

## Search

For a query that starts with a dash, put the options first and use `--` before the query, as in `kumu search --kind slides -- --help`. Everything after `--` is positional.

`kumu search "<words>" [--kind slides|canvas|docs|refs] [--root-dir <folder>]` searches recursively. The root for search, index and the Live picker comes from `--root-dir`, then `KUMU_ROOT_DIR`, then the working directory. Only the Live picker creates a missing folder explicitly passed with `--root-dir`. An explicit file passed to Live keeps its own path. Hidden names, `node_modules` and symbolic links inside the tree are skipped.

The default JSON contains `matches` with absolute source paths, snippets, JSON pointers or Markdown lines, and `uses` listing the materials and slide numbers within the root. Slide numbers count earlier pages even when a deck references a page or nested deck outside the root. Only files under the root appear in matches and uses. Standalone pages can have no uses. `sources` groups records by document and `facts` includes uses linked by fact ID. A format filter limits the output to that format. Check `errors` for skipped inputs. A search with no matches exits 0.

- All whitespace-separated words must match within one JSON source, Markdown section or ledger entry. Each word must match within a single field. For example, `東京 本社` can match two separate cells, while `東京本社` cannot. Substring matching normalizes case and character width. Words containing punctuation or symbols, including URLs, use only substring matching. The index reads source text in JSON and referenced Markdown, including titles, labels, tables, fenced code and code elements with inline `code` or `json`. It skips code loaded from `src`, speaker and author notes, unreferenced Markdown, layout settings and content generated by a composer. It never executes a composer.
- `kumu dict download` fetches the versioned Lindera IPADIC archive from GitHub, verifies SHA-256 and saves it under `$KUMU_HOME/dictionaries/`. Search works offline without a dictionary. With it, Japanese base forms also match, so 見直す finds 見直した. The next sync updates that root automatically. No other command downloads the dictionary.
- `kumu index [--root-dir <folder>]` updates changed sources and forgets deleted ones. CLI and Live searches also sync the index. Browsing a folder in Live reads local files directly. A hook can read the JSON counts, paths, timestamp and errors. Index exits 1 for skipped inputs and 2 for execution failures. `--status` reads the stored counts without scanning. `--rebuild` refreshes all entries under the root. `--remove` deletes only those entries. It leaves source files untouched. A subsequent search adds them again.
- All roots share `$KUMU_HOME/search-index.sqlite` (default `~/.kumu/search-index.sqlite`). It stores local text and ledger data outside `cache/`. Overlapping roots share the same rows. Clearing a child root removes those rows from its parent until the next sync. After indexing a parent document, a search or rebuild in a child folder still tracks its Markdown files. Sync the parent to pick up changes to its body list. Keep the index private.

### Ledger results

`kumu search "<words>" --kind refs` prints Markdown. In place of `--root-dir`, one or more folder or ledger arguments select the union of those paths. Explicit aliases of a ledger count once.

- **Matching**: an entry matches when it contains every space-separated word, ignoring case and full-width/half-width differences. Sources match on ID, `title`, `location`, `note` and `category`; facts on ID, `claim`, `category`, `basis.note` and `basis.quotes`.
- **Sources**: one line per document. The same `scheme://…` URL merges (Google Docs, Slides and Drive by file ID; other URLs ignore `#…` and a trailing `/`), and so does the same local file (absolute, `~/`, `file://`, or a relative path that exists from the ledger's folder; links resolved). Other locations merge only within one ledger. When one entry matches, the document's whole line is shown, with the values of the newest `checkedAt` and `in` listing every ledger and ID, newest first.
- **Facts**: one line each with `claim`, `category`, `verifiedAt`, `basis` (IDs and titles), `basis.note` and `in`, then its quotes; ordered by the newest `checkedAt` of their sources. The same claim in two ledgers shows twice.
- **Unreadable ledgers** (broken JSON, an old `references/v1` file) are skipped and listed at the end; `kumu lint <file>` shows where to fix them.
- It exits 0 when nothing matches. A second word, a URL or a file ID narrows a long list.
