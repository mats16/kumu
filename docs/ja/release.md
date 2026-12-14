# リリース

[英語版の変更履歴](https://mats16.github.io/kumu/release.html#next-release-notes)に次回リリースの変更点と互換性への影響を記録します。特にページ ID のハッシュや Google の編集検知用キーを変えると、既存資料の再構築やコメントの位置に影響します。

## 配布物

macOS arm64、Linux x64、Linux arm64 の単体実行ファイルと各環境の wheel、npm の tarball、スライドの JSON Schema、インストーラー、SHA256SUMS、[ライセンス表記](licenses.md)を用意します。

## 手元の検証

```sh
bun run test:node
bun run build:bin && sh tools/smoke_bin.sh dist/kumu
bun tools/licenses.ts dist/THIRD_PARTY_LICENSES.md --binary
```

## 公開手順

1. 依存関係の更新に伴う対応ソースの公開を確認し、CLI のバージョン変更を main に取り込みます。
2. バージョンに一致するタグを送ると、[リリース処理](../../.github/workflows/release.yml)がテスト、型、npm パッケージ、対象環境ごとの成果物を検証します。
3. 下書きの配布物、チェックサム、プレリリース指定を確認します。公開後、[配布処理](../../.github/workflows/publish.yml)がバージョンとチェックサムを検査します。ハイフンを含むバージョンの npm タグは `next` です。
4. `PYPI_PUBLISH` が有効な場合、3 個の wheel を検証し、候補版は TestPyPI、安定版は PyPI に送ります。アップロードが中断したときは公開済みファイルのハッシュを照合し、未公開分だけを再送します。

初回の公開設定、復旧時の検証、macOS のダウンロード手順は[英語の詳細手順](https://mats16.github.io/kumu/release.html#release-procedure)にあります。
