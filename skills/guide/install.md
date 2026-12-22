# Install kumu and set up an agent

Choose one installer. Each provides the `kumu` command.

| Environment | Command |
|---|---|
| Node.js 24 or later | `npm install -g @mats16/kumu` |
| Bun | `bun add -g @mats16/kumu` |
| uv on macOS arm64 or Linux x64/arm64 with glibc | `uv tool install kumu` |

```sh
kumu --version
kumu doctor
```

If the shell cannot find kumu, check the installer's bin directory on PATH. For a one-off run with Node, use `npx -y -p @mats16/kumu kumu --version`. This guide tracks main. Check `kumu --help` and `kumu schema --brief` if your installed version differs.

## Set defaults

`kumu configure` saves the author, copyright and Live language. The default settings file is `~/.kumu/config.json`. Set `KUMU_HOME` to use a separate folder. Local previews can omit the copyright. Google publishing requires a notice, which can also come from the configured company.

## Give a coding agent the skills

```sh
kumu skills --agent codex --scope project --dry-run
kumu skills --agent codex --scope project
```

The first command lists planned changes. The second installs the bundled skills under the current project. Replace `codex` with `claude` for Claude Code. Skip installation if that agent already loads the same skills through a plugin.

Use `setup-kumu` to check your setup, `kumu-help` to find a skill or `kumu-mode` to start a deck. These are agent skills, not shell commands. For example, in Codex with copied skills, try “$kumu-mode Create a two-slide deck about order processing. Lint it, inspect both images and give me the HTML path. Keep it local.”

For agents that fetch documentation, use [llms.txt](https://mats16.github.io/kumu/llms.txt). See [installation options](../kumu-slides/references/install.md) for other agents, version pinning and the standalone installer.
