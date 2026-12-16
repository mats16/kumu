# Create your first slide

kumu turns text files into [presentations](slides.md), [documents](documents.md) and [whiteboards](canvas.md). This example creates an HTML presentation on your computer. You can open it without signing in to Google.

## Install the CLI

With Node.js 24 or later, run the following in a terminal. For other installation methods or AI agent setup, see [Installation](install.md).

```sh
npm install -g @mats16/kumu
kumu --version
```

## Save `slides.html` in an empty folder

```html
<!doctype html>
<html lang="en">
<title>Order processing</title>
<body>
<section data-slide id="orders">
  <h1 style="position:absolute;left:80px;top:240px;width:1120px;height:150px;font-size:64px">Order processing</h1>
</section>
</body>
</html>
```

```sh
kumu lint slides.html
kumu html slides.html --out slides-web
```

Open `slides-web/index.html` to check the cover. Edit the heading in `slides.html` and rebuild to see changes.

[Add a diagram](slides.md) or [take the interactive tour](tour.md). For an agent, start with the [task index](https://mats16.github.io/kumu/llms.txt) or [complete guide](https://mats16.github.io/kumu/llms-full.txt).
