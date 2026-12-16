# 最初のスライドを作る

kumu はテキストファイルから[スライド](slides.md)、[文書](documents.md)、[ホワイトボード](canvas.md)を作るツールです。まず Google へのログインなしで、ブラウザーで開けるスライドを作ってみましょう。

## CLI をインストールする

Node.js 24 以降を使える環境で次を実行します。ほかの導入方法や AI エージェントの設定は[インストール](install.md)にあります。

```sh
npm install -g @mats16/kumu
kumu --version
```

## 空のフォルダーに `slides.html` を保存する

```html
<!doctype html>
<html lang="ja">
<title>注文処理</title>
<body>
<section data-slide id="orders">
  <h1 style="position:absolute;left:80px;top:240px;width:1120px;height:150px;font-size:64px">注文処理</h1>
</section>
</body>
</html>
```

```sh
kumu lint slides.html
kumu html slides.html --out slides-web
```

`slides-web/index.html` を開いて表紙を確認します。`slides.html` の見出しを変えたら、再度実行します。

次は[図のページを追加](slides.md)するか、[スライドで使い方を見る](tour.md)ことができます。AI エージェントには英語の[目的別索引](https://mats16.github.io/kumu/llms.txt)または[ガイド全文](https://mats16.github.io/kumu/llms-full.txt)を渡せます。
