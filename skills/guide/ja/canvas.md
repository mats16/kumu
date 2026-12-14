# ホワイトボードを描く

次の原稿を 1 ファイルに保存します。ノードと接続線にはそれぞれ固有の ID を付けます。矢印は `order` から `ship` へ向かいます。

**`canvas.json`**

```json
{
  "apiVersion": "canvas/v1",
  "kind": "canvas",
  "name": "注文処理",
  "theme_name": "navy",
  "nodes": [
    {"id": "order", "type": "card", "title": "注文"},
    {"id": "ship", "type": "card", "title": "出荷"}
  ],
  "edges": [{"id": "send", "from": "order", "to": "ship"}]
}
```

```sh
kumu lint canvas.json
kumu html canvas.json --out board-web
```

`board-web/index.html` を開くと、ドラッグで移動し、ピンチで拡大縮小できます。`kumu render canvas.json --format png --out board-images` で全体を `board-images/canvas.png` に保存できます。

カードの名前を変えるときは ID を維持すると接続が保たれます。依存関係にはフロー、一つの主題からの枝分かれにはマインドマップが使えます。グループや配置の設定は [Canvas ガイド](../../kumu-canvas/SKILL.md)（英語）にあります。Canvas はローカルに出力します。Google への公開はスライドと文書が対象です。
