# Installing kumu

Read this only when `kumu --version` fails.

Install it once with whichever tool the environment has. Each one puts the same `kumu` command on PATH. The skill writes every command as `kumu`.

| Tool | Install | Notes |
|---|---|---|
| uv | `uv tool install kumu` | The PyPI wheel holds the standalone binary, so it needs neither Node nor Bun. macOS arm64 and Linux x64/arm64 (glibc) |
| pip | `pipx install kumu`, or `pip install kumu` inside a venv | The same wheel as uv |
| npm | `npm install -g @mats16/kumu` | Node 24 or later. The npm package is `@mats16/kumu`; the command is `kumu` |
| Bun | `bun add -g @mats16/kumu` | Works with Bun alone |
| None of these | [Standalone installer](#standalone-installer) | The standalone binary from GitHub Releases, checked against `SHA256SUMS`, in `~/.local/bin/kumu` (`KUMU_INSTALL_DIR` changes the folder). No runtime needed. macOS arm64 and Linux x64/arm64 (glibc); other hosts stop with a message |

- If `kumu` is still not found, the tool's bin folder is not on PATH: run `uv tool update-shell`, or add `~/.local/bin` (pipx, the installer), `$(npm prefix -g)/bin` (npm) or `~/.bun/bin` (Bun) to PATH, then check `kumu --version` again.
- Pick the asset for the host. If no wheel or binary supports it, say so rather than using another platform's file.
- To keep a document looking the same when it is built again later, pin the version (`uv tool install kumu==<version>`, `pipx install kumu==<version>`, `npm install -g @mats16/kumu@<version>`, `bun add -g @mats16/kumu@<version>`, `KUMU_VERSION=<version>` before `sh` for the installer) and record `kumu --version` with the document. `kumu update` upgrades to the latest stable version the same way kumu was installed: it replaces the standalone binary after checking `SHA256SUMS`, or runs `uv tool upgrade kumu`, `pipx upgrade kumu`, the venv's `pip install --upgrade kumu`, `npm install -g @mats16/kumu@latest` or `bun add -g @mats16/kumu@latest`, and prints `{via, …}` as JSON. For uv and pipx it checks that the currently configured tool home owns the running executable; a different or unreadable home stops with the setting to restore. A wheel installed with pip outside a venv (`pip install --user kumu`, or a prefix install) is recognized when a `kumu-*.dist-info/RECORD` under the executable prefix's `lib` or `lib64` Python directories names the running file; `kumu update` does not replace it and exits 2. The diagnostic names the owning `RECORD` and gives no upgrade command because neither the original interpreter nor its mutation scope can be established from that record alone. Before updating, identify the owning Python and verify that pip's install and uninstall targets are confined to that distribution. Restoring `--prefix` or other destination settings alone does not establish this: pip may uninstall another visible copy while leaving stale metadata in the target prefix. A standalone binary in the same folder (`~/.local/bin` is both the installer's default and pip's `--user` folder on Linux) is still replaced. Under `npx`, `bunx`, `uvx` or a project's `node_modules` it changes nothing and exits 2 with the command to run instead.
- Only when nothing may be installed (a locked-down sandbox), run it without installing (`uvx kumu`, `npx -y -p @mats16/kumu kumu`, `bunx --bun -p @mats16/kumu kumu`) and read `kumu` in this skill as that command.

## Standalone installer

The command downloads to a private temporary file, runs it only after curl succeeds, and removes it when finished.

```sh
(
  kumu_installer=$(mktemp) || exit
  trap 'rm -f "$kumu_installer"' EXIT
  curl -fsSL -o "$kumu_installer" https://github.com/mats16/kumu/releases/latest/download/install.sh &&
    sh "$kumu_installer"
)
```

## Installing skills into coding agents

`kumu skills` copies the bundled `kumu-slides`, `kumu-slides-composers`, and `kumu-docs` skills matching the installed CLI version into agent skill folders, with a `.kumu-skill.json` version stamp so later runs and `kumu doctor` can detect drift.

- `kumu skills`: auto-detects installed agents in the user scope (`claude`, `codex`, `cursor`, `copilot`, `gemini`, `agents`) and installs or updates the skills there. Deduplicates symlinked directories, updates only stamped copies whose contents still match their recorded install hash. Unmanaged folders, local edits, added files and symlinked skill folders are preserved: move them aside first or use a different `--out`. Codex user skills go to `~/.agents/skills`, shared with `agents`.
- `kumu skills --agent claude,codex`: targets specific agents (or `all`).
- `kumu skills --scope project`: installs into the current project (`.claude/skills`, `.agents/skills`, `.cursor/skills`, `.github/skills`, `.gemini/skills`).
- `kumu skills --out <folder>`: writes the skills directly under `<folder>` (cannot be combined with `--agent` or `--scope`).
- `kumu skills --dry-run`: prints the planned target directories and statuses (`installed` / `updated` / `unchanged`) as JSON without writing files.

## Installing skills as a plugin

The same skills install as a plugin, without `kumu skills`. Install the CLI separately as above. The Claude Code plugin also includes a [non-blocking hook](../../kumu-slides/references/lint.md#lint-in-a-file-hook) for JSON edits. The hook needs `node` and a `kumu` CLI with `lint --hook` on PATH. Copying skills with `kumu skills` does not install the hook.

| Agent | Install | Skills follow |
|---|---|---|
| Claude Code | `claude plugin marketplace add mats16/kumu && claude plugin install kumu@kumu` | the default branch of the repository |
| Codex | `codex plugin marketplace add mats16/kumu && codex plugin add kumu@kumu` | the default branch of the repository |
| pi | `pi install npm:@mats16/kumu` | the npm version. Its `kumu` command stays inside pi's package folder and is not on PATH |

The pi skills require the next npm release after 0.5.1; 0.5.1 does not include them. If you already installed that package in pi, run `pi update npm:@mats16/kumu` after the release.

- Plugin skills carry no `.kumu-skill.json` stamp, and `kumu doctor` checks only skill folders, so it may report the skills as missing for an agent that has the plugin. Running `kumu skills` for that agent then loads each skill twice.
- The plugin's skills and the installed CLI can be different versions. `kumu schema --brief` prints the keys of the installed CLI.

## User settings

`kumu configure` prompts for the author's name, role and company, the copyright notice and the Live interface language. Press Enter to keep the saved value or leave an unset field empty. Type `-` to clear a field. Ctrl+C or incomplete input cancels the setup without saving. The command prints the configuration path after saving. It preserves unrelated settings and does not copy environment overrides into the file.

The CLI reads `$KUMU_HOME/config.json` (default `~/.kumu/config.json`). A missing file has no effect. Flags override nonempty environment variables, which override this file, which overrides defaults. `docs.theme_file` is replaced as a whole. Resource search directories follow the additive order below. Files persist across shells; environment variables affect their process and child processes; flags affect one invocation. The library does not read this file. No project configuration is searched.

```json
{
  "copyright": "© 2026 Example, Inc. All rights reserved.",
  "author": {
    "name": "Aki Tanaka",
    "role": "Solutions Architect",
    "company": "Example, Inc."
  },
  "composer": "sharp",
  "display_language": "en",
  "agent": {
    "reply_language": "ja",
    "model": "sonnet",
    "reasoning_effort": "medium"
  },
  "docs": {
    "theme_file": ["./themes/document.json"],
    "default_theme": "example",
    "logo": "https://example.com/logo.png",
    "lang": "ja"
  }
}
```

Slide covers use `author.name`, `author.role` and `author.company` by default. A cover's `speaker` object replaces all three fields for that slide. For example, `"speaker": {"name": "Aki"}` shows only Aki, and `"speaker": {}` hides the whole byline. The copyright notice stays unchanged. The former top-level `company` key in config.json must move to `author.company`.

| Setting | Flag | Environment variable | Scope |
| --- | --- | --- | --- |
| `author.name` | `--author-name` | `KUMU_AUTHOR_NAME` | Slide covers |
| `author.role` | `--author-role` | `KUMU_AUTHOR_ROLE` | Slide covers |
| `author.company` | `--company` | `KUMU_COMPANY` | Slide covers and the default notice for Slides and Docs |

The settings gear in every Live screen edits `display_language`, `author` and `copyright`. With an empty copyright, slides and documents derive `© 2026 {company} All rights reserved.` from the company name. The field previews the result as a placeholder. Saving leaves the generated notice out of the file so it follows company changes. With neither setting, the example is only a hint and the footer stays empty. Changes to author or copyright refresh previews on the same server. Explicit copyright text takes precedence.

Changes to language and model preferences are saved to this file and shared by browsers and ports using the same `KUMU_HOME`. Changes take effect in the current tab and on the next page load elsewhere.

- `display_language` accepts `"en"` or `"ja"`. Without it, the browser's preferred language selects Japanese for `ja` and English otherwise. This setting affects the Live interface only. CLI messages and lint diagnostics are always in English. Source text, user feedback and `docs.lang` are preserved.
- `agent.reply_language` sets Claude’s reply language in Live to English (`"en"`) or Japanese (`"ja"`). Live reads this key on each chat request. If omitted, Live leaves the reply language unset. Claude Code honors its user and local `language` settings. If neither sets a language, Claude chooses. Live never uses the interface language to set the reply language. The source language stays unchanged unless you ask for a translation.
- `agent.model` is a model ID from the local Claude Agent SDK. The example assumes the SDK offers `sonnet`. Choosing the SDK default removes the override.
- `agent.reasoning_effort` accepts `low`, `medium`, `high`, `xhigh` or `max` where supported by the chosen model. Automatic effort removes this key. Chat checks availability against the local SDK. Model settings have no effect on `--feedback`.

All keys are optional. The `author`, `agent` and `docs` sections are objects. The `docs.theme_file` field takes a nonempty array of nonempty strings. Other fields take nonempty strings. `null`, empty strings and empty arrays are errors: remove unused keys. Relative file paths resolve from the directory containing config.json; absolute paths, built-in composer names and HTTP(S) logo URLs are preserved. Flag and environment paths keep their existing rules (`--assets` for slides resolves from deck.json, `--theme-dir` from cwd).

`author.company` and `copyright` are shared. `composer` applies to slides and `docs.*` applies to documents. A slide theme's `copyright` and `company` override all CLI settings. `kumu lint --external` checks all pages, including nested decks, as external-facing; omitting the flag uses internal-facing checks. This is a per-invocation lint option, not a saved build default: config.json and deck.json do not accept `external`, and there is no environment setting; per-source `sources.<id>.public` records whether a source is public (a different word, so the two are not confused).

Unknown keys and malformed JSON stop commands that read settings. Each command validates the values it accepts, including values overridden by flags or environment variables. Unused values do not stop a command; `pages`, `thumbnails`, `inspect`, `skills`, `update`, help and version do not read the file. `doctor` validates every recognized config value, diagnoses errors and continues its independent checks, exiting 1 on errors; other commands exit 2 on configuration errors. Syntax errors show line and column; invalid values show the file and JSON Pointer.

## Diagnosing the environment

`kumu doctor` checks the local setup offline and prints JSON (`--brief` prints one aligned line per check). Exit code is `0` when there are no errors (`warn` alone still exits `0`), `1` when any check reports `error`, and `2` on invalid arguments.

- Checks: `config` (file errors and the `flag` / `env` / `config` / `default` source of all build settings; JSON includes values and sources; resource sources are arrays aligned with their path values, and `--brief` joins them with `+`), `runtime` (version, install path, Node >= 24 when on Node), `skills` (installed skills and version match across detected user/project agents), `fonts` (font cache and corrupt TTF check), `google` (token env or ADC JSON structure and quota project; never prints secrets), `composer` (`--composer` / `KUMU_COMPOSER` file existence and `@mats16/kumu` version alignment; custom modules are not evaluated by default), `themes` (`--theme-dir` / `KUMU_THEME_DIR` / `KUMU_DOCS_THEME_FILE`), `mermaid` (`npx`), `poppler` (`pdftoppm` / `pdffonts`), and `browser` (auto-detected Chrome/Chromium availability for the optional `compare --browser` diagnostic).
- Pass `--online` to also check the latest GitHub Release and verify Google ADC token refresh.

- `--execute-composer` opts into loading the configured custom composer and validating its exports. This executes module code, including top-level side effects. `--online` alone does not enable composer execution.

- The `skills` diagnostic reports protected skill names in each target. Its remedy lists the affected absolute paths to move aside and preserve (move a symlink itself, not its target) before running the scope-specific install command. Unmodified managed copies only need the install command.

The default slide theme search directory is `$KUMU_HOME/theme`, and the default shared asset search directory for Slides and Docs is `$KUMU_HOME/assets` (default root `~/.kumu`). They may be absent until you add files. Search order is all flag directories in supplied order, all environment directories in supplied order, then the fixed directory. The first matching file wins; flags add directories without hiding environment or fixed directories. `--theme-dir` / `KUMU_THEME_DIR` add theme directories; `--assets` / `KUMU_ASSETS` add asset directories. Separate environment directories with `:` on macOS/Linux or `;` on Windows. `theme_dir` and `assets` are not accepted in config.json. Theme files are `<name>.json`; the built-in themes remain available. Assets are reusable input files such as logos and diagrams. Slides resolve `asset:logo.png` from the asset search list; Docs first try the path beside the Markdown or manifest, then the asset search list. Local input folders in examples are named `assets`; rendered gallery pictures are `previews`, while downloaded Google page images remain output images. These user files live outside `cache/` and are not removed when clearing caches. Library callers pass explicit search directories and do not read these CLI defaults.

`browser` is not accepted in config.json and has no environment setting. `compare --browser <Chrome executable>` adds Chrome-versus-resvg pixel differences (`pixels.browser`) and Chrome-versus-engine text-width drift (`drift`, pt); the main Google-versus-resvg metric (`pixels.gslides`) still runs. Pixel disagreement alone does not identify which renderer needs correction. Omitting the flag skips those browser diagnostics. `doctor` only auto-detects Chrome/Chromium availability and does not accept this option.
