# Designing for AI agents

AI agents (Claude Code and the like) use kumu's CLI, library and skills more than people do. An agent guesses intent from names, USAGE, error messages and skill descriptions, then runs commands and writes JSON and code. An ambiguity a person would resolve from context turns into a wrong deck. Check new names, options, errors and skill text against this page, both when adding them and when reviewing.

## Names

- **One meaning per word.** Before picking a name, look up what the word already means in this repository (code, schema `kind`s, file names, skill names, docs) and in what agents read alongside it (desk-tools skills, Claude Code plugins). Example: "design" meant the user's layer, the layer that places things inside a page, and the deck-design skill, so the user's layer became custom components ([plan-custom-components.md](plan-custom-components.md)).
- **Avoid words whose everyday meaning gets in the way.** "Design" means looks, so 「デザインを変えて」 would pick the layer that rewrites components.
- **Match what agents already assume.** As in React, a component is a kind and an element is one written in JSON (`kind: "element"`). A meaning that departs from the usual one is defined at the top of the docs and skills that use it.
- **Call the same thing by the same name everywhere.** Flags, environment variables, API keys, words in docs and skill names line up (`--components`, `KUMU_COMPONENTS`, `components`, custom components, kumu-slides-custom-components). When two things need telling apart, a qualifier does it (built-in components, custom components).
- **File and skill names alone must not be confusable.** Some agents open files from a list of names only. Example: no doc shares a name with the built-in component list (references/components.md).

## Options and input

- **Build settings work as both arguments and environment variables.** The variable is `KUMU_<option name>`, and the argument wins. Values whose shape differs between slides and docs are split off with `KUMU_DOCS_`.
- **An environment variable never stops a command that does not use it.** Example: a broken `KUMU_COMPONENTS` does not stop docs commands, because it is read only after the command is known to be a slides command.
- **Unknown input stops; it is never dropped silently.** An unknown option or JSON key stops with the nearest name (`nearKey`). Dropped silently, it leaves the agent building a different deck while believing it passed the value.
- **Two easily confused inputs are told apart where they come in.** Example: JSON passed to `--components` stops with an example command that passes the JSON to draw and the custom components separately.
- **The option list lives in one place, and a test compares it with USAGE** (`cli-args.test.ts`), so the two cannot drift.

## Errors and output

- **An error says how to fix it.** It names what went wrong, where (the place in the source JSON), and the fix (the key to write, the command to run), as an `OdError` in Japanese. A message that only stops is not enough.
- **Output is something the agent can check.** Results are JSON (`lint`, `plan`, `render --base64`), and pages can be rendered locally to look at. Mistakes detectable locally stop before Google is called.
- **What can be written comes from the installed version.** `kumu schema --brief` prints the keys of the installed version and the components of custom components. Skills do not copy key lists, which would go stale.

## Skills

- **Route by the scope of the change, not by the words of the request.** The description and the top of the skill carry a table from scope to destination (this page only / every deck from now on / the theme). When the scope cannot be read from the request, the agent asks before choosing.
- **Say what a skill is not for,** so that similar requests (「デザインを変えて」「使える部品を教えて」) do not open it by mistake. Both related skills carry the same table, so either one read first gives the same answer.
- **Where a choice needs judgment, describe its effects and costs instead of instructing.** Do not prescribe "use it in these situations", "never outside them" or "at most N times". Write what it does, what it gives up and when it stops working, and let the model decide; add situations as examples of uses that pay off. Instructions freeze the weaknesses of the model they were written for and stop its judgment in cases the list does not cover. With effects written down, judgment improves as models improve. Replace a number without a reason by its reason ("when the steps pile up, the base page holds too much", not "at most five steps"). Example: [When to use spotlight pages](../skills/kumu-slides/references/authoring.md#when-to-use-spotlight-pages).
- **Instruct only what the model cannot infer or must not break:** how kumu behaves (what a spotlight darkens, that a file cannot be listed twice), steps that stop the build or lose data if skipped, and policies the user has set. Keep binding user requirements explicit, with their rationale. For discretionary preferences, explain the cost ("use emphasis sparingly" becomes "each use weakens the rest").

## Checking

That a new name or description "makes agents confuse things less" is a hypothesis. Give the same request, before and after the change, to fresh sessions with the skills installed, and compare. Look beyond which skill was picked: whether what was written and the commands run were right, and whether the change stayed within the requested scope. Run each request several times; one run decides nothing.
