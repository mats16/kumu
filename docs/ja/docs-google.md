# Google ドキュメントへの変換

[docs-google](../../packages/docs-google/src/) は `DocumentIR` を Google Docs API のリクエストに変換します。保存後の書体、内容の再現性、構造を検査し、PDF と Word に出力します。ローカルの Mermaid CLI との接続も担当します。

## 依存関係と検証

依存先は `@kumu/docs-core`、`@kumu/core`、`@kumu/google` です。ローカルの描画処理とは独立しており、CLI が各処理を呼び出します。

論理ブロックと Google リクエストの期待値は [fixtures/docs/expected](../../fixtures/docs/expected/) にあります。実際に Google に接続する検証には[専用の設定](live-check.md)が必要です。利用方法は [kumu-docs](../../skills/kumu-docs/SKILL.md) にあります。
