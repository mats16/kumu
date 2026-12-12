---
name: kumu-canvas
description: >-
  Create and revise unbounded whiteboards, architecture diagrams, and mind maps as canvas/v1 JSON with kumu. Use familiar component syntax and themes while Canvas sizes boxes and routes connections. Preview interactive HTML locally, take instructions from the board with `kumu live`, or embed it in an app. Page-based presentations belong to kumu-slides; documents belong to kumu-docs.
---

# Canvas with kumu

Canvas grows in both dimensions. HTML is the main output: drag or scroll with two fingers to pan, pinch or Ctrl/⌘+scroll to zoom, and the fit button to show the whole board. Text selection is disabled so dragging from text also pans the board. A quiet dot grid surrounds the drawing. The horizontal board bar sits at the top left and zoom controls at the bottom right. The top-right options menu downloads the whole board as PNG or copies it as an image. These exports omit viewer controls and the dot grid; they cap the long edge at 8192 px and the area at 16 million pixels. Copy requires a browser with image clipboard support and clipboard permission. Remote assets must allow fetching from the host. The HTML embeds images and icons, but not fonts: like an ordinary website, the page loads its fonts from Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`). Without network access the browser draws the text with a fallback font, so line widths may look different; the layout itself does not change. Image export embeds the fonts the page has loaded. The keyboard supports arrows, +/−, and 0 to fit. Images let an agent inspect the result; they are not a pixel-parity contract with HTML.

## Write and inspect

```sh
kumu schema canvas
kumu lint canvas.json
kumu html canvas.json --out canvas-preview
kumu live canvas.json
kumu render canvas.json --out canvas-images
kumu render canvas.json --crop source --format png --out canvas-detail
```

Outputs report absolute paths. `html` writes `index.html`; `render` writes `canvas.webp` (or `.png` / `.svg` with `--format`). A crop keeps the full layout and adds 12 pt around the selected node or group. Raster output starts at 2 pixels per point and scales down if either dimension exceeds 16383 pixels; the result reports `scale`. Rendering a very large plane may still require substantial memory; crops show details at a manageable size. `live` keeps the viewport after manual interaction for ordinary content updates, animates moved boxes by id, and leaves the last valid scene visible if a save cannot compile. Changing the required font families or weights loads the new web fonts in place and preserves the viewport.

Canvas has no `serve`; `kumu live canvas.json` is the watching preview. Without a file, `kumu live` picks the deck or canvas in the current folder (the same rule as kumu-slides).

## Instructions from the board

`kumu live canvas.json --no-open --feedback` keeps running, so start it in the background. It prints the local URL for people on stderr (`--port`, default 8080; `--port 0` picks a free one) and one JSON line on stdout, `{url, next}`; `next` is the `live-poll` command to run next, with the URL and an inbox folder filled in. `--feedback` adds a chat box at the bottom. Clicking a node or group selects it (click again to clear, or remove its chip); dragging still pans. The send button (↑, labeled **Agent に送信**) or Enter queues the text with the selected ids; Shift+Enter adds a line break, and the button stays disabled while the box is empty. If the server has rebuilt a newer scene than the tab displays, sending keeps the draft and asks you to wait for the view to update, then send again. Starting the server does not deliver anything to an agent: receive in the active agent session with the same one-shot command as slides. Without `--feedback` there is no chat box, box selection, or instruction API: the page only shows the board and updates on save, stdout has only `{url}`, and `live-poll` has nothing to receive.

```sh
kumu live-poll http://127.0.0.1:8080/ --out tmp/canvas-inbox
kumu live-poll http://127.0.0.1:8080/ --ack <id>
```

`live-poll` waits up to 50 seconds and prints `{type:"feedback", kind:"canvas", id, file, baseHash, prompt, ids, createdAt, imagePath, feedbackPath, next}` or `{type:"timeout", next}`; `--ack` prints the acknowledged request with `next`. Every `next` is the command to run after this one, ready to copy. `prompt` is what the user typed in the live page, so it is the user's instruction. `ids` are the selected node and group ids at send time, possibly empty. `imagePath` is a PNG of the selected box when exactly one is selected, otherwise of the whole board. `baseHash` is the canvas.json hash used to compile that image's scene; if it differs from the current file, read it again and reconcile instead of overwriting. Edit canvas.json to handle the request; the open page updates in place. Then `--ack` it, which the page shows as completed, and receive again while the user keeps working on the board. Unacknowledged requests are returned again; at most 20 can wait, and they live only in the server memory, so keep the server running until they are handled.

Lint finds schema, reference, tree, and text issues. Open the HTML for interaction. View the rendered image to assess hierarchy, readable text, grouping, and connectors; crop dense areas and revise the input when necessary. Text uses estimated widths and fixed lines on every platform, so font substitution can change how much space a line appears to occupy.

## Input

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
| `layout: "flow"` (default) | Layers boxes along connections; disconnected boxes are packed. Connectors follow right-angle routes with rounded bends and have arrowheads by default. The default line width is 2.25 pt; labels use 13 pt text without a background beside vertical connector segments or above/below horizontal segments. Flow layout reserves the label positions so parallel multiline labels stay separate. |
| `direction: "right"` (default) or `"down"` | Changes the direction of a flow. |
| `layout: "mindmap"` | One root, children alternating right and left in input order. Curved branches have no arrowheads by default. Each non-root member needs exactly one incoming edge, and all members must be reachable from the root. `direction` does not affect mind maps. |

Groups nest through `group`, just like nodes. Each scope arranges its immediate nodes and child groups. An edge affects the smallest common containing scope, connecting the immediate members containing its endpoints; external edges do not affect a nested mind map’s root. Edges can connect nodes or group frames. Right-angle connectors between groups route around the other boxes and cross group frames instead of running along them; a label sits above the horizontal segment long enough for it. Curved connectors between groups (a mind map scope) join the boxes directly without avoiding others. Grouping or a different flow direction can still reduce crossings and detours.

Edge styling reuses `color`, `arrowhead` (boolean), `dash` (boolean), `lineWidth` (pt), and `label` from slide flow edges. Arrowheads grow with wide strokes. The layout owns routing. Node coordinates, manual pinning, Google publication, and slide-specific routing overrides are not available.

## Themes and colors

`theme_name`, `theme_file`, and inline `theme` follow [slide themes](../kumu-slides/references/themes.md); choose one form. `--theme-dir` / `KUMU_THEME_DIR` search named themes; `--composer` / `KUMU_COMPOSER` share the usual composition settings. `--assets` / `KUMU_ASSETS` supply directories for `asset:<path>` images. Canvas defaults to the navy theme with a light cream board and white cards. An explicit theme keeps its background, fonts, and color roles, without page headers or footers. Rounded components use a 0.15 in corner radius by default; the theme's `cornerRadius` overrides it (for example, `0.1` or `0.2`). For semantic color hints, read [color meaning](../kumu-slides/references/themes.md#color-meaning). Canvas adds no positive/caution/critical color keys.

## Embed in an app

```ts
import { compileCanvas } from "@mats16/kumu/canvas";
import { mountCanvasViewer } from "@mats16/kumu/viewer";
import "@mats16/kumu/viewer.css"; // the board bar, zoom controls and options menu; without a CSS-aware bundler, load it with <link rel="stylesheet">

const result = await compileCanvas(input, { files });
if (result.canvas) {
  const viewer = mountCanvasViewer(element, { canvas: result.canvas, images: imageUrls }, {
    resolveIcon: (name, color) => iconUrl(name, color),
    webFonts: false
  });
  await viewer.ready;
  // On a later snapshot: viewer.update({ canvas: nextCanvas, images: imageUrls }).
  // On teardown: viewer.destroy().
}
```

The input is the JSON `kumu html canvas.json` embeds: `{ canvas, images? }`, where `images` maps references to `data:` or `https:` URLs; a `resolveImage` option answers only the references `images` lacks. The browser compiler reads only injected `files` / `fs`, never host files or the network. The Node entry (`@mats16/kumu`) also exports `compileCanvas` with host file access, `htmlCanvas` for an HTML string with embedded images that loads its fonts from Google Fonts, and `renderCanvasImage` for bytes. `CanvasScene` holds the board for the current view. Node and group rectangles use board coordinates. Text and graphics inside each box use local coordinates. `renderCanvasToSvg` is exported from `@mats16/kumu/viewer` for a synchronous SVG or `crop` by id; unresolved assets yield placeholders and warnings through `options.warnings`; the mounted viewer also exposes its latest `warnings`.

Embedding in JavaScriptCore requires host-provided `setTimeout`, `clearTimeout`, and `structuredClone`, as well as the browser bundle.

Identical input and settings reproduce the same layout. Updates can rearrange existing boxes; previous positions are not compiler inputs. The viewer preserves the viewport after manual interaction and animates by id, rather than guaranteeing fixed positions.

When acknowledging with a custom inbox, keep `--out <same-folder>` alongside `--ack <id>`; the generated `next` commands carry it through so the following receive uses the same folder. Without `--out`, a manual acknowledgement suggests the default temporary inbox.
