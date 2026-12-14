# Markdown で文書を書く

同じフォルダーに次の 2 ファイルを保存します。`body` には本文ファイルを読む順に並べます。`title` は文書の表題、`name` はファイルの名前です。

**`doc.json`**

```json
{
  "apiVersion": "docs/v1",
  "kind": "document",
  "name": "Orders",
  "title": "注文処理",
  "body": ["body.md"]
}
```

**`body.md`**

```md
# 要旨

出荷前に注文内容を確認する。

- 住所の確認
- 在庫の確認
```

```sh
kumu lint doc.json
kumu html doc.json --out doc-web
```

`doc-web/index.html` を開きます。ページごとの画像は `kumu render doc.json --out doc-images` で出力できます。次の節を加えるには、見出しと本文を書いた `details.md` を作り、`body` を `["body.md", "details.md"]` に変更します。

原稿は Markdown と設定ファイルを一緒に保管してください。[Google ドキュメントへの公開](google.md)では、更新時に本文全体を置き換えます。最終的な改ページは PDF で確認します。表、画像、改ページの書き方は[文書記法](../../kumu-docs/references/doc-json.md)（英語）にあります。
