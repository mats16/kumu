# kumu の使い方と仕組み

[deck.json](deck.json) から組む、kumu を説明するデッキ。前半はスライドの作り方（JSON で組み、lint と画像で確かめ、Google Slides に組む）、後半は仕組み（composer・layout が組む SceneDeck から Google と手元の描画が分かれること、SVG と Google をそろえる値）、composer で部品を足す方法、テーマ・composer・layout・renderer・encoder の役割の違い。

製品の対象読者・用語・機能範囲・根拠は [PRODUCT.md](../../PRODUCT.md) を参照する。見た目は既存の組み込みテーマと composer を使い、その値を別の `DESIGN.md` へ複製しない。

前半の見本のページ（6・8・9 ページ）は、左に見せる JSON と同じ要素を右に描いている。JSON を直すときは両方をそろえる。

## 手元で確認する

リポジトリのルートで実行する（Bun の版は `.bun-version`）。初回の書体・アイコンの取得にはネットワークが必要。

```sh
bun install --frozen-lockfile
bun packages/cli/src/slides.ts lint docs/architecture/deck.json --copyright "© 2026 mats16"
bun packages/cli/src/slides.ts html docs/architecture/deck.json --copyright "© 2026 mats16" --out _site
```

`_site/index.html` をブラウザーで開く。書体や画像も HTML に入るので、生成後はネットワークなしで読める。

## GitHub Pages に公開する

1. リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にする。初回に必要な設定で、ワークフロー自体は Pages を有効化しない。
2. この変更を `main` にマージする。[Pages ワークフロー](../../.github/workflows/pages.yml) がデッキを検査して HTML を組み、公開する。以後はデッキ・`packages/`・ワークフロー・ルートの `package.json`・`bun.lock`・`.bun-version` の変更で更新される。Actions の **Pages → Run workflow** でも実行できる。
3. Actions の `deploy` ジョブが成功したら、`github-pages` 環境に表示された URL を開いてページ送りを確認する。

公開先は <https://mats16.github.io/kumu/>。

lint は `error` があると公開を止める。`warn` は公開を止めない。残している警告は次の 1 つ。

- 23 ページの `layout/arrow-mid`: 高さの異なる箱を比較する図への警告。
