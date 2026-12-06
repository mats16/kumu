# Installing kumu

Read this only when `kumu --version` fails.

Install it once with whichever tool the environment has. Each one puts the same `kumu` command on PATH. The skill writes every command as `kumu`.

| Tool | Install | Notes |
|---|---|---|
| uv | `uv tool install kumu` | The PyPI wheel holds the standalone binary, so it needs neither Node nor Bun. macOS arm64 and Linux x64/arm64 (glibc) |
| pip | `pipx install kumu`, or `pip install kumu` inside a venv | The same wheel as uv |
| npm | `npm install -g @mats16/kumu` | Node 24 or later. The npm package is `@mats16/kumu`; the command is `kumu` |
| Bun | `bun add -g @mats16/kumu` | Works with Bun alone |
| None of these | Download `kumu-darwin-arm64`, `kumu-linux-x64` or `kumu-linux-arm64` from [GitHub Releases](https://github.com/mats16/kumu/releases) with `curl -LO`, `chmod +x` it, and move it onto PATH as `kumu` (for example `~/.local/bin/kumu`) | No runtime needed |

- If `kumu` is still not found, the tool's bin folder is not on PATH: run `uv tool update-shell`, or add `~/.local/bin` (pipx), `$(npm prefix -g)/bin` (npm) or `~/.bun/bin` (Bun) to PATH, then check `kumu --version` again.
- Pick the asset for the host. If no wheel or binary supports it, say so rather than using another platform's file.
- To keep a document looking the same when it is built again later, pin the version (`uv tool install kumu==<version>`, `pipx install kumu==<version>`, `npm install -g @mats16/kumu@<version>`, `bun add -g @mats16/kumu@<version>`) and record `kumu --version` with the document. Upgrade with `uv tool upgrade kumu`, `pipx upgrade kumu`, or by installing `@mats16/kumu@latest` again.
- Only when nothing may be installed (a locked-down sandbox), run it without installing (`uvx kumu`, `npx -y -p @mats16/kumu kumu`, `bunx --bun -p @mats16/kumu kumu`) and read `kumu` in this skill as that command.
