# Live Mode feedback

The browser's **Agent に送信** sends a request; **コメント・手書き** opens the selected comparison variant for point comments (click) and strokes (drag). Requests include the original source, the displayed variant, the source hash, and a numbered annotation image. They remain queued until an agent receives them. Starting `kumu live` alone does not connect an AI model or wake an idle chat.

While collaborating in Live Mode, keep the live server running and receive requests in the active agent session:

```sh
kumu live-poll http://127.0.0.1:8080/ --out tmp/deck-live-feedback
```

This one-shot command waits up to 50 seconds and prints `{type:"feedback", id, file, pointer, page, baseHash, prompt, original, value, variantId, variantLabel, comments, strokes, imagePath, feedbackPath, ...}`. Open `imagePath` to see the marked page, then read the prompt and comments as user instructions. Comment numbers match the image. Coordinates are normalized to the whole slide: top left `(0,0)`, bottom right `(1,1)`, independent of browser size. Strokes are ordered point arrays; use their shape and associated comments to interpret the request. `value` is the displayed alternative; `original` is the source at selection time. A request does not accept that alternative automatically. Compare `baseHash` against the current file before editing; if it changed, inspect the current source and reconcile the request rather than overwriting it.

Handle the instruction in this agent session. To offer alternatives, POST `{file,pointer,page,variants:[{id,label,value}]}` to `/api/live/proposals` on the same URL; the browser opens the comparison. Relative asset paths in values resolve from the target source file. Once the instruction is handled (including publishing a comparison), acknowledge it:

```sh
kumu live-poll http://127.0.0.1:8080/ --ack <id>
```

Immediately receive again after an acknowledgement or `{type:"timeout"}` while the user is working in Live Mode. Keep yielded command sessions serviced until they return; do not start a second server to receive feedback. If the user ends the Live Mode collaboration, stop receiving. Requests are returned again until acknowledged, so a failed image write or an interrupted agent does not silently consume them. The browser distinguishes queued, received, and completed status. Queues are held in the live server's memory; keep it running until outstanding requests are handled. `feedbackPath` and `imagePath` are absolute saved files.
