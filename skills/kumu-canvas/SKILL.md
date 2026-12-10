---
name: kumu-canvas
description: >-
  Create and revise unbounded whiteboards, architecture diagrams, and mind maps as canvas/v1 JSON with kumu. Share slide components and themes while kumu arranges nodes, groups, and edges. Preview interactive HTML locally or embed it in an app. Page-based presentations belong to kumu-slides; documents belong to kumu-docs.
---

# Canvas with kumu

Canvas grows in both dimensions. HTML is the main output: drag or scroll with two fingers to pan, pinch or Ctrl/⌘+scroll to zoom, and the fit button to show the whole board. Text selection is disabled so dragging from text also pans the board. A quiet dot grid surrounds the drawing. The horizontal board bar sits at the top left and zoom controls at the bottom right. The top-right options menu downloads the whole board as PNG or copies it as an image. These exports omit viewer controls and the dot grid; they cap the long edge at 8192 px and the area at 16 million pixels. Copy requires a browser with image clipboard support and clipboard permission. Remote assets must allow fetching from the host; standalone HTML already embeds its assets. The keyboard supports arrows, +/−, and 0 to fit. Images let an agent inspect the result; they are not a pixel-parity contract with HTML.

## Write and inspect

```sh
kumu schema canvas
kumu lint canvas.json
kumu html canvas.json --out canvas-preview
kumu serve canvas.json
kumu render canvas.json --out canvas-images
kumu render canvas.json --crop source --format png --out canvas-detail
```

Outputs report absolute paths. `html` writes `index.html`; `render` writes `canvas.webp` (or `.png` / `.svg` with `--format`). A crop keeps the full layout and adds 12 pt around the selected node or group. Raster output starts at 2 pixels per point and scales down if either dimension exceeds 16383 pixels; the result reports `scale`. Rendering a very large plane may still require substantial memory; crops show details at a manageable size. `serve` keeps the viewport after manual interaction for ordinary content updates, animates moved boxes by id, and leaves the last valid scene visible if a save cannot compile. Changing the required font families or weights reloads the HTML once to embed those fonts and resets the viewport.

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
    { "id": "job", "group": "ingest", "type": "tag", "text": "Streaming job", "w": "fit" },
    { "id": "consumer", "type": "card", "title": "提供", "text": "集計したデータ" }
  ],
  "edges": [
    { "id": "source-job", "from": "source", "to": "job", "label": "送る" },
    { "id": "job-consumer", "from": "job", "to": "consumer", "dash": true }
  ]
}
```

`name` labels the file/window, not the drawing. Nodes, groups, and edges require globally unique `id` values (1–64 letters, digits, `-`, `_`). Nested component ids also share that namespace. Keep ids stable across updates. The host owns persistence and any add/replace/delete operations; kumu compiles a complete snapshot.

A node is a slide component plus `id` and optional `group`. See [slide components](../kumu-slides/references/components.md) rather than duplicating their syntax. `w` is inches, including `w: "fit"` for a tag. Default width is 3 in, or 6 in for table/grid/row/flow/gantt/code. Height follows content. Containers can combine multiple slide components in one node. `box` and `arrow` belong inside `frame`; top-level connections use `edges`. `row.valign: "middle"`, page links, and `spotlight` are unavailable because Canvas has no remaining page height or other pages. URL links remain available. Custom composers work through `--composer <name|module>`.

The root and each group independently accept:

| Setting | Effect and cost |
|---|---|
| `layout: "flow"` (default) | Layers boxes along connections; disconnected boxes are packed. Connectors follow right-angle routes with rounded bends and have arrowheads by default. The default line width is 2.25 pt; labels use 13 pt text without a background beside vertical connector segments or above/below horizontal segments. Flow layout reserves the label positions so parallel multiline labels stay separate. |
| `direction: "right"` (default) or `"down"` | Changes the direction of a flow. |
| `layout: "mindmap"` | One root, children alternating right and left in input order. Curved branches have no arrowheads by default. Each non-root member needs exactly one incoming edge, and all members must be reachable from the root. `direction` does not affect mind maps. |

Groups nest through `group`, just like nodes. Each scope arranges its immediate nodes and child groups. An edge affects the smallest common containing scope, connecting the immediate members containing its endpoints; external edges do not affect a nested mind map’s root. Edges can connect nodes or group frames. Cross-group connectors currently join the actual boxes without avoiding intervening boxes; grouping or a different flow direction can reduce crossings.

Edge styling reuses `color`, `arrowhead` (boolean), `dash` (boolean), `lineWidth` (pt), and `label` from slide flow edges. The layout owns routing. Node coordinates, manual pinning, Google publication, and slide-specific routing overrides are not available.

## Themes and colors

`theme_name`, `theme_file`, and inline `theme` follow [slide themes](../kumu-slides/references/themes.md); choose one form. `--theme-dir` / `KUMU_THEME_DIR` search named themes; `--composer` / `KUMU_COMPOSER` share the usual composition settings. `--assets` / `KUMU_ASSETS` supply directories for `asset(...)` images. Canvas defaults to the navy theme with a light cream board and white cards. An explicit theme keeps its background, fonts, and color roles, without page headers or footers. Rounded components use a 0.15 in corner radius by default; the theme's `cornerRadius` overrides it (for example, `0.1` or `0.2`). For semantic color hints, read [color meaning](../kumu-slides/references/themes.md#color-meaning). Canvas adds no positive/caution/critical color keys.

## Embed in an app

```ts
import { compileCanvas } from "@mats16/kumu/canvas";
import { mountCanvasViewer } from "@mats16/kumu/viewer";

const result = await compileCanvas(input, { files });
if (result.canvas) {
  const viewer = mountCanvasViewer(element, result.canvas, {
    resolveImage: ref => imageUrls[ref] ?? null,
    resolveIcon: (name, color) => iconUrl(name, color),
    webFonts: false
  });
  await viewer.ready;
  // On a later snapshot: viewer.update(nextCanvas).
  // On teardown: viewer.destroy().
}
```

The browser compiler reads only injected `files` / `fs`, never host files or the network. The Node entry (`@mats16/kumu`) also exports `compileCanvas` with host file access, `htmlCanvas` for a self-contained HTML string, and `renderCanvasImage` for bytes. `CanvasScene` contains resolved text and global node/group rectangles; each item's content nodes are local to that box. `renderCanvasToSvg` is exported from `@mats16/kumu/viewer` for a synchronous SVG or `crop` by id; unresolved assets yield placeholders and warnings through `options.warnings`; the mounted viewer also exposes its latest `warnings`.

Embedding in JavaScriptCore requires host-provided `setTimeout`, `clearTimeout`, and `structuredClone`, as well as the browser bundle.

Identical input and settings reproduce the same layout. Updates can rearrange existing boxes; previous positions are not compiler inputs. The viewer preserves the viewport after manual interaction and animates by id, rather than guaranteeing fixed positions.
