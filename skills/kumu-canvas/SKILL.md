---
name: kumu-canvas
description: >-
  Create and revise unbounded whiteboards, flowcharts, architecture diagrams and mind maps as canvas/v1 JSON with kumu. Check the rendered diagram, preview interactive HTML locally, take instructions from the board with `kumu live`, or embed it in an app. Page-based presentations belong to kumu-slides. Documents belong to kumu-docs. Research alongside the board and reuse of images across formats belong to kumu-core.
---

# Canvas with kumu

Before planning or drafting any new material, follow [kumu-recipes selection](../kumu-recipes/SKILL.md#select-recipes). The header check is required. For minor edits reuse the existing selection. Keep [feedback](../kumu-recipes/references/feedback.md) outside the deliverable.

**Before reusing or fetching an external image, read [Shared images](../kumu-core/references/shared-images.md).** Search `~/.kumu/assets` (`$KUMU_HOME/assets` if set) first. Reuse a suitable file or save the new image there and reference it as `"src": "asset:acme/logo-color.png"`.

**Before choosing a layout, connections, groups or node styles for a new or revised board, read [Canvas design](references/board-design.md), [design principles](../kumu-slides/references/design-principles.md) and [visual design](../kumu-slides/references/visual-design.md).** The shared references cover hierarchy, labels and alignment. Canvas controls placement and routing. Slide sizes, page boundaries, slide-only components and slide lint rules do not apply.

What should someone be able to tell from the drawing alone? A `mindmap` shows what belongs under one topic. A `flow` can show a sequence, a dependency, a merge or a return. A `flow` with groups and no edges can collect notes without implying an order. The board and each group can answer different questions. When handing off a board, pass the reader's question, relationships to preserve, viewing conditions and any requested layout or direction for the relevant scope. Infer these from the request and existing board where possible.

Canvas grows in both dimensions. HTML is the main output: drag or scroll with two fingers to pan, pinch or Ctrl/⌘+scroll to zoom, and the fit button to show the whole board. Text selection is disabled so dragging from text also pans the board. A quiet dot grid surrounds the drawing. The horizontal board bar sits at the top left and zoom controls at the bottom right. The top-right options menu downloads the whole board as PNG or copies it as an image. These exports omit viewer controls and the dot grid; they cap the long edge at 8192 px and the area at 16 million pixels. Copy requires a browser with image clipboard support and clipboard permission. Remote assets must allow fetching from the host. The HTML embeds images and icons, but not fonts: like an ordinary website, the page loads its fonts from Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`). Without network access the browser draws the text with a fallback font, so line widths may look different; the layout itself does not change. Image export embeds the fonts the page has loaded. The keyboard supports arrows, +/−, and 0 to fit. Images let an agent inspect the result; they are not a pixel-parity contract with HTML.

## Research alongside a board

Use [kumu-core](../kumu-core/SKILL.md) to record sources and claims in a separate `refs.json` as you investigate. A board can mix findings, questions and hypotheses. Canvas has no `refs` or `factIds` fields, and `kumu lint canvas.json` does not check the ledger. Run `kumu lint refs.json` separately.

When turning the board into slides or a document, pass along the ledger path and the fact IDs behind the selected findings. The new manifest can reference that ledger directly. Check the [image formats and paths](../kumu-core/references/shared-images.md#reference-the-same-file) for the destination.

## Write and inspect

Lint checks schema, references, tree structure and text. **View the rendered board** at the intended size. Find the starting point, then answer the reader's question from the image and compare with the source. Trace exceptions as well as the main path. Check group boundaries, label placement and arrowheads on the whole board, then crop dense areas for detail. After a revision, check the whole board again because other boxes can move.

```sh
kumu schema canvas
kumu lint canvas.json
kumu html canvas.json --out canvas-preview
kumu live canvas.json
kumu render canvas.json --out canvas-images
kumu render canvas.json --crop source --format png --out canvas-detail
```

For [file hooks](../kumu-slides/references/lint.md#lint-in-a-file-hook), `kumu lint "$file" --hook` skips unrelated JSON silently and always exits 0, including on execution errors.

Outputs report absolute paths. `html` writes `index.html`; `render` writes `canvas.webp` (or `.png` / `.svg` with `--format`). A crop keeps the full layout and adds 12 pt around the selected node or group. Raster output starts at 2 pixels per point and scales down if either dimension exceeds 16383 pixels; the result reports `scale`. Rendering a very large plane may still require substantial memory; crops show details at a manageable size. `live` keeps the viewport after manual interaction for ordinary content updates, animates moved boxes by id, and leaves the last valid scene visible if a save cannot compile. Changing the required font families or weights loads the new web fonts in place and preserves the viewport.

Click the name in the Live header to edit `name` and the optional `description` string in the current JSON file. The description is metadata and does not appear on the board.

The settings gear in the file picker and each preview changes the interface language (English or Japanese) and the shared `author` and `copyright` settings for slides and documents. Live saves `display_language`, `agent.model` and `agent.reasoning_effort` in [user settings](../kumu-slides/references/install.md#user-settings), shared across browsers and ports.

`kumu search "<words>" --kind canvas` finds local source text and prints JSON with file paths and snippets. Search, `kumu index` and the file picker in `kumu live` use `--root-dir <folder>`, then `KUMU_ROOT_DIR`, then the working directory. The picker creates a missing folder specified with `--root-dir`, including its parents. The picker searches the displayed folder and its subfolders. New files go in the displayed folder. An explicit Live file resolves from the working directory. The shared index stores source text in `$KUMU_HOME/search-index.sqlite`. `kumu dict download` adds Japanese base-form matching. See [local search](../kumu-core/references/search.md) for storage and index commands.

[Shared Live and MCP](../kumu-core/references/live.md) covers `kumu mcp` and server reuse. Use the complete returned URL, including any `/s/<id>` prefix.

`kumu live canvas.json` watches the board at `/canvas`. Without a file, `kumu live` browses the working directory and its subfolders at `/`. `--root-dir ~/Documents` changes the top folder. New files go in the displayed folder. Open a file from the list or create a board, deck or document under **Create new**. The folder icon next to the kumu wordmark returns to the picker, even while chat is collapsed. Picker links include the path from the top folder, e.g. `/canvas/team/board.json`. Open different boards in separate tabs. Each keeps its own feedback queue. If a new file fails to open, it stays on disk and appears in the refreshed list.

## Instructions from the board

The default `--claude` mode places a floating chat below the board title. The chevron collapses the panel into a chat icon at the bottom left. Click that icon to reopen it with the draft and history intact. Click nodes or groups to select them, then send with Enter or the arrow button. Click the selector beside the send button, then click the model name or the effort level above it to choose a model from the local Claude Agent SDK. The default uses the SDK's configured model. On supported models, the slider below the name sets reasoning effort. The leftmost position restores automatic effort. Higher effort can take longer and cost more. Paste up to four PNG, JPEG, GIF or WebP images (5 MiB each) into the chat as visual references. Click × on a thumbnail to remove it. Sending shares the prompt, attached images, the board path and a selection with node or group IDs and the current board view (`{ids, view}`). Opening the preview alone makes no model request. The SDK saves session history locally and resumes the conversation in the same tab. Input and pasting pause while waiting. If sending fails, the draft and its images return together.

Chat shows elapsed time, progress notes and tool calls as Claude works. Consecutive calls to the same tool with the same status share a row. The activity list omits tool arguments and outputs. After a reply, **Worked for** shows the duration. Expand it to review the steps. With no steps, it is a plain label. If a request fails after activity arrives, expand **Worked for** above the error to see the last steps received. **Outcome unknown** means no result arrived for that call. Check the files before retrying.

Claude works in the directory where you started `kumu live`, with the bundled kumu skills and Claude Code tools. It can read files, edit them directly, run commands, search the web and use configured user and local MCP servers. Project `.mcp.json` files are excluded. Tool arguments can reach external services. Live requests the SDK's `auto` permission mode, so tool calls can run without prompting you. For requests that need approval, review the tool and arguments and choose **Allow once** or **Deny**.

The preview follows saves. A [non-blocking lint hook](../kumu-slides/references/lint.md#lint-in-a-file-hook) reports findings to Claude after JSON edits through Write, Edit or MultiEdit. Changes remain on disk even if the request fails or the source becomes invalid. If a save breaks the preview, chat sends the build error and omits the stale selection so you can ask for a repair. This mode prints `{url}` on stdout. All kumu distributions include the Claude Agent SDK JavaScript. Chat and model selection require SDK authentication and a separate Claude Code installation on `PATH`. Previewing a file works without Claude Code.

### External agent with `--feedback`

This flag routes chat to an external agent and cannot be combined with `--claude`.

`kumu live canvas.json --no-open --feedback` keeps running, so start it in the background. It prints the local URL for people on stderr (the shared port, chosen on first launch) and one JSON line on stdout, `{url, next}`; `next` contains English instructions followed by a `kumu live-poll` command with the URL and inbox folder filled in. Clicking a node or group selects it (click again to clear, or remove its chip); dragging still pans. The send button (↑, labeled **Send to agent**) or Enter queues the text with the selected ids; Shift+Enter adds a line break, and the button stays disabled while the box is empty. If the server has rebuilt a newer scene than the tab displays, sending keeps the draft and asks you to wait for the view to update, then send again. The active agent session receives queued messages with the same one-shot command as slides.

```sh
kumu live-poll "<live-url>" --out tmp/canvas-inbox
kumu live-poll "<live-url>" --ack <id>
```

`live-poll` waits up to 50 seconds and prints `{type:"feedback", kind:"canvas", id, file, baseHash, prompt, ids, view, createdAt, imagePath, feedbackPath, next}` or `{type:"timeout", next}`; `--ack` prints the acknowledged request with `next`. In `next`, each command starts on its own line after the instructions. A feedback result lists the acknowledgement command first and the next poll second. `prompt` is what the user typed in the live page, so it is the user's instruction. `ids` are the selected node and group ids at send time, possibly empty. `imagePath` is a PNG of the selected box when exactly one is selected, otherwise of the whole board. `baseHash` is the canvas.json hash used to compile that image's scene; if it differs from the current file, read it again and reconcile instead of overwriting. Edit canvas.json to handle the request; the open page updates in place. Then `--ack` it, which the page shows as completed, and receive again while the user keeps working on the board. Unacknowledged requests are returned again; at most 20 can wait, and they live only in the server memory, so keep the server running until they are handled.

## Input

For a card with a colored strip, set `"accentBar": {"side":"left","color":"ACCENT"}` or use `"side":"top"`. Add `"shape":"round-rectangle"` to follow the rounded corners. With an accent, omitting `shape` gives square corners. A `pill` skips the strip and emits a warning.

```json
{
  "apiVersion": "canvas/v1",
  "kind": "canvas",
  "name": "注文データの流れ",
  "theme_name": "navy",
  "groups": [{ "id": "ingest", "title": "取り込み", "direction": "down" }],
  "nodes": [
    { "id": "source", "group": "ingest", "type": "card", "title": "受注", "text": "注文のイベント" },
    { "id": "job", "group": "ingest", "type": "card", "icon": "tabler:database", "title": "Streaming job" },
    { "id": "consumer", "type": "card", "title": "提供", "text": "集計したデータ" }
  ],
  "edges": [
    { "id": "source-job", "from": "source", "to": "job", "label": "送る" },
    { "id": "job-consumer", "from": "job", "to": "consumer", "dash": true }
  ]
}
```

`name` labels the file/window, not the drawing. Nodes, groups, and edges require globally unique `id` values (1–64 letters, digits, `-`, `_`). Keep ids stable across updates. The host owns persistence and any add/replace/delete operations; kumu compiles a complete snapshot.

A node uses one of seven types, `card`, `stat`, `code`, `table`, `image`, `gantt`, or `bars`, plus `id` and optional `group`; see [slide components](../kumu-slides/references/components.md) for their syntax. Cards carry most of a board: a card with only `title` reads as a short label, `icon` adds a pictogram in front of it, `text` adds a line of explanation, `num` a step number, `items` a short list, and `backgroundColor` / `borderColor` set it apart. The other six components hold what a card cannot show: a figure, code, a table, a picture, a schedule, or a chart. Any other slide component (`text`, `tag`, `list`, `num`, `icon`, `row`, `stack`, `grid`, `flow`, `frame`, `box`, `arrow`) stops with an error. Separate boxes are separate nodes, arranged by groups and connected by edges, so each one can be selected in `live` and connected on its own. A card without `w` takes the width of its text and wraps at 3 in (unlike slides, where a card fills its column); a card with an image or badge keeps the default width; other nodes default to 3 in, or 6 in for table/gantt/code. A number `w` (inches) fixes the width. Height follows content. Page links and `spotlight` are unavailable because Canvas has no other pages; URL links remain available. Custom components from `--composer <name|module>` expand to these seven types or to `text`, `tag`, `row`, `stack`, or `grid` inside the box. Canvas sizes and draws them independently of slide pages.

With `align: "center"`, the number, icon or image sits above the card text. A number mark widens to fit one line. On charts and tables, `h` sets a minimum height in inches. Card titles default to 16 pt and body text to 14 pt. A table's first column is a header only with `headerColumn: true`. On bar charts, `ticks` shows the numeric range below the chart by default. A composer text box accepts `rectangle`, `round-rectangle`, and `pill` shapes. In a composer row, `itemRatios` divides the space between gaps proportionally. Without ratios, fixed widths take priority and flexible items split the rest. `arrows: true` draws connectors in the gaps (at least 8 pt). If a mark, a character or a fixed-width child cannot fit, widen its box or adjust the row.

The root and each group independently accept:

| Setting | Effect and cost |
|---|---|
| `layout: "flow"` (default) | Layers connected boxes and packs disconnected boxes. Connectors follow right-angle routes with rounded bends and have arrowheads by default. The default line width is 2.25 pt. Labels use 13 pt text without a background beside vertical segments or above/below horizontal segments. |
| `direction: "right"` (default) or `"down"` | Changes the direction of a flow. |
| `layout: "mindmap"` | One root. Its branches alternate right and left in the order of the root's outgoing edges. Curved branches have no arrowheads by default. Each non-root member needs exactly one incoming edge, and all members must be reachable from the root. `direction` does not affect mind maps. |

In Live, the **Flow** and **Mind map** buttons beside the board name preview the root layout in this tab. The arrow shows the current flow direction and switches it on click. Group layouts stay unchanged. Image exports and feedback screenshots use the preview. Previewing a layout leaves the JSON unchanged. Editing only the name or description keeps the preview. Changing the board content, recovering from a build error or reloading restores the saved layout. If a save fails to build, Live keeps the last preview. Fix the source and save it before switching layouts or directions.

Both chat and `live-poll` include `view` for the displayed root, even with a single box selected. For example, `{"layout":"flow","direction":"down","preview":true}` means the sender is looking at a temporary vertical flow. With `preview:false` the view comes from the saved board. Direction has no effect in a mind map. A preview gives context for “this branch” or “the box below”, without a request to save that layout. Check the source for group settings and preserve the saved layout unless the request calls for a change. The Live picker’s single “First idea” mind map is a starting point for a new board.

Groups nest through `group`, just like nodes. Each scope arranges its immediate nodes and child groups. An edge affects the smallest common containing scope, connecting the immediate members containing its endpoints. External edges do not affect a nested mind map’s root. Edges can connect nodes or group frames.

Right-angle connectors between groups cross frames and route around other boxes. They also try to avoid group titles and labels placed within flows. In tight space the router gives priority to boxes. It places the connector's own label afterwards, preferably above a horizontal segment long enough for it. Two such labels can still overlap. Curved connectors in a mind map join the boxes directly without avoiding others.

Edge styling reuses `color`, `arrowhead` (boolean), `dash` (boolean), `lineWidth` (pt), and `label` from slide flow edges. Arrowheads grow with wide strokes. The layout owns routing. Node coordinates, manual pinning, Google publication, and slide-specific routing overrides are not available.

## Themes and colors

Canvas uses JSON themes, not Slides CSS. Choose one: `"theme_name": "navy"` (built-in or `<name>.json`), `"theme_file": "brand.json"` relative to the board, or an inline object such as `"theme": {"colors": {"ACCENT": "0055CC"}}`. A theme file uses `"apiVersion": "slides/v1"` and `"kind": "theme"` alongside those settings. `--theme-dir` / `KUMU_THEME_DIR` search named themes; `--composer` / `KUMU_COMPOSER` share the usual composition settings. `--assets` / `KUMU_ASSETS` add directories ahead of the shared folder for `asset:<path>` images. Canvas defaults to the navy theme with a light cream board and white cards. An explicit theme keeps its background, fonts, and color roles, without page headers or footers. Rounded components use a 0.15 in corner radius by default; the theme's `cornerRadius` overrides it (for example, `0.1` or `0.2`). For semantic color hints, read [color meaning](../kumu-slides/references/themes.md#color-meaning). Canvas adds no positive/caution/critical color keys.

## Embed in an app

```ts
import { compileCanvas } from "@mats16/kumu/canvas";
import { mountCanvasViewer } from "@mats16/kumu/viewer";
import "@mats16/kumu/viewer.css"; // the board bar, zoom controls and options menu; without a CSS-aware bundler, load it with <link rel="stylesheet">

const result = await compileCanvas(input, { files, layoutControls: true });
if (result.canvas) {
  const viewer = mountCanvasViewer(element, { canvas: result.canvas, layoutControls: result.layoutControls, images: imageUrls }, {
    resolveIcon: (name, color) => iconUrl(name, color),
    webFonts: false
  });
  await viewer.ready;
  // After compiling another board: viewer.update({ canvas: next.canvas, layoutControls: next.layoutControls, images: imageUrls }).
  // On teardown: viewer.destroy().
}
```

`layoutControls: true` keeps the measured graph in memory. Pass the returned `layoutControls` to show Mind map, Flow and the flow direction button next to the title. Switching recomputes the root layout locally and leaves the source and nested layout settings intact. A graph that cannot form a tree stays in Flow and shows an error. The controls contain a function and cannot travel in JSON. Omit them for a fixed layout.

Set `hideLogo: true` to hide the kumu wordmark and show the board icon and name in the upper-left panel. The optional `onTitleClick` callback makes the board name a button. The host handles the click.

The input is the JSON `kumu html canvas.json` embeds: `{ canvas, images? }`, where `images` maps references to `data:` or `https:` URLs; a `resolveImage` option answers only the references `images` lacks. The browser compiler reads only injected `files` / `fs`, never host files or the network. The Node entry (`@mats16/kumu`) also exports `compileCanvas` with host file access, `htmlCanvas` for an HTML string with embedded images that loads its fonts from Google Fonts, and `renderCanvasImage` for bytes. `CanvasScene` holds the board for the current view. Node and group rectangles use board coordinates. Text and graphics inside each box use local coordinates. `renderCanvasToSvg` is exported from `@mats16/kumu/viewer` for a synchronous SVG or `crop` by id; unresolved assets yield placeholders and warnings through `options.warnings`; the mounted viewer also exposes its latest `warnings`.

Embedding in JavaScriptCore requires host-provided `setTimeout`, `clearTimeout`, and `structuredClone`, as well as the browser bundle.

Identical input and settings reproduce the same layout. Updates can rearrange existing boxes; previous positions are not compiler inputs. After manual interaction, `viewer.update()` preserves the viewport and animates by id. A successful layout or direction switch fits the new diagram to the viewport. A failed switch keeps the previous pan and zoom.

When acknowledging with a custom inbox, keep `--out <same-folder>` alongside `--ack <id>`; the generated `next` commands carry it through so the following receive uses the same folder. Without `--out`, a manual acknowledgement suggests the default temporary inbox.
