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
- To keep a document looking the same when it is built again later, pin the version (`uv tool install kumu==<version>`, `pipx install kumu==<version>`, `npm install -g @mats16/kumu@<version>`, `bun add -g @mats16/kumu@<version>`, `KUMU_VERSION=<version>` before `sh` for the installer) and record `kumu --version` with the document. `kumu update` upgrades to the latest stable version the same way kumu was installed: it replaces the standalone binary after checking `SHA256SUMS`, or runs `uv tool upgrade kumu`, `pipx upgrade kumu`, the venv's `pip install --upgrade kumu`, `npm install -g @mats16/kumu@latest` or `bun add -g @mats16/kumu@latest`, and prints `{via, …}` as JSON. For uv and pipx it checks that the currently configured tool home owns the running executable; a different or unreadable home stops with the setting to restore. Under `npx`, `bunx`, `uvx` or a project's `node_modules` it changes nothing and exits 2 with the command to run instead.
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
