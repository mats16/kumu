# Add a process diagram

Insert a second section before `</body>` in [your first slide](index.md). Section order sets the page order.

```html
<section data-slide id="flow">
  <h1 style="position:absolute;left:80px;top:72px;width:1120px;height:90px;font-size:48px">Order processing</h1>
  <p style="position:absolute;left:80px;top:260px;width:1120px;height:160px;padding:48px;background:var(--panel);font-size:40px">Confirm → Pack → Ship</p>
</section>
```

```sh
kumu pages slides.html --brief
kumu lint slides.html
kumu render slides.html --out slides-images
kumu html slides.html --out slides-web
```

Check the arrows and spacing in `slides-images/p-02.webp`. See [HTML and CSS](../kumu-slides/references/html-slides.md) for shared styles, themes and conversion limits.
