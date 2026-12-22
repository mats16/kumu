# Designing for AI agents

AI agents (Claude Code and the like) use kumu's CLI, library and skills more than people do. An agent guesses intent from names, USAGE, error messages and skill descriptions, then runs commands and writes JSON and code. An ambiguity a person would resolve from context turns into a wrong deck. Check new names, options, errors and skill text against this page, both when adding them and when reviewing.

## Names

- **One meaning per word.** Before picking a name, look up what the word already means in this repository (code, schema `kind`s, file names, skill names, docs) and in what agents read alongside it (desk-tools skills, Claude Code plugins). Example: "design" meant the user's layer, the layer that places things inside a page, and the deck-design skill; "custom components" sounded like a list of parts rather than a rule set for composing pages, so the layer became **composer** while keeping `Renderer` for the viewer.
- **Avoid words whose everyday meaning gets in the way.** "Design" means looks, so “change the design” would pick the layer that rewrites components.
- **Match what agents already assume.** As in React, a component is a kind and an element is one written in JSON (`kind: "element"`). A meaning that departs from the usual one is defined at the top of the docs and skills that use it.
- **Call the same thing by the same name everywhere.** Flags, environment variables, API keys, words in docs and skill names line up (`--composer`, `KUMU_COMPOSER`, `composer`, `defineComposer`, `kumu-slides-composers`). When two things need telling apart, a qualifier does it (built-in composer, custom composer; built-in components, added components).
- **File and skill names alone must not be confusable.** Some agents open files from a list of names only. Example: no doc shares a name with the built-in component list (references/components.md).

## Options and input

- **Build settings work as both arguments and environment variables.** The variable is `KUMU_<option name>`, and the argument wins. Invocation-only diagnostics (`--external` and `compare --browser`) are flags only, without environment variables or user settings. Values whose shape differs between slides and docs are split off with `KUMU_DOCS_`.
- **An environment variable never stops a command that does not use it.** Example: a broken `KUMU_COMPOSER` does not stop docs commands, because it is read only after the command is known to be a slides command.
- **Unknown input stops; it is never dropped silently.** An unknown command, option or JSON key stops with the nearest name (`nearKey`). An option the command does not accept also stops, naming the commands that accept it (`--lossless applies to thumbnails only, not render`). Dropped silently, it leaves the agent building a different deck while believing it passed the value.
- **Export destinations are explicit.** File-export commands have no default folder (`--out` is required). A fixed name in cwd can overwrite another deck's images or the user's files. Output-option errors stop before reading files or calling Google.
- **`--help`, `-h` and `help` print usage and exit 0.** The top-level help groups commands by task, identifies writes to Google and gives runnable examples. `kumu <command> --help` prints that command and only the build settings it accepts.
- **Two easily confused inputs are told apart where they come in.** Example: JSON passed to `--composer` stops immediately with a message explaining it is neither PHP's `composer.json` nor slide JSON, plus an example command that passes the JSON to draw and the composer separately.
- **The option list lives in one place, and a test compares it with command help** (`cli-args.test.ts`), so the two cannot drift.

## Errors and output

- **CLI messages stay in English.** The same command produces English instructions, labels and diagnostics for every locale and Live language. Preserve user text, paths, quoted evidence and feedback. Use rule IDs and structured fields for program logic.

- **An error says how to fix it.** It names what went wrong, where (the place in the source JSON), and the fix (the key to write, the command to run), as a `KumuError` in English. A message that only stops is not enough.
- **Output is something the agent can check.** Results are JSON (`lint`, `plan`, `render`), and pages can be rendered locally to look at. Material written for a model to read and judge, rather than checked by a program, may be Markdown (`kumu refs-dump`). Mistakes detectable locally stop before Google is called.
- **Images are files, and returned paths are absolute.** Agents cannot view base64 printed to stdout as images (Read and view_image open files). Large output may be redirected to a file and truncated. Base64 fits paths that return image content blocks, such as MCP or SDK tools (`render --base64`, or `renderImages` without `out`).
- **Exit codes separate diagnostics from execution failures.** 0 means success (including `--help`), 1 means validation found errors, and 2 means the command could not run (arguments, input files or environment). New checking commands follow these codes.
- **What can be written comes from the installed version.** `kumu schema --brief` prints the keys of the installed version and the components of the active composer. Skills do not copy key lists, which would go stale.

## Skills

- **Route by the scope of the change, not by the words of the request.** The description and the top of the skill carry a table from scope to destination (this page only / every deck from now on / the theme). When the scope cannot be read from the request, the agent asks before choosing.
- **Say what a skill is not for,** so that similar requests (“change the design” or “list available components”) do not open it by mistake. Both related skills carry the same table, so either one read first gives the same answer.
- **Where a choice needs judgment, describe its effects and costs instead of instructing.** Do not prescribe "use it in these situations", "never outside them" or "at most N times". Write what it does, what it gives up and when it stops working, and let the model decide; add situations as examples of uses that pay off. Instructions freeze the weaknesses of the model they were written for and stop its judgment in cases the list does not cover. With effects written down, judgment improves as models improve. Replace a number without a reason by its reason ("when the steps pile up, the base page holds too much", not "at most five steps"). Example: [When to use spotlight pages](../skills/kumu-slides/references/authoring.md#when-to-use-spotlight-pages).
- **Instruct only what the model cannot infer or must not break:** how kumu behaves (what a spotlight darkens, that a file cannot be listed twice), steps that stop the build or lose data if skipped, and policies the user has set. Keep binding user requirements explicit, with their rationale. For discretionary preferences, explain the cost ("use emphasis sparingly" becomes "each use weakens the rest").

## Checking

Use the [presentation behavior cases](../evals/slides.md) to compare routing, artifacts and scope limits for [kumu-mode](../skills/kumu-mode/SKILL.md) and its specialists. The bundled link test checks reachability, not model behavior.

That a new name or description "makes agents confuse things less" is a hypothesis. Give the same request, before and after the change, to fresh sessions with the skills installed, and compare. Look beyond which skill was picked: whether what was written and the commands run were right, and whether the change stayed within the requested scope. Run each request several times; one run decides nothing.
