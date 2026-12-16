# プレビューを確認して共有する

[スライドの原稿](slides.md)を保存したフォルダーで実行します。資料ごとに出力先を分けてください。

```sh
kumu lint slides.html
kumu render slides.html --out slides-images --changed
kumu html slides.html --out slides-web
```

| 出力 | 確認すること |
|---|---|
| lint の JSON | 規則、ページ、メッセージを読み、原稿のエラーを直して再実行します。警告は個別に判断します。 |
| WebP 画像 | 実際に読む大きさで全ページを開き、改行、ラベル、色の差、矢印の向きを見ます。2 回目以降は `--changed` で変更したページだけ描けます。 |
| HTML | `slides-web/index.html` を開いてページを送ります。共有前に機密情報が含まれていないか確認します。 |

書体やアイコンが読み込めなければ、初回のダウンロードができる環境を使うか、`KUMU_HOME` 配下のキャッシュを用意します。Google 側で改行が変わる場合があるので、Google で納品するときは[保存後の表示](google.md)も確認します。

## 編集しながら確認する

```sh
kumu live slides.html
```

保存に合わせて表示が更新されます。文書は `doc.md`、ボードは `canvas.json` を指定します。ファイル名なしの `kumu live` でファイル選択画面を開けます。既定のチャットは Claude を使い、ファイル編集やコマンド実行が可能です。HTML に `--feedback` を付けるとチャットは無効になります。Google スライドへの公開は引き続き可能で、新規作成時には原稿の HTML に保存先 ID が書き込まれます。指示をキューに保存できるのは Canvas だけです。使用中の Claude Code セッションに指示を送る方法は [Claude Code Channels](../../kumu-core/references/live.md#claude-code-channels) を参照してください。

英語の [lint 一覧](../../kumu-slides/references/lint.md)と[画像の確認項目](../../kumu-slides/references/visual-review.md)も参照できます。
