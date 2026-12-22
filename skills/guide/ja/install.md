# インストールと AI エージェントの設定

環境に合うコマンドを一つ実行すると `kumu` が使えるようになります。

| 環境 | コマンド |
|---|---|
| Node.js 24 以降 | `npm install -g @mats16/kumu` |
| Bun | `bun add -g @mats16/kumu` |
| uv（macOS arm64 または glibc の Linux x64/arm64） | `uv tool install kumu` |

```sh
kumu --version
kumu doctor
```

コマンドが見つからないときはインストール先の bin が PATH にあるか確認します。Node で一度だけ試すなら `npx -y -p @mats16/kumu kumu --version` も使えます。このガイドは main に合わせています。手元のバージョンで使える機能は `kumu --help` と `kumu schema --brief` で確認できます。

## 既定値を設定する

`kumu configure` で著者、著作権表記、Live の言語を設定できます。保存先は既定で `~/.kumu/config.json` です。`KUMU_HOME` で保存先を分けられます。手元のプレビューでは著作権表記を省略できます。Google への公開には表記が必要で、会社名からも生成できます。

## エージェントにスキルを追加する

```sh
kumu skills --agent codex --scope project --dry-run
kumu skills --agent codex --scope project
```

1 行目で変更予定を確認し、2 行目で現在のプロジェクトに同梱スキルを追加します。Claude Code では `codex` を `claude` に変更します。プラグインで同じスキルを読み込んでいる場合は重複を避けてください。

初期設定は `setup-kumu`、使い方の相談は `kumu-help`、資料作成は `kumu-mode` を使います。いずれもシェルのコマンドではなく、エージェントのスキルです。上の手順で導入した Codex での依頼例は「$kumu-mode 注文処理を説明するスライドを 2 枚作り、lint と全ページの画像確認をして、手元の HTML の場所を教えて。Google には公開しないで」です。

ドキュメントを読むエージェントには [llms.txt](https://mats16.github.io/kumu/llms.txt) を渡せます。[導入方法の詳細](../../kumu-slides/references/install.md)（英語）にはバージョン固定や単体版の手順もあります。
