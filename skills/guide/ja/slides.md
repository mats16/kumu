# スライドに図を追加する

[最初のスライド](index.md)と同じフォルダーに次のページを保存します。一つの工程を一つのカードにして、`row` で横に並べ、`arrows` でつなぎます。

**`flow.json`**

```json
{
  "apiVersion": "slides/v1",
  "kind": "page",
  "title": "注文データを日次レポートにまとめる",
  "body": [
    {"type": "row", "valign": "middle", "arrows": true,
     "items": [
      {"type": "card", "num": 1,
       "title": "取り込み",
       "text": "元データを保存"},
      {"type": "card", "num": 2,
       "title": "整形",
       "text": "- 型を変換\n- 重複を除去"},
      {"type": "card", "num": 3,
       "title": "集計",
       "text": "毎朝更新"}]}
  ]
}
```

`deck.json` を次の内容に差し替えます。`pages` の順番が表示順です。

**`deck.json`**

```json
{
  "apiVersion": "slides/v1",
  "kind": "deck",
  "name": "Orders",
  "theme_name": "navy",
  "pages": ["cover.json", "flow.json"]
}
```

```sh
kumu pages deck.json --brief
kumu lint deck.json
kumu render deck.json --out slides-images
kumu html deck.json --out slides-web
```

`slides-images/p-02.webp` で矢印と改行を確認します。HTML ビューアーでは 2 枚を送って読めます。図を直すときは `flow.json` のカードを編集します。

## 見た目を変える

ページの JSON はそのままに、`"theme_name": "navy"` を `"theme_file": "brand.css"` に替えると CSS テーマを使えます。デッキと同じ場所に `brand.css` を作り、`:root { --accent: #007958; } row > card { background-color: PANEL; }` と書いてみてください。部品の組み方はコンポーザーが決めます。`kumu render deck.json --composer sharp --out sharp-images` を試すと角の四角いカードになります。検査、プレビュー、公開でも同じコンポーザーを指定します。

手元の CLI で使える項目は `kumu schema --brief` で確認できます。詳しくは英語版の[ページ記法](../../kumu-slides/references/authoring.md)、[部品一覧](../../kumu-slides/references/components.md)、[テーマ](../../kumu-slides/references/themes.md)、[独自コンポーザー](../../kumu-slides-composers/SKILL.md)を参照してください。
