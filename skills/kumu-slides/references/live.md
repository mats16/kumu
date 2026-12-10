# Live Mode feedback

## Choosing a review interaction

Start Live Mode when the user asks to explore or adjust the design together, when two or three valid alternatives differ in a way the brief does not settle, or when comments need an exact visual target (for example, “move this group” or “emphasize this area”). Ask for a decision only if it changes the result materially: layout, emphasis, density, or presentation style. Fix incorrect content, broken layouts and actionable lint findings directly within the authorized scope; do not hand those repairs back as preference questions. Follow an already stated preference without asking again.

For a single choice on a known element, `kumu variants` plus a chat preview avoids keeping a server and receiver running. Live Mode adds element picking and repeated visual feedback, and needs both processes to stay available. Prepare two or three concrete alternatives, explain their visual tradeoff in one sentence each, and ask one focused question such as “Which balance of density and whitespace fits this audience?” Include keeping the current design as a valid choice. Do not stop at an abstract question when you can show the options first.

Use the same deck, composer, fonts, copyright and company settings as the current build. Run `kumu live deck.json --no-open` with those settings, share the emitted local URL with the user, then start the receiving loop below in this agent session. Publish prepared alternatives through `/api/live/proposals`, or let the user pick the target in the browser. If the brief already determines the answer, continue the work without opening a review session. User feedback can refine one choice; it does not require presenting every page or every small edit for approval.

## Receiving instructions

The browser's **Agent に送信** sends a request; **コメント・手書き** opens the selected comparison variant for point comments (click) and strokes (drag). Requests include the original source, the displayed variant, the source hash, and a numbered annotation image. They remain queued until an agent receives them. Starting `kumu live` alone does not connect an AI model or wake an idle chat.

While collaborating in Live Mode, keep the live server running and receive requests in the active agent session:

```sh
kumu live-poll http://127.0.0.1:8080/ --out tmp/deck-live-feedback
```

This one-shot command waits up to 50 seconds and prints `{type:"feedback", kind:"slides", id, file, pointer, page, baseHash, prompt, original, value, variantId, variantLabel, comments, strokes, imagePath, feedbackPath, ...}`. Open `imagePath` to see the marked page, then read the prompt and comments as user instructions. Comment numbers match the image. Coordinates are normalized to the whole slide: top left `(0,0)`, bottom right `(1,1)`, independent of browser size. Strokes are ordered point arrays; use their shape and associated comments to interpret the request. `value` is the displayed alternative; `original` is the source at selection time. A request does not accept that alternative automatically. Compare `baseHash` against the current file before editing; if it changed, inspect the current source and reconcile the request rather than overwriting it.

Handle the instruction in this agent session. To offer alternatives, POST `{file,pointer,page,variants:[{id,label,value}]}` to `/api/live/proposals` on the same URL; the browser opens the comparison. Relative asset paths in values resolve from the target source file. Once the instruction is handled (including publishing a comparison), acknowledge it:

```sh
kumu live-poll http://127.0.0.1:8080/ --ack <id>
```

Immediately receive again after an acknowledgement or `{type:"timeout"}` while the user is working in Live Mode. Keep yielded command sessions serviced until they return; do not start a second server to receive feedback. If the user ends the Live Mode collaboration, stop receiving. Requests are returned again until acknowledged, so a failed image write or an interrupted agent does not silently consume them. The browser distinguishes queued, received, and completed status. Queues are held in the live server's memory; keep it running until outstanding requests are handled. `feedbackPath` and `imagePath` are absolute saved files.
