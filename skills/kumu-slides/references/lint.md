# Check HTML slides

`kumu lint slides.html --brief` checks the compiled scene for layout, contrast and text issues. Omit `--brief` for structured output. Use `--pages 3,5` to filter findings after a full build. Exit 1 means errors were found and 2 means execution failed. Use `--external` for an external audience.

Review warnings against the [rendered pages](visual-review.md). A structural suggestion can refer to a component such as a cover that HTML cannot declare. Judge its visual intent. HTML checks facts linked with `data-facts` and does not support suppressions.

## Lint in a file hook

`kumu lint "$file" --hook` takes one path and always exits 0. It keeps findings on stdout and execution errors on stderr. The exit code no longer tells you whether lint ran or passed.

The hook checks HTML with a top-level `section[data-slide]`, including sections missing an ID. Other HTML is skipped. Live chat runs the hook on the owning deck when Claude edits the HTML source or its local CSS, including through symbolic links.

A filename pattern such as `*.json` also matches unrelated files. The hook silently skips valid JSON unless its top-level `apiVersion` is a string starting with `docs/`, `canvas/`, `refs/` or the retired `references/` prefix. This also skips a kumu source with a missing or non-string version. The hook skips standalone `docs/v1` files with `kind: "theme"`. Lint the source that uses the theme to check it in context. Malformed JSON and unsupported kumu versions still produce an error message. For Markdown, the hook checks documents marked with `apiVersion: docs/v1` in YAML front matter. Plain Markdown is skipped.

The Claude Code plugin includes a [PostToolUse hook](https://code.claude.com/docs/en/hooks#add-context-for-claude). After Write, Edit or MultiEdit changes an `.html`, `.json` or `.md` file, the hook runs `kumu lint "$file" --hook --brief` and returns findings and execution errors to Claude as `additionalContext`. Clean and unrelated files stay quiet. Edits made through shell commands or other programs do not trigger it. The hook uses `node` and `kumu` on PATH. It skips the check if the CLI is missing or predates `--hook`. It installs nothing.

Live checks the owning HTML file after changes to its source or linked stylesheet.
