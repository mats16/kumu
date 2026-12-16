# 工程図を追加する

[最初のスライド](index.md)の `</body>` の直前に次の節を追加します。セクションの順がページ順になります。

```html
<section data-slide id="flow">
  <h1 style="position:absolute;left:80px;top:72px;width:1120px;height:90px;font-size:48px">注文処理</h1>
  <p style="position:absolute;left:80px;top:260px;width:1120px;height:160px;padding:48px;background:var(--panel);font-size:40px">注文確認 → 梱包 → 出荷</p>
</section>
```

```sh
kumu pages slides.html --brief
kumu lint slides.html
kumu render slides.html --out slides-images
kumu html slides.html --out slides-web
```

`slides-images/p-02.webp` で矢印と余白を確認します。共通スタイル、テーマ、変換の制約は [HTML と CSS のガイド](../../kumu-slides/references/html-slides.md)を参照してください。
