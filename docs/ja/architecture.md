# アーキテクチャ

原稿は内容と要素の関係を表します。何を測り、どこに置くかは形式ごとのコンパイラが決めます。[スライドを単独で開く](https://mats16.github.io/kumu/ja/deck/)

## Slides は出力先の間で座標を共有する

[compileDeck](../../packages/slides-core/src/compile-deck.ts) が仮想ファイルシステム経由でマニフェストと各ページを読み、[コンポーザー](../../packages/elements/src/composer.ts)が部品を展開します。例えば独自の警告を、テーマの背景色を持つテキストに変換できます。行は子要素に幅を割り当て、折り返した後の高さから次の行の位置を決めます。

この時点の `SceneDeck` は推定値を含みます。[文字配置の確定処理](../../packages/core/src/scene.ts)が書体の計測値を使って改行とベースラインを決めます。日本語では行末に収まらない文節を句点ごと次の行に送ることがあります。[文字組みと描画](rendering.md)で詳しく説明します。

[SVG の生成](../../packages/render/src/page-svg.ts)と [Google スライドへの変換](../../packages/slides-google/src/presentation/encode.ts)は同じ配置を使います。両方で位置がずれたらシーンを、Google だけならリクエストと保存後の図形を確認し、[サムネイルを比較](compare.md)します。

## Docs は改ページの前に処理が分かれる

[文書コンパイラ](docs-core.md)がマニフェストと Markdown から `DocumentIR` を作ります。手元のプレビューでは画像寸法と段落の高さからページを分割します。[Google アダプター](docs-google.md)は中間表現から段落とスタイルを書き込み、Google がページを分割します。

## Canvas はノードの配置後に線を引く

[Canvas](../../packages/canvas-core/src/compile-canvas.ts) は Slides と部品の記法を共有します。ラベルと箱の寸法を測り、[ELK](../../packages/canvas-core/src/layout-graph.ts) でノードとグループを配置してから[線の経路](../../packages/canvas-core/src/route.ts)を決めます。`CanvasScene` はボード上の座標を保持し、[ビューアー](../../packages/viewer/src/canvas/canvas-viewer.ts)が表示範囲と倍率を変えます。

## 変更を検証する

未知の項目はスキーマ、配置の問題は lint、全体の読みやすさは画像で確認します。[依存関係のテスト](../../packages/cli/test/boundaries.test.ts)はブラウザー向けのコンパイラに Node API や Google への通信が混入するのを防ぎます。

## サイトを生成する

依存関係をインストールして `bun run docs:build` を実行し、`dist/pages/ja/index.html` を開きます。初回はフォントとアイコンの取得が必要です。[ビルド処理](../../tools/pages.ts)が[スライド](architecture/deck.json)を検査し、HTML と Markdown を生成します。[Pages ワークフロー](../../.github/workflows/pages.yml)が main から公開します。
