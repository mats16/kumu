# Markdown で文書を書く

次の内容を `doc.md` に保存します。先頭の YAML で文書名と表題を指定し、区切り線の下に本文を書きます。

```md
---
apiVersion: docs/v1
kind: document
name: Orders
title: 注文処理
---
# 要旨

出荷前に注文内容を確認する。

- 住所の確認
- 在庫の確認
```

```sh
kumu lint doc.md
kumu html doc.md --out doc-web
```

`doc-web/index.html` を開きます。ページごとの画像は `kumu render doc.md --out doc-images` で出力できます。次の節は `doc.md` の末尾に見出しと本文を追記します。

[Google ドキュメントへの公開](google.md)では、更新時に本文全体を置き換えます。最終的な改ページは PDF で確認します。表、画像、改ページの書き方は[文書記法](../../kumu-docs/references/document.md)（英語）にあります。
