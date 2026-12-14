# 部品と設定の追加

既存要素の組み合わせで表せる部品は[コンポーザー](../../skills/kumu-slides-composers/SKILL.md)で展開できます。独自の寸法計算が必要なら、配置を担当するコンパイラを決めます。

## 入力から描画まで

1. 共通項目は[要素のスキーマ](../../packages/elements/src/spec/schema.ts)、スライド固有の項目は[スライドのスキーマ](../../packages/slides-core/src/spec/schema.ts)に定義します。未知のキーと不正な値を検査します。
2. Slides は[要素別の処理](../../packages/slides-core/src/spec/elements/)で検証、計測、配置を実装します。Canvas は[ノードのコンパイル](../../packages/canvas-core/src/compile-node.ts)で寸法を決めます。
3. Slides の[ビルダー](../../packages/slides-core/src/layout/element-builder.ts)はポイント単位のノードを作ります。新しい属性が必要なら[シーン](../../packages/core/src/scene.ts)に追加します。
4. [リクエスト生成](../../packages/slides-google/src/presentation/encode.ts)、[ローカルでの適用](../../packages/slides-google/src/presentation/simulate.ts)、[保存済みデータの復元](../../packages/slides-google/src/presentation/decode.ts)、[SVG 描画](../../packages/render/src/node-svg.ts)で属性を追います。

## 検証

参照ページの番号を変えないよう、見本は `fixtures/parity/deck.json` の末尾に追加します。既存ページのハッシュが変わると、次の適用時に対象ページが置き換わり、コメントの位置が失われます。差分の理由を確認してから期待値を更新します。

`bun tools/gen_web.ts` でビューアーを再生成します。必要に応じて[専用フォルダーでの検証](live-check.md)と[画像比較](compare.md)を行い、記法の説明と見本も更新します。
