# Add a diagram to a deck

Start with the two files from [your first slide](index.md). Save this page beside them. Each card describes one step. The row places the cards side by side and `arrows` connects them.

**`flow.json`**

```json
{
  "apiVersion": "slides/v1",
  "kind": "page",
  "title": "From raw orders to a daily report",
  "body": [
    {"type": "row", "valign": "middle", "arrows": true,
     "items": [
      {"type": "card", "num": 1,
       "title": "Ingest",
       "text": "Keep raw data"},
      {"type": "card", "num": 2,
       "title": "Clean",
       "text": "- Cast types\n- Deduplicate"},
      {"type": "card", "num": 3,
       "title": "Aggregate",
       "text": "Refresh at 6 AM"}]}
  ]
}
```

Replace the entire contents of `deck.json` with the following. The order of `pages` sets the slide order.

**`deck.json`**

```json
{
  "apiVersion": "slides/v1",
  "kind": "deck",
  "name": "Orders",
  "theme_name": "navy",
  "pages": ["cover.json", "flow.json"]
}
```

```sh
kumu pages deck.json --brief
kumu lint deck.json
kumu render deck.json --out slides-images
kumu html deck.json --out slides-web
```

Open `slides-images/p-02.webp` to check the arrows and line breaks. The HTML viewer now has two slides. To edit the diagram, change the cards in `flow.json`.

## Change the appearance

Keep the page JSON and replace `"theme_name": "navy"` with `"theme_file": "brand.css"` to use a CSS theme. For example, put `:root { --accent: #007958; } row > card { background-color: PANEL; }` in `brand.css` beside the deck. The composer controls how components are assembled. Try `kumu render deck.json --composer sharp --out sharp-images` for square corners. Keep the same composer when you lint, preview and publish.

Use `kumu schema --brief` for the fields supported by your installed CLI. See the [page format](../kumu-slides/references/authoring.md), [component gallery](../kumu-slides/references/components.md), [themes](../kumu-slides/references/themes.md) and [custom composers](../kumu-slides-composers/SKILL.md).
