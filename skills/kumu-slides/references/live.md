# Live Mode feedback

[Shared Live and MCP](../../kumu-core/references/live.md) describes the equivalent tools. In the HTTP examples below, replace `/api/slides` with `/api` followed by the full preview pathname, including any session prefix.

For push delivery to an interactive Claude Code session, see [Claude Code Channels](../../kumu-core/references/live.md#claude-code-channels).

This page covers an external agent receiving instructions through `--feedback`. The default `--claude` chat sends requests directly through the Claude Agent SDK.

## Choosing a review interaction

Start Live Mode when the user asks to explore or adjust the design together, when two or three valid alternatives differ in a way the brief does not settle, or when comments need an exact visual target (for example, “move this group” or “emphasize this area”). Ask for a decision only if it changes the result materially: layout, emphasis, density, or presentation style. Fix incorrect content, broken layouts and actionable lint findings directly within the authorized scope; do not hand those repairs back as preference questions. Follow an already stated preference without asking again.

For a single choice on a known element, `kumu variants` plus a chat preview avoids keeping a server and receiver running. Live Mode with `--feedback` adds element picking and repeated visual feedback. Both processes need to stay available. Prepare two or three concrete alternatives, explain their visual tradeoff in one sentence each, and ask one focused question such as “Which balance of density and whitespace fits this audience?” Include keeping the current design as a valid choice. Do not stop at an abstract question when you can show the options first.

Use the same deck, composer, fonts, copyright and author settings as the current build. Run `kumu live deck.json --no-open --feedback` with those settings in the background: it keeps running. `--feedback` turns on the instruction box, comments and strokes in the page and the queue `live-poll` reads. It prints the local URL for people on stderr and one JSON line on stdout, `{url, next}`, where `next` contains English instructions followed by a `kumu live-poll` command with the URL and inbox folder filled in. Share the URL with the user, then start the receiving loop below in this agent session. Publish prepared alternatives through `/api/slides/proposals`, or let the user pick the target in the browser. If the brief already determines the answer, continue the work without opening a review session. User feedback can refine one choice; it does not require presenting every page or every small edit for approval.

## Receiving instructions

The browser's **Send to agent** sends a request; **Annotate** opens the selected comparison variant for point comments (click) and strokes (drag). Requests include the original source, the displayed variant, the source hash, and a numbered annotation image. They remain queued until an agent receives them. Starting `kumu live --feedback` alone does not wake an idle agent.

While collaborating in Live Mode, keep the live server running and receive requests in the active agent session:

```sh
kumu live-poll "<live-url>" --out tmp/deck-live-feedback
```

This one-shot command waits up to 50 seconds and prints `{type:"feedback", kind:"slides", id, file, pointer, page, baseHash, prompt, original, value, variantId, variantLabel, comments, strokes, imagePath, feedbackPath, next, ...}` or `{type:"timeout", next}`. Every result, including the one from `--ack`, carries `next`. Each command starts on its own line after the instructions. A feedback result lists the acknowledgement command first and the next poll second. `prompt`, `comments` and `strokes` are what the user wrote in the live page, so they are the user's instructions. Open `imagePath` to see the marked page, then read the prompt and comments as user instructions. Comment numbers match the image. Coordinates are normalized to the whole slide: top left `(0,0)`, bottom right `(1,1)`, independent of browser size. Strokes are ordered point arrays; use their shape and associated comments to interpret the request. `value` is the displayed alternative; `original` is the source at selection time. A request does not accept that alternative automatically. Compare `baseHash` against the current file before editing; if it changed, inspect the current source and reconcile the request rather than overwriting it.

Handle the instruction in this agent session. To offer alternatives, POST `{file,pointer,page,variants:[{id,label,value}]}` (or `{target:"p01.json#/body/0",variants}`) to `/api/slides/proposals` on the same origin with `Content-Type: application/json`; every open tab shows the comparison, starting from the first alternative, and the response has the proposal `id`. `GET /api/slides/proposals/<id>?wait=1` waits until the user accepts (`status: "accepted"`, `acceptedVariantId`) or closes it (`"discarded"`). The proposal and the selection close when the target file changes on disk, so publish against the current source. `GET /api/slides/selection` returns the element the user selected in the browser. Relative asset paths in values resolve from the target source file. Once the instruction is handled (including publishing a comparison), acknowledge it:

```sh
kumu live-poll "<live-url>" --ack <id>
```

Immediately receive again after an acknowledgement or `{type:"timeout"}` while the user is working in Live Mode. Keep yielded command sessions serviced until they return; do not start a second server to receive feedback. If the user ends the Live Mode collaboration, stop receiving. Requests are returned again until acknowledged, so a failed image write or an interrupted agent does not silently consume them. The browser distinguishes queued, received, and completed status. Queues are held in the live server's memory; keep it running until outstanding requests are handled. `feedbackPath` and `imagePath` are absolute saved files.

When acknowledging with a custom inbox, keep `--out <same-folder>` alongside `--ack <id>`; the generated `next` commands carry it through so the following receive uses the same folder. Without `--out`, a manual acknowledgement suggests the default temporary inbox.
