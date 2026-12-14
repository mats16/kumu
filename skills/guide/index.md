# Create your first slide

kumu turns text files into [presentations](slides.md), [documents](documents.md) and [whiteboards](canvas.md). This example creates an HTML presentation on your computer. You can open it without signing in to Google.

## Install the CLI

With Node.js 24 or later, run the following in a terminal. For other installation methods or AI agent setup, see [Installation](install.md).

```sh
npm install -g @mats16/kumu
kumu --version
```

## Save two files in an empty folder

The deck lists its pages in order. Each page describes what to show.

**`deck.json`**

```json
{
  "apiVersion": "slides/v1",
  "kind": "deck",
  "name": "Orders",
  "theme_name": "navy",
  "pages": ["cover.json"]
}
```

**`cover.json`**

```json
{
  "apiVersion": "slides/v1",
  "kind": "page",
  "type": "cover",
  "title": "Order processing"
}
```

## Build and open the result

```sh
kumu lint deck.json
kumu html deck.json --out slides-web
```

Run both commands in the folder you just created. The first build may download fonts. Open `slides-web/index.html` and check the title. Change `title` in `cover.json` and run the HTML command again to see your edit.

[Add a diagram](slides.md) or [take the interactive tour](tour.md). For an agent, start with the [task index](https://mats16.github.io/kumu/llms.txt) or [complete guide](https://mats16.github.io/kumu/llms-full.txt).
