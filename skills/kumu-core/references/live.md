# Shared local Live and MCP

`kumu mcp` speaks MCP over stdio. A client configuration looks like this.

```json
{
  "mcpServers": {
    "kumu": { "command": "kumu", "args": ["mcp"] }
  }
}
```

`kumu mcp` serves local workflow, recipe and feedback tools in its own process. Startup, discovery and these tools neither start nor connect to Live, so an older Live version cannot block them. `live_list` returns an empty list until this connection opens a preview.

## Read skills through MCP

The server distributes bundled skills, including `kumu-core` and `kumu-slides`, as well as installed workflow skills. No local skill installation is required. Use `resources/list` for descriptions and `resources/read` for `skill://kumu/<name>/SKILL.md`. Clients supporting the MCP Skills extension can use `skills/list` and `skills/get` for frontmatter and file digests, then read the files through `resources/read`.

Resolve relative links against the resource URI. From `skill://kumu/kumu-slides/SKILL.md`, `references/visual-review.md` resolves to `skill://kumu/kumu-slides/references/visual-review.md`, and `../kumu-core/SKILL.md` resolves to `skill://kumu/kumu-core/SKILL.md`. Read these URIs through MCP rather than searching the filesystem. Text files retain their original content; images are returned as base64 blobs with their MIME type. To use an example locally, save its files and required assets in your working directory; the URI itself is not a local CLI input path.

Bundled skill names are reserved in MCP discovery. A workflow with the same name remains callable through workflow tools but needs a different filename to appear as a skill.

Explicit `kumu live` or MCP `live_open` starts or reuses the shared loopback server. Connections using the same `KUMU_HOME` (default `~/.kumu`) share that process and port. Each connection keeps its own working directory and build settings. The server inherits executable search paths and credentials from the first preview launch. Use separate homes for different accounts or trust boundaries. Close Live clients before using previews with a different version. A version mismatch fails the preview request; local MCP tools remain available. The server exits after 60 seconds without clients. A browser tab or an MCP connection that has never requested a preview does not keep it alive.

## Claude Code Channels

For chat with the current interactive Claude Code session, configure the local stdio server in a trusted project’s `.mcp.json`. Use an absolute path to the updated `kumu` executable if it is not on PATH.

```json
{
  "mcpServers": {
    "kumu": { "command": "kumu", "args": ["mcp", "--claude-channel"] }
  }
}
```

Start `claude --dangerously-load-development-channels server:kumu` interactively. Review the server and channel prompts before accepting. This development flag opts a custom server into Claude Code’s research preview. It does not work with `claude -p`. Team and Enterprise organizations must enable Channels. See the [Claude Code Channels reference](https://code.claude.com/docs/en/channels-reference).

Call `live_open` with the file in that session and use the exact returned URL. The chat heading shows **Claude Code · Channels**. An ordinary CLI preview or picker tab does not forward chat to this connection. Keep the preview URL private. Anyone with access can read the whole connected conversation, including other files discussed in that session, and send instructions. Reopening the file on another connection creates a separate preview. Closing the connection invalidates its links.

For Slides, Canvas and Docs, Send pushes one `notifications/claude/channel` event with the Live session ID and request ID in `meta`. The JSON content contains the absolute file path, prompt, selection or build error, and local attachment paths. Inspect current files before editing. Attached images last until the preview closes. The connected session controls model choice, replies and permissions. Sending never polls, retries automatically or falls back to a second SDK conversation. A send confirms the transport write only. Check the terminal for receipt before resending. If nothing arrives, check the startup channel notice, organization policy and `/mcp`.

### Conversation history

The open chat panel reads Claude Code’s saved conversation every two seconds while visible. The heading shows the Claude Code session ID. User messages and assistant text are visible, with tool names in collapsed sections. Tool inputs, tool results and thinking blocks are omitted. Replies appear after Claude Code writes them. Live neither resumes the conversation nor saves a copy.

No hook is required. Live checks the Claude Code session ID against the exact `live_open` tool call and its returned Live ID. If the environment omits the conversation ID, only a unique match in the working directory is accepted. With missing or ambiguous history, use the terminal. Sending remains bound to the original MCP connection.

## Tools

These descriptions cover ordinary MCP connections. In Channels mode, `live_open` opens private chat previews for all three formats and the server omits `live_wait` and `live_ack`.

- `live_open` takes `{"file":"/work/deck.json"}` and returns `{sessionId,url,reused}`. Give the user the complete URL. Relative paths resolve from the stdio client's working directory. Slides and Canvas use external feedback. Docs has a preview without chat. A matching file and settings share one preview, including selections and feedback.
- `live_list` returns this connection's open files, IDs and URLs. `live_close` takes `{sessionId}` and releases this connection's preview. A disconnect releases all its previews. Closing the last reference drops the in-memory queue, so finish pending feedback first.
- `live_wait` takes `{sessionId}` and waits up to 50 seconds for a Slides or Canvas instruction. A timeout permits another wait. The feedback includes the user's prompt, imagePath, feedbackPath and baseHash. Check the source against baseHash before editing. `live_ack` takes `{sessionId,id}` after handling an instruction. Until acknowledged, the instruction can be delivered again. Use one receiver per shared preview.
- `live_propose` takes `{sessionId,target,variants?}` for Slides. A target such as `p01.json#/body/0` identifies the element. Omitting variants generates alternatives. See [slide feedback](../../kumu-slides/references/live.md) for the variant format.

The local MCP server manages [saved workflows](../../kumu-flow-builder/references/runs.md). Open Workflows from the picker or a preview to see progress and history, answer questions, allow retries or cancel an inactive run. Choose a run from the left list (a horizontal list on narrow screens). Expand **Run details** above the graph for the folder, description, run ID and revision. The side panel shows the latest events first. Expand a history row to read its report or note. Select a graph node to see its details, then close the details with × to return to history. The graph shows each step’s latest attempt and its delegated work on dotted branches. Select an assignment for its own details, timing and result. Times are elapsed while active and fixed after completion (mm:ss or h:mm:ss). Assignment timing starts at registration and ends at the result or interruption, so it includes waiting. Parallel times overlap. Select a step for elapsed time, last update and working notes. Use **Return step to ready** only after confirming all agents on that step have stopped. It invalidates the attempt and pending assignments but cannot stop edits.

## Direct connections

`kumu live <file> --no-open --feedback` shares a matching Slides or Canvas preview with MCP. The default chat mode has its own preview. The folder picker uses root-relative file paths after the format, e.g. `/slides/team/deck.json#p3`, `/canvas/map.json` or `/docs/report/doc.md`. Open links in separate tabs to work on multiple files. Reopening the same file shares its preview. Each opened file stays watched until the picker session ends. For API requests, prepend `/api` to the preview pathname, including any session prefix and file path. Omit the page fragment. The first launcher can request a port with `--port`. Later requests must match it or omit the flag. The URL may include a prefix such as `/s/<id>`. For example, a preview at `/s/<id>/slides` uses `/api/s/<id>/slides/proposals`. Pass the full preview URL unchanged to `kumu live-poll`.

Streamable HTTP clients can connect while Live runs. Read the current `url` and `token` from `$KUMU_HOME/state/live.json` and send `Authorization: Bearer <token>`. Keep the token private. It grants local tool access. Use absolute file paths over HTTP. HTTP sessions expire after five minutes without a request. The endpoint and token change on restart.
