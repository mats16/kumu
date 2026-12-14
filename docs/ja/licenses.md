# 依存関係とライセンス表記

[tools/licenses.ts](../../tools/licenses.ts) が npm 依存パッケージのライセンスと [補足ファイル](../../tools/licenses/)から `THIRD_PARTY_LICENSES.md` を生成します。ここではリポジトリの配布処理を説明します。

## 成果物ごとの違い

npm パッケージ、単体実行ファイル、wheel では同梱物が異なります。単体版には Bun が含まれ、wheel は対象環境の実行ファイルとライセンス表記を含みます。npm 版に Bun は含まれません。SPDX 式は成果物ごとに確認します。

## 更新時の確認

- Lindera、resvg、WebP では WebAssembly に含まれる依存コード、Bun ではランタイムと対象プラットフォームの構成を確認します。SDK 内に組み込まれたコードとワークスペースの依存バージョンが違う場合があります。
- [ソースの一覧](../../tools/licenses/sources.json)とパッチを確認し、該当するアーカイブを [Sources ワークフロー](../../.github/workflows/sources.yml)で公開します。リリース時に既存アーカイブを検査します。
- LGPL 部品の再ビルド方法、MPL の対応ソース、ファイル単位の表記、Claude Agent SDK の配布に関する記録は[英語の詳細資料](https://mats16.github.io/kumu/licenses.html)で確認できます。
