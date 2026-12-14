# プレビューを確認して共有する

[スライドの原稿](slides.md)を保存したフォルダーで実行します。資料ごとに出力先を分けてください。

```sh
kumu lint deck.json
kumu render deck.json --out slides-images --changed
kumu html deck.json --out slides-web
```

| 出力 | 確認すること |
|---|---|
| lint の JSON | 規則、ページ、メッセージを読み、原稿のエラーを直して再実行します。警告は個別に判断します。 |
| WebP 画像 | 実際に読む大きさで全ページを開き、改行、ラベル、色の差、矢印の向きを見ます。2 回目以降は `--changed` で変更したページだけ描けます。 |
| HTML | `slides-web/index.html` を開いてページを送ります。共有前に機密情報が含まれていないか確認します。 |

書体やアイコンが読み込めなければ、初回のダウンロードができる環境を使うか、`KUMU_HOME` 配下のキャッシュを用意します。Google 側で改行が変わる場合があるので、Google で納品するときは[保存後の表示](google.md)も確認します。

## 編集しながら確認する

```sh
kumu live deck.json
```

保存に合わせて表示が更新されます。文書は `doc.json`、ボードは `canvas.json` を指定します。ファイル名なしの `kumu live` でファイル選択画面を開けます。既定のチャットは Claude を使い、ファイル編集やコマンド実行が可能です。別のエージェントで指示を受け取るには[フィードバックモード](../../kumu-slides/references/live.md)を使います。

英語の [lint 一覧](../../kumu-slides/references/lint.md)と[画像の確認項目](../../kumu-slides/references/visual-review.md)も参照できます。
