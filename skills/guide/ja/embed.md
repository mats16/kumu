# Web ページに埋め込む

静的サイトでは[スライドの原稿](slides.md)から単体 HTML を生成し、埋め込み先のページと同じ階層に出力フォルダーを置きます。

```sh
kumu html slides.html --out slides-web
```

```html
<iframe title="注文処理" src="slides-web/index.html"
  style="width:100%;aspect-ratio:16/10;border:0" allowfullscreen></iframe>
```

## Node.js から HTML を生成する

Node.js 24 以降のプロジェクトで `npm install @mats16/kumu` を実行します。次の例を原稿と同じ場所に `build.mjs` として保存し、`node build.mjs` を実行すると、作業フォルダーに `orders.html` ができます。

```js
import { writeFile } from "node:fs/promises";
import { htmlSlides } from "@mats16/kumu";

const html = await htmlSlides("slides.html", { copyright: "© Example" });
await writeFile("orders.html", html);
```

## アプリ側で操作する

組み立て済みのデータを `@mats16/kumu/viewer` と `viewer.css` で表示します。親要素には高さを指定してください。スライドは `mountViewer`、文書は `mountDocumentViewer`、ボードは `mountCanvasViewer` を使います。スライドで `syncHash: false` と `autoFocus: false` を指定すると URL とフォーカスをアプリ側で管理できます。コンパイラとビューアーのバージョンを揃えてください。

ブラウザー内での組み立て、画像、書体、イベントは[フロントエンドの実装例](../../kumu-slides/references/frontend.md)（英語）にあります。
