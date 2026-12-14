# 文書コンパイラ

[docs-core](../../packages/docs-core/src/) は `doc.json` と指定順の Markdown 本文を読み、型付きの `DocumentIR` を作ります。同期コンパイラは `VirtualFS` と任意の図の描画関数を受け取ります。依存先は `@kumu/core` だけで、Node API は使いません。

## 検査とページ分割

構造、文章、テンプレートを中間表現の段階で検査します。画像の寸法を解決し、[段落の間隔](docs-layout-measurements.md)を使ってページを分けると `SceneDeck<"resolved">` が得られます。レイアウト上の問題は警告として返します。

CLI は共通の描画処理を使って SVG、WebP、HTML を生成します。[Google アダプター](docs-google.md)では文書の流れを保ちます。原稿の仕様は [kumu-docs](../../skills/kumu-docs/SKILL.md) を参照してください。
