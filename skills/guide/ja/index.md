# 最初のスライドを作る

kumu はテキストファイルから[スライド](slides.md)、[文書](documents.md)、[ホワイトボード](canvas.md)を作るツールです。まず Google へのログインなしで、ブラウザーで開けるスライドを作ってみましょう。

## CLI をインストールする

Node.js 24 以降を使える環境で次を実行します。ほかの導入方法や AI エージェントの設定は[インストール](install.md)にあります。

```sh
npm install -g @mats16/kumu
kumu --version
```

## 空のフォルダーに 2 ファイルを保存する

deck.json にページの順番を、各ページのファイルに表示内容を書きます。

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
  "title": "注文処理"
}
```

## HTML に変換して開く

```sh
kumu lint deck.json
kumu html deck.json --out slides-web
```

保存したフォルダーで実行します。初回はフォントを取得する場合があります。`slides-web/index.html` を開いて表紙を確認してください。`cover.json` の `title` を変えて HTML を再生成すると、変更を確認できます。

次は[図のページを追加](slides.md)するか、[スライドで使い方を見る](tour.md)ことができます。AI エージェントには英語の[目的別索引](https://mats16.github.io/kumu/llms.txt)または[ガイド全文](https://mats16.github.io/kumu/llms-full.txt)を渡せます。
