# Shared local Live and MCP

`kumu mcp` speaks MCP over stdio. A client configuration looks like this.

```json
{
  "mcpServers": {
    "kumu": { "command": "kumu", "args": ["mcp"] }
  }
}
```

The first `kumu mcp` or `kumu live` starts a loopback server. Other connections using the same `KUMU_HOME` (default `~/.kumu`) share that process and port. Each connection keeps its own working directory and build settings. The server inherits executable search paths and credentials from the first launch. Use separate homes for different accounts or trust boundaries. Close all clients before switching versions. The server exits after 60 seconds without clients. A browser tab alone does not keep it alive.

## Tools

- `live_open` takes `{"file":"/work/deck.json"}` and returns `{sessionId,url,reused}`. Give the user the complete URL. Relative paths resolve from the stdio client's working directory. Slides and Canvas use external feedback. Docs has a preview without chat. A matching file and settings share one preview, including selections and feedback.
- `live_list` returns this connection's open files, IDs and URLs. `live_close` takes `{sessionId}` and releases this connection's preview. A disconnect releases all its previews. Closing the last reference drops the in-memory queue, so finish pending feedback first.
- `live_wait` takes `{sessionId}` and waits up to 50 seconds for a Slides or Canvas instruction. A timeout permits another wait. The feedback includes the user's prompt, imagePath, feedbackPath and baseHash. Check the source against baseHash before editing. `live_ack` takes `{sessionId,id}` after handling an instruction. Until acknowledged, the instruction can be delivered again. Use one receiver per shared preview.
- `live_propose` takes `{sessionId,target,variants?}` for Slides. A target such as `p01.json#/body/0` identifies the element. Omitting variants generates alternatives. See [slide feedback](../../kumu-slides/references/live.md) for the variant format.

The `workflow_start`, `workflow_list`, `workflow_status`, `workflow_claim`, `workflow_complete` and `workflow_decide` MCP tools manage [saved workflows](../../kumu-flow-builder/references/runs.md). Open Workflows from the picker or a preview to see progress and history, approve or reject a gate, or allow a retry.

## Direct connections

`kumu live <file> --no-open --feedback` shares a matching Slides or Canvas preview with MCP. The default chat mode has its own preview. Each folder picker keeps one active preview per format. The first launcher can request a port with `--port`. Later requests must match it or omit the flag. The URL may include a prefix such as `/s/<id>`. For example, a preview at `/s/<id>/slides` uses `/api/s/<id>/slides/proposals`. Pass the full preview URL unchanged to `kumu live-poll`.

Streamable HTTP clients can connect while Live runs. Read the current `url` and `token` from `$KUMU_HOME/state/live.json` and send `Authorization: Bearer <token>`. Keep the token private. It grants local tool access. Use absolute file paths over HTTP. HTTP sessions expire after five minutes without a request. The endpoint and token change on restart.
