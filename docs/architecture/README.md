# kumu の仕組み

[deck.json](deck.json) から組む、JSON・レイアウト・SVG と Google Slides の関係を説明するデッキ。

## 手元で確認する

リポジトリのルートで実行する（Bun の版は `.bun-version`）。初回の書体・アイコンの取得にはネットワークが必要。

```sh
bun install --frozen-lockfile
bun packages/slides/src/cli.ts lint docs/architecture/deck.json --copyright "© 2026 mats16"
bun packages/slides/src/cli.ts html docs/architecture/deck.json --copyright "© 2026 mats16" --out _site
```

`_site/index.html` をブラウザーで開く。書体や画像も HTML に入るので、生成後はネットワークなしで読める。

## GitHub Pages に公開する

1. リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にする。初回に必要な設定で、ワークフロー自体は Pages を有効化しない。
2. この変更を `main` にマージする。[Pages ワークフロー](../../.github/workflows/pages.yml) がデッキを検査して HTML を組み、公開する。以後はデッキ・`packages/`・ワークフロー・ルートの `package.json`・`bun.lock`・`.bun-version` の変更で更新される。Actions の **Pages → Run workflow** でも実行できる。
3. Actions の `deploy` ジョブが成功したら、`github-pages` 環境に表示された URL を開いてページ送りを確認する。

公開先は <https://mats16.github.io/kumu/>。

lint は `error` があると公開を止める。`warn` は公開を止めない。8 ページの `layout/arrow-mid` は、高さの異なる箱を比較する図への警告として残している。
