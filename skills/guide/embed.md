# Embed a presentation

For a static page, generate a standalone viewer from [your deck](slides.md). Publish the resulting folder beside the host page.

```sh
kumu html slides.html --out slides-web
```

```html
<iframe title="Orders" src="slides-web/index.html"
  style="width:100%;aspect-ratio:16/10;border:0" allowfullscreen></iframe>
```

## Generate the same HTML with Node.js

Install `npm install @mats16/kumu` in a Node.js 24+ project. Save this as `build.mjs` beside the deck and run `node build.mjs`. It writes `orders.html` in the working folder.

```js
import { writeFile } from "node:fs/promises";
import { htmlSlides } from "@mats16/kumu";

const html = await htmlSlides("slides.html", { copyright: "© Example" });
await writeFile("orders.html", html);
```

## Integrate with application controls

Use `@mats16/kumu/viewer` and its `viewer.css` with prepared scenes. Give the parent a height. The entry points are `mountViewer`, `mountDocumentViewer` and `mountCanvasViewer`. For slides, `syncHash: false` and `autoFocus: false` leave URL and focus control to the host. Match the version of the compiler and viewer.

See the [frontend examples](../kumu-slides/references/frontend.md) for browser compilation, image resolution, fonts and events.
