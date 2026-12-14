# Draw a whiteboard

Save the following as a single file. Each node and edge needs its own ID. The arrow runs from `order` to `ship`.

**`canvas.json`**

```json
{
  "apiVersion": "canvas/v1",
  "kind": "canvas",
  "name": "Orders",
  "theme_name": "navy",
  "nodes": [
    {"id": "order", "type": "card", "title": "Order"},
    {"id": "ship", "type": "card", "title": "Shipment"}
  ],
  "edges": [{"id": "send", "from": "order", "to": "ship"}]
}
```

```sh
kumu lint canvas.json
kumu html canvas.json --out board-web
```

Open `board-web/index.html`. Drag to pan and pinch to zoom. For a PNG of the whole board, run `kumu render canvas.json --format png --out board-images`. The result is `board-images/canvas.png`.

Change the title of a card without changing its ID to keep connections intact. Use a flow for dependencies and a mind map for branches of a topic. See the [Canvas guide](../kumu-canvas/SKILL.md) for groups and layout options. Canvas exports locally. Google publishing covers Slides and Docs.
