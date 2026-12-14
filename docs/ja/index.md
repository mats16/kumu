# 開発者ガイド

kumu は宣言的な原稿からスライド、文書、ホワイトボードを生成します。このガイドは main ブランチの実装を対象にしています。原稿の書き方は[スキル集](../../skills/)、アプリへの組み込みは[フロントエンドのリファレンス](../../skills/kumu-slides/references/frontend.md)を参照してください。

## 変更する場所を探す

- 全体像は[アーキテクチャ](architecture.md)のスライドで確認できます。入力から出力まで、形式ごとに処理を追えます。
- 新しい部品を実装する場合は[部品と設定の追加](new-element.md)、テーマごとに配置を変える場合は[ページレイアウト](slides-layouts.md)から始めます。
- 改行がずれる場合は[文字組みと描画](rendering.md)、Google スライドでだけ差が出る場合は[表示の比較](compare.md)、文書の行間は[段落の間隔](docs-layout-measurements.md)を確認します。
- 警告を追うには [lint の実装](lint.md)、コマンド名やエラーを見直すには [AI エージェント向けの設計](agent-first.md)が役立ちます。

## 手元で検証する

[指定のバージョン](../../.bun-version)の Bun を使い、リポジトリのルートで実行します。

```sh
bun install --frozen-lockfile
bun test
bunx tsc --noEmit -p .
```

公開 API や配布形式を変更した場合は `bun run test:node` も実行します。生成物と期待値の更新は[開発規約](../../AGENTS.md)、Google へのアクセスが必要な検証は[結合テスト](live-check.md)を参照してください。

## エージェントから読む

[llms.txt](https://mats16.github.io/kumu/ja/llms.txt) は目的別の Markdown 索引、[llms-full.txt](https://mats16.github.io/kumu/ja/llms-full.txt) は日本語版の全文です。各ページから英語の原文に切り替えると、過去の測定記録やリリース履歴の詳細も確認できます。
