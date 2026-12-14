# Google とブラウザーの結合テスト

保存済みの見本とモック API で検証できない、Google への書き込み、読み戻し、画面表示を調べます。実際の Google ファイルを作成・更新するため、書き込みが許可された専用フォルダーを使います。

## 実行方法

認証を設定し、次の `FOLDER_ID` を専用フォルダーの ID に置き換えます。Drive のルートを既定の出力先にする処理はありません。

```sh
KUMU_TEST_DRIVE_FOLDER_ID=FOLDER_ID bun test packages/cli/test/live.test.ts
KUMU_TEST_DRIVE_FOLDER_ID=FOLDER_ID bun test packages/docs-google/test/live.test.ts
```

## 過去の確認範囲

2026 年 12 月 8 日の共有レンダラー検証では Slides の 11 テスト、Docs の 2 テストが通りました。Slides では作成、差分更新、ノート、コメントを、Docs では作成、テキストの一致、変更のない再実行、表紙、リストなどを確認しました。別の見本で背景画像を読み戻し、一時コピーで背景の変更も検証しました。

テスト用の一時ファイルはゴミ箱に移し、比較用の 5 件と背景用の 1 件を残しました。この結果は当時の見本に対する記録です。現在の認証、権限、出力は実際の実行結果で確認します。[比較方法](compare.md)と[当時の環境と制約](https://mats16.github.io/kumu/live-check.html)も参照してください。
